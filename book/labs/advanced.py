"""酸奶店四模型预测与补货百月盲测实验（mean / tree / lightgbm / mlp）。

同目录复用 duel.py 原账本与基线函数，不修改 duel.py。
- 四种预测方法统一同一到货目标余量 extra=6（可改设置做练习对照）、仅读取当晨已知实售历史；
- 原整箱向上取整、2 天交期、3 天账期、5 天效期、现金预算上限、2 元期末估值与 95% 服务线严格不变；
- 近七天均值（mean）与三层回归树（tree）直接调用 duel.predict_sales(history, 0 / 3)；
- LightGBM（lightgbm）与小型确定性神经网络（mlp，纯 NumPy 梯度训练）按当晨已知实售现场 CPU 单线程实训，
  对完全相同的实售历史元组做进程内精确缓存，不使用任何预填成绩或替代模型；
- 除各自闭环补货经营核算外，额外在固定三层树+6 实售构成的共同可见历史上，
  按时间隔离独立评分月内可落日（下单日 1..28 -> 目标日 3..30）的后天预测绝对误差（MAE）。
"""

from __future__ import annotations

import os

# 在导入数值计算与梯度提升库前强制锁定单线程，保证跨次运行确定性与受控 CPU 资源占用。
for _thread_var in (
    "OMP_NUM_THREADS",
    "OPENBLAS_NUM_THREADS",
    "MKL_NUM_THREADS",
    "VECLIB_MAXIMUM_THREADS",
    "NUMEXPR_NUM_THREADS",
    "LGBM_NUM_THREADS",
):
    os.environ[_thread_var] = "1"

import argparse
import csv
from dataclasses import dataclass
import importlib.util
from math import ceil
from pathlib import Path
from statistics import mean
import sys
import time
from typing import Any, Sequence

HERE = Path(__file__).resolve().parent


def _import_duel():
    """优先按同目录加载 duel.py，确保从任意工作目录导入 advanced 均能稳定引用同一份原账本。"""
    loaded = sys.modules.get("duel")
    duel_path = HERE / "duel.py"
    if loaded is not None and getattr(loaded, "__file__", None):
        if Path(loaded.__file__).resolve() == duel_path.resolve():
            return loaded
    if str(HERE) not in sys.path:
        sys.path.insert(0, str(HERE))
    spec = importlib.util.spec_from_file_location("duel", duel_path)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"无法在同目录找到或加载原账本模块：{duel_path}")
    module = importlib.util.module_from_spec(spec)
    sys.modules["duel"] = module
    spec.loader.exec_module(module)
    return module


duel = _import_duel()

MODELS = ("mean", "tree", "lightgbm", "mlp")
MODEL_LABELS = {
    "mean": "近七天均值",
    "tree": "三层回归树",
    "lightgbm": "LightGBM",
    "mlp": "小型神经网络(MLP)",
}
PHASES = ("practice", "blind")
DEFAULT_EXTRA = 6
BLIND_BATCH = 3
SEED = 20261228

CSV_COLUMNS = (
    "phase",
    "month",
    "model",
    "mae",
    "net",
    "passed",
    "missed",
    "wasted",
    "batch",
    "extra",
    "demand",
    "sold",
    "stock",
    "transit",
    "own_mae",
)


@dataclass(frozen=True)
class ModelConfig:
    """在 12 个练习月（P01..P12）上选定并锁定的训练超参；盲测阶段严禁按盲测反馈改参。"""

    seed: int = SEED
    lgb_rounds: int = 20
    lgb_max_depth: int = 3
    lgb_num_leaves: int = 7
    lgb_min_leaf: int = 4
    lgb_lr: float = 0.12
    lgb_l2: float = 1.0
    mlp_hidden: int = 6
    mlp_epochs: int = 100
    mlp_lr: float = 0.06
    mlp_momentum: float = 0.85
    mlp_l2: float = 0.05
    mlp_huber_delta: float = 3.0


LOCKED_CONFIG = ModelConfig()

_NP = None
_LGB = None
_EYE7 = None
_EYE3 = None

# 仅缓存本次进程中完全相同的 (model, tuple(history), config) 实训输出，不含任何预填表。
_PRED_CACHE: dict[tuple[Any, ...], tuple[float, float, float]] = {}
_CACHE_STATS = {"hits": 0, "misses": 0}


def check_dependencies(*, simulate_missing: str | None = None) -> dict[str, str]:
    """检查运行 LightGBM 与 NumPy 神经网络所需的第三方包；缺包时给出明确中文提示。"""
    global _NP, _LGB, _EYE7, _EYE3
    missing = []
    np_mod = None
    lgb_mod = None
    sk_ver = "未安装（非必需）"

    if simulate_missing == "numpy":
        missing.append("numpy")
    else:
        try:
            import numpy as np_mod  # type: ignore[no-redef]
        except ImportError:
            missing.append("numpy")

    if simulate_missing == "lightgbm":
        missing.append("lightgbm")
    else:
        try:
            import lightgbm as lgb_mod  # type: ignore[no-redef]
        except ImportError:
            missing.append("lightgbm")

    try:
        import sklearn  # type: ignore[import-untyped]

        sk_ver = getattr(sklearn, "__version__", "已安装")
    except ImportError:
        pass

    if missing:
        joined = "、".join(missing)
        raise RuntimeError(
            f"当前 Python 环境缺少依赖包：{joined}。\n"
            "请按以下任一方式配置本地 Python 3.11 环境后再运行：\n"
            "  1. 解压整套书包（书根下有 book 文件夹）：在书根按 运行笔记本.md 配置并激活本地 Python 3.11 虚拟环境"
            "（打开笔记本可在书根执行 python3 start_lab.py），再进入 book/labs 执行：\n"
            "     python3 -B advanced.py\n"
            "  2. 仅解压随书实验包（只有 book 文件夹）：自建并激活 Python 3.11 虚拟环境后手动安装依赖：\n"
            "     python3 -m pip install 'numpy>=1.26' 'lightgbm>=4.0'\n"
            "     （如需运行 advanced.ipynb 另装 jupyter），再进入 book/labs 执行 python3 -B advanced.py\n"
            "  3. 若暂不安装第三方包，仅用 Python 标准库核对近七天均值与三层树基线，可在 book/labs 直接运行：\n"
            "     python3 -B duel.py"
        )

    assert np_mod is not None and lgb_mod is not None
    if _NP is None:
        _NP = np_mod
        _EYE7 = np_mod.eye(7, dtype=np_mod.float64)
        _EYE3 = np_mod.eye(3, dtype=np_mod.float64)
    if _LGB is None:
        _LGB = lgb_mod

    return {
        "python": sys.version.split()[0],
        "executable": sys.executable,
        "numpy": getattr(np_mod, "__version__", "unknown"),
        "lightgbm": getattr(lgb_mod, "__version__", "unknown"),
        "sklearn": sk_ver,
        "threads": os.environ.get("OMP_NUM_THREADS", "1"),
    }


