"""只导出三条外生路径，不含策略、种子和结算。"""
import json
import sys
from pathlib import Path

here = Path(__file__).resolve().parent
sys.path.insert(0, str(here.parents[1] / "book"))
from chain90.model import calendar, OPEN, PLAN, SHOPS, Terms

terms = Terms()
paths = {f"C{i:02}": calendar(i) for i in (7, 1, 14)}
data = dict(names=SHOPS, opening=OPEN, plan=PLAN, cash=terms.cash, paths=paths)
(here / "data.js").write_text(
    ";globalThis.TAPES ||= {};\nglobalThis.TAPES.chain="
    + json.dumps(data, ensure_ascii=False, separators=(",", ":")) + ";\n",
    encoding="utf-8")

if sys.argv[1:] == ["--check"]:
    import subprocess
    from chain90.model import run

    js = """const {cases,run}=SC.chain;
    for(const c of cases) for(const m of ['@base','@book'])
      console.log(JSON.stringify(run(c,Array(90).fill(m)).history));"""
    lines = subprocess.check_output(
        ["node", "-r", "./data.js", "-r", "./engine.js", "-e", js],
        cwd=here, text=True).splitlines()
    assert len(lines) == 6
    for k, line in enumerate(lines):
        case = list(paths)[k // 2]
        rows = json.loads(line)
        assert len(rows) == 90
        for day, row in enumerate(rows, 1):
            ref = run(paths[case], bool(k % 2), terms, day)
            for key in ("当日各店", "当日收付"):
                assert row[key] == ref[key], (case, day, key)
            total = ref["截至当晚"]
            assert row["delta"] == total["增量"]["3"]
            assert row["cash"] == total["现金"] and row["stock"] == total["在店"]
            assert row["service"] == total["销量"] / total["需求"]
            assert row["最差店"] == "".join(total["最差店"])
            for key in "采购件 资金未下箱次 调拨箱 晚到箱 最低现金 采购在途 调拨在途 退出折损".split():
                assert row[key] == total[key], (case, day, key)
        print(case, ("不调", "原策略")[k % 2], "90 日核对通过", rows[-1]["delta"])
