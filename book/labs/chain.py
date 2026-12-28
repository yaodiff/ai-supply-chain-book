# %% [markdown]
# # 01　这趟车还该派吗？
#
# 十家店共用一辆车，一趟最多调一箱 8 件。模型根据此前需求和晚到记录选路线。你要给下个月签一条规则。请先写下你的判断，再算车费。
#
# 合成教学案例。Python 3.11 标准库即可运行，代码和样本生成方法都在这份文件里。按顺序运行。每次改参数后从头运行。

# %%
CASE = 119       # 101 到 200，先试 119 再试 101
FLOOR = 80       # 改成 0、80 或 95，逐店检查
FARE = 12        # 再改成 4 元，重新决定每天派不派车
assert type(CASE) is int and 101 <= CASE <= 200

# %% [markdown]
# ## 先选路线
#
# 发方留下一箱能卖多少？收方多一箱能卖多少？按每件 4 元算毛利，扣掉运费和可能发生的 6 元晚到费。模型只估当天，今后的缺货也会影响最后的成绩。这里假设门店能记录未买到的需求，只有收银小票的店未必能做到。

# %%
from random import Random
from fractions import Fraction
from statistics import mean
SHOPS = "甲乙丙丁戊己庚辛壬癸"
INDEX = range(10)
OPEN = (0, 13, 16, 64, 48, 24, 16, 8, 8, 8)
PLAN = (8, 8, 8, 64, 48, 24, 16, 8, 8, 8)
BOX, COST, SALE = 8, 6, 10
LATE = 6
CUTS = (75, 90)
VALUES = (3, 6)

