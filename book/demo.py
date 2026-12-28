"""比较相同经营条件下的两条预测路线。所有外部需求均为教学情景。"""

import argparse
import csv
import io
import json
import re
import sys
from pathlib import Path

from common import scenario
from ledger.engine import simulate
from orders.policies import make_policy


def replay(demand, forecast, valuation, override=None, *, keep=None):
    """先保留指定的旧单，再改一笔。其余日子按本局当时的实售和库存重算。"""
    base = make_policy(forecast, "rule")

    def decide(obs):
        if keep and obs["day"] in keep:
            return keep[obs["day"]]
        if override and obs["day"] == override[0]:
            return override[1]
        return base(obs)

    result = simulate(scenario(demand), decide, valuation=valuation)
    if result["violations"]:
        reason = result["violations"][0]
        if "max_boxes" in reason:
            raise ValueError(f'根据之前的订单，第 {reason["day"]} 天可订 0 至 {reason["max_boxes"]} 箱')
        raise ValueError(f'第 {reason["day"]} 天未能下单，原因是 {reason["reason"]}')
    return result


def money(cents):
    return f"{cents / 100:,.2f}"


def summary(label, rec):
    rate = "无需求" if rec["service"] is None else f'{rec["service"]:.2%}'
    return (f'{label}  净资产增量 {money(rec["delta_cents"])} 元  '
            f'满足 {rec["sold"]}/{rec["demand"]} 瓶（{rate}）  '
            f'报废 {rec["wasted"]} 瓶  最低现金 {money(rec["min_cash_cents"])} 元')


def kept_orders(items, day):
    """旧单必须早于重签日。显式签零箱也要保留。"""
    keep = {}
    for text in items:
        parts = text.split("=")
        if len(parts) != 2 or not all(s.isascii() and s.isdecimal() for s in parts):
            raise ValueError("请用 --keep 1=2 表示保留第 1 天的 2 箱，天数和箱数都用整数")
        date, boxes = map(int, parts)
        if not 1 <= date < day:
            raise ValueError(f"只能保留第 {day} 天之前的订单，天数从 1 开始")
        if date in keep:
            raise ValueError(f"第 {date} 天只能保留一笔订单")
        keep[date] = boxes
    return keep


def differences(terms, before, after):
    """先用日末余额求累计差，再独立核对当天卖货、订货折价和报废三项。"""
    cost = terms["cost_cents"]
    unit = cost if before["valuation"] == "cost" else terms["salvage_cents"]

    def net(row):
        return (row["cash_cents"] + (row["end_stock"] + row["in_transit"]) * unit
                - row["payable_cents"] - before["initial_equity_cents"])

    last = 0
    for old, new in zip(before["daily"], after["daily"], strict=True):
        sales = (new["sold"] - old["sold"]) * (terms["price_cents"] - unit)
        orders = (old["boxes"] - new["boxes"]) * terms["box"] * (cost - unit)
        waste = (old["wasted"] - new["wasted"]) * unit
        gap = net(new) - net(old)
        if gap - last != sales + orders + waste:
            raise ValueError(f'第 {old["day"]} 天余额与分项不符，请核对日账')
        yield dict(old=old, new=new, before=net(old), after=net(new), gap=gap,
                   sales=sales, orders=orders, waste=waste, change=gap-last)
        last = gap


def write_csv(args, rows, unit):
    data = io.StringIO()
    out = csv.writer(data)
    out.writerow(["局号", "估值", "重签日", "日", "原订箱", "新订箱", "原到瓶", "新到瓶",
                  "原售瓶", "新售瓶", "原报废瓶", "新报废瓶", "原累计净增元", "新累计净增元",
                  "实售影响元", "订货折价影响元", "报废影响元", "当天差元", "累计差元"])
    for r in rows:
        counts = [r[side][k] for k in ("boxes", "arrived", "sold", "wasted")
                  for side in ("old", "new")]
        amounts = [f"{r[k] / 100:.2f}" for k in
                   ("before", "after", "sales", "orders", "waste", "change", "gap")]
        out.writerow([args.case, unit, args.day, r["old"]["day"], *counts, *amounts])
    sys.stdout.buffer.write(data.getvalue().encode("utf-8-sig"))


