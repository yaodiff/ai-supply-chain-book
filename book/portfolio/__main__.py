"""按到达顺序报价，收车时支付整备费。金额均为整数元。"""
import argparse
import json

DAYS, BUDGET, SPACES, BAYS = 10, 100000, 2, 1
# 收购价、整备费、整备天数、正常净回款、退出净回款
TERMS = {"贵": (96000, 4000, 3, 108000, 90000),
         "便": (43000, 2000, 2, 49500, 41000)}
SCENES = {"低频": (2,), "高频": (2, 3, 4, 5, 6, 7, 8)}


def decide(kind, take_first, cash, parked, busy):
    """只用当前报价、既定授权和当下余量。"""
    price, fee, *_ = TERMS[kind]
    reasons = []
    if cash < price + fee:
        reasons.append("现金不足")
    if parked >= SPACES:
        reasons.append("车位已满")
    if busy >= BAYS:
        reasons.append("整备占用")
    if kind == "贵" and not take_first:
        reasons.append("主动留钱")
    return reasons


def replay(arrivals, take_first, delay=4, exit_cash=41000):
    stock, log = {}, []
    cash = minimum = BUDGET
    paid = receipts = exits = sold = 0
    unsold = []

    def record(action, car, flow, reasons=()):
        nonlocal cash, minimum
        cash += flow
        minimum = min(minimum, cash)
        busy = sum(day < ready for ready in stock.values())
        assert cash >= 0 and len(stock) <= SPACES and busy <= BAYS
        log.append([day, car, action, "、".join(reasons), flow, cash, len(stock), busy])

    for day in range(1, DAYS + 1):
        # 早晨先交车，再听报价。整备完的车仍占车位。
        for car, ready in list(stock.items()):
            kind = car[0]
            sale_day = int(car[1:]) + (8 if kind == "贵" else delay)
            if day >= max(ready, sale_day):
                del stock[car]
                amount = TERMS[kind][3]
                sold += 1
                receipts += amount
                record("售出", car, amount)
        if day != 1 and day not in arrivals:
            continue
        kind = "贵" if day == 1 else "便"
        car = f"{kind}{day}"
        busy = sum(day < ready for ready in stock.values())
        reasons = decide(kind, take_first, cash, len(stock), busy)
        if reasons:
            record("拒收", car, 0, reasons)
            continue
        price, fee, prep, *_ = TERMS[kind]
        stock[car] = day + prep
        paid += price + fee
        record("买入", car, -(price + fee))

    for car in list(stock):
        del stock[car]
        unsold.append(car)
        amount = exit_cash if car[0] == "便" else TERMS["贵"][4]
        exits += amount
        record("退出", car, amount)
    assert cash == BUDGET - paid + receipts + exits
    assert sold + len(unsold) == sum(row[2] == "买入" for row in log)
    return {"收购含整备元": paid, "零售回款元": receipts, "零售辆": sold,
            "退出前未售": unsold, "退出回款元": exits, "最低现金元": minimum,
            "期末现金元": cash, "净增元": cash - BUDGET, "流水": log}


def compare(arrivals, delay=4, exit_cash=41000):
    first = replay(arrivals, True, delay, exit_cash)
    wait = replay(arrivals, False, delay, exit_cash)
    diff = wait["净增元"] - first["净增元"]
    return {"便车到达日": list(arrivals), "便车售出间隔天": delay,
            "便车退出单价元": exit_cash, "先收": first, "留钱": wait,
            "留钱领先元": diff, "先收机会损失元": max(diff, 0),
            "留钱机会损失元": max(-diff, 0)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("chapter", choices=["28"])
    parser.add_argument("--days", type=int, nargs="*", help="自定义便车到达日")
    parser.add_argument("--delay", type=int, default=4, help="便车售出间隔天")
    parser.add_argument("--exit", type=int, default=41000, help="便车退出净回款元")
    args = parser.parse_args()
    if args.delay < TERMS["便"][2] or args.exit < 0:
        parser.error("售出间隔至少两天，退出回款不得为负")
    scenes = SCENES
    if args.days is not None:
        if sorted(set(args.days)) != args.days or any(not 2 <= d <= DAYS for d in args.days):
            parser.error("到达日限第2至10天，严格递增")
        scenes = {"自选": args.days}
    result = {"流水列": ["日", "车号", "动作", "理由", "现金变动元", "余款元",
                      "占位辆", "整备辆"],
              "情景": {k: compare(v, args.delay, args.exit) for k, v in scenes.items()}}
    if args.days is None and args.delay == 4 and args.exit == 41000:
        result["情景"]["高频慢售"] = compare(SCENES["高频"], delay=5)
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
