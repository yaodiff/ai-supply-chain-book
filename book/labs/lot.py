# %% [markdown]
# # 03　未售车要打几折，才能知道谁赢了？
#
# 同样的 155,000 元、两个车位和一个整备工位。你需要给今天还占着车位的库存估值。先看现金和未售车的原买价，再写下你看好的策略。
#
# 合成教学案例。使用 Python 3.11 标准库，代码和日历生成器都在这份文件里。

# %%
CASE = 109         # 101 到 200。可再看 147
VALUE = 95         # 改成 75，只改退出估值，交易保持不动
REF = "慢降"        # 改成 "快降"，换一把尺子
THRESHOLD = 40         # 模型的调价阈值。改它会改变交易，需重跑
assert REF in ("慢降","快降") and type(CASE) is int and 101 <= CASE <= 200

# %% [markdown]
# ## 怎样决定调价
#
# 固定慢降每 14 个挂牌日降一次，快降每 7 天降一次。模型重看同一辆车的旧报价，有多少次够得上今天的慢价？在达标和未达里各补一个样本。两档有价差的车中，只要有一辆的估计概率低于阈值，全场就用快档。没有报价的日子不入样。这个概率不能当成每天的成交率。

# %%
from fractions import Fraction
from dataclasses import dataclass
from random import Random
START, SLOTS, DAILY, LIMIT = 155000, 2, 45, 60
RULES = {"慢": 14, "快": 7}
EXITS = {"普通": 95, "急售": 75}


@dataclass(frozen=True)
class Offer:
    name: str
    cost: int
    repair: int


@dataclass
class Stock:
    car: Offer
    bought: int
    slot: int
    work: int = 0
    listed: int = 0
    ask: int = 0


def market(case, density):
    # 每个潜在到达日占一个独立随机流。即使当日无车也固定其潜在报价。
    tape = []
    for day in range(1, 181):
        rng = Random(18000000 + case * 1000 + day)
        arrival = rng.randrange(100)
        car = Offer(f"L{case:02}-{day:03}", rng.randrange(55, 86)*1000,
                    rng.choice([1200, 2400, 3600]))
        premium = rng.choice([500, 2500, 4500, 6500, 8500])
        bids = {}
        for date in range(day, min(day + LIMIT, 181)):
            if rng.randrange(100) < 20:
                bids[date] = car.cost + car.repair + premium + rng.randrange(-3, 4)*500
        tape.append((car if arrival < density else None, bids))
    return tape


def admission(car, free, available):
    if not car:
        return "无车源"
    if not free:
        return "缺车位"
    if available < car.cost + car.repair + DAILY * LIMIT:
        return "缺资金"
    return "买入"


def price(basis, listed, interval):
    return basis + max(1000, 9000 - 2000 * ((listed - 1) // interval))

def schedule(case, rule, limit=40):
    if rule not in ("慢降","快降","模型") or not 0 <= limit <= 100:
        raise ValueError("选择慢降、快降或模型，阈值应在 0 到 100 之间")
    tape = market(case,15)
    cash = START
    stock, bids, journal = {}, {}, []
    # 两个车位，一个工位。资金先预留在库车辆剩余持有费。
    for day,(arrive,_) in enumerate(tape,1):
        reserve = sum((60-day+s.bought)*DAILY for s in stock.values())
        if admission(arrive,2-len(stock),cash-reserve) == "买入":
            cash -= arrive.cost+arrive.repair
            stock[day] = Stock(arrive,day,0)
            bids[day] = []
        cash -= DAILY*len(stock)
        assert cash >= 0 and len(stock)<=2
        def tag(s, period):
            p = price(s.car.cost+s.car.repair,s.listed+1,period)
            return min(s.ask,p) if s.ask else p
        probs = []
        for entry,s in stock.items():
            if s.work<2 or tag(s,7)==tag(s,14):
                continue
            target = tag(s,14)
            seen = bids[entry]
            hits = sum(q>=target for q in seen)
            probs.append(Fraction(hits+1,len(seen)+2))
        quick = rule=="快降" or (rule=="模型" and
            any(100*p<Fraction(str(limit)) for p in probs))
        # 全场定好同一档后才读取当天的报价。每辆车只使用自己的旧报价。
        busy = False
        for entry,s in list(stock.items()):
            receipt = 0
            if s.work < 2:
                if not busy:
                    busy = True
                    s.work += 1
            else:
                s.ask = tag(s,7 if quick else 14)
                s.listed += 1
                bid = tape[entry-1][1].get(day)
                if bid is not None:
                    bids[entry].append(bid)
                    if bid >= s.ask:
                        receipt = s.ask
            if not receipt and day-entry+1==60:
                receipt = s.car.cost*80//100
            if receipt:
                cash += receipt
                del stock[entry]
        journal.append((day, cash, sum(s.car.cost for s in stock.values())))
    return journal

def net(row, percent):
    if not 0 <= percent <= 100:
        raise ValueError("估值比例应在 0 到 100 之间")
    _,cash,goods = row
    return cash + goods*Fraction(str(percent))/100 - START

def compare(case, limit):
    return {r:schedule(case,r,limit)[-1] for r in ("慢降","快降","模型")}

# %%
rows = compare(CASE,THRESHOLD)
for label,(_,cash,basis) in rows.items():
    print(label,"期末现金",cash,"元，未售车原买价",basis,"元")
print("先写下你的估价，再运行下一格。")

# %% [markdown]
# ## 只改最后一天的估价
#
# 净增 = 现金 + 未售原买价 × 估值比例 − 期初资金。估值会改变账面结论，但不能提前拿这笔钱去买车。

# %%
a,b = rows[REF],rows["模型"]
for v in sorted({75,95,VALUE},reverse=True):
    diff = net(b,v)-net(a,v)
    print("估值",v,"%，模型相对"+REF, f"{float(diff):+,.2f} 元")
if b[2]!=a[2]:
    point = Fraction(100*(a[1]-b[1]), b[2]-a[2])
    if 0 <= point <= 100:
        print("打平估值约为",f"{float(point):.4f}%")
        assert net(b,point)==net(a,point)
    else:
        print("买价的 0% 到 100% 范围内没有交点。")
else:
    print("两方未售原买价相同，改变估值不影响差额。")

# %% [markdown]
# ## 换 100 条市场路径
#
# 比较同一批交易在不同估值下的结果。按差额一正一负统计翻转，平局另计。先用慢降作对照，再看快降。

# %%
markets = [compare(i,THRESHOLD) for i in range(101,201)]
for ref in ("慢降","快降"):
    def gap(x,rate):
        return net(x["模型"],rate)-net(x[ref],rate)
    changes = [i for i,r in enumerate(markets,101) if gap(r,95)*gap(r,75)<0]
    diffs = [gap(r,VALUE) for r in markets]
    print(f"估值 {VALUE}%，模型对{ref}胜、平、负", sum(x>0 for x in diffs),diffs.count(0),sum(x<0 for x in diffs))
    print("95% 与 75% 的胜负翻转局号",changes)