def compare_orders(args, demand):
    if args.day is None or args.boxes is None:
        raise ValueError("请同时用 --day 指定重签日、--boxes 指定新箱数")
    if not 1 <= args.day <= len(demand):
        raise ValueError(f"重签日须在 1 至 {len(demand)} 之间")
    keep = kept_orders(args.keep, args.day)
    old = replay(demand, "tree", args.valuation, keep=keep)
    new = replay(demand, "tree", args.valuation, (args.day, args.boxes), keep=keep)
    rows = list(differences(scenario(demand), old, new))
    unit = "清算价" if args.valuation == "liquidation" else "进价"
    if args.csv:
        write_csv(args, rows, unit)
        return

    previous = "、".join(f"第 {d} 天 {keep[d]} 箱" for d in sorted(keep))
    print(f"槐荫小铺  /  {args.case}  /  合成情景  /  库存按{unit}估值")
    print(f"两份账都保留{previous}。其余未指定的日子各自跟回归树走。")
    original = old["daily"][args.day - 1]["boxes"]
    print(f"只改第 {args.day} 天，原订 {original} 箱，重签 {args.boxes} 箱。")
    print(summary("重签前", old))
    print(summary("重签后", new))
    print("以下均为重签后减重签前，单位为元。")
    first = next((r["old"]["day"] for r in rows if r["old"]["sold"] != r["new"]["sold"]), None)
    print(f"实售首次不同在第 {first} 天。" if first else "各天实售相同。")
    for d in sorted({args.day, first or args.day, len(rows)}):
        r = rows[d - 1]
        print(f'第 {d} 天  当天差 {r["change"]/100:+.2f}  累计差 {r["gap"]/100:+.2f}')
    parts = [sum(r[k] for r in rows) / 100 for k in ("sales", "orders", "waste")]
    print(f'全月实售影响 {parts[0]:+.2f}，订货折价影响 {parts[1]:+.2f}，'
          f'报废影响 {parts[2]:+.2f}，合计 {rows[-1]["gap"]/100:+.2f} 元。')
    print("在同一命令末尾加 --csv 可导出逐日对照。")


