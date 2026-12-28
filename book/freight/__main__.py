"""从书根运行 python3 -B -m freight 20。"""
import argparse
import json
from itertools import permutations

# 店名、每日需求、最早开卸、预约卸完、最晚卸完、顾客取货（距八点分钟）
SHOPS = {"甲": (3, 0, 16, 16, 20), "乙": (2, 15, 25, 28, 26),
         "丙": (3, 0, 36, 36, 40)}
KM = {"仓甲": 4, "仓乙": 6, "仓丙": 8, "甲乙": 3, "甲丙": 5, "乙丙": 4}


def distance(a, b):
    return KM[a+b] if a+b in KM else KM[b+a]


def trip(path, interval, capacity):
    load = sum(SHOPS[s][0] * interval for s in path)
    if load > capacity:
        return None
    stops = []
    last, minute, km = "仓", 0, 0
    for s in path:
        daily, opening, target, deadline, _ = SHOPS[s]
        boxes = daily * interval
        leg = distance(last, s)
        km += leg
        arrival = minute + 2 * leg
        start = max(arrival, opening)
        minute = start + 2 + boxes
        if minute > deadline:
            return None
        stops.append(dict(店=s, 本段公里=leg, 到店=arrival, 开卸=start,
                          卸完=minute, 到货箱=boxes, 迟到分=max(0, minute-target)))
        last = s
    back = distance(last, "仓")
    km += back
    return dict(路线="仓"+"".join(path)+"仓", 装载箱=load, 各站=stops,
                回程公里=back, 回仓=minute+2*back, 公里=km, 运费元=40+2*km,
                迟到费元=sum(row["迟到分"] for row in stops))


def schedules(interval, capacity):
    # 两辆同型车各至多一趟。按路线排序去掉交换车号的重复解。
    for order in permutations(SHOPS):
        for cut in range(1, len(order)+1):
            paths = [order[:cut]]
            if cut < len(order):
                paths.append(order[cut:])
            if paths != sorted(paths):
                continue
            routes = [trip(p, interval, capacity) for p in paths]
            if None not in routes:
                yield routes


def account(routes, interval, margin):
    stock = dict.fromkeys(SHOPS, 0)
    days = []
    for day in range(1, 5):
        trucks = routes if (day-1) % interval == 0 else []
        receipts = {r["店"]: r for t in trucks for r in t["各站"]}
        rows = []
        for s, (need, _, _, _, pickup) in SHOPS.items():
            receipt = receipts.get(s, {})
            qty = receipt.get("到货箱", 0)
            before = qty if receipt.get("卸完", 0) <= pickup else 0
            sold = min(need, stock[s]+before)
            end = stock[s]+qty-sold
            rows.append(dict(店=s, 期初箱=stock[s], 需求箱=need, 取货前入库箱=before,
                             取货后入库箱=qty-before, 售出箱=sold, 缺货箱=need-sold,
                             期末箱=end, 迟到分=receipt.get("迟到分", 0)))
            stock[s] = end
        days.append(dict(日=day, 车辆=trucks, 门店=rows))
    trips = [t for d in days for t in d["车辆"]]
    shops = [r for d in days for r in d["门店"]]
    fare = sum(t["运费元"] for t in trips)
    late = sum(t["迟到费元"] for t in trips)
    lost = sum(r["缺货箱"] for r in shops)
    return dict(状态="可行", 日表=days, 车次=len(trips), 公里=sum(t["公里"] for t in trips),
                运费元=fare, 迟到分=sum(r["迟到分"] for r in shops), 迟到费元=late,
                缺货箱=lost, 损失贡献元=lost*margin, 比较成本元=fare+late+lost*margin)


def solve(capacity, margin):
    result = dict(单车容量箱=capacity, 每箱贡献元=margin)
    for name, interval in [("每日", 1), ("隔日", 2)]:
        choices = [account(r, interval, margin) for r in schedules(interval, capacity)]
        result[name] = min(choices, key=lambda a: (a["比较成本元"], a["公里"]),
                           default={"状态": "无解"})
        result[name]["可行班表数"] = len(choices)
    costs = {s: result[s]["比较成本元"] for s in ("每日", "隔日")
             if result[s]["状态"] == "可行"}
    result["建议"] = [s for s in costs if costs[s] == min(costs.values())] or ["拒绝发车"]
    return result


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("chapter", choices=["20"])
    parser.add_argument("--capacity", type=int, default=10)
    parser.add_argument("--margin", type=int, default=20)
    args = parser.parse_args()
    if args.capacity < 1 or args.margin < 0:
        parser.error("容量必须为正，贡献不能为负")
    print(json.dumps(solve(args.capacity, args.margin), ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
