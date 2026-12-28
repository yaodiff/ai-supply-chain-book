# %% [markdown]
# # 02　都是两箱，为什么月底差了一笔钱？
#
# 先从 H02 签一张单。柜里有 24 瓶，每箱 6 瓶，今天订货、后天到、第四天付钱。一种办法只改第一张单，另一种每天都在到货日目标上留点余量。预测都只看已发生的实售。
#
# 合成教学案例。Python 3.11 标准库即可运行。先写下你看好的办法，再从上到下运行。

# %%
MONTH = "H02"    # 也可试 H124、H167 或骤旺后骤冷的 S01
EXTRA = 6        # 目标余量，单位为瓶。改成 0、3 或 9 后重算
FLOOR = 95       # 合同约定的当月最低需求满足率，单位为 %
assert 0 <= FLOOR <= 100

# %% [markdown]
# ## 打开账本
#
# 按最早到期的批次先售。先扣应付再决定能订多少。每天结算实售，清算时把在店、在途合计按每瓶 2 元估值，同时扣掉还没付的货款。

# %%
"""槐荫小铺的合成教学样例。货量以瓶计，金额以分计，订单按箱。"""

HISTORY = (8, 9, 7, 9, 11, 16, 15, 8, 8, 9, 10, 12, 15, 14,
           7, 9, 8, 10, 11, 17, 16, 8, 10, 8, 9, 12, 16, 15)
_DEMO = (9, 8, 10, 7, 12, 17, 15, 8, 9, 9, 10, 13, 19, 15, 8,
         10, 7, 11, 13, 18, 17, 8, 8, 9, 10, 12, 16, 15, 9, 8)


def scenario(demand=None):
    """生成独立的教学场景。只有模拟器能读取完整需求。"""
    return dict(history=list(HISTORY), demand=list(_DEMO if demand is None else demand),
                cash_cents=100_000, stock=24, box=6, cost_cents=600,
                price_cents=1_000, salvage_cents=200, lead_days=2, pay_days=3,
                life_days=5)

"""单店日账。金额为整数分，库存按瓶，订单按箱。"""
from collections import deque


