"""核一份经营日账或比较同局最后一笔改签。只读文件，无需联网或第三方包。"""
import argparse
import csv
from dataclasses import dataclass, field
from pathlib import Path
import re


@dataclass
class Account:
    cash: int
    stock: int
    opening: int
    road: int = 0
    debt: int = 0
    orders: dict = field(default_factory=dict)
    cars: dict = field(default_factory=dict)
    delta: int = 0


def check(condition, message):
    if not condition:
        raise ValueError(message)


def fields(pattern, text):
    match = re.fullmatch(pattern, text)
    check(match, '请保留导出时的决定和结账明细，检查文件是否串行或被改写')
    return match.groups()


def check_amount(label, printed, computed):
    check(str(printed) == str(computed), f'「{label}」记了 {printed}，按流水应为 {computed}')


def shop(a, day, action, note):
    boxes = 0 if action == '不订货' else int(fields(r'订 ([1-9][0-9]*) 箱', action)[0])
    arrived, paid, sold, _, wasted, road, debt = map(int, fields(
        r'到货 (\d+) 瓶，付 (\d+) 元。实售 (\d+) 瓶，未满足 (\d+) 瓶，报废 (\d+) 瓶。在途 (\d+) 瓶，应付 (\d+) 元。', note))
    check_amount('到货瓶数', arrived, 6 * a.orders.get(day - 2, 0))
    check_amount('实付货款', paid, 36 * a.orders.get(day - 3, 0))
    check(36 * boxes <= a.cash - a.debt, '订货超过可用款')
    a.orders[day] = boxes
    a.cash += 10 * sold - paid
    a.stock += arrived - sold - wasted
    a.road += 6 * boxes - arrived
    a.debt += 36 * boxes - paid
    check_amount('在途瓶数', road, a.road)
    check_amount('应付货款', debt, a.debt)
    return (a.stock + a.road) * 2, f'现货 {a.stock} 瓶，在途 {a.road} 瓶，每瓶 2 元'


def chain(a, day, action, note):
    status, boxes, sold, need, missed, outside, transfer = fields(
        r'(准时签收。|晚到，付 6 元，明早收 8 件。|)采购 (\d+) 箱，售 (\d+)/(\d+) 件，缺 (\d+) 件。'
        r'采购在途 (\d+) 件 · 调拨在途 (\d+) 件', note)
    sent = action != '不发车'
    if sent:
        source, dest = fields(r'([甲乙丙丁戊己庚辛壬癸])→([甲乙丙丁戊己庚辛壬癸]) 8 件', action)
        check(source != dest, '调拨的两家店相同')
    check(bool(status) == sent, '发车决定与签收状态不符')
    late = status.startswith('晚到')
    check_amount('调拨在途件数', transfer, 8 if late else 0)
    check_amount('缺货件数', missed, int(need) - int(sold))
    check(int(outside) % 8 == 0, '采购在途须为整箱')
    # 内部移库不新增货权。采购箱数、实售和在途决定店内余量。
    total = a.stock + a.road + 8 * int(boxes) - int(sold)
    a.road = int(outside) + int(transfer)
    a.stock = total - a.road
    a.cash += 10 * int(sold) - 48 * int(boxes) - 12 * sent - 6 * late
    return total * 3, f'在店 {a.stock} 件，采购在途 {outside} 件，调拨在途 {transfer} 件，每件 3 元'


