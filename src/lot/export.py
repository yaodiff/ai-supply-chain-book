"""仅导出合成市场。加 --check 时把书内两条规则的逐日原账送至标准输出。"""
import json
import sys
from pathlib import Path

here = Path(__file__).resolve().parent
sys.path.insert(0, str(here.parents[1] / "book"))
from lot180.__main__ import market, run

paths = {f"L{i:02}": market(i, 15) for i in (5, 18, 21)}
if sys.argv[1:] == ["--check"]:
    print(json.dumps({key: [run(path, r) for r in ("慢", "快")]
                      for key, path in paths.items()}, ensure_ascii=False))
elif not sys.argv[1:]:
    data = {key: [[car.cost, car.repair, bids] if car else None
                  for car, bids in path] for key, path in paths.items()}
    (here / "data.js").write_text(
        "globalThis.TAPES ||= {};\nglobalThis.TAPES.lot=" +
        json.dumps(data, separators=(",", ":")) + ";\n", encoding="utf-8")
else:
    raise SystemExit("用法为 python3 -B export.py [--check]")
