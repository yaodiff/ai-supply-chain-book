"""以百分之一销量指数为计算单位。样本来源和许可见 01.md。"""
import argparse
import csv
import hashlib
import json
import random
import re
from collections import defaultdict
from pathlib import Path
from statistics import mean, median

TRAIN_DATES = ("2024-06-26", "2024-06-27", "2024-06-28", "2024-06-29")
CHECK_DATES = ("2024-06-30", "2024-07-01", "2024-07-02")
CUTOFF = TRAIN_DATES[-1]
WIDTH = 3
BASE = Path(__file__).resolve().parent
# reproduce.py 按 sample.sql 的顺序导出的原表。评分前恢复相同的行序和小数位。
SAMPLE_DIGEST = "96ef396f8e773b5343d0df7c86dc6c476fd82cf861e268354640ce14eea6d8c6"


def hundredths(cell):
    """精确读到百分之一点。表格另存的 0.1 和 0.10 等价，0.101 不能舍入。"""
    m = re.fullmatch(r"([0-9]+)(?:[.]([0-9]{1,2})0*)?", cell)
    if not m:
        raise ValueError("销量请填非负数，最小单位为 0.01 点")
    return int(m[1]) * 100 + int((m[2] or "").ljust(2, "0"))


def verified_sample():
    """只给原题评分使用。核对的就是随后参与评分的记录，不重复打开文件。"""
    header = ["city", "store", "product", "date", *map(str, range(6, 22))]
    records = {}
    with (BASE / "sample.csv").open(encoding="utf-8-sig", newline="") as f:
        rows = csv.reader(f, strict=True)
        if next(rows, None) != header:
            raise ValueError("请核对 sample.csv 的表头和 06 至 21 时的列序")
        for line, row in enumerate(rows, 2):
            if len(row) != len(header) or not all(re.fullmatch(r"[0-9]+", s) for s in row[:3]):
                raise ValueError(f"样本第 {line} 行的编号或列数不符")
            key = tuple(map(int, row[:3]))
            date = row[3]
            if date not in TRAIN_DATES + CHECK_DATES or (key, date) in records:
                raise ValueError(f"样本第 {line} 行的训练或检验日期超出约定或重复")
            records[key, date] = tuple(map(hundredths, row[4:]))

    digest = hashlib.sha256((",".join(header) + "\n").encode())
    ordered = []
    for (key, date), day in sorted(records.items()):
        ids = tuple(map(str, key))
        amounts = [f"{x // 100}.{x % 100:02d}" for x in day]
        digest.update((",".join([*ids, date, *amounts]) + "\n").encode())
        ordered.append((ids, date, day))
    if digest.hexdigest() != SAMPLE_DIGEST:
        raise ValueError("训练或检验数据与原表不符，已停止评分。请从随书实验包恢复 demand/sample.csv。"
                         "如只想改三格试算，请用 --seen 8 --assume 加三个假设值。")
    return ordered


def split():
    by_date = defaultdict(dict)
    check = []
    for key, date, day in verified_sample():
        if date in TRAIN_DATES:
            by_date[key][date] = day
        else:
            check.append((key, day))

    # 历史下标按训练日期生成，用于同距离时取较早的一天。
    train = {key: [days[d] for d in TRAIN_DATES] for key, days in by_date.items()}
    return train, check


def peak(history):
    return max(range(17 - WIDTH),
               key=lambda h: sum(sum(d[h:h + WIDTH]) for d in history))


def sell(day, stock):
    """售罄时只返回此前的完整流水和当小时已售下界。"""
    for h, qty in enumerate(day):
        if qty >= stock:
            return day[:h], stock
        stock -= qty
    return None


def neighbors(history, prefix):
    """以百分之一点累计，先比总差，再比按日期排好的训练日下标。"""
    ranked = []
    for i, day in enumerate(history):
        gaps = tuple(abs(a - b) for a, b in zip(day, prefix))
        ranked.append((sum(gaps), i, gaps))
    return sorted(ranked)


def estimate(history, prefix, lower, width, *, start=None):
    if start is None:
        start = len(prefix)
    if start < len(prefix) or any(len(day) < start + width for day in history):
        raise ValueError("预测时段与已知时段重叠或超出历史记录")
    nearest = [history[i] for _, i, _ in neighbors(history, prefix)[:2]]
    for h in range(start, start + width):
        floor = lower if h == start else 0
        yield (max(floor, median(d[h] for d in history)),
               max(floor, mean(d[h] for d in nearest)))


def summarize(errors, days):
    result = {"days": days, "hours": len(errors)}
    for name, column in zip(("median", "knn2"), zip(*errors)):
        result[name] = {"mae": round(mean(map(abs, column)) / 100, 6),
                        "bias": round(mean(column) / 100, 6)}
    return result


def run():
    train, check = split()
    rng = random.Random(101)
    result = {"series": len(train), "train_days": sum(map(len, train.values())),
              "test_days": len(check), "train_through": CUTOFF}
    for mode in ("random", "peak", "stock"):
        errors = []
        days = 0
        for key, truth in check:
            history = train[key]
            if mode == "stock":
                stock = round(0.6 * median(map(sum, history)))
                observed = sell(truth, stock)
                if observed is None:
                    continue
                prefix, lower = observed
                width = 16 - len(prefix)
            else:
                start = rng.randrange(17 - WIDTH) if mode == "random" else peak(history)
                prefix, lower, width = truth[:start], 0, WIDTH
            predictions = list(estimate(history, prefix, lower, width))
            for h, pair in enumerate(predictions, len(prefix)):
                errors.append(tuple(value - truth[h] for value in pair))
            days += 1
        result[mode] = summarize(errors, days)
    return result


