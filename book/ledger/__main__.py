"""从书根目录运行 python3 -m ledger 04。"""
import json
import sys

from common import scenario
from .engine import simulate


def plan(obs):
    day = obs["day"]
    if day == 1:
        return 10
    return 2 if 6 <= day <= 29 else 0


def shifted(obs):
    if obs["day"] in (29, 30):
        return 0 if obs["day"] == 29 else 2
    return plan(obs)


def replay(scene, policy):
    main = simulate(scene, policy)
    cost = simulate(scene, policy, valuation="cost")
    daily = main.pop("daily")
    if daily != cost.pop("daily"):
        raise ValueError("两种估值的交易不一致")
    equity = ("initial_equity_cents", "final_equity_cents", "delta_cents")
    return {**main, "cost": {k: cost[k] for k in equity}}, daily


def statement():
    scene = scenario()
    base, daily = replay(scene, plan)
    moved, _ = replay(scene, shifted)
    early, _ = replay(scenario(scene["demand"][:-1]), plan)
    return dict(base=base, daily=daily, last_order_day30=moved, close_day29=early)


if __name__ == "__main__":
    if sys.argv[1:] != ["04"]:
        sys.exit("用法：python3 -m ledger 04")
    print(json.dumps(statement(), ensure_ascii=False, indent=2, allow_nan=False))
