"""按首次入库日分组。成交确认与收款在本例同时发生。"""
import argparse
import csv
import json
from datetime import date
from fractions import Fraction
from pathlib import Path
from statistics import mean, median

START = date(2026, 5, 1)
END = date(2026, 5, 31)
HORIZON = 20


def rows(path):
    with path.open(encoding="utf-8-sig", newline="") as f:
        yield from csv.DictReader(f)


def load(folder):
    cars, sales, copies = {}, {}, []
    for row in sorted(rows(folder / "cars.csv"), key=lambda r: r["记录日"]):
        day = date.fromisoformat(row["记录日"])
        if day > END:
            continue
        key = row["车号"]
        for col in ("公里", "收车本金元"):
            row[col] = int(row[col])
            if row[col] < 0:
                raise ValueError(col)
        if key in cars:
            first = cars[key]
            if day == first["日"]:
                for col in ("款型", "检测", "公里", "收车本金元"):
                    if row[col] != first[col]:
                        raise ValueError(
                            f"{key} {day.isoformat()} 同日首检资料冲突：{col}")
            copies.append([key, day.isoformat()])
            continue
        row["日"] = day
        cars[key] = row
    for row in rows(folder / "sales.csv"):
        day = date.fromisoformat(row["成交确认日"])
        if day > END:
            continue
        key = row["车号"]
        price = int(row["成交元"])
        if key in sales or day < cars[key]["日"] or price <= 0:
            raise ValueError(f"请核实成交 {key}")
        sales[key] = day, price
    cohort = {k: v for k, v in cars.items() if v["日"] >= START}
    if not cohort:
        raise ValueError("观察期没有新车")
    return cars, sales, copies, cohort


def estimate(cars, sales, copies, cohort, radius):
    train = {k: cars[k] for k, (d, _) in sales.items() if d < START}
    detail = {}
    for key, x in cohort.items():
        peers = [k for k, v in train.items()
                 if (v["款型"], v["检测"]) == (x["款型"], x["检测"])]
        ranking = sorted((abs(cars[k]["公里"] - x["公里"]), k) for k in peers)
        close = [(d, k) for d, k in ranking if d <= radius][:2]
        valid = x["检测"] in ("甲", "乙") and bool(x["款型"])
        base = median(sales[k][1] for k in peers) if valid and len(peers) >= 2 else None
        near = mean(sales[k][1] for d, k in close) if valid and len(close) == 2 else None
        reason = ("需专检或资料不全" if not valid else "同款同级不足两车" if base is None
                  else "里程窗内不足两车" if near is None else "同款同级且窗内最近两车")
        detail[key] = {"预测日": x["日"].isoformat(), "检测": x["检测"],
                       "同组": sorted(peers), "窗内前二_公里差与车号": close if valid else [],
                       "基准": base, "近邻": near, "近邻判定": reason}
    # 全部预测完成再揭晓五月结果。
    for k, row in detail.items():
        row["成交"] = sales[k][1] if k in sales else None
    stats = {}
    for method in ("基准", "近邻"):
        covered = [k for k, r in detail.items() if r[method] is not None]
        scored = [k for k in covered if k in sales]
        common = [k for k in scored if detail[k]["近邻"] is not None]

        def mae(keys):
            return mean(abs(detail[k][method] - sales[k][1]) for k in keys) if keys else None

        stats[method] = {"覆盖": len(covered), "覆盖率": len(covered) / len(detail),
                         "可评分": scored, "平均绝对误差元": mae(scored),
                         "共同评分": common, "共同平均绝对误差元": mae(common)}
    return {"训练截止开区间": START.isoformat(), "观察截至": END.isoformat(),
            "忽略重登": copies, "训练车": sorted(train), "半径公里": radius,
            "留出数": len(detail), "已售数": len(cohort.keys() & sales.keys()),
            "逐车": detail, "对照": stats}


def survival(cohort, sales):
    obs = {}
    for k, x in cohort.items():
        stop = sales[k][0] if k in sales else END
        obs[k] = {"天": (stop - x["日"]).days, "售出": k in sales,
                  "占款元": 0 if k in sales else x["收车本金元"]}
    sold = [v["天"] for v in obs.values() if v["售出"]]
    risk, prev, prob, area = len(obs), 0, Fraction(1), Fraction(0)
    curve = []
    for t in sorted({v["天"] for v in obs.values()}):
        group = [v for v in obs.values() if v["天"] == t]
        events = sum(v["售出"] for v in group)
        censored = len(group) - events
        area += (min(t, HORIZON) - min(prev, HORIZON)) * prob
        prob *= Fraction(risk - events, risk)
        curve.append({"天": t, "风险集辆": risk, "售": events, "删失": censored,
                      "仍在库比例": str(prob)})
        risk -= events + censored
        prev = t
    supported = prev >= HORIZON or not prob
    return {"截至": END.isoformat(), "逐车": obs, "已售辆": len(sold),
            "未售辆": len(obs) - len(sold), "未售本金元": sum(v["占款元"] for v in obs.values()),
            "已售均值天": mean(sold) if sold else None, "曲线": curve,
            "限制天数": HORIZON, "受限平均天": float(area) if supported else None}


def main():
    p = argparse.ArgumentParser()
    p.add_argument("chapter", choices=["26", "27"])
    p.add_argument("--data", type=Path, default=Path(__file__).parent)
    p.add_argument("--radius", type=int, default=10000)
    args = p.parse_args()
    if args.radius < 0:
        p.error("里程半径不能为负")
    cars, sales, copies, cohort = load(args.data)
    out = (estimate(cars, sales, copies, cohort, args.radius) if args.chapter == "26"
           else survival(cohort, sales))
    print(json.dumps(out, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
