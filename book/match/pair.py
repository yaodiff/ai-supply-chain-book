"""第 14 章两张单。例：python3 -B -m match.pair DEV XB 2"""
import argparse
import json
from pathlib import Path
from statistics import mean

from common import scenario
from ledger.engine import simulate
from orders.policies import explain
from . import swap
from .score import FLOORS, GROUPS

LABEL = {"A": "七日均值，补整箱", "B": "回归树，补整箱",
         "C": "七日均值，逐箱算收益", "D": "回归树，逐箱算收益",
         "X": "实验预测，补整箱"}


def order(obs, group):
    if group == "X":
        return swap.ticket(obs, swap.forecast)
    return explain(obs, *GROUPS[group])


def trace(demand, group, day, close=False):
    """只在关账模式把整月需求交给账本。早晨题只用截至昨天的流水。"""
    # 第 day 天只借用引擎的日初付款、收货和下架顺序。用 0 占位，
    # 取到营业前快照后不签这天的订单，丢弃占位日及其结算结果。
    path = list(demand) if close else [*demand[:day - 1], 0]
    mornings, plans = [], []

    def policy(obs):
        mornings.append(obs)
        slip = order(obs, group)
        plans.append(slip)
        return 0 if not close and obs["day"] == day else slip["boxes"]

    result = simulate(scenario(path), policy)
    if result["violations"]:
        raise ValueError(f"{group} 组无法对单，请检查预测和预算：{result['violations']}")
    return mornings, plans, result if close else None


def show_morning(group, obs, slip, check):
    day = obs["day"]
    lots = "，".join(f"{qty} 瓶可卖到第 {day + life - 1} 天"
                    for life, qty in obs["batches"]) or "无"
    pipeline = "，".join(f"{qty} 瓶第 {day + eta} 天到"
                        for eta, qty in obs["pipeline"]) or "无"
    print(f"{group}（{LABEL[group]}）  近七天实售 " +
          "、".join(map(str, obs["history"][-7:])))
    print(f"  现货 {lots}。在途 {pipeline}。")
    print(f"  现金 {obs['cash_cents']/100:g} 元，应付 {obs['payable_cents']/100:g} 元。")
    print("  今天、明天、后天预计各卖 " +
          "、".join(f"{v:.9f}".rstrip("0").rstrip(".") for v in slip["forecasts"]) + " 瓶。")
    if check:
        cost = slip["boxes"] * obs["box"] * obs["cost_cents"] / 100
        print(f"  到货日开卖前余 {slip['available']:.3f} 瓶，缺 {slip['gap']:.3f} 瓶，"
              f"订 {slip['boxes']} 箱，货款 {cost:g} 元。")


def first(a, b, key):
    for i, (x, y) in enumerate(zip(a, b, strict=True), 1):
        if key(x) != key(y):
            return f"第 {i} 天"
    return "未出现"


def report(group, slips, result, day, floor):
    # 第 i 张单对照第 i+2 天需求，零箱也算，不把月外两单的误差当成 0。
    daily = result["daily"]
    errors = [abs(s["forecasts"][-1] - d["demand"])
              for s, d in zip(slips[:-2], daily[2:], strict=True)]
    selected = "月外到货，不评误差，订单仍入账"
    if day <= len(errors):
        selected = (f"第 {day+2} 天需求 {daily[day+1]['demand']} 瓶，"
                    f"本单绝对误差 {errors[day-1]:.3f} 瓶")
    print(f"{group}  {selected}。{len(errors)} 单平均绝对误差 {mean(errors):.3f} 瓶。")
    sold, demand = result["sold"], result["demand"]
    if demand:
        minimum = (demand * floor + 99) // 100
        status = "达标" if sold >= minimum else f"还差 {minimum-sold} 瓶"
        print(f"  实售 {sold}/{demand} = {sold/demand:.2%}，"
              f"{floor}% 至少卖 {minimum} 瓶，{status}。")
    else:
        print("  需求为零，不评满足率。")
    print(f"  全月订 {sum(d['boxes'] for d in daily)} 箱，报废 {result['wasted']} 瓶，在架 {result['end_stock']} 瓶，"
          f"在途 {result['in_transit']} 瓶，净增 {result['delta_cents']/100:g} 元。")


