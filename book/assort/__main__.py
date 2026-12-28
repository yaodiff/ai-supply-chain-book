"""从书根运行 python3 -B -m assort 15 或 16，可追加样本路径。"""
import argparse
import json
from fractions import Fraction
from itertools import combinations
from pathlib import Path

ITEMS = "ABCDE"


def check(data):
    if sorted(data["目录"]) != list(ITEMS) or sorted(data["首选件数"]) != [
        f"{i:02}" for i in range(1, 11)
    ]:
        raise ValueError("须保留五款和十店")
    for key in ("预算元", "每款件数", "格数"):
        if type(data[key]) is not int or data[key] <= 0:
            raise ValueError(key)
    for name, cost, price, width in data["目录"].values():
        if not all(type(x) is int and x > 0 for x in (cost, price, width)) or price < cost:
            raise ValueError(name)
    for rows in data["首选件数"].values():
        if len(rows) != 6 or any(len(row) != 5 or any(
            type(x) is not int or x < 0 for x in row
        ) for row in rows):
            raise ValueError("每店六期，每期五个非负整数")


def usage(d, group):
    cost = sum(d["目录"][k][1] for k in group) * d["每款件数"]
    width = sum(d["目录"][k][3] for k in group)
    return {"占款元": cost, "用格": width}


def fits(d, group):
    u = usage(d, group)
    return u["占款元"] <= d["预算元"] and u["用格"] <= d["格数"]


def greedy(d, scores):
    order = "".join(sorted(ITEMS, key=lambda k: (-scores[k], k)))
    group = ""
    for k in order:
        if fits(d, group + k):
            group += k
    return {"榜": order, "入选": group, **usage(d, group)}


def settle(d, group, row, switch=False):
    demand = dict(zip(ITEMS, row))
    units = d["每款件数"]
    sales = {k: min(units, demand[k]) if k in group else 0 for k in ITEMS}
    moved = 0
    if switch:
        for src, dst in ("AB", "BA"):
            if src not in group and dst in group:
                moved = min(demand[src] // 2, units - sales[dst])
                sales[dst] += moved
    gross = sum(sales[k] * (d["目录"][k][2] - d["目录"][k][1]) for k in ITEMS)
    return {"售件": sales, "转购件": moved, "流失件": sum(row)-sum(sales.values()), "毛利元": gross}


def rank(d, history, weight):
    # 权重以四分之一为单位，各店历史等长，省去公共分母。
    totals = {s: dict(zip(ITEMS, map(sum, zip(*rows)))) for s, rows in history.items()}
    chain = {k: sum(t[k] for t in totals.values()) for k in ITEMS}
    return {s: greedy(d, {k: weight * len(history) * t[k] + (4-weight) * chain[k]
                          for k in ITEMS}) for s, t in totals.items()}


def compare(d, history, future, weight):
    plans = rank(d, history, weight)
    for s, plan in plans.items():
        plan["分期元"] = [settle(d, plan["入选"], r)["毛利元"] for r in future[s]]
        plan["合计元"] = sum(plan["分期元"])
    return {"十店元": sum(p["合计元"] for p in plans.values()), "门店": plans}


def experiment15(d, rows):
    def period(start, end):
        return {s: r[start:end] for s, r in rows.items()}

    scores = {w: compare(d, period(0, 2), period(2, 4), w)["十店元"] for w in range(5)}
    best = max(scores, key=scores.get)
    result = {"验证元": {f"{w}/4": v for w, v in scores.items()}, "本店权重": f"{best}/4"}
    for name, weight in (("统一", 0), ("分店", 4), ("学习", best)):
        run = compare(d, period(0, 4), period(4, 6), weight)
        stores = run["门店"]
        run["最低店"] = [s for s in stores if stores[s]["合计元"] ==
                      min(p["合计元"] for p in stores.values())]
        result[name] = run
    return result


def experiment16(d, stores):
    rows = stores["01"]
    forecast = [sum(col)//4 for col in zip(*rows[:4])]
    scores = {k: Fraction(settle(d, k, forecast)["毛利元"], d["目录"][k][3]) for k in ITEMS}
    plan = greedy(d, scores)
    groups = ["".join(g) for n in range(6) for g in combinations(ITEMS, n) if fits(d, g)]
    result = {"预测件": forecast, "每格元": {k: str(x) for k, x in scores.items()}, "排序": plan}
    for switch in (False, True):
        values = {g: settle(d, g, forecast, switch)["毛利元"] for g in groups}
        best = min(groups, key=lambda g: (-values[g], usage(d, g)["占款元"], g))
        case = {"可行毛利元": {g or "空架": v for g, v in values.items()}}
        for name, group in (("排序", plan["入选"]), ("组合", best)):
            case[name] = {"入选": group, **usage(d, group),
                          "预计": settle(d, group, forecast, switch),
                          "第五期": settle(d, group, rows[4], switch)}
        result["半数转购" if switch else "不转购"] = case
    return result


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("chapter", choices=["15", "16"])
    parser.add_argument("sample", nargs="?", type=Path, default=Path(__file__).with_name("sample.json"))
    args = parser.parse_args()
    data = json.loads(args.sample.read_text(encoding="utf-8"))
    check(data)
    # 规划阶段仅传递目录和容量，隔离需求时间序列。
    stores = data.pop("首选件数")
    result = (experiment15 if args.chapter == "15" else experiment16)(data, stores)
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