def clear_model_cache() -> None:
    """清空进程内相同历史预测缓存与命中计数（用于冷启动计时与确定性重跑核验）。"""
    _PRED_CACHE.clear()
    _CACHE_STATS["hits"] = 0
    _CACHE_STATS["misses"] = 0


def cache_stats() -> dict[str, int]:
    """返回当前进程内历史预测缓存的条目数、命中次数与实训次数。"""
    return {
        "entries": len(_PRED_CACHE),
        "hits": _CACHE_STATS["hits"],
        "misses": _CACHE_STATS["misses"],
    }


def _validate_model(model: str) -> None:
    if model not in MODELS:
        raise ValueError(f"model 必须为 {MODELS} 之一，收到 {model!r}")


def _build_joint_samples(history: Sequence[int]):
    """从截至昨日的已知实售序列构造步长 h=1,2,3 的联合监督样本与三步查询特征。

    时间隔离不变式：
    - 历史长度 n >= 8；对任意训练行 (t, horizon)，最近可见下标为 r = t - horizon < t，
      上周同日下标为 t - 7 < t（且 horizon in {1,2,3} <= 7，故 t - 7 <= r），
      所有窗口均值仅读取下标 <= r 的已知实售，标签为 history[t]。
    - 对当晨查询行 qt = n + horizon - 1，最近可见下标 qr = qt - horizon = n - 1（恰好为昨日实售），
      绝不访问任何当日或未来未发生数据。
    """
    check_dependencies()
    np = _NP
    assert np is not None
    n = len(history)
    if n < 8:
        raise ValueError(f"训练历史至少需要 8 天可见实售，收到 {n} 天")

    h_arr = np.asarray(history, dtype=np.float64)
    cs = np.concatenate(([0.0], np.cumsum(h_arr)))
    idx = np.arange(7, n, dtype=np.int64)
    y_single = h_arr[idx]

    lgb_x_parts = []
    lgb_q_rows = []
    for horizon in (1, 2, 3):
        r = idx - horizon
        dow = (idx % 7).astype(np.float64)
        wknd = (dow >= 5.0).astype(np.float64)
        last = h_arr[r]
        lag7 = h_arr[idx - 7]
        s3 = np.maximum(0, r - 2)
        m3 = (cs[r + 1] - cs[s3]) / (r - s3 + 1)
        s7 = np.maximum(0, r - 6)
        m7 = (cs[r + 1] - cs[s7]) / (r - s7 + 1)
        h_col = np.full_like(dow, float(horizon))
        lgb_x_parts.append(
            np.column_stack([h_col, dow, wknd, last, lag7, m3, m7, last - m7])
        )

        qt = n + horizon - 1
        qr = n - 1
        qdow = float(qt % 7)
        qwknd = 1.0 if qdow >= 5.0 else 0.0
        qlast = float(h_arr[qr])
        qlag7 = float(h_arr[qt - 7])
        qs3 = max(0, qr - 2)
        qm3 = float((cs[qr + 1] - cs[qs3]) / (qr - qs3 + 1))
        qs7 = max(0, qr - 6)
        qm7 = float((cs[qr + 1] - cs[qs7]) / (qr - qs7 + 1))
        lgb_q_rows.append(
            [float(horizon), qdow, qwknd, qlast, qlag7, qm3, qm7, qlast - qm7]
        )

    X_lgb = np.vstack(lgb_x_parts)
    y_joint = np.tile(y_single, 3)
    Q_lgb = np.asarray(lgb_q_rows, dtype=np.float64)
    return X_lgb, y_joint, Q_lgb


def _train_predict_lightgbm(
    history: Sequence[int], config: ModelConfig = LOCKED_CONFIG
) -> tuple[float, float, float]:
    """用当晨已知实售现场训练单线程确定性 LightGBM 回归器，预测今、明、后三天销量。"""
    check_dependencies()
    lgb = _LGB
    assert lgb is not None
    X, y, qx = _build_joint_samples(history)
    if X.shape[0] < max(6, 2 * config.lgb_min_leaf):
        avg = sum(history[-7:]) / max(1, len(history[-7:]))
        return (avg, avg, avg)

    dataset = lgb.Dataset(X, label=y, params={"verbose": -1})
    params = {
        "objective": "regression",
        "verbosity": -1,
        "num_threads": 1,
        "deterministic": True,
        "force_col_wise": True,
        "max_depth": config.lgb_max_depth,
        "num_leaves": config.lgb_num_leaves,
        "min_data_in_leaf": config.lgb_min_leaf,
        "learning_rate": config.lgb_lr,
        "lambda_l2": config.lgb_l2,
        "subsample": 1.0,
        "colsample_bytree": 1.0,
        "seed": config.seed,
    }
    booster = lgb.train(params, dataset, num_boost_round=config.lgb_rounds)
    preds = booster.predict(qx)
    return (
        max(0.0, float(preds[0])),
        max(0.0, float(preds[1])),
        max(0.0, float(preds[2])),
    )


def _train_predict_mlp(
    history: Sequence[int], config: ModelConfig = LOCKED_CONFIG
) -> tuple[float, float, float]:
    """用纯 NumPy 全批量梯度下降现场训练小型确定性神经网络（15 -> H(tanh) -> 1）。

    损失函数：Huber(delta) + (l2 / 2) * (||W1||_F^2 + ||W2||_F^2)
    随机种子：np.random.Generator(np.random.PCG64(config.seed + 100))
    特征标准化：仅使用当晨该训练矩阵自身的列均值与列标准差，绝不跨期共享统计量。
    """
    check_dependencies()
    np = _NP
    eye7 = _EYE7
    eye3 = _EYE3
    assert np is not None and eye7 is not None and eye3 is not None

    X_raw, y_vec, Q_raw = _build_joint_samples(history)
    if X_raw.shape[0] < 6:
        avg = sum(history[-7:]) / max(1, len(history[-7:]))
        return (avg, avg, avg)

    h_idx = X_raw[:, 0].astype(np.int64) - 1
    d_idx = X_raw[:, 1].astype(np.int64)
    X_cat = np.hstack([eye3[h_idx], eye7[d_idx]])
    X_num = X_raw[:, 3:8]

    qh_idx = Q_raw[:, 0].astype(np.int64) - 1
    qd_idx = Q_raw[:, 1].astype(np.int64)
    Q_cat = np.hstack([eye3[qh_idx], eye7[qd_idx]])
    Q_num = Q_raw[:, 3:8]

    mu = X_num.mean(axis=0, keepdims=True)
    sd = X_num.std(axis=0, keepdims=True) + 1e-6
    X = np.hstack([X_cat, (X_num - mu) / sd])
    qx = np.hstack([Q_cat, (Q_num - mu) / sd])
    y = y_vec.reshape(-1, 1)

    rng = np.random.Generator(np.random.PCG64(config.seed + 100))
    in_dim = X.shape[1]
    hid_dim = config.mlp_hidden
    W1 = rng.normal(0.0, 0.2, size=(in_dim, hid_dim))
    b1 = np.zeros((1, hid_dim), dtype=np.float64)
    W2 = rng.normal(0.0, 0.2, size=(hid_dim, 1))
    b2 = np.array([[float(y.mean())]], dtype=np.float64)

    vW1 = np.zeros_like(W1)
    vb1 = np.zeros_like(b1)
    vW2 = np.zeros_like(W2)
    vb2 = np.zeros_like(b2)

    lr = config.mlp_lr
    mom = config.mlp_momentum
    l2 = config.mlp_l2
    delta = config.mlp_huber_delta
    inv_m = 1.0 / X.shape[0]
    X_T = X.T

    for _ in range(config.mlp_epochs):
        h1 = np.tanh(X @ W1 + b1)
        err = (h1 @ W2 + b2) - y
        # Huber 损失对预测值的导数：在 [-delta, delta] 内为线性残差，超出部分恒为 +-delta
        d_out = np.clip(err, -delta, delta) * inv_m
        gW2 = (h1.T @ d_out) + l2 * W2
        gb2 = d_out.sum(axis=0, keepdims=True)
        dz1 = (d_out @ W2.T) * (1.0 - h1 * h1)
        gW1 = (X_T @ dz1) + l2 * W1
        gb1 = dz1.sum(axis=0, keepdims=True)

        vW1 = mom * vW1 + gW1
        W1 -= lr * vW1
        vb1 = mom * vb1 + gb1
        b1 -= lr * vb1
        vW2 = mom * vW2 + gW2
        W2 -= lr * vW2
        vb2 = mom * vb2 + gb2
        b2 -= lr * vb2

    preds = (np.tanh(qx @ W1 + b1) @ W2 + b2).ravel()
    return (
        max(0.0, float(preds[0])),
        max(0.0, float(preds[1])),
        max(0.0, float(preds[2])),
    )