def bridge(pair, left, right):
    terms = scenario([])
    margin = terms["price_cents"] - terms["cost_cents"]
    discount = terms["cost_cents"] - terms["salvage_cents"]

    def diff(key):
        return right[key] - left[key]

    sales = margin * diff("sold")
    waste = -terms["cost_cents"] * diff("wasted")
    stock = -discount * (diff("end_stock") + diff("in_transit"))
    if sales + waste + stock != diff("delta_cents"):
        raise ValueError("两种核账算法不一致")
    print(f"{pair[1]} 减 {pair[0]}  销售毛利 {sales/100:+g} 元，报废影响 {waste/100:+g} 元，"
          f"余货折价影响 {stock/100:+g} 元，合计 {diff('delta_cents')/100:+g} 元。")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("case", choices=("DEV", "H02"), help="合成月份")
    parser.add_argument("pair", choices=("XB", "XA", "AB", "CD", "AC", "BD"),
                        help="前四对换预测，后两对换订法。X 用 swap.py 的 forecast")
    parser.add_argument("day", type=int, help="签单日，1 到 30")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--check", action="store_true", help="核对当天签单，仍不显示当天销量")
    mode.add_argument("--close", action="store_true", help="揭晓整月账和到货日误差")
    parser.add_argument("--floor", type=int, choices=FLOORS, help="关账时的服务线，默认 95")
    args = parser.parse_args()
    if args.floor is not None and not args.close:
        parser.error("只有关账时才评服务，请同时加 --close")
    cases = json.loads(Path(__file__).with_name("demand.json").read_text(encoding="utf8"))
    path = cases[args.case]
    n = args.day
    if not 1 <= n <= len(path):
        parser.error(f"请填写 1 至 {len(path)} 的签单日")
    pair = args.pair
    print(f"【{args.case} 第 {n} 天】每箱 6 瓶、36 元。今天签，第 {n+2} 天到。")
    runs = [trace(path, g, n, args.close) for g in pair]
    for g, (mornings, slips, _) in zip(pair, runs, strict=True):
        show_morning(g, mornings[n-1], slips[n-1], args.check or args.close)
    if not (args.check or args.close):
        print("先算预计余量和缺口，分别签单。加 --check 只核本日，加 --close 看月账。")
        return

    (ma, a, left), (mb, b, right) = runs
    # 在同一张早晨单上改变一个条件。此处只试算，不回写任一条实际路径。
    other = order(ma[n-1], pair[1])
    print(f"固定 {pair[0]} 的库存、在途、预算和销量记录，换用 {pair[1]} 的做法会订 {other['boxes']} 箱。"
          "试算不入账。")
    if not args.close:
        return
    print("【关账】各走各的 30 天，预测只用截至前一天的本店实售。")
    print("首次订箱不同", first(a, b, lambda s: s["boxes"]))
    print("首次开门前实售历史不同", first(ma, mb, lambda m: m["history"]))
    print("首次三天预测有差别", first(a, b, lambda s: tuple(s["forecasts"])))
    for g, (_, slips, result) in zip(pair, runs, strict=True):
        report(g, slips, result, n, args.floor or 95)
    print(f"只列实售不同的日子（{pair[0]} 在前，{pair[1]} 在后）")
    differences = 0
    for x, y in zip(left["daily"], right["daily"], strict=True):
        if x["sold"] != y["sold"]:
            differences += 1
            print(f"  第 {x['day']} 天需求 {x['demand']} 瓶，到货 {x['arrived']} / {y['arrived']} 瓶，"
                  f"实售 {x['sold']} / {y['sold']} 瓶。")
    if not differences:
        print("  逐日实售相同。")
    bridge(pair, left, right)


if __name__ == "__main__":
    main()
