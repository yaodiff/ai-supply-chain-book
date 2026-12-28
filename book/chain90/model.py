"""数量用件，金额用整数元。决策函数只接收早班能看到的量。"""
from dataclasses import dataclass
from random import Random
from fractions import Fraction
from statistics import mean, median

SHOPS = "甲乙丙丁戊己庚辛壬癸"
INDEX = range(10)
OPEN = (0, 13, 16, 64, 48, 24, 16, 8, 8, 8)
PLAN = (8, 8, 8, 64, 48, 24, 16, 8, 8, 8)
BOX, COST, SALE = 8, 6, 10
LATE = 6
CUTS = (75, 90)
VALUES = (3, 6)


@dataclass(frozen=True)
class Terms:
    cash: int = 3600
    freight: int = 12
    price: int = 48
    delay: int = 20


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


def service(sold, need):
    rates = [(Fraction(sold[i], need[i]), i) for i in INDEX if need[i]]
    if not rates:
        return None, [], None
    worst = min(r for r, _ in rates)
    return (round(100 * sum(sold) / sum(need), 4),
            [SHOPS[i] for r, i in rates if r == worst], worst)


def run(path, move, terms, query=None):
    stock = list(OPEN)
    cash = low = terms.cash
    pipeline = []  # (到货日, 目的店, 件数, 是否调拨)，仅环境掌握实际到货日
    demand, sales, internal = ([0] * 10 for _ in range(3))
    bought = trips = delayed = blocked = 0
    cuts = {}
    for day, events in enumerate(path, 1):
        beginning = stock.copy()
        start = cash
        received, arrived, pending = ([0] * 10 for _ in range(3))
        later = []
        for due, i, qty, transfer in pipeline:
            if due == day:
                stock[i] += qty
                (arrived if transfer else received)[i] += qty
            else:
                later.append((due, i, qty, transfer))
                pending[i] += qty
        pipeline = later
        route = dispatch(stock, terms.freight, cash) if move else None
        out, incoming, entries = ([0] * 10 for _ in range(3))
        fee = reserve = 0
        if route:
            a, b = route
            trips += 1
            stock[a] -= BOX
            out[a] = incoming[b] = BOX
            entries[a], entries[b] = terms.price, -terms.price
            internal[a] += terms.price
            internal[b] -= terms.price
            fee, reserve = terms.freight, LATE
            cash -= fee
        position = [stock[i] + pending[i] + incoming[i] for i in INDEX]
        orders, short = purchase(position, cash - reserve)
        blocked += short
        paid = sum(orders) * COST
        bought += sum(orders)
        cash -= paid
        assert cash >= reserve and min(stock) >= 0
        available = cash - reserve
        # 两项决定锁定后才揭示运输结果和需求。
        for i, qty in enumerate(orders):
            if qty:
                pipeline.append((day + 2 + (events[i][1] < 25), i, qty, False))
        penalty = 0
        if route:
            if events[b][2] < terms.delay:
                delayed += 1
                pipeline.append((day + 1, b, BOX, True))
                penalty = LATE
                cash -= penalty
            else:
                stock[b] += BOX
                arrived[b] += BOX
        low = min(low, cash)
        sold = []
        for i, (need, _, _) in enumerate(events):
            qty = min(need, stock[i])
            sold.append(qty)
            stock[i] -= qty
            demand[i] += need
            sales[i] += qty
            cash += qty * SALE
            assert beginning[i] + received[i] + arrived[i] - out[i] == stock[i] + qty
        external, moving = [0] * 10, [0] * 10
        for _, i, qty, transfer in pipeline:
            (moving if transfer else external)[i] += qty
        goods = sum(stock) + sum(external) + sum(moving)
        assert goods + sum(sales) == sum(OPEN) + bought
        assert sum(internal) == 0 and low >= 0
        assert cash == terms.cash + sum(sales)*SALE - bought*COST - trips*terms.freight - delayed*LATE
        if day == query or day in CUTS:
            network, names, worst = service(sales, demand)
            result = dict(天=day, 需求=sum(demand), 销量=sum(sales), 全网百分比=network,
                          最差店=names, 最差百分比=round(float(100*worst), 4),
                          各店达标=worst >= Fraction(95, 100),
                          采购件=bought, 资金未下箱次=blocked, 调拨箱=trips, 晚到箱=delayed,
                          累计运费=trips*terms.freight, 累计迟到费=delayed*LATE,
                          现金=cash, 最低现金=low, 应付=0, 在店=sum(stock),
                          采购在途=sum(external), 调拨在途=sum(moving),
                          退出折损=(COST-VALUES[0])*goods,
                          增量={str(v): cash-terms.cash+v*goods-COST*sum(OPEN) for v in VALUES})
            if day == query:
                columns = "晨初 采购签收 调拨签收 调出 新调入发运 采购下单 需求 销量 晚存 采购在途 调拨在途 内部净收 累计内部净收 累计需求 累计销量".split()
                rows = zip(beginning, received, arrived, out, incoming, orders,
                           (e[0] for e in events), sold, stock, external, moving,
                           entries, internal, demand, sales)
                return dict(当日各店={n: dict(zip(columns, r)) for n, r in zip(SHOPS, rows)},
                            当日收付=dict(期初=start, 运费=fee, 采购款=paid, 预留=reserve,
                                      下单后可用=available, 迟到费=penalty, 销售收款=sum(sold)*SALE,
                                      期末=cash, 未下箱=short), 截至当晚=result)
            cuts[day] = result
    return cuts


def replay(number, day, terms):
    path = calendar(number)
    return dict(编号=number, 日=day, 不调=run(path, False, terms, day),
                条件调拨=run(path, True, terms, day))


def compare(terms):
    games = {}
    for number in range(1, 21):
        path = calendar(number)
        games[number] = [run(path, flag, terms) for flag in (False, True)]
    tables = {}
    for day in CUTS:
        pairs = [(a[day], b[day]) for a, b in games.values()]
        assert all(a["需求"] == b["需求"] for a, b in pairs)
        summary = {}
        for v in map(str, VALUES):
            diffs = [b["增量"][v] - a["增量"][v] for a, b in pairs]
            summary[v] = dict(逐局差=diffs, 平均=mean(diffs), 中位=median(diffs),
                              最差五局均值=mean(sorted(diffs)[:5]), 最差=min(diffs),
                              最差编号=[i for i, x in enumerate(diffs, 1) if x == min(diffs)],
                              胜=sum(x > 0 for x in diffs), 平=diffs.count(0),
                              负=sum(x < 0 for x in diffs))
        for j, label in enumerate(("不调", "条件调拨")):
            rows = [pair[j] for pair in pairs]
            summary[label] = dict(各店达标局=sum(r["各店达标"] for r in rows),
                                  最差店百分比逐局=[r["最差百分比"] for r in rows],
                                  最低现金=min(r["最低现金"] for r in rows),
                                  资金未下箱次=sum(r["资金未下箱次"] for r in rows),
                                  资金违规局=sum(r["最低现金"] < 0 for r in rows),
                                  调拨箱=sum(r["调拨箱"] for r in rows),
                                  晚到箱=sum(r["晚到箱"] for r in rows))
        tables[str(day)] = summary
    return tables
