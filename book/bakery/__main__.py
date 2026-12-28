"""第17章，金额用整元，需求按个四舍五入。"""
import argparse
import json
from fractions import Fraction


def compare(stock, base, fee):
    if stock <= 0 or base < 0 or fee < 0:
        raise ValueError("库存须为正整数，原价需求和处理费须为非负整数")
    net = 1 - fee
    regular = min(stock, base)
    cost = stock * 4
    reference = regular * 10 + (stock - regular) * net - cost
    scenarios = []
    for elasticity in ("0.5", "1.5", "2.5"):
        rows = []
        for price in (10, 8, 6):
            demand = int(base * (1 + Fraction(elasticity) * (10 - price) / 10)
                         + Fraction(1, 2))
            sold = min(stock, demand)
            left = stock - sold
            sales = sold * price
            salvage = left * net
            profit = sales + salvage - cost
            loss = regular * (10 - price)
            gain = price - net
            minimum = (loss + gain - 1) // gain
            strict = loss // gain + 1 if price != 10 else None
            rows.append({
                "单价": price, "需求": demand, "售出": sold, "余货": left,
                "销售额": sales, "回收款": left, "处理费": left * fee,
                "余货净得": salvage, "原料费": cost, "贡献": profit,
                "比原价增售": sold - regular, "比原价增益": profit - reference,
                "持平或更好最少增售": minimum, "严格胜出最少增售": strict,
                "库存允许严格胜出": strict is not None and strict <= stock - regular,
            })
        best = max(rows, key=lambda row: (row["贡献"], row["单价"]))
        scenarios.append({"弹性绝对值": elasticity, "各价": rows, "选价": best["单价"]})
    return {"库存": stock, "原价需求": base, "每个处理费": fee, "情景": scenarios}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("chapter", choices=["17"])
    parser.add_argument("--stock", default=20, type=int, help="七点可售个数")
    parser.add_argument("--base", default=10, type=int, help="原价需求个数")
    parser.add_argument("--fee", default=2, type=int, help="每个余货处理费（元）")
    args = parser.parse_args()
    if args.stock <= 0 or min(args.base, args.fee) < 0:
        parser.error("库存须为正整数，原价需求和处理费须为非负整数")
    print(json.dumps(compare(args.stock, args.base, args.fee), ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
