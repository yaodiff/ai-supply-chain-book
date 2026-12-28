"""每天先验收、排除过期货，再出库，闭店报废末售日余货。"""
DEMAND = (2, 3, 3, 2, 0)
PRICE, COST, FEE = 15, 9, 1


def replay(lots, demand, rule):
    if rule not in ("FIFO", "FEFO"):
        raise ValueError("未知出库规则")
    stock = {b: 0 for b in lots}
    ledger = {b: dict(received=0, sold=0, wasted=0) for b in lots}
    days = []
    for day, need in enumerate(demand, 1):
        rows = {}
        for b, (arrival, last, count) in lots.items():
            if day < arrival:
                continue
            incoming = count if day == arrival else 0
            rows[b] = dict(opening=stock[b], received=incoming, sold=0,
                           wasted=0, sequence=0)
            stock[b] += incoming
            if day > last:
                rows[b]["wasted"] = stock[b]
                stock[b] = 0

        def priority(b):
            arrival, last, _ = lots[b]
            return (arrival, b) if rule == "FIFO" else (last, arrival, b)

        remaining = need
        sequence = 0
        for b in sorted(rows, key=priority):
            take = min(stock[b], remaining)
            if take:
                assert lots[b][0] <= day <= lots[b][1]
                sequence += 1
                rows[b].update(sold=take, sequence=sequence)
                stock[b] -= take
                remaining -= take
        for b, row in rows.items():
            if day == lots[b][1]:
                row["wasted"] += stock[b]
                stock[b] = 0
            row["closing"] = stock[b]
            for key in ledger[b]:
                ledger[b][key] += row[key]
            assert row["opening"] + row["received"] == (
                row["sold"] + row["wasted"] + row["closing"])
        assert sum(r["sold"] for r in rows.values()) + remaining == need
        days.append(dict(day=day, demand=need, short=remaining, rows=rows))
    for b, row in ledger.items():
        row["closing"] = stock[b]
        assert row["received"] == row["sold"] + row["wasted"] + stock[b]
    totals = {k: sum(row[k] for row in ledger.values())
              for k in ("received", "sold", "wasted", "closing")}
    totals["short"] = sum(demand) - totals["sold"]
    totals["net"] = (PRICE * totals["sold"] - COST * totals["received"]
                     - FEE * totals["wasted"])
    return dict(days=days, ledger=ledger, totals=totals)


def experiment():
    result = dict(synthetic=True, demand=DEMAND, price=PRICE, cost=COST, fee=FEE)
    for case, last in (("reverse", 2), ("aligned", 5)):
        lots = {"A": (1, 4, 6), "B": (2, last, 4)}
        result[case] = dict(lots=lots)
        for rule in ("FIFO", "FEFO"):
            result[case][rule] = replay(lots, DEMAND, rule)
    assert result["aligned"]["FIFO"] == result["aligned"]["FEFO"]
    return result