def predict_three_days(
    history: Sequence[int],
    model: str,
    *,
    config: ModelConfig = LOCKED_CONFIG,
    use_cache: bool = True,
) -> list[float]:
    """根据截至昨日的实售序列预测 [今天, 明天, 后天] 销量（瓶）。

    - mean 与 tree 直接复用 duel.predict_sales(history, 0 / 3)；
    - lightgbm 与 mlp 现场执行单线程确定性 CPU 训练，并对完全相同的历史序列元组精确缓存。
    """
    _validate_model(model)
    if not history:
        raise ValueError("历史实售序列不能为空")
    hist_tuple = tuple(int(v) for v in history)
    cfg_part = None if model in ("mean", "tree") else config
    cache_key = (model, hist_tuple, cfg_part)
    if use_cache and cache_key in _PRED_CACHE:
        _CACHE_STATS["hits"] += 1
        return list(_PRED_CACHE[cache_key])

    _CACHE_STATS["misses"] += 1
    if model == "mean":
        tri = tuple(float(v) for v in duel.predict_sales(list(hist_tuple), 0))
    elif model == "tree":
        tri = tuple(float(v) for v in duel.predict_sales(list(hist_tuple), 3))
    elif model == "lightgbm":
        tri = _train_predict_lightgbm(hist_tuple, config=config)
    else:
        tri = _train_predict_mlp(hist_tuple, config=config)

    if use_cache:
        _PRED_CACHE[cache_key] = tri
    return list(tri)


