"""从 book 运行 python3 -m match 14，可附编号重放。"""
import argparse
import json
from pathlib import Path

from common import scenario
from ledger.engine import simulate
from orders.policies import make_policy

from .freeze import generate
from .score import GROUPS, paired, summarize

COLUMNS = ("day", "boxes", "demand", "sold", "wasted", "end_stock",
           "in_transit", "cash_cents", "payable_cents")


def run(demand, group, valuation, *, first_from_a=False):
    start = scenario(demand)
    policy = make_policy(*GROUPS[group])
    if first_from_a:
        rule = make_policy(*GROUPS["A"])
        original = policy

        def policy(obs):
            return rule(obs) if obs["day"] == 1 else original(obs)

    result = simulate(start, policy, valuation=valuation)
    daily = result["daily"]
    unit = start["cost_cents" if valuation == "cost" else "salvage_cents"]
    last = daily[-1]
    remaining = last["end_stock"] + last["in_transit"]
    ordered = sum(d["boxes"] for d in daily) * start["box"]
    if not all((
        [d["demand"] for d in daily] == demand,
        result["sold"] == sum(d["sold"] for d in daily),
        result["wasted"] == sum(d["wasted"] for d in daily),
        result["demand"] == sum(demand),
        start["stock"] + ordered == result["sold"] + result["wasted"] + remaining,
        last["cash_cents"] - last["payable_cents"] ==
        start["cash_cents"] + result["sold"] * start["price_cents"] - ordered * start["cost_cents"],
        result["initial_equity_cents"] == start["cash_cents"] + unit * start["stock"],
        result["final_equity_cents"] == last["cash_cents"] - last["payable_cents"] + unit * remaining,
        result["delta_cents"] == result["final_equity_cents"] - result["initial_equity_cents"],
        result["min_cash_cents"] >= 0,
    )):
        raise ValueError("数量或金额不平")
    result["shortage_days"] = sum(d["sold"] < d["demand"] for d in daily)
    return result


def four(demand, valuation, compact=False):
    rows = {}
    for g in GROUPS:
        try:
            row = run(demand, g, valuation)
            if compact:
                row["daily"] = [[day[k] for k in COLUMNS] for day in row["daily"]]
            rows[g] = row
        except Exception as exc:
            rows[g] = {"missing": f"{type(exc).__name__}: {exc}"}
    return rows


def evaluate(cases):
    opening = scenario()
    del opening["demand"]
    report = dict(opening=opening, daily_columns=COLUMNS, fee_cents=0,
                  examples={}, tests={})
    for name in ("DEV", "S01", "S02"):
        report["examples"][name] = four(cases[name], "liquidation", True)
    for days in (30, 24):
        for valuation in ("liquidation", "cost"):
            runs = {k: four(path[:days], valuation, True)
                    for k, path in cases.items() if k.startswith("H")}
            block = {"runs": runs}
            report["tests"][f"{days}_{valuation}"] = block
            if any("missing" in r for case in runs.values() for r in case.values()):
                block["incomplete"] = True
            else:
                block.update(summarize(runs))
    return report


def main():
    cases = json.loads(Path(__file__).with_name("demand.json").read_text(encoding="utf8"))
    if cases != generate():
        raise ValueError("冻结需求与生成规则不符")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("chapter", choices=["14"])
    parser.add_argument("case", nargs="?", choices=cases)
    parser.add_argument("--days", type=int, choices=[24, 30], default=30)
    parser.add_argument("--valuation", choices=["cost", "liquidation"], default="liquidation")
    parser.add_argument("--first-from-a", action="store_true", help="另列首日按 A 下单的 B")
    args = parser.parse_args()
    if args.first_from_a and not args.case:
        parser.error("请给出编号")
    if args.case:
        rows = four(cases[args.case][:args.days], args.valuation)
        out = dict(case=args.case, runs=rows)
        if args.first_from_a:
            out["B_with_A_first_order"] = run(cases[args.case][:args.days], "B",
                                              args.valuation, first_from_a=True)
        if not any("missing" in r for r in rows.values()):
            out["paired_cents"] = paired(rows)
    else:
        if args.days != 30 or args.valuation != "liquidation":
            parser.error("指定重放条件时请给出编号")
        out = evaluate(cases)
    print(json.dumps(out, ensure_ascii=False, allow_nan=False))


if __name__ == "__main__":
    main()