def simulate(scenario, policy, *, valuation="liquidation"):
    """回放固定交期、固定账期的场景。策略只收到独立的营业前快照。"""
    if valuation not in ("liquidation", "cost"):
        raise ValueError("未知估值方式")
    terms = {key: scenario[key] for key in (
        "box", "cost_cents", "price_cents", "salvage_cents",
        "lead_days", "pay_days", "life_days")}
    history = list(scenario["history"])
    demands = tuple(scenario["demand"])
    cash, opening = scenario["cash_cents"], scenario["stock"]
    if any(type(v) is not int or v < 0 for v in (
            *terms.values(), *history, *demands, cash, opening)):
        raise ValueError("数量、天数及金额必须是非负整数")
    box, cost = terms["box"], terms["cost_cents"]
    lead, pay, life = terms["lead_days"], terms["pay_days"], terms["life_days"]
    if min(box, cost, lead, pay, life) < 1:
        raise ValueError("箱规、进价、交期、账期、效期必须为正")
    unit = cost if valuation == "cost" else terms["salvage_cents"]
    initial = cash + opening * unit
    lowest = cash
    # 固定交期和效期保证到货与到期顺序一致，批次记录最后可售日。
    shelf = deque([(life, opening)] if opening else [])
    inbound, bills = {}, {}
    daily, violations = [], []
    payable = transit = 0

    def discard(before):
        count = 0
        while shelf and shelf[0][0] < before:
            count += shelf.popleft()[1]
        return count

    for day, demand in enumerate(demands, 1):
        paid = bills.pop(day, 0)
        payable -= paid
        cash -= paid
        lowest = min(lowest, cash)
        arrived = inbound.pop(day, 0)
        transit -= arrived
        if arrived:
            shelf.append((day + life - 1, arrived))
        expired = discard(day)
        stock = sum(q for _, q in shelf)
        limit = (cash - payable) // (box * cost)
        boxes = 0
        if not violations:
            obs = dict(terms, day=day, history=history.copy(), stock=stock,
                       batches=[[end - day + 1, q] for end, q in shelf],
                       pipeline=[[date - day, q] for date, q in inbound.items()],
                       cash_cents=cash, payable_cents=payable, max_boxes=limit)
            try:
                requested = policy(obs)
            except Exception as exc:
                violations.append(dict(day=day, reason=type(exc).__name__))
            else:
                if type(requested) is not int or not 0 <= requested <= limit:
                    violations.append(dict(day=day, reason="箱数非法或超预算",
                                           max_boxes=limit))
                else:
                    boxes = requested
        ordered = boxes * box
        purchase = ordered * cost
        if ordered:
            inbound[day + lead] = ordered
            bills[day + pay] = purchase
            transit += ordered
            payable += purchase

        sold = min(stock, demand)
        remaining = sold
        while remaining:
            end, qty = shelf.popleft()
            take = min(qty, remaining)
            remaining -= take
            if qty > take:
                shelf.appendleft((end, qty - take))
        revenue = sold * terms["price_cents"]
        cash += revenue
        history.append(sold)
        closing_loss = discard(day + 1) if day == len(demands) else 0
        daily.append(dict(day=day, boxes=boxes, arrived=arrived, demand=demand,
                          sold=sold, wasted=expired + closing_loss,
                          closing_wasted=closing_loss, end_stock=stock - sold - closing_loss,
                          in_transit=transit, paid_cents=paid, purchase_cents=purchase,
                          revenue_cents=revenue, cash_cents=cash, payable_cents=payable,
                          max_boxes=limit))
    ending = sum(q for _, q in shelf)
    final = cash + (ending + transit) * unit - payable
    sold = sum(row["sold"] for row in daily)
    demand = sum(demands)
    return dict(valuation=valuation, initial_equity_cents=initial,
                final_equity_cents=final, delta_cents=final - initial,
                min_cash_cents=lowest, cash_cents=cash, payable_cents=payable,
                end_stock=ending, in_transit=transit, sold=sold, demand=demand,
                wasted=sum(row["wasted"] for row in daily),
                service=sold / demand if demand else None,
                arrivals_due=[[d, q] for d, q in inbound.items()],
                payments_due_cents=[[d, v] for d, v in bills.items()],
                violations=violations, daily=daily)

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

# %% [markdown]
# ## 改一行补货方法
#
# 看下面的 target。先把到货日预测量加上你想留的瓶数，再减去到货时仍能出售的余货。余量是库存目标的一部分，每天实际下单还要看柜里和路上的货。

# %%
from random import Random
from fractions import Fraction
from statistics import mean
examples = {'H02': [12, 8, 14, 16, 12, 19, 13, 14, 8, 13, 13, 18, 19, 14, 14, 15, 12, 13, 15, 18, 14, 12, 12, 11, 13, 15, 14, 14, 10, 11], 'S01': [10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 28, 28, 28, 28, 28, 28, 28, 28, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2], 'S02': [10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 0, 0, 0, 0, 0, 0, 0, 18, 18, 18, 18, 18, 18, 18, 18, 18, 18, 18]}

def visitors(code):
    if code in examples:
        return examples[code]
    if code not in [f"H{i}" for i in range(101,201)]:
        raise ValueError("请使用 H02、S01、S02 或 H101 至 H200")
    rng = Random(140000 + int(code[1:]))
    shift = rng.randint(-2,2)
    return [(8,9,8,10,12,16,15)[d%7]+shift+rng.randint(-4,4) for d in range(30)]

