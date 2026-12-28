"""第 01 章，固定巡架名额。用 python3 -B -m demand.quota 6 先排班。

FreshRetailNet-50K，Yangyang Wang 等（2025），Dingdong-Inc，CC BY 4.0。
教学加工、样本筛选、许可链接见 01.md。只在 --reveal 时核对原样本。
"""
import argparse
import csv
import sys
from decimal import Decimal
from pathlib import Path

if __package__:
    from .afternoon import CHECK, LIMIT, TRAIN, mask, predict, read_sample
elif Path(__file__).with_name("afternoon.py").is_file():
    from afternoon import CHECK, LIMIT, TRAIN, mask, predict, read_sample
else:
    sys.exit("请在第 01 章「离线复核」下载随书实验包，解压后进入 book 目录，运行 python3 -B -m demand.quota 6。")

SHEET = Path(__file__).with_name("forms") / "01-afternoon.csv"
RULES = ("计零", "跳过")
HOURS = tuple(map(str, range(14, 22)))


def read_masked(sheet=SHEET):
    """只取练习单的编号、训练日期和八个小时。原行位置和手填栏不参加排名。"""
    days = {}
    with sheet.open(encoding="utf-8-sig", newline="") as source:
        for row in csv.DictReader(source):
            key = (row["城市"], row["店"], row["商品"])
            date = row["训练日期"]
            if not all(v.isdecimal() for v in key) or date not in TRAIN:
                raise ValueError("请核对练习单编号和训练日期")
            record = days.setdefault(key, {})
            if date in record:
                raise ValueError("练习单中有重复的训练日")
            cells = tuple(row[h] for h in HOURS)
            if date in TRAIN[:2]:
                hours = tuple(map(Decimal, cells))
                if not all(v.is_finite() and v >= 0 for v in hours):
                    raise ValueError("可见销量应为非负数")
            else:
                if cells != ("遮",) * 8:
                    raise ValueError("后两天下午必须全部遮住")
                hours = None
            # 与原练习共用 predict 的记录格式。无需查看原表行号。
            record[date] = (None, hours)
    if len(days) != 24 or any(set(t) != set(TRAIN) for t in days.values()):
        raise ValueError("需要 24 组完整的四天练习单")
    return {k: [t[d] for d in TRAIN] for k, t in days.items()}


def rank(estimates, column):
    """各自排序，同分按城市、门店、商品的数字编号依次升序。"""
    keys = sorted(estimates, key=lambda k: (-estimates[k][column], tuple(map(int, k))))
    return {k: i for i, k in enumerate(keys, 1)}


def plan(visible, quota):
    if not 0 <= quota <= len(visible):
        raise ValueError("每日名额超出候选数")
    values = predict(visible)
    ranks = [rank(values, i) for i in range(2)]
    rows = []
    for date in CHECK:
        for k in sorted(values, key=lambda key: tuple(map(int, key))):
            positions = tuple(r[k] for r in ranks)
            calls = tuple(i <= quota for i in positions)
            rows.append((k, date, positions, calls))
    return values, rows


def reveal(visible):
    """在班表排定后，核对题面与随书原表，只返回可评分的日期。"""
    train, check = read_sample()
    ref = mask(train)
    if visible.keys() != ref.keys() or any(
        [h for _, h in visible[k]] != [h for _, h in ref[k]] for k in ref
    ):
        raise ValueError("练习单与原样本不符，请先恢复题面")
    return {(k, date): (line, sum(hours)) for (k, date), (line, hours) in check.items()}


def outcome(called, actual):
    if actual is None:
        return "未入样"
    if actual >= LIMIT:
        return "命中" if called else "漏报"
    return "误报" if called else "未达线未查"


def write_sheet(values, rows, quota, answers):
    # 两份表同序。空白卷不带评分状态、验证行号或按结果挑出来的名单。
    out = csv.writer(sys.stdout, lineterminator="\n")
    out.writerow(["城市", "店", "商品", "排班日", "每日名额", "两天合计",
                  "计零名次", "跳过名次", "计零查否", "跳过查否",
                  "验证原行", "实售点", "计零核对", "跳过核对"])
    for k, date, positions, calls in rows:
        prefix = [*k, date, quota, f"{values[k][0] * 4:.2f}"]
        if answers is None:
            out.writerow([*prefix, *([""] * 8)])
            continue
        line, actual = answers.get((k, date), ("", None))
        out.writerow([*prefix, *positions, *("是" if c else "否" for c in calls),
                      line, "" if actual is None else f"{actual:.2f}",
                      *(outcome(c, actual) for c in calls)])


def report(values, rows, quota, answers):
    print(f"每天查 {quota} 单，连续 {len(CHECK)} 天。按店和商品分单，同店两种商品占两单。")
    print("城市 / 店 / 商品　计零估计和名次　跳过估计和名次")
    for k, date, pos, _ in sorted(rows, key=lambda r: r[2]):
        if date == CHECK[0]:
            print(" / ".join(k), *(f"{v:.4f}（第{i}）" for v, i in zip(values[k], pos)))
    print(f"两份班表决定不同的单数　{sum(c[0] != c[1] for _, _, _, c in rows)}")
    if answers is None:
        print("尚未打开评分样本。加 --reveal 核对。")
        return
    hot = sum(actual >= LIMIT for _, actual in answers.values())
    print(f"共 {len(rows)} 单，可评分 {len(answers)} 单，其中实售达线 {hot} 单。")
    for i, label in enumerate(RULES):
        picked = {(k, d) for k, d, _, calls in rows if calls[i]}
        seen = picked.intersection(answers)
        hit = sum(answers[k][1] >= LIMIT for k in seen)
        unknown = len(picked) - len(seen)
        print(f"{label}　查 {len(picked)} 单，其中可核 {len(seen)} 单，未入样 {unknown} 单。")
        print(f"可评分部分命中 {hit} 单，漏报 {hot - hit} 单，误报 {len(seen) - hit} 单。")
        if picked:
            print(f"若把未入样的达线情况分别按两端算，命中占比在 {hit}/{len(picked)} 到 "
                  f"{hit+unknown}/{len(picked)} 之间。")
        else:
            print("没有派单，不算命中占比。")


def main():
    parser = argparse.ArgumentParser(description="比较两种估计在相同巡架名额下的名单")
    parser.add_argument("quota", type=int, metavar="每日名额", help="0 到 24 的整数")
    parser.add_argument("--reveal", action="store_true", help="排完班再打开原样本评分")
    parser.add_argument("--csv", action="store_true", help="输出空白卷，加 --reveal 输出核对卷")
    args = parser.parse_args()
    if not 0 <= args.quota <= 24:
        parser.error("每日名额须为 0 到 24 的整数")
    visible = read_masked()
    values, rows = plan(visible, args.quota)
    answers = reveal(visible) if args.reveal else None
    (write_sheet if args.csv else report)(values, rows, args.quota, answers)


if __name__ == "__main__":
    try:
        main()
    except FileNotFoundError:
        sys.exit("未找到练习单或评分样本。请保留随书实验包的目录结构，解压后重试。")
    except (ValueError, KeyError, ArithmeticError) as exc:
        sys.exit(f"未能核对练习单，请检查表头、销量和样本版本。{exc}")
