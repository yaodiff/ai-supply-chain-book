"""第 03 章加练。在 book 目录运行 python3 -m orders.carton --low 0。"""
import argparse
from fractions import Fraction
from common import scenario
from .policies import explain


def extra(gap, value, shop):
    """多订一箱相对不订，在到货当日多出的价值，单位为元。"""
    sold = min(gap, shop['box'])
    cost = Fraction(shop['box'] * shop['cost_cents'], 100)
    sales = sold * Fraction(shop['price_cents'], 100)
    return sold, sales + (shop['box'] - sold) * value - cost


def main():
    parser = argparse.ArgumentParser(description="比较同一平均缺口下，缺口波动对一箱货的影响")
    parser.add_argument('--low', type=int, choices=range(5), default=0,
                        help='较小的缺口（瓶），另一种缺口为 8 减去它，两者各占一半')
    args = parser.parse_args()
    shop = scenario()
    # 取开门前能看到的历史与库存，不读取今天及后面的客流。
    obs = dict(shop, day=1, batches=[(shop['life_days'], shop['stock'])],
               pipeline=[], payable_cents=0, max_boxes=shop['cash_cents'] //
               (shop['box'] * shop['cost_cents']))
    obs.pop('demand')
    gap = Fraction(str(explain(obs, 'tree')['gap']))
    value = Fraction(shop['salvage_cents'], 100)
    choice = lambda score: '订一箱' if score > 0 else '不订'
    for price in (value, Fraction(shop['cost_cents'], 100)):
        _, score = extra(gap, price, shop)
        print(f'小树缺口 {float(gap):g} 瓶，余货每瓶估 {price} 元，差额 {float(score):+g} 元，{choice(score)}。')
    gaps = (args.low, 8 - args.low)
    rows = [extra(d, value, shop) for d in gaps]
    for d, (sold, score) in zip(gaps, rows):
        print(f'缺 {d} 瓶，这一箱可卖 {sold} 瓶，差额 {float(score):+g} 元。')
    mean_sold, mean_gain = (sum(col) / 2 for col in zip(*rows))
    _, shortcut = extra(Fraction(sum(gaps), 2), value, shop)
    print(f'先逐种算再平均，卖 {mean_sold:g} 瓶，差额 {float(mean_gain):g} 元，{choice(mean_gain)}。')
    print(f'直接代入平均缺口，差额 {float(shortcut):g} 元，{choice(shortcut)}。')


if __name__ == '__main__':
    main()
