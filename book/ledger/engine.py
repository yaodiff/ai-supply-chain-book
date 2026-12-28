"""单店日账。金额为整数分，库存按瓶，订单按箱。"""
from collections import deque


def simulate(scenario, policy, *, valuation="liquidation"):
    """回放固定交期、固定账期的场景。策略只收到独立的营业前快照。"""
    if valuation not in ("liquidation", "cost"):
        raise ValueError("未知估值方式")
    terms = {key: scenario[key] for key in (
        "box", "cost_cents", "price_cents", "salvage_cents",
        "lead_days", "pay_days", "life_days")}
    history = list(scenario["history"])
    demands = tuple(scenario["demand"])
    cash, opening = scenario["cash_cents"], scenario["stock"]
    if any(type(v) is not int or v < 0 for v in (
            *terms.values(), *history, *demands, cash, opening)):
        raise ValueError("数量、天数及金额必须是非负整数")
    box, cost = terms["box"], terms["cost_cents"]
    lead, pay, life = terms["lead_days"], terms["pay_days"], terms["life_days"]
    if min(box, cost, lead, pay, life) < 1:
        raise ValueError("箱规、进价、交期、账期、效期必须为正")
    unit = cost if valuation == "cost" else terms["salvage_cents"]
    initial = cash + opening * unit
    lowest = cash
    # 固定交期和效期保证到货与到期顺序一致，批次记录最后可售日。
    shelf = deque([(life, opening)] if opening else [])
    inbound, bills = {}, {}
    daily, violations = [], []
    payable = transit = 0

    def discard(before):
        count = 0
        while shelf and shelf[0][0] < before:
            count += shelf.popleft()[1]
        return count

    for day, demand in enumerate(demands, 1):
        paid = bills.pop(day, 0)
        payable -= paid
        cash -= paid
        lowest = min(lowest, cash)
        arrived = inbound.pop(day, 0)
        transit -= arrived
        if arrived:
            shelf.append((day + life - 1, arrived))
        expired = discard(day)
        stock = sum(q for _, q in shelf)
        limit = (cash - payable) // (box * cost)
        boxes = 0
        if not violations:
            obs = dict(terms, day=day, history=history.copy(), stock=stock,
                       batches=[[end - day + 1, q] for end, q in shelf],
                       pipeline=[[date - day, q] for date, q in inbound.items()],
                       cash_cents=cash, payable_cents=payable, max_boxes=limit)
            try:
                requested = policy(obs)
            except Exception as exc:
                violations.append(dict(day=day, reason=type(exc).__name__))
            else:
                if type(requested) is not int or not 0 <= requested <= limit:
                    violations.append(dict(day=day, reason="箱数非法或超预算",
                                           max_boxes=limit))
                else:
                    boxes = requested
        ordered = boxes * box
        purchase = ordered * cost
        if ordered:
            inbound[day + lead] = ordered
            bills[day + pay] = purchase
            transit += ordered
            payable += purchase

        sold = min(stock, demand)
        remaining = sold
        while remaining:
            end, qty = shelf.popleft()
            take = min(qty, remaining)
            remaining -= take
            if qty > take:
                shelf.appendleft((end, qty - take))
        revenue = sold * terms["price_cents"]
        cash += revenue
        history.append(sold)
        closing_loss = discard(day + 1) if day == len(demands) else 0
        daily.append(dict(day=day, boxes=boxes, arrived=arrived, demand=demand,
                          sold=sold, wasted=expired + closing_loss,
                          closing_wasted=closing_loss, end_stock=stock - sold - closing_loss,
                          in_transit=transit, paid_cents=paid, purchase_cents=purchase,
                          revenue_cents=revenue, cash_cents=cash, payable_cents=payable,
                          max_boxes=limit))
    ending = sum(q for _, q in shelf)
    final = cash + (ending + transit) * unit - payable
    sold = sum(row["sold"] for row in daily)
    demand = sum(demands)
    return dict(valuation=valuation, initial_equity_cents=initial,
                final_equity_cents=final, delta_cents=final - initial,
                min_cash_cents=lowest, cash_cents=cash, payable_cents=payable,
                end_stock=ending, in_transit=transit, sold=sold, demand=demand,
                wasted=sum(row["wasted"] for row in daily),
                service=sold / demand if demand else None,
                arrivals_due=[[d, q] for d, q in inbound.items()],
                payments_due_cents=[[d, v] for d, v in bills.items()],
                violations=violations, daily=daily)
