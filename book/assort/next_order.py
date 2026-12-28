"""从 book 运行 python3 -B -m assort.next_order --tea 3 --minimum 17。"""
import argparse
from itertools import combinations
import json
from pathlib import Path

from .__main__ import ITEMS, fits, settle, usage


def plan(catalog, history, minimum):
    """只看刚结束的四期。优先毛利，其次少占款，最后按字母排序。"""
    forecast = [sum(values) // 4 for values in zip(*history[-4:])]
    offers = []
    for size in range(len(ITEMS) + 1):
        for group in combinations(ITEMS, size):
            code = ''.join(group)
            if not fits(catalog, code):
                continue
            ledger = settle(catalog, code, forecast, switch=True)
            sold = sum(ledger['售件'].values())
            if sold >= minimum:
                offers.append(dict(陈列=code, 服务人数=sold, 毛利元=ledger['毛利元'],
                                   **usage(catalog, code)))
    offers.sort(key=lambda row: (-row['毛利元'], row['占款元'], row['陈列']))
    return forecast, offers


def replay(tea, minimum):
    data = json.loads(Path(__file__).with_name('sample.json').read_text(encoding='utf-8'))
    # 第五期原单只看前四期。第五期客流来自本题另设的场景，不读样本第六期。
    history = data.pop('首选件数')['01'][:4]
    old, orders = plan(data, history, 0)
    locked = orders[0]
    observed = [*old[:4], tea]
    actual = settle(data, locked['陈列'], observed, switch=True)
    new, offers = plan(data, history + [observed], minimum)
    return {
        '第五期预测': old, '已签': locked, '第五期实际首选': observed, '原单实际毛利元': actual['毛利元'],
        '第六期预测': new, '最低服务人数': minimum,
        '第六期新单': offers[0] if offers else None,
        '最高毛利并列': [x for x in offers if x['毛利元'] == offers[0]['毛利元']],
    }


def main():
    parser = argparse.ArgumentParser(description='先核第五期原单，再用最近四期重排第六期。金额为元。')
    parser.add_argument('--tea', type=int, choices=[3, 4, 5], default=3, help='第五期实际首选茶干的人数')
    parser.add_argument('--minimum', type=int, default=0, help='第六期最少服务人数，0 表示不限')
    args = parser.parse_args()
    if args.minimum < 0:
        parser.error('最低服务人数不能为负')
    print(json.dumps(replay(args.tea, args.minimum), ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
