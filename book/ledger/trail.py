"""十店 C07 的两对合成回放。按已签日账逐笔核算，不预测未来客流。"""
import argparse
import csv
import io
import json
from pathlib import Path
import re


def require(ok, message):
    if not ok:
        raise ValueError(message)


def read_rows(load, policy, action):
    stem = f'replay/C07-{policy}-{action}'
    ticket = json.loads(load(stem + '.json'))
    moves = [{'签法': '快进', '操作': '@book', '天数': 3},
             {'签法': '亲签', '操作': ['@book' if action == 'send' else '0']},
             {'签法': '快进', '操作': '@auto' if policy == 'model' else '@book', '天数': 86}]
    require(ticket['局号'] == 'C07' and ticket['分段'] == moves, f'{stem} 的进度与约定签法不同')
    def read_csv(name):
        return list(csv.reader(io.StringIO(load(name).decode('utf-8-sig'))))
    sheet = read_csv(stem + '.csv')
    require(len(sheet) == 91 and sheet[:5] == read_csv(f'forms/C07-d4-{action}.csv'),
            f'{stem} 请核对 90 天日账与前四天样单')
    cash, units = 3600, 205
    results = []
    for day, row in enumerate(sheet[1:], 1):
        label = f'{stem} 第 {day} 天'
        require(len(row) == 8 and row[0] == str(day), label + ' 行序或列数错误')
        sent = row[1] != '不发车'
        if sent:
            route = re.fullmatch(r'([甲乙丙丁戊己庚辛壬癸])→([甲乙丙丁戊己庚辛壬癸]) 8 件', row[1])
            require(route and route[1] != route[2], label + ' 发车栏有误')
        note = re.fullmatch(r'(准时签收。|晚到，付 6 元，明早收 8 件。|)采购 (\d+) 箱，售 (\d+)/(\d+) 件，缺 (\d+) 件。'
                            r'采购在途 (\d+) 件 · 调拨在途 (\d+) 件', row[2])
        require(note and bool(note[1]) == sent, label + ' 结账明细与发车栏不符')
        boxes, sold, need, missed, road, truck = map(int, note.groups()[1:])
        late = int(note[1].startswith('晚到'))
        require(sold + missed == need and truck == late * 8 and road % 8 == 0, label + ' 件数不符')
        cash += sold * 10 - boxes * 48 - sent * 12 - late * 6
        units += boxes * 8 - sold
        stock = units - road - truck
        total = cash + 3 * units - 4830
        require(min(cash, stock) >= 0 and (cash, stock, total) == tuple(map(int, row[3:6])),
                label + ' 现金、库存或净增不平')
        results.append((total, sold, boxes, int(sent), late, need, row[6:]))
    return results


def compare(load, policy):
    """旧单停发。新单发车。第 5 天起按同一办法分别决定。"""
    require(policy in ('rule', 'model'), '请选书中规则或需求与晚到估计')
    a, b = (read_rows(load, policy, op) for op in ('hold', 'send'))
    history = []
    previous = 0
    for day, (hold, send) in enumerate(zip(a, b, strict=True), 1):
        require(hold[5:] == send[5:], f'第 {day} 天的总需求或对照账不一致')
        sold, boxes, trips, late = [send[i] - hold[i] for i in range(1, 5)]
        gap = send[0] - hold[0]
        require(gap == previous + 7*sold - 24*boxes - 12*trips - 6*late,
                f'第 {day} 天的差额分解不平')
        history.append(dict(hold=hold[0], send=send[0], gap=gap,
                            sold=sold, boxes=boxes, trips=trips, late=late))
        previous = gap
    return history


def describe(history, day):
    current = history[day - 1]
    prev = history[day - 2]['gap']
    counts = [sum(row[key] for row in history[:day]) for key in ('sold', 'boxes', 'trips', 'late')]
    def signed(x):
        return f'{x:+d}' if x else '0'
    def amounts(v):
        return ' ＋ '.join(f'({signed(x * w)})' for x, w in zip(v, [7, -24, -12, -6], strict=True))
    change = [current[k] for k in ('sold', 'boxes', 'trips', 'late')]
    print(f"查至第 {day} 天，看第 4 天发车一方减停发一方。累计净增 {current['send']} − {current['hold']} ＝ {signed(current['gap'])} 元。")
    print('依次核实售、采购、发车、晚到对净增的影响，单位为元。')
    print(f"昨天差额 {signed(prev)}，加今天四项 {amounts(change)} ＝ {signed(current['gap'])}。")
    print('截至今天，相差 ' + '、'.join(signed(x) + " " + unit for x,unit in zip(counts, ['件实售','箱采购','趟车','次晚到'])) + '。')
    print(f"累计四项 {amounts(counts)} ＝ {signed(current['gap'])} 元。")


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('day', type=int, help='查看第几天，4 至 90')
    parser.add_argument('--model', action='store_true', help='第 5 天起都跟需求与晚到估计')
    args = parser.parse_args()
    if not 4 <= args.day <= 90:
        parser.error('请选第 4 至第 90 天')
    try:
        rows = compare(lambda name: (Path(__file__).parent / name).read_bytes(),
                       'model' if args.model else 'rule')
    except (ValueError, KeyError, OSError) as error:
        parser.error(str(error))
    print('十店 C07 合成局。前三天相同，只改第 4 天。第 5 天起两边都' +
          ('跟需求与晚到估计。' if args.model else '按书中规则调拨。'))
    describe(rows, args.day)
