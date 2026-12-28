"""合成情景。书根运行 python3 -B -m reserve 23 或 24。"""
import argparse
import json


STORES = list("甲乙丙丁戊己庚辛壬癸")


def compare(shared, sync, delay, pool, detail):
    stock = [0] * 10
    road = [0] * 10
    hub = need = sold = capital = 0
    ledger = []
    for d in range(1, 31):
        orders = [4 + 3 * (d % 5 == (0 if sync else i % 5)) for i in range(10)]
        start = sum(stock) + sum(road) + hub
        # 先收昨天的车，再按固定陈列量进货，最后处理加单。
        initial = stock.copy()
        received = road
        stock = [s + r for s, r in zip(stock, received)]
        fill = [max(0, (4 if shared else 7) - s) for s in stock]
        stock = [s + f for s, f in zip(stock, fill)]
        old = hub
        purchase = (pool if shared else 0) - old
        hub += purchase
        road = [0] * 10
        daily_sales = 0
        lines = []
        for i, q in enumerate(orders):
            out = min(hub, max(0, q - stock[i]))
            hub -= out
            road[i] = out if delay else 0
            stock[i] += out - road[i]
            sale = min(q, stock[i])
            need += q
            sold += sale
            daily_sales += sale
            stock[i] -= sale
            if detail:
                lines.append([STORES[i], initial[i], received[i], fill[i], q,
                              out, out - road[i], road[i], sale, stock[i]])
        units = hub + sum(road) + sum(stock) + daily_sales
        assert units == start + purchase + sum(fill)
        capital += units * 10
        if detail:
            ledger.append(dict(日=d, 仓初=old, 仓购=purchase, 仓余=hub,
                               售前占款元=units * 10, 店账=lines))
    result = dict(月="同峰" if sync else "错峰", 加单="次晨" if delay else "即达",
                  方案="共享" if shared else "自备", 需求=need, 成交=sold,
                  满足率百分数=round(100 * sold / need, 4), 达标=100 * sold >= 95 * need,
                  日均占款元=round(capital / 30, 2), 末在途=sum(road))
    if detail:
        result.update(货权="签收入仓或入店后至售出归连锁，内部在途仍归连锁",
                      店账列="店 店初 昨车签收 常规购入 需求 仓发 即收 末在途 成交 店末".split(),
                      日账=ledger)
    return result


def outage(mode, days, limit):
    stock = [10] * 10
    demand = [4] * 9 + [5]
    lost = [0] * 10
    rows = []
    reopen = 3 + days
    for d in range(1, 17):
        closed = mode != "正常" and 3 <= d < reopen
        regular = [0 if closed else min(6, 10 - x) for x in stock]
        backup = [3 if closed and mode in ("备用", "备用加急") else 0] * 10
        rush = [0] * 10
        remain = limit
        sales = []
        end = []
        for i, q in enumerate(demand):
            available = stock[i] + regular[i] + backup[i]
            if closed and mode == "备用加急":
                rush[i] = min(remain, max(0, q - available))
                remain -= rush[i]
            sale = min(q, available + rush[i])
            lost[i] += q - sale
            sales.append(sale)
            end.append(available + rush[i] - sale)
        fee = 20 if d == 3 and sum(backup) else 0
        cost = sum(regular) + 2 * sum(backup) + 5 * sum(rush) + fee
        rows.append(dict(日=d, 停摆=closed, 店初=stock, 主仓=regular, 备用=backup,
                         急送=rush, 需求=demand, 成交=sales, 店末=end,
                         启用元=fee, 运费含启用元=cost))
        stock = end

    def full(row):
        return row["成交"] == demand

    recovery = None
    refill = None
    if mode != "正常":
        recovery = next((r["日"] for r, t in zip(rows, rows[1:])
                         if r["日"] >= reopen and full(r) and full(t)), None)
        refill = next((r["日"] for r in rows if r["日"] >= reopen
                       and r["店末"] == [10 - q for q in demand]), None)
    rates = [100 * (16 * q - n) / (16 * q) for q, n in zip(demand, lost)]
    return dict(方案=mode, 首缺日=next((r["日"] for r in rows if not full(r)), None),
                复工日=None if mode == "正常" or reopen > 16 else reopen,
                服务恢复日=recovery, 库存恢复日=refill, 各店缺件=lost,
                最差店=[s for s, rate in zip(STORES, rates) if rate == min(rates)],
                最低满足率百分数=min(rates), 总缺=sum(lost),
                总费用元=sum(r["运费含启用元"] for r in rows), 日账=rows)


def main():
    parser = argparse.ArgumentParser()
    chapters = parser.add_subparsers(dest="chapter", required=True)
    pool = chapters.add_parser("23", help="比较共享与自备库存")
    pool.add_argument("--pool", type=int, default=6, help="主仓备货件数")
    outage_case = chapters.add_parser("24", help="核算停仓与应急恢复")
    outage_case.add_argument("--days", type=int, default=4, help="停仓天数")
    outage_case.add_argument("--rush", type=int, default=2, help="急送上限")
    for sub in (pool, outage_case):
        sub.add_argument("--detail", action="store_true")
    a = parser.parse_args()
    if a.chapter == "23" and a.pool < 0:
        pool.error("库存不能为负数")
    if a.chapter == "24" and (a.rush < 0 or not 1 <= a.days <= 14):
        outage_case.error("运力非负，停摆天数为1到14")
    if a.chapter == "23":
        data = [compare(shared, sync, delay, a.pool, a.detail)
                for delay in (False, True) for sync in (False, True)
                for shared in (False, True)]
    else:
        data = [outage(mode, a.days, a.rush) for mode in ("正常", "硬扛", "备用", "备用加急")]
        for case in data:
            case["净增元"] = case["总费用元"] - data[0]["总费用元"]
            if not a.detail:
                del case["日账"]
    print(json.dumps(data, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
