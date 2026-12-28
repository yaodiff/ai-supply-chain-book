"""合成需求按周排列。决策只能接收已揭晓的历史。"""
from datetime import date, timedelta
from fractions import Fraction
from math import ceil

START = date(2026, 3, 2)
WEEKS = (
    (8, 12, 10, 11, 14, 20, 18),
    (10, 9, 12, 14, 15, 22, 20),
    (12, 11, 9, 13, 18, 25, 17),
    (16, 10, 14, 15, 20, 24, 24),
    (19, 13, 15, 12, 16, 26, 21),
    (15, 10, 13, 10, 18, 26, 20),
    (10, 14, 11, 16, 15, 22, 29),
)
PRICE, COST, SALVAGE = 10, 4, 1


def fit(history):
    # 连续日历中距目标日期 35、28、21、14、7 天的观测。
    if len(history) < 35:
        raise ValueError("至少需要五周连续历史")
    sample = list(history[-35::7])
    return {"sample": sample, "mean": (sum(sample) + 2) // 5,
            "ordered": sorted(sample)}


def decide(model, fee):
    under = PRICE - COST
    over = COST + fee - SALVAGE
    q = Fraction(under, under + over)
    rank = ceil(len(model["ordered"]) * q)
    return q, rank, model["ordered"][rank - 1]


def close(quantity, demand, fee):
    sold = min(quantity, demand)
    left, short = quantity - sold, demand - sold
    net = PRICE * sold + (SALVAGE - fee) * left - COST * quantity
    loss = (PRICE - COST) * short + (COST + fee - SALVAGE) * left
    assert net + loss == (PRICE - COST) * demand
    return dict(baked=quantity, sold=sold, left=left, short=short,
                revenue=PRICE * sold, materials=COST * quantity,
                recovery=SALVAGE * left, disposal=fee * left, net=net, loss=loss)


def experiment(weeks=WEEKS):
    calendar = [value for week in weeks for value in week]
    history = calendar[:35]
    days = []
    totals = {}
    errors = {"mean": 0, "median": 0}
    for i in range(35, len(calendar)):
        model = fit(tuple(history))
        predictions = {"mean": model["mean"], "median": model["ordered"][2]}
        plans = {}
        for fee in (0, 5):
            q, rank, quantity = decide(model, fee)
            plans[str(fee)] = dict(q=str(q), rank=rank, mean=model["mean"],
                                   quantile=quantity)
        demand = calendar[i]
        history.append(demand)
        outcomes = {}
        for name, prediction in predictions.items():
            errors[name] += abs(prediction - demand)
        for key, plan in plans.items():
            outcomes[key] = {}
            for name in ("mean", "quantile"):
                result = close(plan[name], demand, int(key))
                outcomes[key][name] = result
                total = totals.setdefault(key, {}).setdefault(name, {})
                for field, value in result.items():
                    total[field] = total.get(field, 0) + value
        days.append(dict(date=str(START + timedelta(days=i)),
                         sample=model["sample"], predictions=predictions,
                         plans=plans, demand=demand, outcomes=outcomes))
    return dict(synthetic=True, start=str(START), price=PRICE, cost=COST,
                salvage=SALVAGE, warmup=weeks[:5], days=days,
                demand=sum(calendar[35:]), absolute_error=errors,
                mae={k: round(v / len(days), 4) for k, v in errors.items()},
                totals=totals)
