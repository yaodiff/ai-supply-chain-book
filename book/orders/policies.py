"""只读取下单前的快照。数量为瓶，金额为分。"""
from math import ceil


def _features(history, i, horizon):
    # i 为目标日下标，最近可见销量在 i-horizon。
    return (i % 7, history[i - horizon], history[i - max(7, horizon)])


def _tree(history, horizon):
    """沿查询点所在分支拟合深度至多 3 的最小二乘回归树。"""
    n = len(history)
    rows = [(_features(history, i, horizon), history[i])
            for i in range(max(7, horizon), n)]
    if len(rows) < 6:
        return sum(history[-7:]) / max(1, len(history[-7:]))
    query = _features(history, n + horizon - 1, horizon)
    for _ in range(3):
        total = sum(y for _, y in rows)
        size = len(rows)
        best, split = 0, None
        for j in range(len(query)):
            ordered = sorted((x[j], y) for x, y in rows)
            left = 0
            for k, (v, y) in enumerate(ordered, 1):
                left += y
                if k < 3 or size - k < 3 or ordered[k][0] == v:
                    continue
                # 两组分开后减少的平方误差（省去公共因子 size）。
                gain = (size * left - k * total) ** 2 / (k * (size - k))
                if gain > best:
                    best, split = gain, (j, v)
        if split is None:
            break
        j, v = split
        rows = [(x, y) for x, y in rows if (x[j] <= v) == (query[j] <= v)]
    return sum(y for _, y in rows) / len(rows)


def _available(obs, forecasts):
    """按预计销量先消耗旧货，返回到货日开卖前仍可用的旧货。"""
    lots = [(0, life, qty) for life, qty in obs["batches"]]
    lots.extend((eta, eta + obs["life_days"], qty) for eta, qty in obs["pipeline"])
    lots.sort(key=lambda lot: lot[1])
    for day, need in enumerate(forecasts[:-1]):
        for i, (eta, expiry, qty) in enumerate(lots):
            if eta <= day < expiry:
                used = min(qty, need)
                need -= used
                lots[i] = eta, expiry, qty - used
    return sum(qty for eta, expiry, qty in lots if eta <= obs["lead_days"] < expiry)


def explain(obs, forecast="mean7", decision="rule"):
    if forecast not in ("yesterday", "mean7", "tree") or decision not in ("rule", "opt"):
        raise ValueError("未知预测或订货方法")
    h = obs["history"]
    lead, box, cost = obs["lead_days"], obs["box"], obs["cost_cents"]
    mean = sum(h[-7:]) / max(1, len(h[-7:]))
    path = [_tree(h, t) if forecast == "tree" else
            mean if forecast == "mean7" else h[-1] if h else 0
            for t in range(1, lead + 2)]
    available = _available(obs, path)
    gap = round(max(0, path[-1] - available), 9)
    budget = obs["cash_cents"] - obs["payable_cents"]
    cap = max(0, min(obs["max_boxes"], budget // (box * cost)))
    limit = min(cap, ceil(gap / box))
    if decision == "rule":
        boxes = limit
    else:
        # 只评价到货当天，未售的新货按保守回收价记机会价值。
        def score(b):
            units = b * box
            sold = min(units, gap)
            return round(sold * obs["price_cents"] +
                         (units - sold) * obs["salvage_cents"] - units * cost, 6)
        boxes = max(range(limit + 1), key=score)
    return dict(forecasts=path, available=available, gap=gap, cap=cap,
                boxes=boxes, arrival=obs["day"] + lead, payment=obs["day"] + obs["pay_days"],
                order_cents=boxes * box * cost)


def make_policy(forecast="mean7", decision="rule"):
    """每次从当前可见销量重估，不跨局保留信息。"""
    if forecast not in ("yesterday", "mean7", "tree") or decision not in ("rule", "opt"):
        raise ValueError("未知预测或订货方法")
    return lambda obs: explain(obs, forecast, decision)["boxes"]
