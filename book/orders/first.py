"""只用题面检查首单对照表。保留读者的答案，不替读者填写。"""
import argparse
import csv
import re
from fractions import Fraction
from math import ceil
from pathlib import Path

from common import scenario


HEADER = ["七日均值", "后天到", "明天到"]
FIELDS = ["到货前余量（瓶）", "到货日缺口（瓶）", "签单（箱）", "货款（元）", "签后可用（元）", "理由"]
HINTS = [
    "从 24 瓶开始，先数新货到店前要卖几天。平均数先别取整。",
    "用到货当天的预计销量减去旧货余量。旧货够卖时，缺口按零算。",
    "只对缺口按箱向上取整，再和预算能买的整箱数取小。",
    "检查计价单位。每箱 6 瓶，一箱的货款是 36 元。",
    "从开门前可用款扣除本单货款。签单就占额度，不用等到付款日。",
]


def first_order(lead):
    """独立用分数算本章首单。现货在两种交期内均有效，未签过其他订单。"""
    shop = scenario(demand=[])
    mean = Fraction(sum(shop["history"][-7:]), 7)
    old = max(0, shop["stock"] - mean * lead)
    short = max(0, mean - old)
    cost = shop["box"] * shop["cost_cents"]
    boxes = min(ceil(Fraction(short, shop["box"])), shop["cash_cents"] // cost)
    due = boxes * cost
    return old, short, boxes, Fraction(due, 100), Fraction(shop["cash_cents"] - due, 100)


def first_issue(rows):
    if (len(rows) != len(FIELDS) + 1 or rows[0] != HEADER or
            any(len(row) != 3 or row[0] != label for row, label in zip(rows[1:], FIELDS))):
        return "请使用三列首单对照表，保留原来的标题、行名和顺序。"
    for col, lead in [(1, 2), (2, 1)]:
        for line, expected in enumerate(first_order(lead), start=1):
            label = f"“{HEADER[col]}”的“{FIELDS[line-1]}”"
            entry = rows[line][col].strip()
            if not entry:
                return label + "还没填。"
            if not re.fullmatch(r"[0-9]{1,12}(?:[./][0-9]{1,12})?", entry):
                return label + "请用非负数字或分数，不带单位、千分位或公式。"
            try:
                value = Fraction(entry)
            except ZeroDivisionError:
                return label + "的分母不能是零。"
            # 估计数可保留两位小数，箱数和两项金额须准确。
            tolerance = Fraction(1, 200) if line <= 2 and expected else 0
            if abs(value - expected) > tolerance:
                return label + "需要重算。" + HINTS[line - 1]
        if not rows[-1][col].strip():
            return f"请给“{HEADER[col]}”写一句理由，说明现货能否撑到到货日收摊。"
    return None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("sheet", type=Path, help="填好的首单对照表，另存为 UTF-8 CSV")
    args = parser.parse_args()
    try:
        with args.sheet.open(encoding="utf-8-sig", newline="") as f:
            problem = first_issue(list(csv.reader(f, strict=True)))
    except OSError:
        raise SystemExit("文件打不开。请检查文件名和所在目录。")
    except (UnicodeError, csv.Error):
        raise SystemExit("表格读不出来。请另存为 UTF-8 编码的逗号分隔 CSV。")
    if problem:
        raise SystemExit(problem)
    print("两列数字都对上了。理由栏只检查是否填写，请自行核对理由。")


if __name__ == "__main__":
    main()
