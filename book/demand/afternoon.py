"""第 01 章下午巡架实验。FreshRetailNet-50K，Yangyang Wang 等（2025），
Dingdong-Inc，CC BY 4.0。来源、许可链接和教学改动见 01.md。
"""
import argparse
import csv
import hashlib
import sys
from collections import defaultdict
from decimal import Decimal
from pathlib import Path

SAMPLE = Path(__file__).with_name("sample.csv")
DIGEST = "96ef396f8e773b5343d0df7c86dc6c476fd82cf861e268354640ce14eea6d8c6"
TRAIN = ("2024-06-26", "2024-06-27", "2024-06-28", "2024-06-29")
CHECK = ("2024-06-30", "2024-07-01", "2024-07-02")
LIMIT = Decimal("1")


def read_sample():
    if hashlib.sha256(SAMPLE.read_bytes()).hexdigest() != DIGEST:
        raise ValueError("请使用随书原版 sample.csv（包括原换行）")
    train = defaultdict(dict)
    check = {}
    with SAMPLE.open(encoding="utf-8", newline="") as source:
        rows = csv.reader(source)
        if next(rows) != ["city", "store", "product", "date", *map(str, range(6, 22))]:
            raise ValueError("小时列不符")
        for line, (city, store, item, day, *hours) in enumerate(rows, 2):
            key = (city, store, item)
            if len(hours) != 16 or day not in TRAIN + CHECK:
                raise ValueError(f"第{line}行日期或小时不符")
            record = (line, tuple(map(Decimal, hours[8:])))
            if day in TRAIN:
                if day in train[key]:
                    raise ValueError(f"第{line}行训练记录重复")
                train[key][day] = record
            else:
                if (key, day) in check:
                    raise ValueError(f"第{line}行验证记录重复")
                check[key, day] = record
    if len(train) != 24 or any(set(t) != set(TRAIN) for t in train.values()):
        raise ValueError("训练窗口不完整")
    if len(check) != 26 or any(k not in train for k, _ in check):
        raise ValueError("验证集不符")
    return train, check


def mask(train):
    return {k: [(t[d][0], t[d][1] if d in TRAIN[:2] else None) for d in TRAIN]
            for k, t in train.items()}


def predict(visible):
    estimates = {}
    for key, records in visible.items():
        totals = [sum(hours) for _, hours in records if hours is not None]
        estimates[key] = sum(totals) / len(records), sum(totals) / len(totals)
    return estimates


def slips(visible):
    out = csv.writer(sys.stdout, lineterminator="\n")
    out.writerow(["原行", "城市", "店", "商品", "训练日期", *range(14, 22),
                  "可见合计", "计零均值", "跳过均值", "计零查否", "跳过查否"])
    for key, records in visible.items():
        for day, (line, hours) in zip(TRAIN, records):
            cells = hours if hours is not None else ["遮"] * 8
            out.writerow([line, *key, day, *cells, *([""] * 5)])


def verify(train, check, estimates):
    # 只扰动遮挡区，验证答案不传给预测函数。
    changed = {k: {d: (n, h if d in TRAIN[:2] else (Decimal(99),) * 8)
                   for d, (n, h) in t.items()} for k, t in train.items()}
    if predict(mask(changed)) != estimates:
        raise ValueError("被遮小时影响了估计")
    if set(check) & {(k, d) for k in train for d in TRAIN}:
        raise ValueError("日期重叠")
    if len(estimates) != len(train):
        raise ValueError("训练组未全部出单")


def score(check, estimates):
    out = csv.writer(sys.stdout, lineterminator="\n")
    total = len(estimates) * len(CHECK)
    planned = [sum(v >= LIMIT for v in column) * len(CHECK)
               for column in zip(*estimates.values())]
    print("计划单数,计零提醒,跳过提醒,全查提醒,可评分,未评分")
    out.writerow([total, *planned, total, len(check), total - len(check)])
    out.writerow(["原行", "城市", "店", "商品", "验证日期", "下午实售",
                  "计零均值", "跳过均值", "计零查否", "跳过查否", "实售达线"])
    counts = [[0, 0, 0] for _ in range(3)]
    for (key, day), (line, hours) in check.items():
        actual = sum(hours)
        target = actual >= LIMIT
        values = estimates[key]
        calls = [v >= LIMIT for v in values]
        out.writerow([line, *key, day, f"{actual:.2f}", *(f"{v:.4f}" for v in values),
                      *("是" if b else "否" for b in [*calls, target])])
        for row, call in zip(counts, [*calls, True]):
            row[0] += call
            row[1] += target and not call
            row[2] += call and not target
    print("规则,提醒,漏报,误报")
    for name, row in zip(("计零", "跳过", "全查"), counts):
        out.writerow([name, *row])
    print("检查通过：训练与验证日期分离，24组均出单，384个遮挡值改为99后两种估计均不变。")


def compare_rounds(check, estimates, penalty):
    """只核两种规则决定不同的单子。未知流水保留为未知。"""
    added = set()
    for key, (zero, skip) in estimates.items():
        if skip < LIMIT <= zero:
            raise ValueError("发现撤销的提醒，不能只算新增单")
        if zero < LIMIT <= skip:
            added.update((key, day) for day in CHECK)
    known = added.intersection(check)
    hits = sum(sum(check[k][1]) >= LIMIT for k in known)
    unknown = len(added) - len(known)
    # 少漏一次省 penalty 分，但每次出动都花 1 分。
    low = hits * penalty - len(added)
    high = low + unknown * penalty
    print(f"每查一单扣 1 分，每漏一单扣 {penalty} 分。正数表示跳过遮挡少扣分。")
    print(f"新增 {len(added)} 单，其中可核 {len(known)} 单，达线 {hits} 单，未达线 {len(known)-hits} 单。")
    print(f"缺流水的 {len(estimates)*len(CHECK)-len(check)} 单中，两种决定不同的有 {unknown} 单。")
    print(f"只算可核的新增单，差额 {hits*penalty-len(known):+d} 分。")
    print(f"所有新增单合计，差额范围 {low:+d} 至 {high:+d} 分。")
    if low > 0:
        print("即使未知的新增单都未达线，跳过遮挡也占优。")
    elif high <= 0:
        print("即使未知的新增单全达线，跳过遮挡也不能严格胜出。")
    else:
        need = (-low) // penalty + 1
        print(f"未知的新增单中，至少 {need} 单达线，跳过遮挡才严格胜出。")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="下午巡架复核")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--slips", action="store_true", help="仅打印练习单")
    mode.add_argument("--miss", type=int, metavar="N", help="每漏一单扣 N 分，比较跳过遮挡与计零")
    args = parser.parse_args()
    if args.miss is not None and args.miss < 0:
        parser.error("扣分须为非负整数")
    history, answers = read_sample()
    inputs = mask(history)
    if args.slips:
        slips(inputs)
    else:
        frozen = predict(inputs)
        verify(history, answers, frozen)
        if args.miss is None:
            score(answers, frozen)
        else:
            compare_rounds(answers, frozen, args.miss)