def check_ledger(args, demand):
    """按网页日账实际写下的订单复算。三个经营者独立记账，均以分计。"""
    if args.case not in {"DEV", "H01", "H02"} or args.valuation != "liquidation":
        raise ValueError("网页酸奶店仅支持 DEV、H01、H02，核账时用默认清算价")
    if args.keep or args.csv or args.day is not None or args.boxes is not None:
        raise ValueError("核账直接采用文件中的决定，请只传 --case 和 --check-ledger")
    header = ["日", "决定", "结账明细", "现金（元）", "在库（瓶）", "我的累计净增（元）",
              "小型回归树累计净增（元）", "七日实售均值累计净增（元）"]
    orders = {}
    rows = []
    with args.check_ledger.open(encoding="utf-8-sig", newline="") as f:
        reader = csv.reader(f, strict=True)
        if next(reader, None) != header:
            raise ValueError("请选择酸奶店「导出日账」生成的 CSV，保留原表头")
        for day, row in enumerate(reader, 1):
            if day > len(demand) or len(row) != len(header) or row[0] != str(day):
                raise ValueError(f"第 {day} 天行序或列数有误，请按原顺序导出整月日账")
            match = re.fullmatch(r"订 ([1-9][0-9]{0,5}) 箱", row[1])
            if not match and row[1] != "不订货":
                raise ValueError(f"第 {day} 天决定格式有误，请核对订货箱数")
            orders[day] = int(match[1]) if match else 0
            rows.append(row)
    if len(rows) != len(demand):
        raise ValueError(f"这份账只有 {len(rows)} 天，请在第 {len(demand)} 天结账后再导出")
    mine = replay(demand, "tree", args.valuation, keep=orders)
    tree = replay(demand, "tree", args.valuation)
    mean = replay(demand, "mean7", args.valuation)
    terms = scenario(demand)
    against_tree = list(differences(terms, tree, mine))
    against_mean = differences(terms, mean, mine)
    for row, a, b in zip(rows, against_tree, against_mean, strict=True):
        x = a["new"]
        note = (f'到货 {x["arrived"]} 瓶，付 {x["paid_cents"] // 100} 元。'
                f'实售 {x["sold"]} 瓶，未满足 {x["demand"]-x["sold"]} 瓶，报废 {x["wasted"]} 瓶。'
                f'在途 {x["in_transit"]} 瓶，应付 {x["payable_cents"] // 100} 元。')
        expected = [note, x["cash_cents"] // 100, x["end_stock"], a["after"] // 100,
                    a["before"] // 100, b["before"] // 100]
        for name, got, want in zip(header[2:], row[2:], expected, strict=True):
            if got != str(want):
                raise ValueError(f'第 {x["day"]} 天的「{name}」与复算不符，应为 {str(want).rstrip("。")}。'
                                 '请检查局号、当日决定和原始文件')
    print(f"{args.case} 共 {len(rows)} 天。按每天的决定重算，结账明细、现金、库存和三列累计净增均一致。")
    print("以下是你的累计净增减小型回归树的累计净增。")
    last = None
    for r in against_tree:
        sign = (r["gap"] > 0) - (r["gap"] < 0)
        if sign != last or r["new"]["day"] == len(rows):
            print(f'第 {r["new"]["day"]} 天  {r["gap"] / 100:+.2f} 元')
        last = sign
    for key, label in (("sales", "实售"), ("orders", "订货折价"), ("waste", "报废")):
        print(f'全月{label}影响  {sum(r[key] for r in against_tree) / 100:+.2f} 元')


def main():
    samples = json.loads(Path(__file__).with_name("match").joinpath("demand.json")
                         .read_text(encoding="utf-8"))
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--case", type=str.upper, choices=sorted(samples), default="DEV",
                        help="DEV 为教学月，H01 到 H20 为留出情景，S01 和 S02 为压力情景")
    parser.add_argument("--valuation", choices=["liquidation", "cost"], default="liquidation",
                        help="期初与期末库存按清算价或进价估值")
    parser.add_argument("--day", type=int, help="指定一天查账，默认选两种方案首次下单不同的那天")
    parser.add_argument("--boxes", type=int, help="临时改 B 在这一天订的箱数，再结算全月")
    parser.add_argument("--keep", action="append", default=[], metavar="天=箱",
                        help="两份账共同保留的旧单，如 --keep 1=2，可重复指定不同的日子")
    parser.add_argument("--csv", action="store_true", help="输出原单与重签的逐日对照表，须指定 --day 和 --boxes")
    parser.add_argument("--check-ledger", type=Path, metavar="日账.csv", help="复算酸奶店网页导出的完整 30 天经营日账")
    args = parser.parse_args()
    demand = samples[args.case]
    if args.check_ledger is not None:
        try:
            check_ledger(args, demand)
        except (ValueError, OSError, csv.Error) as exc:
            parser.error(str(exc))
        return
    if args.keep or args.csv:
        try:
            compare_orders(args, demand)
        except ValueError as exc:
            parser.error(str(exc))
        return
    a, b = [replay(demand, f, args.valuation) for f in ("mean7", "tree")]
    first = next((i for i, (x, y) in enumerate(zip(a["daily"], b["daily"]), 1)
                  if x["boxes"] != y["boxes"]), None)
    day = args.day if args.day is not None else (first or 1)
    if not 1 <= day <= len(demand):
        parser.error(f"选定的日子须在 1 至 {len(demand)} 之间")
    row = b["daily"][day - 1]
    if args.boxes is not None and not 0 <= args.boxes <= row["max_boxes"]:
        parser.error(f'第 {day} 天可订 0 至 {row["max_boxes"]} 箱')
    unit = "清算价" if args.valuation == "liquidation" else "进价"
    print(f"槐荫小铺  /  {args.case}  /  {len(demand)} 天  /  库存按{unit}估值")
    print("A 用过去七天的实售均值，B 用小型回归树。两者按同一规则订货。")
    print(f"首次下单分歧出现在第 {first} 天。" if first else "本月两组每天订货量均相同。")
    for label, run in (("A", a), ("B", b)):
        r = run["daily"][day - 1]
        print(f'{label}  第 {day} 天订 {r["boxes"]} 箱，当天到货 {r["arrived"]} 瓶，'
              f'售出 {r["sold"]} 瓶，日末剩 {r["end_stock"]} 瓶，在途 {r["in_transit"]} 瓶。')
    print()
    print(summary("A", a))
    print(summary("B", b))
    print(f'B 比 A 的净资产增量多 {money(b["delta_cents"] - a["delta_cents"])} 元。'
          if b["delta_cents"] >= a["delta_cents"] else
          f'B 比 A 的净资产增量少 {money(a["delta_cents"] - b["delta_cents"])} 元。')
    if args.boxes is not None:
        alt = replay(demand, "tree", args.valuation, (day, args.boxes))
        print(f"\n把 B 第 {day} 天改成订 {args.boxes} 箱，之后按照新库存继续决策。")
        print(summary("改后", alt))
        diff = (alt["delta_cents"] - b["delta_cents"]) / 100
        print(f"相对原 B，净资产增量变化 {diff:+,.2f} 元。")
    print("合成案例。更换月份、估值或服务要求后，结论可能改变。")


if __name__ == "__main__":
    main()
