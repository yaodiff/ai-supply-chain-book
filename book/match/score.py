"""只用已结算的账本评分，金额单位为分。"""
from statistics import mean, median

GROUPS = {"A": ("mean7", "rule"), "B": ("tree", "rule"),
          "C": ("mean7", "opt"), "D": ("tree", "opt")}
FLOORS = (90, 95, 98)


def distribution(values):
    ordered = sorted(values)
    if not ordered or len(ordered) % 4:
        raise ValueError("本表只统计完整的四等份")
    return dict(mean=mean(ordered), median=median(ordered),
                worst_quarter=mean(ordered[:len(ordered)//4]), minimum=ordered[0])


def paired(group):
    delta = {g: row["delta_cents"] for g, row in group.items()}
    diffs = {f"{x}-{y}": delta[x] - delta[y] for x, y in ("BA", "DC", "CA", "DB", "DA")}
    diffs["interaction"] = diffs["D-C"] - diffs["B-A"]
    return diffs


def summarize(cases):
    pairs = {name: paired(group) for name, group in cases.items()}
    comparisons = {}
    for key in next(iter(pairs.values())):
        values = [p[key] for p in pairs.values()]
        comparisons[key] = dict(**distribution(values), positive=sum(x > 0 for x in values),
                                negative=sum(x < 0 for x in values))
    groups = {}
    for g in GROUPS:
        rows = [case[g] for case in cases.values()]
        demand = sum(r["demand"] for r in rows)
        sold = sum(r["sold"] for r in rows)
        violations = sum(bool(r["violations"]) for r in rows)
        floors = {}
        for floor in FLOORS:
            below, eligible = [], []
            for key, case in cases.items():
                r = case[g]
                if not r["demand"]:
                    continue
                if 100 * r["sold"] < floor * r["demand"]:
                    below.append(key)
                elif not r["violations"]:
                    eligible.append(key)
            floors[str(floor)] = dict(below=below, eligible=eligible)
        groups[g] = dict(
            delta_cents=distribution([r["delta_cents"] for r in rows]),
            worst_case=min(cases, key=lambda k: cases[k][g]["delta_cents"]),
            runs=len(rows), violation_runs=violations, violation_rate=violations/len(rows),
            demand=demand, sold=sold, service=sold/demand if demand else None,
            no_demand=sum(not r["demand"] for r in rows), floors=floors,
            wasted=sum(r["wasted"] for r in rows),
            shortage_days=sum(r["shortage_days"] for r in rows),
            min_cash_cents=min(r["min_cash_cents"] for r in rows))
    return dict(groups=groups, paired_cents=pairs, differences_cents=comparisons)
