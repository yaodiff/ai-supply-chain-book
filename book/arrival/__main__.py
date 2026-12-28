"""从 book 目录运行 python3 -m arrival 33 或 34。只在输出时舍入。"""
import argparse
from collections import Counter
import csv
from fractions import Fraction
from itertools import combinations
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
MARGIN, LATE = 8 * 4, 6
BASE = Fraction(4, 5)


def records(filename):
    with (HERE / filename).open(encoding='utf-8-sig', newline='') as f:
        return list(csv.DictReader(f))


def number(x):
    return round(float(x), 9)


def net(p, fare):
    """p 取概率时算签前期望，取实际的 1 或 0 时算一趟发车的净增。"""
    return MARGIN * p - fare - LATE * (1 - p)


def replay(rows, last_fare=24):
    if [r['日'] for r in rows] != [str(i) for i in range(1, 11)]:
        raise ValueError('试运单应按日期排列，十天各有一张。')
    result = {}
    for rule in ('固定', '更新'):
        daily, hits = [], 0
        brier = profit = sent = 0
        for i, r in enumerate(rows):
            fare = last_fare if i == len(rows) - 1 else 24
            p = BASE if rule == '固定' else Fraction(4 + hits, 5 + i)
            ev = net(p, fare)
            send = ev > 0
            # 日初的计算到此结束。两条规则都能在收盘后看到独立试运线的签收。
            if r['签收'] not in ('准时', '晚到'):
                raise ValueError('试运线必须每天都发车且有签收记录。')
            y = int(r['签收'] == '准时')
            gain = net(y, fare) if send else 0
            loss = (p - y) ** 2
            daily.append({'日': i + 1, '此前准时': hits, '概率': str(p),
                          '运费元': number(fare), '预期元': number(ev),
                          '建议': '发' if send else '停', '试运签收': r['签收'],
                          '平方误差': number(loss), '回放净增元': number(gain)})
            sent += send
            hits += y
            brier += loss
            profit += gain
        result[rule] = {'派车次数': sent, '累计净增元': number(profit),
                        '平均平方误差': number(brier / len(rows)), '逐日': daily}
    return result


def evaluate(rows, fare=24):
    if len({r['机会'] for r in rows}) != len(rows):
        raise ValueError('机会编号重复。')
    batches = {'旧单': [], '抽签': []}
    for r in rows:
        status = (r['发车'], r['签收'])
        if status not in {('是', '准时'), ('是', '晚到'), ('否', '')}:
            raise ValueError('发车要有签收，停发的签收须留空。')
        batches[r['批次']].append(r['签收'])
    old, trial = batches.values()
    if len(old) != 10 or old.count('') != 4 or len(trial) != 8 or trial.count('') != 4:
        raise ValueError('请核对旧单、抽签的批次和张数。')
    missing = old.count('')
    sample = [s for s in trial if s]
    gain = sum(net(int(s == '准时'), fare) for s in sample)
    possible = [k * net(1, 24) + (missing - k) * net(0, 24) for k in range(missing + 1)]
    left = len(trial) - len(sample)
    return {'旧单': {'共同已发': len(old) - missing, '共同准时': old.count('准时'),
                   '原来停发': missing, '新增准时趟数从零起对应增量元': possible,
                   '增量范围元': [min(possible), max(possible)]},
            '抽签': {'合格机会': len(trial), '抽中': len(sample), '准时': sample.count('准时'),
                   '试发运费元': number(fare), '样本净增元': number(gain),
                   '每个合格机会估计元': number(Fraction(gain) / len(sample)),
                   '八次全发合计可能范围元': [number(gain + left * net(y, fare)) for y in (0, 1)]}}


def redraw(batch, assumed, fare):
    """只在假想世界里遍历所有等概率抽法。不为任何停发编号补写签收。"""
    n, m = batch['合格机会'], batch['抽中']
    if not 0 <= assumed <= n - m:
        raise ValueError('假设准时趟数不能超过原来未抽中的机会数。')
    hits = batch['准时'] + assumed
    # 编号各不相同。只决定其中几个准时，互换编号不改变组合数。
    counts = Counter(sum(i < hits for i in drawn) for drawn in combinations(range(n), m))
    full = hits * net(1, fare) + (n - hits) * net(0, fare)
    total, wrong = 0, 0
    cases = []
    for k, ways in sorted(counts.items()):
        sample = k * net(1, fare) + (m - k) * net(0, fare)
        estimate = sample * Fraction(n, m)
        total += ways * estimate
        if (estimate > 0) != (full > 0):
            wrong += ways
        cases.append({'抽中准时': k, '抽法数': ways, '样本净增元': number(sample),
                      '全发估计元': number(estimate)})
    return {'假设未抽中者准时趟数': assumed, '假设全批准时趟数': hits,
            '假设全发净增元': number(full), '等概率抽法数': sum(counts.values()),
            '按抽法平均的全发估计元': number(total / sum(counts.values())),
            '以净增为正才全发时选错的抽法数': wrong, '逐种结果': cases}


def main():
    parser = argparse.ArgumentParser(description='对照合成派车单，金额单位为元。')
    parser.add_argument('chapter', choices=('33', '34'))
    parser.add_argument('--fare', default='24', help='只改第 33 章第十天或第 34 章抽签批的运费')
    parser.add_argument('--assume-on-time', type=int, choices=range(5),
                        help='仅第 34 章，假设 B 批未抽中的四趟里有几趟准时，再枚举所有抽法')
    args = parser.parse_args()
    if args.assume_on_time is not None and args.chapter != '34':
        parser.error('只有第 34 章的 B 批有未抽中的机会。')
    try:
        fare = Fraction(args.fare)
    except (ValueError, ZeroDivisionError):
        parser.error('运费请填元。')
    if fare < 0 or (fare * 100).denominator != 1:
        parser.error('运费不能为负，最小单位为分。')
    if args.chapter == '33':
        output = replay(records('receipts.csv'), fare)
    else:
        output = evaluate(records('dispatch.csv'), fare)
        if args.assume_on_time is not None:
            output['假设重抽，原账不变'] = redraw(output['抽签'], args.assume_on_time, fare)
    print(json.dumps(output, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
