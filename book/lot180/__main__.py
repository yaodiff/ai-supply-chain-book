"""从书根运行 python3 -B -m lot180。"""
import argparse
import json
import csv
import sys
from collections import deque
from dataclasses import dataclass
from random import Random
from statistics import mean, median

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


def run(tape, rule):
    stock, bought, gone = {}, {}, {}
    cash = lowest = START
    vacancies = deque((i, None, None) for i in range(1, SLOTS+1))
    rows = []
    for day, (offer, _) in enumerate(tape, 1):
        opening = cash
        free = SLOTS - len(stock)
        reserve = sum((LIMIT - day + s.bought)*DAILY for s in stock.values())
        action = admission(offer, free, cash - reserve)
        gap = previous = None
        if action == "买入":
            assert offer.name not in bought
            slot, previous, since = vacancies.popleft()
            stock[offer.name] = Stock(offer, day, slot)
            bought[offer.name] = offer.cost + offer.repair
            cash -= bought[offer.name]
            if since is not None:
                gap = day - since
        # 最早进场的未完工车占用唯一工位。完工次日才能挂牌。
        worker = next((s for s in stock.values() if s.work < 2), None)
        cars = []
        cash -= DAILY * len(stock)
        lowest = min(lowest, cash)
        assert cash >= 0 and len(stock) <= SLOTS, (rule, day, cash, len(stock))
        for name, s in list(stock.items()):
            age = day - s.bought + 1
            basis = bought[name]
            bid = None
            cut = receipt = 0
            state = "排队"
            if s is worker:
                s.work += 1
                state = "整备"
            elif s.work == 2:
                s.listed += 1
                ask = price(basis, s.listed, RULES[rule])
                cut = s.ask - ask if s.ask else 0
                s.ask = ask
                bid = tape[s.bought - 1][1].get(day)
                state = "在售"
                if bid is not None and bid >= ask:
                    state, receipt = "零售", ask
            if not receipt and age == LIMIT:
                state, receipt = "到期退出", s.car.cost * 80 // 100
            if receipt:
                assert name not in gone
                gone[name] = receipt
                cash += receipt
                del stock[name]
                vacancies.append((s.slot, name, day))
            cars.append(dict(车号=name, 车位=s.slot, 在库日=age, 工日=s.work, 挂牌日=s.listed,
                             挂价=s.ask or None, 降幅=cut, 买方上限=bid, 状态=state,
                             持有=DAILY, 回款=receipt))
        assert sorted([s.slot for s in stock.values()] + [v[0] for v in vacancies]) == [1, 2]
        assert set(stock).isdisjoint(gone) and stock.keys() | gone.keys() == bought.keys()
        assert cash == START - sum(bought.values()) + sum(gone.values()) - DAILY * (
            sum(len(r["逐车"]) for r in rows) + len(cars))
        rows.append(dict(日=day, 期初=opening, 空位=free, 留存=reserve,
                         来车=offer.name if offer else None, 决定=action,
                         要价=offer.cost if offer else 0, 预计整备=offer.repair if offer else 0,
                         买款=offer.cost if action == "买入" else 0,
                         整备款=offer.repair if action == "买入" else 0,
                         前车=previous, 距前车退出天数=gap, 日末空位=list(vacancies), 逐车=cars, 期末=cash, 最低现金=lowest))
    return rows


