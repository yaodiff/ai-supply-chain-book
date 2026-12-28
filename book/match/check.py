"""第 14 章定向复核，标准输入为本次成绩。"""
import csv
import json
import sys
from pathlib import Path

from common import scenario
from ledger.engine import simulate

from .freeze import generate
from .score import GROUPS, distribution, summarize

ROOT = Path(__file__).parent


def check_failures():
    # 首日订一箱，次日超预算。后续仍须收货和付款。
    failed = simulate(scenario([0] * 4), lambda o: 1 if o["day"] == 1 else o["max_boxes"] + 1)
    assert failed["violations"][0]["day"] == 2
    assert [d["boxes"] for d in failed["daily"]] == [1, 0, 0, 0]
    assert failed["daily"][2]["end_stock"] == 30 and failed["daily"][3]["cash_cents"] == 96400
    assert failed["service"] is None
    good = simulate(scenario([1] * 4), lambda o: 0)
    rows = {i: {g: dict(good if i else failed, shortage_days=0) for g in GROUPS}
            for i in range(4)}
    group = summarize(rows)["groups"]["A"]
    assert group["violation_rate"] == 0.25 and group["no_demand"] == 1
    assert group["delta_cents"]["mean"] == (failed["delta_cents"] + 3*good["delta_cents"])/4
    assert group["floors"]["95"]["eligible"] == [1, 2, 3]
    assert distribution([10000]*11 + [-100000]*9) == dict(
        mean=-39500, median=10000, worst_quarter=-100000, minimum=-100000)


def check_forms(rows):
    def read(kind):
        with (ROOT / "forms" / f"14-{kind}.csv").open(encoding="utf-8-sig", newline="") as f:
            return list(csv.reader(f))
    blank, filled = read("blank"), read("example")
    assert blank[0] == filled[0] and len(blank) == len(filled) == 5
    assert all(len(line) == 26 for line in blank + filled)
    for line, g in zip(filled[1:], GROUPS):
        row = rows[g]
        n = row["daily"][0][1]
        assert line == list(map(str, [
            "H02", 30, 2, g, 1, n, 36*n, 3 if n else "", 4 if n else "",
            row["demand"], row["sold"], row["shortage_days"], row["wasted"],
            row["min_cash_cents"]//100, row["cash_cents"]//100, row["end_stock"],
            row["in_transit"], row["payable_cents"]//100, row["initial_equity_cents"]//100,
            row["final_equity_cents"]//100, row["delta_cents"]//100,
            (row["delta_cents"] - rows["A"]["delta_cents"])//100,
            f"{row['service']:.2%}", len(row["violations"]), "95%", "未达标，保留"]))
        assert 100*row["sold"] < 95*row["demand"]


def main():
    if not __debug__:
        raise RuntimeError("请启用 Python 断言")
    report = json.load(sys.stdin)
    assert report == json.loads((ROOT / "expected/14.json").read_text(encoding="utf8"))
    paths = generate()
    tests = report["tests"]
    assert len({tuple(v) for v in paths.values()}) == 23
    names = {f"H{i:02d}" for i in range(1, 21)}
    for days in (30, 24):
        base = tests[f"{days}_liquidation"]
        cost = tests[f"{days}_cost"]
        assert set(base["runs"]) == set(cost["runs"]) == names
        for key in names:
            for g in GROUPS:
                a, b = base["runs"][key][g], cost["runs"][key][g]
                assert a["daily"] == b["daily"]
                assert [d[2] for d in a["daily"]] == paths[key][:days]
                assert [d[:4] for d in a["daily"]] == [
                    d[:4] for d in tests["30_liquidation"]["runs"][key][g]["daily"][:days]]
                assert b["delta_cents"] == 400*a["sold"] - 600*a["wasted"]
                assert b["delta_cents"] - a["delta_cents"] == 400*(a["end_stock"]+a["in_transit"]-24)
        for g in GROUPS:
            for floor in (90, 95, 98):
                passing = sorted(k for k, rows in base["runs"].items()
                                 if not rows[g]["violations"] and rows[g]["service"] >= floor/100)
                for block in (base, cost):
                    assert passing == block["groups"][g]["floors"][str(floor)]["eligible"]
    check_forms(tests["30_liquidation"]["runs"]["H02"])
    check_failures()
    print("预期一致，核对 20 × 4 × 2 × 2 份账、三条服务线、四行单据、尾部统计与违规履约通过")


if __name__ == "__main__":
    main()
