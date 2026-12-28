"""在本机打开或运行随书笔记本。此脚本不会安装依赖。"""
from __future__ import annotations

import argparse
import os
from pathlib import Path
import subprocess
import sys
import tempfile

BASE = Path(__file__).resolve().parent
LABS = {
    "advanced": "labs/advanced.ipynb",
    "contract": "labs/contract.ipynb",
    "duel": "labs/duel.ipynb",
    "penalty": "labs/penalty.ipynb",
    "transfer": "demand/transfer.ipynb",
}


def select(key):
    book = BASE / "book"
    path = book / LABS[key]
    if not path.is_file():
        raise SystemExit(f"找不到 {path.name}。请解压整个项目，保留 book 目录。")
    if key in ("advanced", "contract"):
        files = ("duel.py", "advanced.py") if key == "advanced" else ("contract.py", "contract.csv")
        for name in files:
            if not (path.parent / name).is_file():
                raise SystemExit(f"缺少 {name}。请让它和 {path.name} 留在同一目录。")
    return book, path


def check(key, run):
    import importlib
    modules = ["ipykernel", "nbformat", "nbclient"] if run else ["ipykernel", "jupyterlab"]
    if key == "advanced":
        modules += ["numpy", "lightgbm"]
    for name in modules:
        try:
            importlib.import_module(name)
        except (ImportError, OSError) as exc:
            raise SystemExit(
                f"当前 Python 无法加载 {name}（{exc}）。\n"
                "打开项目目录，在虚拟环境中执行 python -m pip install -r requirements-lab.txt。\n"
                "macOS 如提示缺少 libomp，需先配置 OpenMP。只玩网页版可直接打开 index.html。"
            ) from None


def execute(path):
    import nbformat
    from nbclient import NotebookClient

    nb = nbformat.read(path, as_version=4)
    nbformat.validate(nb)
    print(f"正在逐格运行 {path.name}，默认只执行文件中已开启的练习。", flush=True)
    NotebookClient(nb, kernel_name="python3", timeout=360, allow_errors=False,
                   resources={"metadata": {"path": str(path.parent)}}).execute()
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8",
            dir=path.parent, prefix=path.stem + "-结果-", suffix=".ipynb",
            delete=False) as f:
        nbformat.write(nb, f)
    print("已另存", f.name)


def main():
    parser = argparse.ArgumentParser(description="打开随书实验。运行代码前请先确认文件可信。")
    parser.add_argument("lesson", nargs="?", choices=LABS, default="advanced",
                        help="advanced 四模型，contract 供货合同，duel 自写策略，penalty 赔付，transfer 公开预测")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--run", action="store_true", help="按当前文件从头运行，另存结果，不打开网页")
    mode.add_argument("--check", action="store_true", help="只检查文件和依赖")
    mode.add_argument("--no-browser", action="store_true", help="开启本机 JupyterLab，不自动弹出网页")
    args = parser.parse_args()
    book, path = select(args.lesson)
    for v in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS"):
        os.environ.setdefault(v, "1")
    os.environ["PATH"] = str(Path(sys.executable).parent) + os.pathsep + os.environ.get("PATH", "")
    os.environ["JUPYTER_PREFER_ENV_PATH"] = "1"
    check(args.lesson, args.run)
    if args.check:
        check(args.lesson, True)
        print("可以打开和运行", LABS[args.lesson])
        return 0
    if args.run:
        execute(path)
        return 0
    command = [sys.executable, "-m", "jupyterlab", "--ServerApp.ip=127.0.0.1",
               "--ServerApp.root_dir=" + str(book)]
    if args.no_browser:
        command.append("--no-browser")
    print("在本机打开", LABS[args.lesson], "。结束时在终端按 Ctrl+C。", flush=True)
    return subprocess.call(command + [str(path)], cwd=book)


if __name__ == "__main__":
    sys.exit(main())