def summary(rows):
    events = [c for r in rows for c in r["逐车"]]
    costs = {r["来车"]: r["买款"] for r in rows if r["买款"]}
    left = {c["车号"]: costs[c["车号"]] for c in rows[-1]["逐车"] if not c["回款"]}
    cash = rows[-1]["期末"]
    buy = sum(costs.values())
    repair = sum(r["整备款"] for r in rows)
    hold = len(events) * DAILY
    retail, forced = [sum(c["回款"] for c in events if c["状态"] == k)
                      for k in ("零售", "到期退出")]
    assert START - buy - repair - hold + retail + forced == cash
    assert len(costs) == len(left) + sum(bool(c["回款"]) for c in events)
    marks = {k: sum(v*p//100 for v in left.values()) for k, p in EXITS.items()}
    # 当天先支出，后收车款。日末减当日回款是当日低点，累计低点只用于风险披露。
    violations = sum(r["期末"] - sum(c["回款"] for c in r["逐车"]) < 0 or
                     len(r["逐车"]) > SLOTS or
                     sum(c["状态"] == "整备" for c in r["逐车"]) > 1 or
                     any(c["状态"] == "零售" and c["工日"] != 2 for c in r["逐车"])
                     for r in rows)
    return dict(违规日=violations, 买入=len(costs), 买款=buy, 整备款=repair, 持有=hold, 零售回款=retail,
                到期回款=forced, 到期数=sum(c["状态"] == "到期退出" for c in events),
                现金=cash, 最低现金=rows[-1]["最低现金"], 未售买价=left, 退出估值=marks,
                净额={k: cash + v - START for k, v in marks.items()},
                日数={k: sum(r["决定"] == k for r in rows) for k in ("无车源", "缺车位", "缺资金")},
                空位日=sum(r["空位"] - bool(r["买款"]) for r in rows),
                降价次数=sum(c["降幅"] > 0 for c in events))


def result(cases, density, end, detail=False):
    games = []
    for case in cases:
        tape = market(case, density)[:end]
        logs = {k: run(tape, k) for k in RULES}
        game = {"编号": f"L{case:02}"}
        for day in (150, 180):
            if day <= end:
                pair = {k: summary(v[:day]) for k, v in logs.items()}
                pair["快减慢"] = {k: pair["快"]["净额"][k] - pair["慢"]["净额"][k] for k in EXITS}
                game[str(day)] = pair
        if detail:
            game["日账"] = logs
        games.append(game)
    stats = {}
    if len(games) >= 5:
        for day in ("150", "180"):
            if day not in games[0]:
                continue
            stats[day] = {}
            for mark in EXITS:
                diffs = sorted((g[day]["快减慢"][mark], g["编号"]) for g in games)
                values = [d for d, _ in diffs]
                stats[day][mark] = dict(均值=round(mean(values), 2), 中位数=median(values),
                    最差五局均值=mean(values[:5]), 最差=values[0], 尾部编号=[i for _, i in diffs[:5]],
                    胜=sum(d > 0 for d in values), 平=values.count(0), 负=sum(d < 0 for d in values))
    return dict(性质="完全合成的假设压力推演", 到达百分数=density, 期初资金=START, 车位=SLOTS,
                组数=len(games), 配对统计=stats, 各局=games)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--case", type=int, choices=range(1, 25))
    parser.add_argument("--density", type=int, default=15)
    parser.add_argument("--end", type=int, choices=[150, 180], default=180)
    parser.add_argument("--ledger", choices=RULES)
    parser.add_argument("--detail", action="store_true")
    args = parser.parse_args()
    if not 0 <= args.density <= 100 or ((args.detail or args.ledger) and not args.case):
        parser.error("到达百分数须在 0 至 100 之间，明细须指定局号")
    if args.ledger:
        rows = run(market(args.case, args.density)[:args.end], args.ledger)
        writer = csv.writer(sys.stdout, lineterminator="\n")
        writer.writerow([k for k in rows[0] if k not in ("逐车", "日末空位")] +
                        ["逐车明细（车号 车位 库龄 工日 挂牌日 挂价 降幅 买方上限 状态 持有 回款）"])
        for row in rows:
            lines = [" ".join(str(v) if v is not None else "—" for v in car.values())
                     for car in row.pop("逐车")]
            row.pop("日末空位")
            writer.writerow([*row.values(), " | ".join(lines)])
        return
    data = result([args.case] if args.case else range(1, 25), args.density, args.end, args.detail)
    print(json.dumps(data, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
