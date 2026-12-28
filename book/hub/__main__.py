"""在三个候选点上枚举选址，用最小费用流分配门店。"""
import argparse
import heapq
import itertools
import json

BASE = (0, 1, 2, 4, 5, 7, 9, 11, 12, 19)
SITES = "ABC"
FEES = (1000, 1200, 1100)
CAP = (4, 5, 5)


def allocate(xs, hubs, scale, radius, targets):
    # 源点、三个仓、每家店、汇点。距离单位为十米，亦为运费分。
    sink = len(xs) + 4
    graph = [[] for _ in range(sink + 1)]

    def connect(u, v, cap, cost):
        forward = [v, cap, cost, len(graph[v])]
        graph[u].append(forward)
        graph[v].append([u, 0, -cost, len(graph[u]) - 1])
        return forward

    arcs = {}
    for h in hubs:
        connect(0, h + 1, CAP[h] * scale, 0)
        for i, x in enumerate(xs):
            d = abs(x - h * 600)
            if d <= radius:
                arcs[h, i] = connect(h + 1, i + 4, 1, d)
    for i in range(len(xs)):
        connect(i + 4, sink, 1, 0)

    potential = [0] * len(graph)
    snapshots = {}
    flow = cost = 0
    while flow < max(targets):
        # 势函数使残量边的调整费用非负，反向边允许改派。
        dist = [float("inf")] * len(graph)
        dist[0] = 0
        prev = {}
        queue = [(0, 0)]
        while queue:
            du, u = heapq.heappop(queue)
            if du != dist[u]:
                continue
            for v, cap, price, rev in graph[u]:
                if not cap:
                    continue
                new = du + price + potential[u] - potential[v]
                if new < dist[v]:
                    dist[v] = new
                    prev[v] = (u, rev, price)
                    heapq.heappush(queue, (new, v))
        if sink not in prev:
            break
        for v, d in enumerate(dist):
            if d != float("inf"):
                potential[v] += d
        v = sink
        while v:
            u, rev, price = prev[v]
            back = graph[v][rev]
            back[1] += 1
            graph[u][back[3]][1] -= 1
            cost += price
            v = u
        flow += 1
        if flow in targets:
            plan = ["-"] * len(xs)
            for (h, i), edge in arcs.items():
                if edge[1] == 0:
                    plan[i] = SITES[h]
            snapshots[flow] = (cost, "".join(plan))
    return flow, snapshots


def brute(xs, hubs, scale, radius):
    choices = [[None] + [h for h in hubs if abs(x - 600*h) <= radius]
               for x in xs]
    best = {}
    for p in itertools.product(*choices):
        if any(p.count(h) > CAP[h]*scale for h in hubs):
            continue
        count = len(xs) - p.count(None)
        fee = sum(abs(x - 600*h) for x, h in zip(xs, p) if h is not None)
        best[count] = min(best.get(count, fee), fee)
    return best


def solve(n, radius=500, budget=None, goal=None):
    scale = n // 10
    xs = [100*x + j for x in BASE for j in range(scale)]
    targets = [goal] if goal is not None else [8*scale, 9*scale, n]
    limit = 3300*scale if budget is None else budget
    cases = {t: [] for t in targets}
    for size in range(4):
        for hubs in itertools.combinations(range(3), size):
            fixed = sum(FEES[h] for h in hubs)*scale
            maximum, plans = allocate(xs, hubs, scale, radius, targets)
            if n == 10:
                check = brute(xs, hubs, scale, radius)
                if maximum != min(max(check), max(targets)) or any(
                    check.get(t) != plans.get(t, (None,))[0] for t in targets
                ):
                    raise ValueError("十店穷举核对失败")
            for t in targets:
                row = dict(hubs="".join(SITES[h] for h in hubs), fixed_fen=fixed,
                           reachable=sum(any(abs(x-600*h) <= radius for h in hubs)
                                         for x in xs), served_cap=min(t, maximum))
                if t in plans:
                    fee, plan = plans[t]
                    row.update(distance_10m=fee, freight_fen=fee, total_fen=fixed+fee,
                               loads=[plan.count(h) for h in SITES], plan=plan,
                               missed=[i+1 for i, h in enumerate(plan) if h == "-"])
                row["status"] = ("固定费超限" if fixed > limit else
                                 "服务不足" if t not in plans else "可行")
                cases[t].append(row)
    results = []
    for t, rows in cases.items():
        valid = [r for r in rows if r["status"] == "可行"]
        win = min(valid, key=lambda r: (r["total_fen"], r["hubs"]), default=None)
        results.append(dict(target=t, winner=win["hubs"] if win else None, rows=rows))
    return dict(stores=n, radius_10m=radius, budget_fen=limit,
                capacities=[c*scale for c in CAP],
                isolated=[i+1 for i, x in enumerate(xs)
                          if min(abs(x-600*h) for h in range(3)) > radius],
                results=results)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("chapter", choices=["22"])
    parser.add_argument("--stores", type=int, choices=[10, 1000])
    parser.add_argument("--radius-10m", type=int, default=500)
    parser.add_argument("--budget-fen", type=int)
    parser.add_argument("--goal", type=int)
    args = parser.parse_args()
    if args.radius_10m < 0 or (args.budget_fen is not None and args.budget_fen < 0):
        parser.error("半径和预算需为非负整数")
    if args.goal is not None and (not args.stores or not 1 <= args.goal <= args.stores):
        parser.error("指定目标时须选规模，目标为一至门店总数")
    print(json.dumps([solve(n, args.radius_10m, args.budget_fen, args.goal)
                      for n in ([args.stores] if args.stores else [10, 1000])],
                     ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
