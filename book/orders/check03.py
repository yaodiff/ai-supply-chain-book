"""第 03 章定向核对。运行 python3 -B -m orders.check03。"""
import csv
import json
import re
from pathlib import Path
from math import ceil
from itertools import product

from common import scenario
from ledger.engine import simulate
from .policies import make_policy, explain
from .__main__ import chapter


def check_month(policy):
    """逐日把订单与到货、实付及月底未结事项配对。"""
    shop = scenario()
    snapshots = []

    def record(obs):
        snapshots.append(obs)
        return policy(obs)

    ledger = simulate(shop, record)
    rows = ledger["daily"]
    assert not ledger["violations"] and len(rows) == len(snapshots) == 30
    arrivals, payments = {}, {}
    history = list(shop["history"])
    cash, payable = shop["cash_cents"], 0
    for day, (obs, row) in enumerate(zip(snapshots, rows), 1):
        assert day == obs["day"] == row["day"]
        assert obs["history"] == history
        history.append(row["sold"])
        assert row["arrived"] == arrivals.pop(day, 0)
        paid = payments.pop(day, 0)
        assert row["paid_cents"] == paid
        cash -= paid
        payable -= paid
        assert (cash, payable) == (obs["cash_cents"], obs["payable_cents"])
        boxes = row["boxes"]
        assert type(boxes) is int and 0 <= boxes <= obs["max_boxes"]
        units = boxes * shop["box"]
        amount = units * shop["cost_cents"]
        assert row["purchase_cents"] == amount <= cash - payable
        if boxes:
            arrivals[day + shop["lead_days"]] = units
            payments[day + shop["pay_days"]] = amount
        cash += row["sold"] * shop["price_cents"]
        payable += amount
        assert (cash, payable) == (row["cash_cents"], row["payable_cents"])
        assert sum(arrivals.values()) == row["in_transit"]
        assert sum(payments.values()) == payable
    assert dict(ledger["arrivals_due"]) == arrivals
    assert dict(ledger["payments_due_cents"]) == payments


def check():
    root = Path(__file__).parent
    result = chapter()
    assert result == json.loads((root / "expected/03.json").read_text(encoding="utf-8"))
    for link in re.findall(r'\]\(([^)]+)\)', (root / "03.md").read_text(encoding="utf-8")):
        assert (root / link).is_file(), link

    def read(name):
        with (root / f"forms/03-{name}.csv").open(encoding="utf-8-sig", newline="") as f:
            return list(csv.reader(f))

    blank, sample = read("blank"), read("example")
    assert blank[0] == sample[0] and not any(blank[1]) and len(sample) == 5
    for row in blank + sample:
        assert len(row) == 31 and all(not v.startswith(("=", "+", "-", "@")) for v in row)
    for row, run in zip(sample[1:], [*result["rule"].values(), result["faster"]]):
        plan = run["first_plan"]
        lead = int(row[16])
        forecasts = list(map(float, row[19].split("|")))
        if len(forecasts) == 1:
            forecasts *= lead + 1
        assert all(abs(a-b) < 1e-6 for a, b in zip(forecasts, plan["forecasts"], strict=True))
        left = max(0, int(row[5]) - sum(forecasts[:-1]))
        gap = max(0, forecasts[-1] - left)
        assert abs(float(row[21])-left) < 1e-5 and abs(float(row[22])-gap) < 1e-5
        funds = int(row[14]) - int(row[15])
        box, price = int(row[9]), int(row[11])
        cap = funds // (box * price)
        count = min(cap, ceil(gap / box))
        assert count == run["daily_boxes"][0]
        assert list(map(int, row[23:27])) == [cap, count, count*box, count*box*price]
        assert int(row[30]) == funds - count*box*price
        arrival = int(row[2]) + lead
        assert int(row[20]) == arrival
        assert row[27:30] == ([str(arrival), str(arrival + int(row[18]) - 1),
                               str(int(row[2]) + int(row[17]))] if count else ["无"]*3)

    obs = dict(day=4, history=[8, 9, 8, 10, 11, 16, 15]*4, stock=24,
               batches=[[1, 24]], pipeline=[[2, 6], [3, 90]], cash_cents=9500,
               payable_cents=2000, max_boxes=2, box=6, cost_cents=600,
               price_cents=1000, salvage_cents=200, lead_days=2, pay_days=3, life_days=5)
    counts = []
    for f, d in product(("yesterday", "mean7", "tree"), ("rule", "opt")):
        policy = make_policy(f, d)
        plan = explain(obs, f, d)
        boxes = policy(obs)
        assert type(boxes) is int and 0 <= boxes <= 2 and boxes*3600 <= 7500
        assert plan["arrival"] == 6 and plan["payment"] == 7 and plan["available"] == 6
        assert policy(dict(obs, cash_cents=5500)) == 0
        assert policy(dict(obs, max_boxes=0)) == 0
        counts.append(boxes)
        check_month(policy)

        def prefix(tail):
            result = simulate(scenario([9, 7, 11, 10, 8] + tail), policy)
            assert not result["violations"]
            return [r["boxes"] for r in result["daily"][:6]]

        assert prefix([0]*3) == prefix([99]*7)
    assert counts == [2, 1, 1, 1, 1, 0]
    print("03 预期结果、链接、31 列单据与 4 行算式一致。六组 180 个营业日的历史、预算、到货和付款对平。六组前 6 单不受后段改变影响。箱数", counts)


if __name__ == "__main__":
    check()
