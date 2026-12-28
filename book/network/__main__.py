"""十店零食 v1，数量用件，金额用整元。"""
import json
import sys
from fractions import Fraction
from math import ceil

NAMES = "甲乙丙丁戊己庚辛壬癸"
STOCK = (0, 13, 16, 64, 48, 24, 16, 8, 8, 8)
DAY = (8, 8, 8, *STOCK[3:])
BOX = 8
ROUTES = {"乙": (2, 22), "丙": (5, 26)}  # 公里、每车元


def service(sales, demand):
    rates = {n: Fraction(s, d) for n, s, d in zip(NAMES, sales, demand) if d}
    worst = min(rates.values(), default=None)
    total = Fraction(sum(sales), sum(demand)) if sum(demand) else None
    return dict(sold=sum(sales), demand=sum(demand), unmet=sum(demand)-sum(sales),
                service=float(total) if total is not None else None,
                worst=float(worst) if worst is not None else None,
                worst_stores=[n for n, r in rates.items() if r == worst])


def transfer(source=None, *, late=False, yi=8):
    demand = (8, yi, *DAY[2:])
    stock = list(STOCK)
    transit = freight = sold = 0
    trace = []

    def record(event):
        balance = sum(stock) + transit + sold
        if min(*stock, transit) < 0 or balance != sum(STOCK):
            raise ValueError("数量不平")
        trace.append([event, sum(stock), transit, sold, balance])

    def receive():
        nonlocal transit
        stock[0] += transit
        transit = 0
        record("签收")

    record("期初")
    if source:
        stock[NAMES.index(source)] -= BOX
        transit = BOX
        freight = ROUTES[source][1]
        record("发出")
        if not late:
            receive()
    sales = [min(q, d) for q, d in zip(stock, demand)]
    stock = [q-s for q, s in zip(stock, sales)]
    sold = sum(sales)
    record("高峰后")
    if source and late:
        receive()
    base = sum(map(min, STOCK, demand))
    return dict(source=source, freight=freight, trace=trace, conserved=True,
                orders=[[n, q, BOX if source == n else 0,
                         BOX if source and n == "甲" else 0, d, s, end]
                        for n, q, d, s, end in zip(NAMES, STOCK, demand, sales, stock)],
                contribution=sold*4-freight, delta=(sold-base)*4-freight,
                **service(sales, demand))


def compare(late=False):
    choices = [transfer(n, late=late) for n in (None, *ROUTES)]
    nearest = min(choices[1:], key=lambda c: ROUTES[c["source"]][0])
    return dict(no=choices[0], near=nearest,
                net=max(choices, key=lambda c: c["delta"]),
                candidates=[(c["source"], c["delta"]) for c in choices])


def allocate(weights, boxes):
    """按最大余数分整箱，余数相同沿用门店顺序。"""
    if not sum(weights):
        return [0]*len(weights)
    parts = [divmod(w*boxes, sum(weights)) for w in weights]
    result = [q for q, _ in parts]
    ranks = sorted(range(len(parts)), key=lambda i: -parts[i][1])
    for i in ranks[:boxes-sum(result)]:
        result[i] += 1
    return result


def relaxed_limit(demand, boxes):
    """仅作诊断。去掉保底，检查每个可达到的最低满足率需要多少箱。"""
    levels = {Fraction(min(q+b*BOX, d), d)
              for q, d in zip(STOCK, demand) if d for b in range(boxes+1)}
    feasible = []
    for rate in levels:
        needed = sum(max(0, ceil((rate*d-q)/BOX)) for q, d in zip(STOCK, demand))
        if needed <= boxes:
            feasible.append(rate)
    return float(max(feasible)) if feasible else None


def ration(mode, boxes=12, delayed=False):
    if type(boxes) is not int or boxes < 0:
        raise ValueError("须为非负整箱")
    demand = [d*(3 if delayed and n == "丁" else 2) for n, d in zip(NAMES, DAY)]
    gaps = [max(d-q, 0) for q, d in zip(STOCK, demand)]
    floor = [int(g >= BOX) for g in gaps]
    shortage = max(sum(floor)-boxes, 0)
    info = dict(boxes=boxes, needs=demand, gaps=gaps, floor=floor,
                floor_short_boxes=shortage, floor_short_units=BOX*shortage)
    if mode == "floor" and shortage:
        return dict(**info, status="保底无解，优先级待定，暂停发单",
                    pending=[n for n, f in zip(NAMES, floor) if f],
                    unmet_lower_bound=max(0, sum(gaps)-boxes*BOX),
                    best_worst_without_floor=relaxed_limit(demand, boxes),
                    allocation=None, worst=None)
    if mode == "equal":
        plan = allocate([1]*10, boxes)
    elif mode == "forecast":
        plan = allocate(gaps, boxes)
    elif mode == "floor":
        rest = [g-BOX*f for g, f in zip(gaps, floor)]
        extra = allocate(rest, boxes-sum(floor))
        plan = [f+x for f, x in zip(floor, extra)]
    else:
        raise ValueError(mode)
    if sum(plan) > boxes or any(type(b) is not int or b < 0 for b in plan):
        raise ValueError("分配超限")
    missed = [n for n, b, f in zip(NAMES, plan, floor) if b < f]
    if mode == "floor" and missed:
        raise ValueError("漏保")
    available = [q+BOX*b for q, b in zip(STOCK, plan)]
    sold = list(map(min, available, demand))
    return dict(**info, allocation=plan, reserve=boxes-sum(plan), missed=missed,
                sales=sold, shortages=[d-s for s, d in zip(sold, demand)],
                end=[a-s for a, s in zip(available, sold)],
                contribution=sum(sold)*4, **service(sold, demand))


def chapter(number):
    if number == "07":
        return dict(on_time=compare(), late=compare(True), one_less=transfer("乙", yi=7),
                    surprise=transfer("丙", late=True))
    if number == "08":
        return dict(stores=NAMES, stock=STOCK,
                    normal={m: ration(m) for m in ("equal", "forecast", "floor")},
                    delayed={m: ration(m, delayed=True) for m in ("equal", "forecast", "floor")},
                    insufficient=ration("floor", 6))
    raise SystemExit("请选择 07 或 08")


if __name__ == "__main__":
    print(json.dumps(chapter(sys.argv[1]), ensure_ascii=False, indent=2))
