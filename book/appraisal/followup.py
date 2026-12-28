"""第 27 章纸笔加练。接续五月原账，六月只用命令行明示的假设。"""
import argparse
from datetime import date, timedelta
from fractions import Fraction
from pathlib import Path
import re

from .__main__ import HORIZON, load


def close_day(day, sold_today, line):
    """五月底仍在库的车均留到指定日期。当日仅 sold_today 交车，也可全未交。"""
    _, sales, _, cohort = load(Path(__file__).parent)
    if sold_today is not None and (sold_today not in cohort or sold_today in sales):
        raise ValueError('请填写五月底仍在库的本批车号')
    today = date(2026, 6, day)
    tomorrow = today + timedelta(days=1)
    rows = []
    for key, car in sorted(cohort.items()):
        if key in sales:
            end, note = sales[key][0], '五月已交'
        elif key == sold_today:
            end, note = today, '假设今日交车'
        else:
            end, note = None, '假设打烊仍在'
        # 打烊还在库，最早次日交车。每车只记头二十天。
        low = min(((end or tomorrow) - car['日']).days, HORIZON)
        high = low if end else HORIZON
        rows.append((key, note, low, high))
    low_sum = sum(x[2] for x in rows)
    high_sum = sum(x[3] for x in rows)
    # 直接用总车位天数和分数比，避免先把显示值取整。
    limit = line * len(rows)
    verdict = '复核' if low_sum > limit else '沿用' if high_sum <= limit else '还不能定'
    return rows, low_sum, high_sum, verdict


def main():
    parser = argparse.ArgumentParser(description='五月原账固定，另设六月打烊情景。只判断这批车头二十天的实际占位。')
    parser.add_argument('--june', type=int, choices=range(1, 16), default=12, help='六月的日期，1 至 15 日')
    parser.add_argument('--sold', help='假设当天只交这一辆车。省略表示五月余车全未交')
    parser.add_argument('--line', default='16', help='超过几天才复核，默认 16，可填两位小数')
    args = parser.parse_args()
    if not re.fullmatch(r'[0-9]{1,2}(?:[.][0-9]{1,2})?', args.line) or not 1 <= Fraction(args.line) <= 30:
        parser.error('复核线请填 1 至 30 天，至多两位小数')
    try:
        rows, low, high, verdict = close_day(args.june, args.sold, Fraction(args.line))
    except ValueError as exc:
        parser.error(str(exc))
    print(f'合成情景 · 6 月 {args.june} 日打烊 · 每车最多记 {HORIZON} 天')
    for key, note, least, most in rows:
        span = f'{least}' if least == most else f'{least} 至 {most}'
        print(f'{key}  {note}  {span} 天')
    count = len(rows)
    print(f'最短 {low} ÷ {count} = {low / count:g} 天，最长 {high} ÷ {count} = {high / count:g} 天')
    print(f'平均超过 {args.line} 天才复核。本次判断为「{verdict}」。')


if __name__ == '__main__':
    main()