def trial(code, model, extra, override=None):
    if type(extra) is not int or extra < 0:
        raise ValueError("目标余量请填非负整数瓶")
    if model not in ("tree","mean7"):
        raise ValueError("预测请选择 tree 或 mean7")
    def order(obs):
        if override is not None and obs["day"] == 1:
            return override
        slip = explain(obs,model)
        # 先加余量，再扣掉可售余货。库存充足时依然可以订零箱。
        target = slip["forecasts"][-1] + extra
        gap = round(max(0,target-slip["available"]),9)
        return min(slip["cap"],ceil(gap / obs["box"]))
    r = simulate(scenario(visitors(code)),order)
    if r["violations"]:
        raise ValueError(r["violations"])
    rem = r["end_stock"] + r["in_transit"]
    net = r["sold"]*4 - r["wasted"]*6 - 4*(rem-24)
    assert r["delta_cents"] == net*100
    return dict(net=net,sold=r["sold"],demand=r["demand"],left=rem,
                end_stock=r["end_stock"],in_transit=r["in_transit"],
                first=r["daily"][0]["boxes"],wasted=r["wasted"],daily=r["daily"])

def missing(r, floor):
    return max(0,ceil(r["demand"]*Fraction(str(floor))/100)-r["sold"])

# %%
original = trial(MONTH,"tree",0)
once = trial(MONTH,"tree",0,override=2)
always = trial(MONTH,"tree",EXTRA)
for label,r in [("原树",original),("仅首单两箱",once),("每天调整目标",always)]:
    print(label, "首单",r["first"],"箱，实售",r["sold"],"/",r["demand"],
          "报废",r["wasted"],"瓶，期末余货",r["left"],"瓶",
          f"（在店 {r['end_stock']} 瓶，在途 {r['in_transit']} 瓶），净增 {r['net']} 元")
for label,r in [("仅首单两箱",once),("每天调整目标",always)]:
    print(label, "相对原树的净增差", f"{r['net']-original['net']:+d} 元")
print("每天调整目标减去只改首单", f"{always['net']-once['net']:+d} 元")
for a,b in zip(once["daily"],always["daily"]):
    if a["boxes"] != b["boxes"]:
        print(f"第 {a['day']} 天首次订量不同。只改首单的店订 {a['boxes']} 箱，每天调整目标的店订 {b['boxes']} 箱。")
        break
else:
    print("这次两套做法每天的订量相同。")

# %% [markdown]
# ## 合计过线，每个月都能签约吗？
#
# 固定同一批 100 个合成月，对照七日实售均值与三层树。合计时把实售相加除以总需求。合同逐月考核时，逐月向上取整所需瓶数，先别把百分比四舍五入。

# %%
months = [f"H{i}" for i in range(101,201)]
for model in ("mean7","tree"):
    for extra in sorted({0,EXTRA}):
        group = [trial(code,model,extra) for code in months]
        need = sum(r["demand"] for r in group)
        service = sum(r["sold"] for r in group)/need
        fails = [(code,missing(r,FLOOR)) for code,r in zip(months,group) if missing(r,FLOOR)]
        print("均值" if model=="mean7" else "树", "留",extra,"瓶，合计",f"{service:.2%}",
              "过线",len(group)-len(fails),"个月，月均净增",mean(r["net"] for r in group),"元")
        if fails:
            print("未过线月份与所差瓶数（最多列五个）",fails[:5])

# %% [markdown]
# ## 反例　需求突然降到每天两瓶
#
# 改用 S01。为什么卖出更多也可能少赚？把差额拆成新增毛利、报废损失、剩货折价。

# %%
a,b = [trial("S01","mean7",x) for x in [0,EXTRA]]
diffs=[4*(b["sold"]-a["sold"]),-6*(b["wasted"]-a["wasted"]),-4*(b["left"]-a["left"])]
print("实售变化",b["sold"]-a["sold"],"瓶，报废变化",b["wasted"]-a["wasted"],"瓶")
print("新增毛利、报废影响、折价影响",diffs,"净增差",sum(diffs),"元")
assert sum(diffs)==b["net"]-a["net"]
