"""仅复算 README 中的跨日、内部价、服务、运费和现金边界。"""
from .model import Terms, replay, calendar, run


def check():
    def ledger(n, day, **options):
        return replay(n, day, Terms(**options))["条件调拨"]

    before = ledger(7, 75)
    after = ledger(7, 76)
    for name, row in before["当日各店"].items():
        nxt = after["当日各店"][name]
        assert row["晚存"] == nxt["晨初"]
        assert row["采购在途"] + nxt["采购下单"] == nxt["采购签收"] + nxt["采购在途"]
        assert row["调拨在途"] + nxt["新调入发运"] == nxt["调拨签收"] + nxt["调拨在途"]
    ding = before["当日各店"]["丁"]
    assert (ding["需求"], ding["销量"], ding["调拨在途"]) == (69, 56, 8)
    assert after["当日各店"]["丁"]["调拨签收"] >= 8
    assert before["当日收付"]["期末"] == after["当日收付"]["期初"]
    print("7号第75至76天，丁店晚到8件次晨签收，十店两类在途和现金连续")

    game = ledger(1, 90)
    end = game["截至当晚"]
    assert 205 + end["采购件"] == end["销量"] + end["在店"] + end["采购在途"] + end["调拨在途"] == 15421
    rows = game["当日各店"]
    rates = {n: r["累计销量"]/r["累计需求"] for n, r in rows.items()}
    assert end["最差店"] == [min(rates, key=rates.get)] == ["辛"]
    assert end["最差百分比"] == round(608/747*100, 4) == round(min(rates.values())*100, 4)
    changed = ledger(1, 90, price=80)
    assert changed["当日各店"]["甲"]["内部净收"] == -80
    assert rows["甲"]["内部净收"] == -48
    assert changed["截至当晚"] == end
    assert end["增量"]["6"] == 4*14994 - 78*12 - 17*6 == 58938
    assert end["增量"]["3"] == 58938 - 3*427
    print("1号第90天，15421件对平，辛店608/747，内部价48改80后全网增量仍为57657和58938元")

    for cash, freight, paid, late, low in [(17, 0, 0, 0, 17), (65, 12, 0, 6, 47), (66, 12, 48, 6, 0)]:
        result = ledger(1, 1, cash=cash, delay=100)
        flow = result["当日收付"]
        assert (flow["运费"], flow["采购款"], flow["迟到费"]) == (freight, paid, late)
        assert result["截至当晚"]["最低现金"] == low
        assert flow["期末"] == low + flow["销售收款"]
    ontime = ledger(1, 1, cash=66, delay=0)
    assert ontime["当日收付"]["迟到费"] == 0 and ontime["截至当晚"]["最低现金"] == 6
    assert ledger(1, 2, cash=66, delay=100)["截至当晚"]["累计迟到费"] == 6
    print("强制晚到，17元停发，65元发车不采购，66元购一箱余0，迟到只付6元，准时余6元")

    path = calendar(1)
    # 保留首日需求，改掉当日运输结果，截短余下日历。
    flipped = tuple((q, 0, 0) for q, _, _ in path[0])
    new = run([flipped], True, Terms(), 1)
    old = ledger(1, 1)
    for shop, row in old["当日各店"].items():
        for key in ("调出", "新调入发运", "采购下单"):
            assert row[key] == new["当日各店"][shop][key]
    assert old["当日收付"]["迟到费"] == 0 and new["当日收付"]["迟到费"] == 6
    print("首日改运输结果并截断未来，发车及采购决定相同")


if __name__ == "__main__":
    check()