def order_with_model(
    obs: dict[str, Any],
    model: str,
    *,
    extra: int = DEFAULT_EXTRA,
    config: ModelConfig = LOCKED_CONFIG,
) -> int:
    """统一补货公式：仅替换预测器，其余可用余货、余量、整箱取整与资金上限与 duel.baseline_order 完全相同。"""
    _validate_model(model)
    duel._validate_extra(extra)
    if model == "mean":
        return duel.baseline_order(obs, depth=0, extra=extra)
    if model == "tree":
        return duel.baseline_order(obs, depth=3, extra=extra)

    forecasts = predict_three_days(obs["history"], model, config=config)
    available = duel._available(obs, forecasts)
    gap = round(max(0.0, forecasts[-1] + extra - available), 9)
    budget = obs["cash_cents"] - obs["payable_cents"]
    cap = max(0, min(obs["max_boxes"], budget // (obs["box"] * obs["cost_cents"])))
    return min(cap, ceil(gap / obs["box"]))


def make_model_policy(
    model: str,
    *,
    extra: int = DEFAULT_EXTRA,
    config: ModelConfig = LOCKED_CONFIG,
):
    """构造可直传 duel.run_policy 的策略函数 policy(obs) -> int。"""
    _validate_model(model)
    duel._validate_extra(extra)
    return lambda obs: order_with_model(obs, model, extra=extra, config=config)


def evaluate_common_history_mae(
    phase: str = "practice",
    *,
    batch: int = BLIND_BATCH,
    models: Sequence[str] = MODELS,
    config: ModelConfig = LOCKED_CONFIG,
) -> dict[str, dict[str, dict[str, Any]]]:
    """在固定三层树+6 实售构成的共同可见历史上，按时间隔离独立评分月内后天预测绝对误差。

    评分边界：
    - 当月共 30 个营业日（day = 1..30）。
    - 第 d 天早晨共同可见历史固定为：list(duel.HISTORY) + ref_sold[:d-1]，不含第 d 天及之后任何数据。
    - 第 d 天早晨发出的后天预测（predict_three_days(...)[2]，即 horizon=3）对应目标营业日 d + 2。
    - 仅当 d in 1..28 时，目标营业日 d + 2 in 3..30 落在当月内，可与当月真实需求 demand[d+2] 核对绝对误差；
      d = 29, 30 的后天目标为第 31, 32 天（超出当月），严格排除在月内评分之外。
    """
    duel._validate_phase(phase)
    duel._validate_batch(batch)
    for m in models:
        _validate_model(m)

    ref_rows = duel.run(
        duel.OPPONENT_DEPTH, duel.OPPONENT_EXTRA, batch=batch, phase=phase
    )
    base_history = list(duel.HISTORY)
    out: dict[str, dict[str, dict[str, Any]]] = {m: {} for m in models}

    for ref_month in ref_rows:
        month_id = ref_month["id"]
        ref_sold = [d["sold"] for d in ref_month["days"]]
        demands = [d["demand"] for d in ref_month["days"]]
        total_days = len(demands)

        for m in models:
            daily_preds: list[float] = []
            in_month_abs_errs: list[float] = []
            per_day_detail: list[dict[str, Any]] = []

            for day in range(1, total_days + 1):
                visible_hist = base_history + ref_sold[: day - 1]
                pred_h3 = predict_three_days(visible_hist, m, config=config)[2]
                daily_preds.append(pred_h3)
                target_day = day + 2
                if target_day <= total_days:
                    target_demand = demands[target_day - 1]
                    abs_err = abs(pred_h3 - target_demand)
                    in_month_abs_errs.append(abs_err)
                    per_day_detail.append(
                        {
                            "day": day,
                            "common_pred_h3": pred_h3,
                            "target_day": target_day,
                            "target_demand": target_demand,
                            "common_abs_err": abs_err,
                        }
                    )
                else:
                    per_day_detail.append(
                        {
                            "day": day,
                            "common_pred_h3": pred_h3,
                            "target_day": None,
                            "target_demand": None,
                            "common_abs_err": None,
                        }
                    )

            out[m][month_id] = {
                "mae": mean(in_month_abs_errs),
                "evaluated_days": len(in_month_abs_errs),
                "ref_sold": ref_sold,
                "daily": per_day_detail,
            }
    return out


def run_model(
    model: str,
    *,
    extra: int = DEFAULT_EXTRA,
    batch: int = BLIND_BATCH,
    phase: str = "practice",
    config: ModelConfig = LOCKED_CONFIG,
    _common_eval: dict[str, dict[str, Any]] | None = None,
) -> list[dict[str, Any]]:
    """主编核心导入接口：调用 duel 原函数核算指定模型的逐月及逐日账本，并附共同历史独立后天误差。

    返回列表结构向下兼容 duel.run(depth, extra, batch, phase)，可直接传给 duel.summarize_duel。
    """
    _validate_model(model)
    duel._validate_extra(extra)
    duel._validate_batch(batch)
    duel._validate_phase(phase)

    policy = make_model_policy(model, extra=extra, config=config)
    ledger_rows = duel.run_policy(policy, batch=batch, phase=phase)

    if _common_eval is None:
        common_for_model = evaluate_common_history_mae(
            phase=phase, batch=batch, models=(model,), config=config
        )[model]
    else:
        common_for_model = _common_eval

    base_history = list(duel.HISTORY)
    effective_batch = 0 if phase == "practice" else batch
    enriched_months: list[dict[str, Any]] = []

    for row in ledger_rows:
        month_id = row["id"]
        c_info = common_for_model[month_id]
        ref_sold = c_info["ref_sold"]
        own_sold = [d["sold"] for d in row["days"]]
        demands = [d["demand"] for d in row["days"]]
        total_days = len(demands)

        diverged_day = None
        for idx_day, (s_own, s_ref) in enumerate(zip(own_sold, ref_sold), 1):
            if s_own != s_ref:
                diverged_day = idx_day
                break

        own_abs_errs: list[float] = []
        days_out: list[dict[str, Any]] = []
        for day_row, c_day in zip(row["days"], c_info["daily"]):
            day = day_row["day"]
            own_visible = base_history + own_sold[: day - 1]
            own_pred_h3 = predict_three_days(own_visible, model, config=config)[2]
            if day + 2 <= total_days:
                own_abs_errs.append(abs(own_pred_h3 - demands[day + 1]))

            days_out.append(
                {
                    "day": day,
                    "boxes": day_row["boxes"],
                    "demand": day_row["demand"],
                    "sold": day_row["sold"],
                    "missed": day_row["missed"],
                    "wasted": day_row["wasted"],
                    "stock": day_row["stock"],
                    "transit": day_row["transit"],
                    "net": day_row["net"],
                    "own_pred_h3": own_pred_h3,
                    "common_pred_h3": c_day["common_pred_h3"],
                    "target_day": c_day["target_day"],
                    "target_demand": c_day["target_demand"],
                    "common_abs_err": c_day["common_abs_err"],
                }
            )

        end_stock = days_out[-1]["stock"]
        end_transit = days_out[-1]["transit"]
        enriched_months.append(
            {
                "id": month_id,
                "month": month_id,
                "phase": phase,
                "batch": effective_batch,
                "model": model,
                "extra": extra,
                "demand": row["demand"],
                "sold": row["sold"],
                "missed": row["missed"],
                "wasted": row["wasted"],
                "stock": end_stock,
                "transit": end_transit,
                "net": row["net"],
                "passed": row["passed"],
                "mae": c_info["mae"],
                "own_mae": mean(own_abs_errs),
                "history_diverged_day": diverged_day,
                "days": days_out,
            }
        )
    return enriched_months


def summarize_phase(
    by_model: dict[str, list[dict[str, Any]]],
    *,
    models: Sequence[str] = MODELS,
) -> dict[str, dict[str, Any]]:
    """按模型汇总共同历史后天 MAE、各自历史 MAE、月均净增、达标月数、缺货、报废及相对 tree+6 胜平负。"""
    ref_rows = by_model.get("tree")
    summary: dict[str, dict[str, Any]] = {}
    for m in models:
        rows = by_model[m]
        n = len(rows)
        tot_demand = sum(r["demand"] for r in rows)
        tot_sold = sum(r["sold"] for r in rows)
        wins = draws = losses = 0
        mae_better = mae_tie = mae_worse = 0
        if ref_rows is not None:
            for r, ref in zip(rows, ref_rows):
                if r["net"] > ref["net"]:
                    wins += 1
                elif r["net"] < ref["net"]:
                    losses += 1
                else:
                    draws += 1
                if round(r["mae"], 12) < round(ref["mae"], 12):
                    mae_better += 1
                elif round(r["mae"], 12) > round(ref["mae"], 12):
                    mae_worse += 1
                else:
                    mae_tie += 1
        summary[m] = {
            "months": n,
            "mean_mae": mean(r["mae"] for r in rows),
            "mean_own_mae": mean(r["own_mae"] for r in rows),
            "diverged_months": sum(
                1 for r in rows if r["history_diverged_day"] is not None
            ),
            "mean_net": mean(r["net"] for r in rows),
            "total_net": sum(r["net"] for r in rows),
            "passed_months": sum(1 for r in rows if r["passed"]),
            "total_demand": tot_demand,
            "total_sold": tot_sold,
            "overall_service": tot_sold / tot_demand,
            "total_missed": sum(r["missed"] for r in rows),
            "mean_missed": mean(r["missed"] for r in rows),
            "total_wasted": sum(r["wasted"] for r in rows),
            "mean_wasted": mean(r["wasted"] for r in rows),
            "vs_tree_net_wdl": (wins, draws, losses),
            "vs_tree_mae_btl": (mae_better, mae_tie, mae_worse),
        }
    return summary


def run_all(
    *,
    extra: int = DEFAULT_EXTRA,
    batch: int = BLIND_BATCH,
    phases: Sequence[str] = PHASES,
    models: Sequence[str] = MODELS,
    config: ModelConfig = LOCKED_CONFIG,
) -> dict[str, Any]:
    """运行指定阶段的全部模型，返回分层结果与按 (phase, month, model) 排序的长表行（默认 448 行）。"""
    duel._validate_extra(extra)
    duel._validate_batch(batch)
    for ph in phases:
        duel._validate_phase(ph)
    for m in models:
        _validate_model(m)

    by_phase: dict[str, dict[str, list[dict[str, Any]]]] = {}
    summaries: dict[str, dict[str, dict[str, Any]]] = {}
    flat_table: list[dict[str, Any]] = []

    for ph in phases:
        common_eval = evaluate_common_history_mae(
            phase=ph, batch=batch, models=models, config=config
        )
        phase_models: dict[str, list[dict[str, Any]]] = {}
        for m in models:
            phase_models[m] = run_model(
                m,
                extra=extra,
                batch=batch,
                phase=ph,
                config=config,
                _common_eval=common_eval[m],
            )
        by_phase[ph] = phase_models
        summaries[ph] = summarize_phase(phase_models, models=models)

        n_months = len(phase_models[models[0]])
        for idx in range(n_months):
            for m in models:
                r = phase_models[m][idx]
                flat_table.append(
                    {
                        "phase": r["phase"],
                        "month": r["month"],
                        "model": r["model"],
                        "mae": round(r["mae"], 4),
                        "net": r["net"],
                        "passed": r["passed"],
                        "missed": r["missed"],
                        "wasted": r["wasted"],
                        "batch": r["batch"],
                        "extra": r["extra"],
                        "demand": r["demand"],
                        "sold": r["sold"],
                        "stock": r["stock"],
                        "transit": r["transit"],
                        "own_mae": round(r["own_mae"], 4),
                    }
                )

    return {
        "extra": extra,
        "batch": batch,
        "config": config,
        "by_phase": by_phase,
        "summaries": summaries,
        "table": flat_table,
    }


def export_advanced_csv(
    path: str | Path,
    table_rows: Sequence[dict[str, Any]],
) -> Path:
    """将长表记录写出为 UTF-8 CSV（默认 448 行数据 + 1 行表头）。"""
    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    with target.open("w", encoding="utf-8", newline="") as fh:
        writer = csv.DictWriter(fh, fieldnames=list(CSV_COLUMNS), lineterminator="\n")
        writer.writeheader()
        for r in table_rows:
            out_row = dict(r)
            out_row["mae"] = f"{float(r['mae']):.4f}"
            out_row["own_mae"] = f"{float(r['own_mae']):.4f}"
            writer.writerow({col: out_row[col] for col in CSV_COLUMNS})
    return target


def find_notable_cases(
    by_model: dict[str, list[dict[str, Any]]],
) -> dict[str, list[dict[str, Any]]]:
    """从实跑结果中自动提取具体单月反例（不预设总分胜负，找预测误差与经营净增倒挂或互有胜负的月份）。"""
    n = len(by_model["tree"])
    mae_better_net_worse: list[dict[str, Any]] = []
    lgb_loses_to_tree: list[dict[str, Any]] = []
    mlp_loses_to_tree: list[dict[str, Any]] = []
    history_drift_cases: list[dict[str, Any]] = []

    for i in range(n):
        t_row = by_model["tree"][i]
        m_row = by_model["mean"][i]
        l_row = by_model["lightgbm"][i]
        n_row = by_model["mlp"][i]
        month_id = t_row["month"]

        for cand in (l_row, n_row, m_row):
            if cand["mae"] + 1e-9 < t_row["mae"] and cand["net"] < t_row["net"]:
                mae_better_net_worse.append(
                    {
                        "month": month_id,
                        "model": cand["model"],
                        "mae_diff": cand["mae"] - t_row["mae"],
                        "net_diff": cand["net"] - t_row["net"],
                        "model_mae": cand["mae"],
                        "tree_mae": t_row["mae"],
                        "model_net": cand["net"],
                        "tree_net": t_row["net"],
                        "model_missed": cand["missed"],
                        "tree_missed": t_row["missed"],
                        "model_wasted": cand["wasted"],
                        "tree_wasted": t_row["wasted"],
                        "model_left": cand["stock"] + cand["transit"],
                        "tree_left": t_row["stock"] + t_row["transit"],
                    }
                )
            elif cand["mae"] > t_row["mae"] + 1e-9 and cand["net"] > t_row["net"]:
                mae_better_net_worse.append(
                    {
                        "month": month_id,
                        "model": f"tree(对比{cand['model']})",
                        "mae_diff": t_row["mae"] - cand["mae"],
                        "net_diff": t_row["net"] - cand["net"],
                        "model_mae": t_row["mae"],
                        "tree_mae": cand["mae"],
                        "model_net": t_row["net"],
                        "tree_net": cand["net"],
                        "model_missed": t_row["missed"],
                        "tree_missed": cand["missed"],
                        "model_wasted": t_row["wasted"],
                        "tree_wasted": cand["wasted"],
                        "model_left": t_row["stock"] + t_row["transit"],
                        "tree_left": cand["stock"] + cand["transit"],
                    }
                )

        if l_row["net"] < t_row["net"]:
            lgb_loses_to_tree.append(
                {
                    "month": month_id,
                    "net_diff": l_row["net"] - t_row["net"],
                    "mae_diff": l_row["mae"] - t_row["mae"],
                    "lgb_net": l_row["net"],
                    "tree_net": t_row["net"],
                    "lgb_missed": l_row["missed"],
                    "tree_missed": t_row["missed"],
                    "lgb_wasted": l_row["wasted"],
                    "tree_wasted": t_row["wasted"],
                }
            )
        if n_row["net"] < t_row["net"]:
            mlp_loses_to_tree.append(
                {
                    "month": month_id,
                    "net_diff": n_row["net"] - t_row["net"],
                    "mae_diff": n_row["mae"] - t_row["mae"],
                    "mlp_net": n_row["net"],
                    "tree_net": t_row["net"],
                    "mlp_missed": n_row["missed"],
                    "tree_missed": t_row["missed"],
                    "mlp_wasted": n_row["wasted"],
                    "tree_wasted": t_row["wasted"],
                }
            )

        for cand in (m_row, l_row, n_row):
            drift = abs(cand["own_mae"] - cand["mae"])
            if drift > 1e-6:
                history_drift_cases.append(
                    {
                        "month": month_id,
                        "model": cand["model"],
                        "diverged_day": cand["history_diverged_day"],
                        "common_mae": cand["mae"],
                        "own_mae": cand["own_mae"],
                        "mae_drift": cand["own_mae"] - cand["mae"],
                    }
                )

    mae_better_net_worse.sort(key=lambda x: x["net_diff"])
    lgb_loses_to_tree.sort(key=lambda x: x["net_diff"])
    mlp_loses_to_tree.sort(key=lambda x: x["net_diff"])
    history_drift_cases.sort(key=lambda x: abs(x["mae_drift"]), reverse=True)
    return {
        "mae_net_inversion": mae_better_net_worse,
        "lgb_loses_to_tree": lgb_loses_to_tree,
        "mlp_loses_to_tree": mlp_loses_to_tree,
        "history_drift": history_drift_cases,
    }


def verify_no_leakage(*, config: ModelConfig = LOCKED_CONFIG) -> dict[str, Any]:
    """哨兵篡改自检：验证特征层、训练层、补货层与共同历史评分层均无任何未来需求泄漏。"""
    check_dependencies()

    # 1. 预测函数时间边界检验：延长或篡改未来元素不得影响截至当前长度的三步预测
    p1_demands = duel.month_demand(1, "practice", 1)
    prefix_35 = list(duel.HISTORY) + p1_demands[:7]
    for m in MODELS:
        clean_pred = predict_three_days(prefix_35, m, config=config, use_cache=False)
        # 构造未来含极端哨兵值的完整序列，再按第 8 天早晨可见切片传入
        full_tampered = prefix_35 + [99999] * 23
        sliced_pred = predict_three_days(
            full_tampered[:35], m, config=config, use_cache=False
        )
        if clean_pred != sliced_pred:
            raise AssertionError(f"{m} 在相同可见前缀上预测不一致")

    # 2. 闭环模拟器防未来泄漏检验：篡改 P01 第 11..30 天需求为 999，第 1..10 天签单箱数须完全不变
    cutoff_day = 10
    tampered_demands = list(p1_demands[:cutoff_day]) + [999] * (30 - cutoff_day)
    for m in MODELS:
        pol = make_model_policy(m, extra=DEFAULT_EXTRA, config=config)
        clean_month = duel._evaluate_month("P01", p1_demands, pol)
        tampered_month = duel._evaluate_month("P01", tampered_demands, pol)
        for d in range(cutoff_day):
            if clean_month["days"][d]["boxes"] != tampered_month["days"][d]["boxes"]:
                raise AssertionError(
                    f"{m} 在第 {d + 1} 天订单受未来需求篡改影响，存在未来信息泄漏"
                )

    # 3. 练习期与第 3 批盲测月需求序列独立性核验
    practice_tuples = {tuple(duel.month_demand(i, "practice", 1)) for i in range(1, 13)}
    blind_b3_tuples = {
        tuple(duel.month_demand(i, "blind", BLIND_BATCH)) for i in range(1, 101)
    }
    overlap = practice_tuples & blind_b3_tuples
    if overlap:
        raise AssertionError(f"练习月与 batch={BLIND_BATCH} 盲测月存在重复需求序列")

    return {
        "feature_prefix_isolated": True,
        "closed_loop_day10_sentinel_passed": True,
        "practice_12_unique": len(practice_tuples),
        "blind_b3_100_unique": len(blind_b3_tuples),
        "practice_blind_overlap": len(overlap),
    }


def verify_all(*, csv_path: str | Path | None = None) -> dict[str, Any]:
    """执行主编定向复核：依赖检查、防泄漏、duel 原函数逐日恒等对账、双轨账本与冷启动双跑一致性。"""
    env = check_dependencies()
    leak = verify_no_leakage()

    clear_model_cache()
    t0 = time.perf_counter()
    first = run_all(extra=DEFAULT_EXTRA, batch=BLIND_BATCH, phases=PHASES)
    t1 = time.perf_counter()
    stats_first = cache_stats()

    # 第二次清空缓存完全冷启动重跑，验证 448 行 mae 与 net 逐位一致
    clear_model_cache()
    t2 = time.perf_counter()
    second = run_all(extra=DEFAULT_EXTRA, batch=BLIND_BATCH, phases=PHASES)
    t3 = time.perf_counter()

    if first["table"] != second["table"]:
        raise AssertionError("两次清空缓存冷启动重跑的 448 行结果不一致，存在非确定性")

    # 与 duel.run(0, 6) 和 duel.run(3, 6) 逐月逐日严格对账
    for ph in PHASES:
        for model_key, depth in (("mean", 0), ("tree", 3)):
            duel_rows = duel.run(depth, DEFAULT_EXTRA, batch=BLIND_BATCH, phase=ph)
            adv_rows = first["by_phase"][ph][model_key]
            if len(duel_rows) != len(adv_rows):
                raise AssertionError(f"{ph} {model_key} 月数与 duel.run 不一致")
            for dr, ar in zip(duel_rows, adv_rows):
                for k in ("id", "demand", "sold", "missed", "wasted", "net", "passed"):
                    if dr[k] != ar[k]:
                        raise AssertionError(
                            f"{ph} {model_key} {dr['id']} 字段 {k} 与 duel.run 不一致"
                        )
                for dd, ad in zip(dr["days"], ar["days"]):
                    for dk in (
                        "day",
                        "boxes",
                        "demand",
                        "sold",
                        "missed",
                        "wasted",
                        "stock",
                        "transit",
                        "net",
                    ):
                        if dd[dk] != ad[dk]:
                            raise AssertionError(
                                f"{ph} {model_key} {dr['id']} 第 {dd['day']} 天 {dk} 与 duel.run 不一致"
                            )
            # tree+6 在各自经营下的历史与共同历史（固定 tree+6）应当零分化
            if model_key == "tree":
                for ar in adv_rows:
                    if ar["history_diverged_day"] is not None:
                        raise AssertionError("tree+6 自身历史不应与共同历史分化")
                    if abs(ar["mae"] - ar["own_mae"]) > 1e-12:
                        raise AssertionError("tree+6 的 mae 与 own_mae 应当严格相等")

    # 校验全部 448 行账本恒等式与月内 28 个可评日边界
    table = first["table"]
    if len(table) != 448:
        raise AssertionError(f"长表行数应为 448 行，实际为 {len(table)} 行")
    for r in table:
        if r["sold"] + r["missed"] != r["demand"]:
            raise AssertionError(f"销量加缺货不等于需求：{r}")
        if r["passed"] != bool(r["sold"] * 100 >= r["demand"] * 95):
            raise AssertionError(f"95% 达标判定不一致：{r}")
        expected_net = (
            4 * r["sold"] - 6 * r["wasted"] - 4 * (r["stock"] + r["transit"] - 24)
        )
        if r["net"] != expected_net:
            raise AssertionError(f"双轨账本净增恒等式不平：{r}")

    for ph in PHASES:
        for m in MODELS:
            for mr in first["by_phase"][ph][m]:
                eval_days = [d for d in mr["days"] if d["common_abs_err"] is not None]
                none_days = [d for d in mr["days"] if d["common_abs_err"] is None]
                if len(eval_days) != 28 or [d["day"] for d in none_days] != [29, 30]:
                    raise AssertionError(f"{mr['id']} {m} 月内后天可评日范围有误")

    csv_checked = False
    if csv_path is not None:
        p = Path(csv_path)
        if not p.is_file():
            raise AssertionError(f"待核对 CSV 文件不存在：{p}")
        with p.open("r", encoding="utf-8", newline="") as fh:
            reader = list(csv.DictReader(fh))
        if len(reader) != 448:
            raise AssertionError(f"CSV 数据行数应为 448，实际为 {len(reader)}")
        for row_csv, row_mem in zip(reader, table):
            for col in CSV_COLUMNS:
                expected_str = (
                    f"{float(row_mem[col]):.4f}"
                    if col in ("mae", "own_mae")
                    else str(row_mem[col])
                )
                if row_csv[col] != expected_str:
                    raise AssertionError(
                        f"CSV 行与内存实跑不一致：{row_csv} vs {row_mem} ({col})"
                    )
        csv_checked = True

    return {
        "env": env,
        "leakage": leak,
        "rows_verified": len(table),
        "cold_run1_seconds": round(t1 - t0, 3),
        "cold_run2_seconds": round(t3 - t2, 3),
        "cache_stats_run1": stats_first,
        "csv_verified": csv_checked,
        "summaries": first["summaries"],
    }


def _print_phase_report(
    phase: str,
    by_model: dict[str, list[dict[str, Any]]],
    *,
    extra: int,
    batch: int,
    show_all_months: bool,
    inspect_month: str | None,
    is_custom_setting: bool,
) -> None:
    summary = summarize_phase(by_model)
    n = summary["tree"]["months"]
    tot_demand = summary["tree"]["total_demand"]
    if phase == "practice":
        title = f"练习期（12 个月，P01..P12，独立于盲测批次）｜统一目标余量 extra={extra} 瓶"
    else:
        title = f"盲测期（100 个月，B001..B100，锁定批次 batch={batch}）｜统一目标余量 extra={extra} 瓶"

    print(f"【酸奶店四模型预测与补货对照】{title}")
    if is_custom_setting and phase == "blind":
        print("注意：当前使用了非默认练习设置查看盲测，仅供对照复盘，不可覆盖默认锁定成绩表。")
    print(
        "公平口径：1) 后天 MAE 统一在固定 tree+6 实售构成的共同可见历史上按时间隔离评测（仅评下单日 1..28 -> 月内目标日 3..30）；\n"
        "          2) 净增/达标/缺货/报废由各模型统一配 extra 余量后调用 duel 原账本独立经营核算。"
    )
    print("-" * 108)
    print(
        f"{'模型代号':<10} {'中文名称':<14} | {'共同历史MAE':>10} {'各自历史MAE':>10} {'历史分化月':>8} | "
        f"{'月均净增(元)':>11} {'达标月数':>9} {'总缺货(瓶)':>9} {'总报废(瓶)':>9} | {'对tree净增(胜/平/负)':>18}"
    )
    for m in MODELS:
        s = summary[m]
        w, d, l = s["vs_tree_net_wdl"]
        wdl_txt = "基准对照" if m == "tree" else f"{w}胜/{d}平/{l}负"
        print(
            f"{m:<10} {MODEL_LABELS[m]:<14} | "
            f"{s['mean_mae']:>10.4f} {s['mean_own_mae']:>10.4f} {s['diverged_months']:>5}/{n:<2} | "
            f"{s['mean_net']:>11.2f} {s['passed_months']:>5}/{n:<3} "
            f"{s['total_missed']:>9} {s['total_wasted']:>9} | {wdl_txt:>18}"
        )
    print("-" * 108)

    limit = n if (phase == "practice" or show_all_months) else 10
    caption = (
        f"逐月对照（全部 {n} 个月，总需求 {tot_demand} 瓶）："
        if limit == n
        else f"前 {limit} 个盲测月预览（加 --all-months 查看全部 100 个月）："
    )
    print(caption)
    print(
        "月份   需求 |  mean(MAE / 净增 / 达标) |  tree(MAE / 净增 / 达标) | lightgbm(MAE / 净增 / 达标) |   mlp(MAE / 净增 / 达标)"
    )
    for idx in range(limit):
        m_id = by_model["tree"][idx]["month"]
        dem = by_model["tree"][idx]["demand"]
        cells = []
        for m in MODELS:
            r = by_model[m][idx]
            ok = "是" if r["passed"] else "否"
            cells.append(f"{r['mae']:>5.2f} / {r['net']:>5d} / {ok}")
        print(
            f"{m_id:<5} {dem:>4} | {cells[0]:>24} | {cells[1]:>24} | {cells[2]:>27} | {cells[3]:>24}"
        )

    cases = find_notable_cases(by_model)
    print("-" * 108)
    print("实跑差异与单月反例摘要（不预设单一总分胜负）：")
    if cases["mae_net_inversion"]:
        c0 = cases["mae_net_inversion"][0]
        print(
            f"  1) 低误差不等于高净增反例：{c0['month']} 中 {c0['model']} 的共同历史后天 MAE "
            f"比对照低 {-c0['mae_diff']:.4f} 瓶/天（{c0['model_mae']:.4f} vs {c0['tree_mae']:.4f}），"
            f"但月净增反而少 {-c0['net_diff']} 元（{c0['model_net']} vs {c0['tree_net']} 元；"
            f"缺货 {c0['model_missed']} vs {c0['tree_missed']} 瓶，报废 {c0['model_wasted']} vs {c0['tree_wasted']} 瓶，"
            f"期末余货 {c0['model_left']} vs {c0['tree_left']} 瓶）。"
        )
    if cases["lgb_loses_to_tree"]:
        cl = cases["lgb_loses_to_tree"][0]
        print(
            f"  2) LightGBM 单月负于三层树反例：{cl['month']} 净增差 {cl['net_diff']:+d} 元"
            f"（LightGBM {cl['lgb_net']} vs 三层树 {cl['tree_net']} 元，MAE 差 {cl['mae_diff']:+.4f}）。"
        )
    if cases["mlp_loses_to_tree"]:
        cm = cases["mlp_loses_to_tree"][0]
        print(
            f"  3) MLP 单月负于三层树反例：{cm['month']} 净增差 {cm['net_diff']:+d} 元"
            f"（MLP {cm['mlp_net']} vs 三层树 {cm['tree_net']} 元，MAE 差 {cm['mae_diff']:+.4f}）。"
        )
    if cases["history_drift"]:
        ch = cases["history_drift"][0]
        print(
            f"  4) 各自补货改变可见历史实证：{ch['month']} 中 {ch['model']} 自第 {ch['diverged_day']} 天起实售与 tree+6 分化，"
            f"共同历史 MAE={ch['common_mae']:.4f}，各自历史 MAE={ch['own_mae']:.4f}（偏移 {ch['mae_drift']:+.4f}）。"
        )

    if inspect_month is not None:
        idx_map = {r["month"]: idx for idx, r in enumerate(by_model["tree"])}
        if inspect_month not in idx_map:
            hint = "P01..P12" if phase == "practice" else "B001..B100（需配合 --submit）"
            raise ValueError(f"当前阶段未找到月份 {inspect_month!r}，可选范围：{hint}")
        mi = idx_map[inspect_month]
        t_m = by_model["tree"][mi]
        print("-" * 108)
        print(
            f"【{inspect_month} 逐日 30 天四模型对账】整月真实需求 {t_m['demand']} 瓶｜"
            + "，".join(
                f"{m}: 净增={by_model[m][mi]['net']}元/缺={by_model[m][mi]['missed']}/废={by_model[m][mi]['wasted']}/MAE={by_model[m][mi]['mae']:.4f}"
                for m in MODELS
            )
        )
        print(
            "日 需求 后天日:真值 | mean(箱/售/净/共预) | tree(箱/售/净/共预) | lgb(箱/售/净/共预)  | mlp(箱/售/净/共预)"
        )
        for d_idx in range(30):
            td = t_m["days"][d_idx]
            tgt_txt = (
                f"d{td['target_day']:02d}:{td['target_demand']:>2d}"
                if td["target_day"] is not None
                else " 月外:--"
            )
            parts = []
            for m in MODELS:
                md = by_model[m][mi]["days"][d_idx]
                parts.append(
                    f"{md['boxes']:>2d}/{md['sold']:>2d}/{md['net']:>5d}/{md['common_pred_h3']:>5.2f}"
                )
            print(
                f"{td['day']:>2d} {td['demand']:>4d}   {tgt_txt} | "
                f"{parts[0]:>19} | {parts[1]:>19} | {parts[2]:>19} | {parts[3]:>19}"
            )

    print("-" * 108)
    if phase == "practice":
        print(
            f"说明：当前为 12 个练习月。参数锁定后显式加 --submit（默认 --batch {BLIND_BATCH}）开启 100 个合成月盲测。"
        )
    else:
        print(
            "边界声明：全部样本均为确定性同余发生器生成的教学合成情景，不代表真实门店客流或现实业务收益。"
        )


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="酸奶店四模型（mean/tree/lightgbm/mlp）预测与补货盲测实验（默认仅跑 12 个练习月）"
    )
    parser.add_argument(
        "--extra",
        type=duel._strict_int_arg("extra"),
        default=DEFAULT_EXTRA,
        help=f"四种方法统一的到货日目标余量（0..12 整数瓶，默认锁定 {DEFAULT_EXTRA}）",
    )
    parser.add_argument(
        "--submit",
        action="store_true",
        help=f"显式开启 100 个合成月盲测（默认锁定第 {BLIND_BATCH} 批 B001..B100）",
    )
    parser.add_argument(
        "--batch",
        type=duel._strict_int_arg("batch"),
        default=BLIND_BATCH,
        help=f"盲测批次编号（1..999，默认锁定 {BLIND_BATCH}；练习月固定不随批次变化）",
    )
    parser.add_argument(
        "--month",
        type=str,
        default=None,
        help="展开指定月份 30 天逐日四模型账本与共同历史后天预测明细（如 P04，或配合 --submit 查 B012）",
    )
    parser.add_argument(
        "--all-months",
        action="store_true",
        help="在盲测模式下打印全部 100 个月的逐月四模型对照表",
    )
    parser.add_argument(
        "--lgb-rounds",
        type=duel._strict_int_arg("lgb-rounds"),
        default=LOCKED_CONFIG.lgb_rounds,
        help=f"练习期对照用：LightGBM 提升轮数（默认锁定 {LOCKED_CONFIG.lgb_rounds}）",
    )
    parser.add_argument(
        "--mlp-hidden",
        type=duel._strict_int_arg("mlp-hidden"),
        default=LOCKED_CONFIG.mlp_hidden,
        help=f"练习期对照用：MLP 隐藏层单元数（默认锁定 {LOCKED_CONFIG.mlp_hidden}）",
    )
    parser.add_argument(
        "--allow-custom-blind",
        action="store_true",
        help="确认在非默认设置下仅做盲测复盘（默认拒绝非锁定设置直接跑 --submit，防止盲测调参）",
    )
    parser.add_argument(
        "--export-csv",
        type=str,
        default=None,
        help="导出练习 12 月 + 锁定盲测 100 月共 448 行长表 CSV（仅允许在默认锁定设置下导出）",
    )
    parser.add_argument(
        "--check-env",
        action="store_true",
        help="仅检查当前 Python 环境的依赖包版本与单线程设置",
    )
    parser.add_argument(
        "--verify",
        action="store_true",
        help="执行完整复核：防泄漏哨兵、duel 原函数逐日恒等、双轨账本与冷启动双跑确定性检验",
    )
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        env = check_dependencies()
        if args.check_env:
            print(
                f"环境自检通过：Python {env['python']} ({env['executable']})｜"
                f"numpy={env['numpy']}，lightgbm={env['lightgbm']}，sklearn={env['sklearn']}｜"
                f"单线程限制 OMP_NUM_THREADS={env['threads']}"
            )
            return 0

        duel._validate_extra(args.extra)
        duel._validate_batch(args.batch)
        if args.lgb_rounds < 1 or args.lgb_rounds > 200:
            raise ValueError("lgb-rounds 请设置在 1..200 之间")
        if args.mlp_hidden < 1 or args.mlp_hidden > 64:
            raise ValueError("mlp-hidden 请设置在 1..64 之间")

        cfg = ModelConfig(
            lgb_rounds=args.lgb_rounds,
            mlp_hidden=args.mlp_hidden,
        )
        is_custom = (
            args.extra != DEFAULT_EXTRA
            or cfg != LOCKED_CONFIG
        )

        if args.verify:
            if is_custom or args.batch != BLIND_BATCH:
                raise ValueError("--verify 仅用于复核默认锁定配置与 batch=3 正式成绩")
            report = verify_all(csv_path=args.export_csv)
            print(
                f"【四模型复核全部通过】共核验 {report['rows_verified']} 行记录｜"
                f"冷启动第1次 {report['cold_run1_seconds']}s，冷启动第2次 {report['cold_run2_seconds']}s｜"
                f"缓存条目 {report['cache_stats_run1']['entries']}（命中 {report['cache_stats_run1']['hits']}，实训 {report['cache_stats_run1']['misses']}）"
            )
            print(
                f"防泄漏与独立性：{report['leakage']}｜CSV 文件对账：{report['csv_verified']}"
            )
            return 0

        if args.export_csv is not None:
            if is_custom or args.batch != BLIND_BATCH:
                raise ValueError(
                    "导出正式 448 行 CSV 时必须保持默认锁定配置（extra=6, batch=3 及默认模型超参），防止盲测调参覆盖基准表"
                )
            t0 = time.perf_counter()
            bundle = run_all(
                extra=DEFAULT_EXTRA, batch=BLIND_BATCH, phases=PHASES, config=LOCKED_CONFIG
            )
            out_path = export_advanced_csv(args.export_csv, bundle["table"])
            elapsed = time.perf_counter() - t0
            st = cache_stats()
            print(
                f"已实跑并导出 {len(bundle['table'])} 行四模型月度表：{out_path} "
                f"（耗时 {elapsed:.2f}s，缓存条目 {st['entries']}，命中 {st['hits']}，实训 {st['misses']}）"
            )
            return 0

        phase = "blind" if args.submit else "practice"
        if phase == "practice" and args.month and args.month.startswith("B"):
            raise ValueError(
                f"查看盲测月 {args.month} 前必须显式加 --submit 开启盲测"
            )
        if phase == "blind" and is_custom and not args.allow_custom_blind:
            raise ValueError(
                "检测到非默认设置（已修改 --extra / --lgb-rounds / --mlp-hidden）。"
                "请先在不带 --submit 的 12 个练习月上观察；若确需做盲测后复盘或换新 --batch 验证，请显式加 --allow-custom-blind。"
            )

        t0 = time.perf_counter()
        bundle = run_all(
            extra=args.extra,
            batch=args.batch,
            phases=(phase,),
            config=cfg,
        )
        elapsed = time.perf_counter() - t0
        _print_phase_report(
            phase,
            bundle["by_phase"][phase],
            extra=args.extra,
            batch=args.batch,
            show_all_months=args.all_months,
            inspect_month=args.month,
            is_custom_setting=is_custom,
        )
        st = cache_stats()
        print(
            f"本次实跑耗时：{elapsed:.2f}s（单线程 CPU，缓存条目 {st['entries']}，相同历史命中 {st['hits']}，现场实训 {st['misses']}）"
        )
    except (RuntimeError, ValueError, TypeError) as exc:
        print(f"错误：{exc}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