def lot(a, day, action, note):
    entries = note.split('；')
    check(2 <= len(entries) <= 4, '请核对买车、逐车和持有费三部分的记录')
    deal, *cars, end = entries
    fee, empty, stated = map(int, fields(r'持有费(\d+)元，晚空(\d+)位，估值(\d+)元', end))
    purchase = re.fullmatch(r'买款(\d+)、整备(\d+)元', deal)
    fields(r'(?:继续|收车|放弃|(?:(?:收车|放弃) · )?(?:慢降|快降))', action)
    check(bool(purchase) == action.startswith('收车'), '收车决定与买款不符')
    if purchase:
        cost, repair = map(int, purchase.groups())
        a.cash -= cost + repair
        # 同一天至多买一辆。编号末三位是首次入库日。
        new = [c.split(' ')[0] for c in cars if c.split(' ')[0].endswith(f'-{day:03}')]
        check(len(new) == 1 and new[0] not in a.cars, '核对当天买入车号')
        a.cars[new[0]] = cost
    else:
        fields(r'(?:无车源|放弃|缺车位|缺资金（可用\d+，需\d+元）)', deal)
        check((deal == '放弃') == action.startswith('放弃'), '放弃收车的记录不符')
    listed = [line.split(' ')[0] for line in cars]
    check(len(listed) == len(a.cars) <= 2 and set(listed) == set(a.cars), '逐车明细与在库车号不符')
    check_amount('持有费', fee, 45 * len(a.cars))
    a.cash -= fee
    for line in cars:
        name, state, ask, bid, receipt = fields(
            r'(L\d{2}-\d{3}) (整备|排队|在售|零售|到期退出) '
            r'(?:[0-2]/2工日|挂(\d+)，(?:无报价|报(\d+)))(?:，回款(\d+)元)?', line)
        check(bool(receipt) == (state in ('零售', '到期退出')), '退出状态与回款不符')
        if state == '零售':
            check(ask and bid and int(bid) >= int(ask), '成交须有达到挂价的报价')
            check_amount('零售回款', receipt, ask)
        elif ask and bid:
            check(int(bid) < int(ask), '有达到挂价的报价，请核对成交记录')
        if state == '到期退出':
            check_amount('到期回款', receipt, a.cars[name] * 80 // 100)
        if receipt:
            a.cash += int(receipt)
            del a.cars[name]
    a.stock = len(a.cars)
    check_amount('空位', empty, 2 - a.stock)
    mark = sum(cost * 95 // 100 for cost in a.cars.values())
    check_amount('未售估值', stated, mark)
    return mark, f'未售 {a.stock} 辆，买款合计 {sum(a.cars.values())} 元，按 95% 估值'


RULES = {
    '瓶': ('酸奶店', '小型回归树', '七日实售均值', 30, shop, (1000, 24, 1000 + 24 * 2)),
    '件': ('十店', '需求与晚到估计', '不调拨', 90, chain, (3600, 205, 3600 + 205 * 6)),
    '辆': ('车场', '历史报价达标率', '慢降14天', 180, lot, (155000, 0, 155000)),
}


@dataclass
class Closing:
    name: str
    rows: list
    account: Account
    previous: int
    value: int
    source: str


def settle(path, through=None):
    with path.open(encoding='utf-8-sig', newline='') as f:
        reader = csv.reader(f, strict=True)
        header = next(reader, [])
        for unit, (name, model, base, days, post, initial) in RULES.items():
            if header == ['日', '决定', '结账明细', '现金（元）', f'在库（{unit}）', '我的累计净增（元）',
                          model + '累计净增（元）', base + '累计净增（元）']:
                break
        else:
            raise ValueError('请选择「导出日账」的原始 CSV，保留原表头和列序')
        a = Account(*initial)
        rows = []
        check(through is None or 1 <= through <= days, f'请选择第 1 至 {days} 天')
        for day, row in enumerate(reader, 1):
            try:
                check(day <= days and len(row) == len(header) and row[0] == str(day), '请保留从第一天开始的行序和八列')
                value, source = post(a, day, row[1], row[2])
                check(min(a.stock, a.cash, a.debt, a.road) >= 0, '余额出现负数')
                old = a.delta
                a.delta = a.cash + value - a.debt - a.opening
                for col, amount in ((3, a.cash), (4, a.stock), (5, a.delta)):
                    check_amount(header[col], row[col], amount)
            except ValueError as exc:
                raise ValueError(f'第 {day} 天，{exc}') from exc
            rows.append(row)
            if day == through:
                break
        check(rows, '还没有可核对的日账')
        check(through is None or through == len(rows), f'请在 1 到 {len(rows)} 天中选择')
    return Closing(name, rows, a, old, value, source)


def audit(path, through=None):
    end = settle(path, through)
    a = end.account
    return (f'{end.name} · 已核到第 {len(end.rows)} 天，个人现金、在库和累计净增逐日相符。\n'
            f'{end.source}。\n现金 {a.cash} ＋ 货值 {end.value} − 应付 {a.debt} − 开局 {a.opening} ＝ {a.delta:+} 元。\n'
            f'上日累计 {end.previous:+} 元，当天变化 {a.delta - end.previous:+} 元。\n'
            '依据本人的结账记录核账。未核对模型、对手、客流或报价的来源。')


def same_start(original, revised):
    """只排除表中看得出的不一致。导出表没有单独的局号列。"""
    check(original.name == revised.name, '场景不同，请选同一局的两份日账')
    n = len(original.rows)
    check(n == len(revised.rows), '两份账的末日不同，请核对天数或用 --day 选定改签日')
    for day, (left, right) in enumerate(zip(original.rows[:-1], revised.rows[:-1]), 1):
        check(left == right, f'从第 {day} 天就有差别，不能单算第 {n} 天。请核对局号和此前的单据')
    left, right = original.rows[-1], revised.rows[-1]
    check(left[6:] == right[6:], f'第 {n} 天的对手账不一致，请核对局号和版本')
    check(left[1] != right[1], f'第 {n} 天的决定相同，请选另一张签法不同的单')
    # 今天订的酸奶后天才到。十店调拨会改变实售，但不改变当天总需求。
    if original.name == '酸奶店':
        check(left[2].split('在途')[0] == right[2].split('在途')[0],
              '末日的收货、付款、销售或报废不同，请核对原局')
    elif original.name == '十店':
        def need(row):
            return row[2].split('/')[1].split(' 件')[0]
        check(need(left) == need(right), '末日的需求总数不同，请核对原局')
    else:
        def quotes(row):
            return dict(re.findall(r'(L\d{2}-\d{3}) [^；]*?挂\d+，(无报价|报\d+)', row[2]))
        check(quotes(left) == quotes(right), '末日挂牌车辆或买家报价不同，请核对原局')


def compare(first, second, through=None):
    def read(path, label):
        try:
            return settle(path, through)
        except (OSError, csv.Error, ValueError) as exc:
            raise ValueError(f'{label}（{path.name}）核账失败，{exc}') from exc

    before = read(first, '原单')
    after = read(second, '改单')
    # 原始下载名中若保留了两个不同的局号，即使第一天碰巧相同也不合并。
    tags = [re.match(r'^(DEV|[HCL]\d{2})(?=[-_.])', p.name) for p in (first, second)]
    if all(tags):
        check(tags[0][1] == tags[1][1], '文件名中的局号不同，请选同一局的两份日账')
    same_start(before, after)
    day = len(before.rows)
    a, b = before.account, after.account
    cash = b.cash - a.cash
    goods = after.value - before.value
    debt = b.debt - a.debt
    difference = cash + goods - debt
    check(difference == b.delta - a.delta, '分项与两张单的净增差额不符')
    start = '开局' if day == 1 else '前一晚'
    def signed(n):
        return f'{n:+}' if n else '0'
    return (f'{before.name} · 第 {day} 天，两份个人账已分别核过。\n'
            f'原单 A  {before.rows[-1][1]}，累计净增 {signed(a.delta)} 元。\n'
            f'改单 B  {after.rows[-1][1]}，累计净增 {signed(b.delta)} 元。\n'
            f'现金变化 {signed(cash)} 元，货值变化 {signed(goods)} 元，应付变化 {signed(debt)} 元。\n'
            f'改单减原单  ({signed(cash)}) ＋ ({signed(goods)}) − ({signed(debt)}) ＝ {signed(difference)} 元。\n'
            f'另看当天，改单相对{start}变化 {signed(b.delta - after.previous)} 元。\n'
            '请自行确认两份账出自同一局。表中没有局号列，只能比对已有记录。')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('file', type=Path, help='原单 A，网页导出的经营日账 CSV')
    parser.add_argument('revised', type=Path, nargs='?', help='可选，同一局改签后的日账 B。计算 B 减 A')
    parser.add_argument('--day', type=int, help='只核到第几天，默认到已签的最后一天')
    args = parser.parse_args()
    try:
        print(compare(args.file, args.revised, args.day) if args.revised else audit(args.file, args.day))
    except (OSError, csv.Error, ValueError) as exc:
        parser.error(str(exc))