def calendar(number):
    # 固定按日、按店抽取全部潜在结果，发车与否不影响下一个抽数。
    rng = Random(90500 + number)
    return tuple(tuple((rng.randint(p // 2, p * 3 // 2),
                        rng.randrange(100), rng.randrange(100))
                       for p in PLAN) for _ in range(90))


def dispatch(stock, freight, cash):
    """日缺口最大者优先。发方留够一天，一天至多一车。"""
    receiver = max(INDEX, key=lambda i: PLAN[i] - stock[i])
    donor = max(INDEX, key=lambda i: stock[i] - PLAN[i])
    gain = min(BOX, PLAN[receiver] - stock[receiver])
    if gain * (SALE - COST) <= freight or stock[donor] < PLAN[donor] + BOX:
        return None
    if cash < freight + LATE:
        return None
    return donor, receiver


def purchase(position, budget):
    """按目标缺件数逐箱分配，含已发运未到的货。"""
    gaps = [3 * PLAN[i] - position[i] for i in INDEX]
    orders = [0] * 10
    while budget >= BOX * COST and max(gaps) > 0:
        i = gaps.index(max(gaps))
        gaps[i] -= BOX
        orders[i] += BOX
        budget -= BOX * COST
    return orders, sum((max(0, g) + BOX - 1) // BOX for g in gaps)


def decide(stock, cash, history, trips, late, rule, fare):
    """发车前能用的只有库存、现金、计划、截至昨天的需求和晚到记录。"""
    if rule == "不调拨" or cash < fare + 6:
        return None
    if rule == "固定调拨":
        return dispatch(stock, fare, cash)
    assert rule == "模型"
    risk = (late + 1) / (trips + 5)
    gap = [p - q for p, q in zip(PLAN, stock)]
    def extra(i, on_hand):
        # 新添一箱能增加几件销售？给每天的计划量五天权重。
        def sold(d):
            return min(8, max(0, d - on_hand))
        return (5 * sold(PLAN[i]) + sum(map(sold,history[i]))) / (5 + len(history[i]))
    gain = [extra(i,stock[i]) for i in INDEX]
    cost = [extra(i,stock[i]-8) for i in INDEX]
    def score(r):
        a,b = r
        value = 4 * ((1-risk)*gain[b] - cost[a]) - fare - 6*risk
        return value, gap[b], -gap[a]
    routes = [(a,b) for a in INDEX if stock[a]>=8 for b in INDEX if a!=b]
    best = max(routes, key=score, default=None)
    return best if best and score(best)[0] > 0 else None

# %% [markdown]
# ## 给三家虚拟公司相同的 90 天
#
# 每天先收货、派车、采购，之后才能知道今天晚不晚、卖多少。采购在两天或三天后签收。第 90 天把余货和在途按每件 3 元退出。下面同时按现金和毛利核对每一天。

# %%
def replay(case, rule, fare=12):
    if type(fare) is not int or fare < 0:
        raise ValueError("车费应为非负整数元")
    cash, stock, incoming = 3600, list(OPEN), []
    sales, need, past = [0]*10, [0]*10, [[] for _ in INDEX]
    trips = late = bought = 0
    log = []
    for day, events in enumerate(calendar(case), 1):
        pending = [0]*10
        for due, i, q in incoming:
            if due == day:
                stock[i] += q
            else:
                pending[i] += q
        incoming = [v for v in incoming if v[0] > day]
        route = decide(stock, cash, past, trips, late, rule, fare)
        if route:
            a,b = route
            stock[a] -= 8
            pending[b] += 8
            cash -= fare
            trips += 1
        orders, _ = purchase([x+y for x,y in zip(stock,pending)],cash-(6 if route else 0))
        bought += sum(orders)
        cash -= sum(orders)*6
        # 车和采购均已决定，此时才揭晓当日的运输和需求。
        for i, q in enumerate(orders):
            if q:
                incoming.append((day+2+(events[i][1] < 25), i, q))
        delayed = bool(route and events[b][2] < 20)
        if delayed:
            late += 1
            cash -= 6
            incoming.append((day+1,b,8))
        elif route:
            stock[b] += 8
        assert cash >= 0 and min(stock)>=0
        for i,(d,_,_) in enumerate(events):
            q = min(stock[i],d)
            past[i].append(d)
            stock[i] -= q
            sales[i] += q
            need[i] += d
            cash += 10*q
        goods = sum(stock) + sum(x[2] for x in incoming)
        assert goods + sum(sales) == 205+bought
        net = cash + 3*goods - 4830
        assert net == 4*sum(sales) - fare*trips - 6*late - 3*goods
        log.append((day, SHOPS[a]+"→"+SHOPS[b] if route else "不发", delayed,net))
    return dict(net=net,sold=sum(sales),demand=sum(need),trips=trips,late=late,remaining=goods,
                worst=min(Fraction(q,d) for q,d in zip(sales,need)),log=log)

RULES = ("不调拨","固定调拨","模型")
def compare(case, fare):
    return {rule:replay(case,rule,fare) for rule in RULES}

def sign(rows, floor):
    if not 0 <= floor <= 100:
        raise ValueError("服务线应在 0% 到 100% 之间")
    eligible = [r for r in rows if rows[r]["worst"]*100 >= Fraction(str(floor))]
    if not eligible:
        return "都不签"
    best = max(rows[r]["net"] for r in eligible)
    return " / ".join(r for r in eligible if rows[r]["net"]==best)

# %%
rows = compare(CASE, FARE)
for rule,r in rows.items():
    print(rule, "销量",r["sold"], "最差店满足率",f'{float(r["worst"]):.2%}')
print("先记下你的选择。下一格才看费用。")

# %% [markdown]
# ## 按第二张成绩单复签
#
# 问题一，模型相对不派车多赚了多少？问题二，先看每家店能否达到合同要求，合格者中谁的净增最高？

# %%
a,b = rows["不调拨"], rows["模型"]
for rule,r in rows.items():
    print(rule,"净增",r["net"],"元，发车",r["trips"],"趟，晚到",r["late"],"趟")
parts = [4*(b["sold"]-a["sold"]), -FARE*b["trips"], -6*b["late"], 3*(a["remaining"]-b["remaining"])]
assert sum(parts) == b["net"] - a["net"]
print("新增毛利、车费、迟到、余货折损差",parts,"合计",sum(parts),"元")
print(f"每家店至少 {FLOOR}% 时签", sign(rows,FLOOR))
print("前五日的路线、是否晚到及日末净增",b["log"][:5])

# %% [markdown]
# ## 一局能替其他局作主吗？
#
# 只换合成日历，比较 100 局。把车费降到 4 元，模型可能连派车路线都换了。不能照搬旧趟数退差价。

# %%
batch = [compare(i,FARE) for i in range(101,201)]
for ref in RULES[:2]:
    diffs = [r["模型"]["net"]-r[ref]["net"] for r in batch]
    print("模型对",ref,"胜、平、负",sum(d>0 for d in diffs),diffs.count(0),sum(d<0 for d in diffs),
          "平均净增差",round(mean(diffs),2),"元")
print("合约下全都不合格的局数",sum(sign(r,FLOOR)=="都不签" for r in batch))
