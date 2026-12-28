"""从书根执行 python3 -B -m buffer 19。"""
import argparse
import json
from collections import deque
from math import ceil
from fractions import Fraction

HISTORY = [4, 5, 4, 5, 6, 9, 2, 3, 4, 5, 4, 7, 10, 2,
           5, 3, 5, 4, 6, 8, 4, 4, 6, 3, 4, 5, 11, 2]
FUTURE = [4, 4, 5, 3, 7, 10, 2, 4, 5, 4, 4, 6, 9, 3]


def replay(days, lead, stock, skip=0):
    """每售一件即补一件，同日订单合并。跳过的日期仍推进状态。"""
    pipe = deque([0] * lead)
    hand = stock
    rows = []
    for day, need in enumerate(days, 1):
        arrived = pipe.popleft()
        hand += arrived
        sold = min(hand, need)
        hand -= sold
        pipe.append(sold)
        transit = sum(pipe)
        assert hand + transit == stock
        if day > skip:
            rows.append([day, need, arrived, sold, need - sold, hand, transit])
    return rows


def metrics(rows, goal, cost):
    n = len(rows)
    demand, _, sold, lost, hand, transit = map(sum, list(zip(*rows))[1:])
    clean = sum(r[4] == 0 for r in rows)
    return dict(需求=demand, 即供=sold, 缺货=lost, 无缺货日=clean, 天数=n,
                满足率百分比=round(100 * sold / demand, 4),
                周期服务百分比=round(100 * clean / n, 4),
                达标=100 * sold >= goal * demand,
                日均现货=round(hand / n, 4), 日均在途=round(transit / n, 4),
                现货占款元=round(cost * hand / n, 2),
                在途占款元=round(cost * transit / n, 2),
                总占款元=round(cost * (hand + transit) / n, 2))


def fit(history, lead, goal):
    windows = [sum(history[i:i + lead]) for i in range(len(history) - lead + 1)]
    mean = Fraction(sum(history) * lead, len(history))
    # 连续窗口最大值足以覆盖每天。逐点回放保留缺货对后续订单的影响。
    for stock in range(1, max(windows) + 1):
        sold = sum(row[3] for row in replay(history, lead, stock))
        if sold * 100 >= goal * sum(history):
            return mean, windows, stock
    raise AssertionError("历史窗口上界不足")


def experiment(history, future, leads, goal, cost, detail):
    results = []
    for lead in leads:
        mean, windows, chosen = fit(history, lead, goal)
        for name, stock in [('均值', ceil(mean)), ('经验', chosen)]:
            train = replay(history, lead, stock)
            test = replay(history + future, lead, stock, len(history))
            item = dict(交期天=lead, 方法=name, 交期需求均值=float(mean),
                        补货点=stock - 1, 目标库存位置=stock,
                        相对均值余量=round(float(stock - mean), 4),
                        历史=metrics(train, goal, cost), 未来=metrics(test, goal, cost))
            if detail:
                item.update(历史交期需求=windows, 历史明细=train, 未来明细=test)
            results.append(item)
    out = dict(目标百分比=goal, 单件元=cost, 历史需求=history, 未来需求=future, 结果=results)
    if detail:
        out['日表列'] = ['日序', '需求', '到货', '即供兼新订', '缺货', '日末现货', '日末在途']
    return out


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('chapter', choices=['19'])
    parser.add_argument('--history', nargs='+', type=int, default=HISTORY)
    parser.add_argument('--future', nargs='+', type=int, default=FUTURE)
    parser.add_argument('--leads', nargs='+', type=int, default=[2, 4])
    parser.add_argument('--goal', type=int, default=95)
    parser.add_argument('--cost', type=int, default=12)
    parser.add_argument('--detail', action='store_true')
    a = parser.parse_args()
    if (min(a.history + a.future) < 0 or not sum(a.history) or not sum(a.future)
            or not 1 <= a.goal <= 100 or a.cost <= 0
            or min(a.leads) < 1 or max(a.leads) > len(a.history)):
        parser.error('需求非负且各段合计为正，交期为1至历史天数，目标1至100，单价为正')
    print(json.dumps(experiment(a.history, a.future, a.leads, a.goal, a.cost, a.detail),
                     ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
