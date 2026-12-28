"""从 book 目录运行 python3 -m cars 10 或 python3 -m cars 11。"""
import argparse
import json
from datetime import date
from fractions import Fraction
from statistics import median

# 同日快照。列为车辆、车型配置、年款、公里、检测等级、挂牌元。
LISTINGS = (
    ("A", "桥1舒适", 2022, 49000, "乙", 98000),
    ("A", "桥1舒适", 2022, 49000, "乙", 98000),
    ("B", "桥1舒适", 2022, 52000, "乙", 100000),
    ("C", "桥1舒适", 2022, 55000, "乙", 102000),
    ("D", "桥1豪华", 2022, 51000, "乙", 108000),
    ("E", "桥1舒适", 2021, 51000, "乙", 96000),
    ("F", "桥1舒适", 2022, 66000, "乙", 93000),
    ("G", "桥1舒适", 2022, 50000, None, 95000),
)


def screen(rows, grade="乙", repair=3000, fees=2000):
    unique, excluded, kept = {}, {}, {}
    repeats = 0
    reasons = []
    for key, *data in rows:
        if not key or key == "T":
            reasons.append("核对车辆身份")
        elif key in unique:
            if data != unique[key]:
                reasons.append(f"核对{key}冲突记录")
            else:
                repeats += 1
        else:
            unique[key] = data
    for key, (model, year, km, condition, price) in unique.items():
        if model != "桥1舒适":
            excluded[key] = "配置"
        elif year != 2022:
            excluded[key] = "年款"
        elif km is None or abs(km - 50000) > 5000:
            excluded[key] = "里程"
        elif not grade or condition != grade:
            excluded[key] = "车况"
        elif price is None or price <= 0:
            excluded[key] = "挂牌价"
        else:
            kept[key] = price
    if not grade:
        reasons.append("补目标车检测报告")
    if repair is None:
        reasons.append("补整备工单及费用上限")
    if fees is None:
        reasons.append("补其他费用明细及首30天持有成本覆盖范围")
    if len(kept) < 3:
        reasons.append("补足三辆独立可比车")
    return {"重复条数": repeats, "排除": excluded, "入选": kept, "拒收原因": reasons,
            "参考中位元": None if reasons else median(kept.values())}


def money(value):
    return f"{float(value):.2f}"


def quote(day, repair, reference):
    if day not in (30, 90):
        raise ValueError("本例只设两个售出日")
    sale = 94000 - 940 * ((day - 30) // 30)
    k = Fraction(12 * (day - 30), 36500)
    fees, target, ask, original = 2000, 5000, 83000, 84000

    def limit(goal):
        return (sale - fees - goal) / (1 + k) - repair

    def profit(price):
        return sale - fees - (price + repair) * (1 + k)

    cap = limit(target)
    return {"车号": "T", "参考挂牌元": reference, "假设售出日": day,
            "假设成交元": sale, "整备元": repair, "含首30天费用元": fees,
            "额外年率百分数": 12, "目标利润元": target, "目标上限元": money(cap),
            "保本上限元": money(limit(0)), "目标整元上限": int(cap // 1),
            "原报价元": original, "原报价额外利息元": money((original + repair) * k),
            "原报价利润元": money(profit(original)), "要价元": ask,
            "要价利润元": money(profit(ask)), "要价判断": "达标" if ask <= cap else "拒收"}


def acquisition():
    check = screen(LISTINGS)
    cases = [screen(LISTINGS[:3]), screen(LISTINGS, grade=None),
             screen(LISTINGS, repair=None), screen(LISTINGS, fees=None)]
    return {"样本": "合成挂牌第一版", "筛选": check, "拒收案例": cases,
            "单据": [] if check["拒收原因"] else [
                quote(day, cost, check["参考中位元"])
                for cost in (3000, 5000) for day in (30, 90)]}


# 车号、入库日、模拟售出日、已付收车及整备合计元
STOCK = (("T", "2026-03-01", None, 87000),
         ("U", "2026-02-01", None, 70000),
         ("V", "2026-03-10", "2026-03-20", 60000))
CUTOFF = "2026-04-01"
ADVANCES = (0, 14, 21)


def snapshot(rows, cutoff):
    end = date.fromisoformat(cutoff)
    result = []
    seen = set()
    for key, start, sold, principal in rows:
        if key in seen:
            raise ValueError(f"车号重复，请核对库存：{key}")
        seen.add(key)
        first = date.fromisoformat(start)
        if first > end:
            continue
        last = date.fromisoformat(sold) if sold else None
        if last and last < first:
            raise ValueError("售出早于入库")
        closed = last is not None and last <= end
        result.append({"车号": key, "入库日": start, "截止日": cutoff,
                       "售出日": sold if closed else None,
                       "已观察天数": ((last if closed else end) - first).days,
                       "未售占款元": 0 if closed else principal})
    return result


def compare(car, advance, full, successor, remaining=90, saving=60, extra=250):
    if car["售出日"] or type(advance) is not int or not 0 <= advance <= remaining:
        raise ValueError("仅限未售车，提前整天数须在剩余等待期内")
    def cents(value):
        amount = Fraction(str(value)) * 100
        if amount.denominator != 1:
            raise ValueError("日金额最多精确到分")
        return int(amount)

    def yuan(amount):
        return amount // 100 if amount % 100 == 0 else amount / 100

    discount = 5000
    saved = cents(saving)
    opportunity = cents(extra) if full and successor else 0
    daily = saved + opportunity
    threshold = (discount * 100 + daily - 1) // daily if daily > 0 else None
    change = daily * advance - discount * 100
    return {**car, "原剩余天": remaining, "让利元": discount, "满位": "是" if full else "否",
            "后继可立即接续": "是" if successor else "否", "日节省元": yuan(saved),
            "日新增净贡献元": yuan(opportunity), "回本整天": threshold,
            "期内可回本": "是" if threshold is not None and threshold <= remaining else "否",
            "提前天": advance, "降后剩余天": remaining - advance,
            "节省元": yuan(saved * advance), "新增贡献元": yuan(opportunity * advance),
            "净变化元": yuan(change), "判断": "降价占优" if change > 0 else "持平" if not change else "等待占优"}


def repricing():
    cars = snapshot(STOCK, CUTOFF)
    return {"样本": "合成库存第一版", "库存": cars,
            "未售总占款元": sum(c["未售占款元"] for c in cars),
            "单据": [compare(cars[0], d, True, ready)
                   for d in ADVANCES for ready in (False, True)]}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("chapter", choices=("10", "11"))
    args = parser.parse_args()
    print(json.dumps(acquisition() if args.chapter == "10" else repricing(),
                     ensure_ascii=False, indent=2))