# 一道能手算的课堂题。下标 8 对应 14 时，少看一格也不挪动预测时段。
CASE = ("0", "19", "117")
TEST_DAY = "2024-07-01"
TARGET = 14 - 6


def load_exercise(hours):
    """题单只含四个训练日和当天可见的小时。预测时不打开评分文件。"""
    with (BASE / "forms/01-near.csv").open(encoding="utf-8-sig", newline="") as f:
        names, *rows = csv.reader(f)
    if names != ["城市", "店", "商品", "日期", *map(str, range(6, 17))]:
        raise ValueError("请核对近邻题单的表头")
    by_day = {}
    for row in rows:
        if len(row) != len(names) or tuple(row[:3]) != CASE:
            raise ValueError("请核对近邻题单的店号、商品和列数")
        date, cells = row[3], row[4:]
        if date in by_day or date not in (*TRAIN_DATES, TEST_DAY):
            raise ValueError("题单出现重复日期或其他日期")
        if date == TEST_DAY:
            if any(cells[TARGET:]):
                raise ValueError("检验日的 14、15、16 时必须留空，先把答案与题目分开")
            cells = cells[:hours]
        if not all(re.fullmatch(r"[0-9]+[.][0-9]{2}", s) for s in cells):
            raise ValueError("可见格请用非负数，保留两位小数")
        by_day[date] = tuple(int(s.replace(".", "")) for s in cells)
    if len(by_day) != 5:
        raise ValueError("题单需要四个训练日和一个检验日")
    return [by_day[d] for d in TRAIN_DATES], by_day[TEST_DAY]


def answer(history, prefix):
    """揭晓时按日期和店商品匹配，避免拿改过条件的题去对原来的答案。"""
    records = {d: day[:TARGET + WIDTH] for k, d, day in verified_sample() if k == CASE}
    if [records[d] for d in TRAIN_DATES] != history or records[TEST_DAY][:len(prefix)] != prefix:
        raise ValueError("题单与原样本不对应，请恢复原题再评分")
    return records[TEST_DAY][TARGET:]


def explain(hours, reveal, assume=None):
    history, prefix = load_exercise(hours)
    rank = neighbors(history, prefix)
    prediction = list(estimate(history, prefix, 0, WIDTH, start=TARGET))

    def points(cells):
        return "  ".join(f"{v / 100:.2f}" for v in cells)

    print(f"城市 0 · 店 19 · 商品 117 · 7 月 1 日，取 06 时起的 {hours} 格。")
    print("小时起点  " + "    ".join(f"{h:02}" for h in range(6, 6 + hours)))
    print("当日可见  " + points(prefix))
    for total, i, gaps in rank:
        print(f"{TRAIN_DATES[i][5:]} 差  {points(gaps)}  合计 {total / 100:.2f}")
    print("同距取早，选 " + " 和 ".join(TRAIN_DATES[i] for _, i, _ in rank[:2]))
    print("预测时段  14    15    16 时")
    for _, i, _ in rank[:2]:
        print(f"{TRAIN_DATES[i][5:]} 值  " + points(history[i][TARGET:]))
    print("两日均值  " + points(p[1] for p in prediction))
    print("四日中位  " + points(p[0] for p in prediction))
    if assume is not None:
        truth = tuple(map(hundredths, assume))
        print("假设试算（未读取实售，不计入原题成绩）  " + points(truth))
    elif reveal:
        truth = answer(history, prefix)
        print("实售揭晓  " + points(truth))
    else:
        print("尚未读取实售。加 --reveal 核对这三格。")
        return
    for index, label in [(1, "两近邻"), (0, "中位数")]:
        errors = [abs(p[index] - t) for p, t in zip(prediction, truth)]
        print(f"{label}绝对误差  {points(errors)}  平均 {mean(errors) / 100:.6f}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="第 01 章 · 遮挡销量实验")
    parser.add_argument("chapter", choices=["01"])
    parser.add_argument("--seen", type=int, choices=[7, 8], help="从 06 时起看几格，固定估 14、15、16 时")
    scoring = parser.add_mutually_exclusive_group()
    scoring.add_argument("--reveal", action="store_true", help="估完后用随书原表核对实售")
    scoring.add_argument("--assume", nargs=3, metavar=("14时", "15时", "16时"),
                         help="给出三格假设值，只算假设下的误差，不读取实售")
    args = parser.parse_args()
    if (args.reveal or args.assume) and not args.seen:
        parser.error("请先用 --seen 8 或 --seen 7 指定题目")
    try:
        if args.seen:
            explain(args.seen, args.reveal, args.assume)
        else:
            print(json.dumps(run(), ensure_ascii=False, indent=2))
    except FileNotFoundError:
        parser.error("材料缺失。请下载并解压随书实验包，在 book 目录运行。预测用 01-near.csv，评分另需 sample.csv。")
    except csv.Error:
        parser.error("表格格式有误，请从实验包恢复原文件")
    except (ValueError, IndexError) as exc:
        parser.error(str(exc) if isinstance(exc, ValueError) else "题单或样本缺列，请检查下载文件")
