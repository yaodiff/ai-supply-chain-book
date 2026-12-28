"""从书的根目录运行 python3 -m orders 03。"""
import json
import sys
from common import HISTORY, scenario
from ledger.engine import simulate
from .policies import explain, make_policy


def replay(forecast, *, lead=None, first=None, demand=None):
    shop = scenario(demand)
    assert tuple(shop["history"]) == tuple(HISTORY)
    if lead is not None:
        shop["lead_days"] = lead
    policy = make_policy(forecast, "rule")
    estimates = []

    def order(obs):
        info = explain(obs, forecast)
        estimates.append(info)
        return first if first is not None and obs["day"] == 1 else policy(obs)

    result = simulate(shop, order, valuation="liquidation")
    rows = result["daily"]
    assert not result["violations"] and len(rows) == len(estimates)
    # 订单全部锁定后才取到货日的真实需求评分。
    lag = shop["lead_days"]
    errors = [abs(info["forecasts"][-1] - row["demand"])
              for info, row in zip(estimates, rows[lag:])]
    boxes = sum(row["boxes"] for row in rows)
    last = rows[-1]
    left = last["end_stock"] + last["in_transit"]
    assert shop["stock"] + boxes * shop["box"] == result["sold"] + result["wasted"] + left
    gross = result["sold"] * (shop["price_cents"] - shop["cost_cents"])
    loss = result["wasted"] * shop["cost_cents"]
    assert result["delta_cents"] == gross - loss + (
        shop["stock"] - left) * (shop["cost_cents"] - shop["salvage_cents"])
    assert last["cash_cents"] - last["payable_cents"] == (
        shop["cash_cents"] + result["sold"] * shop["price_cents"]
        - boxes * shop["box"] * shop["cost_cents"])
    return dict(first_plan=estimates[0], boxes=boxes, demand=result["demand"],
                sold=result["sold"], missed=result["demand"] - result["sold"],
                wasted=result["wasted"], waste_cents=loss, gross_cents=gross,
                end_stock=last["end_stock"], in_transit=last["in_transit"],
                cash_cents=last["cash_cents"], payable_cents=last["payable_cents"],
                min_cash_cents=result["min_cash_cents"], delta_cents=result["delta_cents"],
                service=result["service"], arrival_mae=round(sum(errors) / len(errors), 4),
                scored_days=len(errors), violations=result["violations"],
                daily_boxes=[row["boxes"] for row in rows],
                daily_missed=[row["demand"] - row["sold"] for row in rows],
                daily_wasted=[row["wasted"] for row in rows])


def chapter():
    return dict(rule={f: replay(f) for f in ("yesterday", "mean7", "tree")},
                faster=replay("mean7", lead=1),
                first_box_only=replay("mean7", first=1),
                no_customers=replay("mean7", demand=[0] * 8))


if __name__ == "__main__":
    if sys.argv[1:] != ["03"]:
        raise SystemExit("python3 -m orders 03")
    print(json.dumps(chapter(), ensure_ascii=False, indent=2))
