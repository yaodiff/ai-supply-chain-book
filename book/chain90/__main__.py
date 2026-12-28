import argparse
import json

from .model import Terms, compare, replay


def main():
    parser = argparse.ArgumentParser(description="十店合成日账，金额为元")
    parser.add_argument("--case", type=int, choices=range(1, 21), help="场景编号")
    parser.add_argument("--day", type=int, help="查账日，默认第90天")
    parser.add_argument("--cash", type=int, default=3600, help="初始现金")
    parser.add_argument("--price", type=int, default=48, help="每箱内部价")
    parser.add_argument("--freight", type=int, default=12, help="每车运费")
    parser.add_argument("--delay", type=int, default=20, help="调拨晚到百分比")
    args = parser.parse_args()
    if args.day is not None and (not args.case or not 1 <= args.day <= 90):
        parser.error("查日账须给出 --case 和 1 至 90 的日序")
    if min(args.price, args.cash, args.freight) < 0 or not 0 <= args.delay <= 100:
        parser.error("金额须非负，晚到百分比须在 0 至 100 之间")
    terms = Terms(args.cash, args.freight, args.price, args.delay)
    report = replay(args.case, args.day or 90, terms) if args.case else compare(terms)
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
