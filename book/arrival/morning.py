"""第 33 章加练。撤掉试运车，第九天停发，只凭头八趟签收报第十天的价。"""
import argparse
import csv
from fractions import Fraction
from itertools import islice
from pathlib import Path
import re


def count_chips(path):
    white, black = 4, 1
    with path.open(encoding='utf-8-sig', newline='') as source:
        rows = list(islice(csv.DictReader(source), 8))
    if [row.get('日') for row in rows] != [str(i) for i in range(1, 9)]:
        raise ValueError('请核对第 1 至 8 天的日期和顺序。')
    for row in rows:
        if row.get('签收') == '准时':
            white += 1
        elif row.get('签收') == '晚到':
            black += 1
        else:
            raise ValueError('前八天都已发车，签收须逐张核实。')
    return white, black


def quote(white, black, fare):
    probability = Fraction(white, white + black)
    # 准时多卖一箱，晚到额外扣六元。两种结果都要付车费。
    limit = 32 * probability - 6 * (1 - probability)
    return probability, limit, '发车' if fare < limit else '停发'


def main():
    parser = argparse.ArgumentParser(description='第九天停发。按分给第十天报价，打平不发。')
    parser.add_argument('--fare', default='23.80', help='第十天运费（元），默认 23.80')
    args = parser.parse_args()
    if not re.fullmatch(r'[0-9]{1,2}(?:[.][0-9]{1,2})?', args.fare) or Fraction(args.fare) > 40:
        parser.error('请填 0 到 40 元，最多两位小数，与书内试算范围相同。')
    fare = Fraction(args.fare)
    try:
        white, black = count_chips(Path(__file__).with_name('receipts.csv'))
    except ValueError as exc:
        parser.error(str(exc))
    print('第九天停发，净增 0 元，签收留空。第十天报价 ' + args.fare + ' 元。')
    for label, b in [('只用八张签收单', black), ('反例 · 把停发误填成晚到', black + 1)]:
        p, limit, decision = quote(white, b, fare)
        print(f'{label}  {white} 白 {b} 黑  准时率 {p}  打平车费 {limit} 元'
              f'  预期净增 {limit - fare} 元  {decision}')


if __name__ == '__main__':
    main()
