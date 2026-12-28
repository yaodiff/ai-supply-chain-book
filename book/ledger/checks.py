"""第 04 章定向核账，按名称选择案例。"""
import csv
import json
import sys
from pathlib import Path

from common import HISTORY, scenario
from .__main__ import plan, shifted, statement
from .engine import simulate

ROOT = Path(__file__).parent


def month():
    result = statement()
    assert result == json.loads((ROOT / "expected/04.json").read_text(encoding="utf8"))
    tables = []
    for name in ("blank", "example"):
        with (ROOT / f"forms/04-{name}.csv").open(encoding="utf-8-sig") as f:
            tables.append(list(csv.reader(f)))
    blank, filled = tables
    assert len(blank) == len(filled) == 33 and blank[:2] == filled[:2]
    assert all(len(row) == 17 for table in tables for row in table)
    assert all(not cell.startswith(("=", "+", "-", "@")) for table in tables
               for row in table for cell in row)
    assert list(map(int, filled[1])) == [0]*7 + [24,0,0,1000,0,1000,0,1000,1048,1144]
    cash, ap, stock, transit = 1000, 0, 24, 0
    orders = [0] * 31
    days = result["daily"]
    assert len(days) == 30
    minimum = cash
    # 与模拟器的批次队列独立，按每瓶的最后可售日做纸笔复盘。
    labels = [5] * stock
    needs = scenario()["demand"]
    for t, d in enumerate(days, 1):
        boxes = 10 if t == 1 else (2 if 6 <= t <= 29 else 0)
        orders[t] = boxes * 6
        arrived = orders[t-2] if t >= 3 else 0
        paid = orders[t-3] * 6 if t >= 4 else 0
        labels.extend([t + 4] * arrived)
        waste = sum(end < t for end in labels)
        labels = sorted(end for end in labels if end >= t)
        need = needs[t-1]
        sold = min(need, len(labels))
        del labels[:sold]
        closing = labels.count(t) if t == 30 else 0
        waste += closing
        del labels[:closing]
        assert d["closing_wasted"] == closing
        stock += arrived - sold - waste
        assert stock == len(labels)
        transit += orders[t] - arrived
        assert d["max_boxes"] == (cash - ap) // 36 >= boxes
        cash -= paid
        minimum = min(minimum, cash)
        ap += boxes * 36 - paid
        cash += sold * 10
        free = cash - ap
        row = [t,need,boxes,boxes*36,arrived,waste,sold,stock,transit,paid,
               cash-sold*10,sold*10,cash,ap,free,free+2*(stock+transit),free+6*(stock+transit)]
        assert list(map(int, filled[t+1])) == row, t
        assert blank[t+1] == filled[t+1][:3] + [""]*14
        assert [d[k] for k in ("day","demand","boxes","arrived","wasted","sold",
                               "end_stock","in_transit")] == row[:3] + row[4:9]
        assert [d[k+"_cents"] for k in ("purchase","paid","revenue","cash","payable")] == [
            row[i]*100 for i in (3,9,11,12,13)]
    assert filled[-1] == "月结,340,58,2088,336,6,340,14,12,1944,910,3400,2456,144,730,1316,1324".split(",")
    base = result["base"]
    assert not base["violations"] and base["service"] == 1
    assert base["sold"] == base["demand"] == 340 and base["wasted"] == 6
    assert (base["initial_equity_cents"], base["final_equity_cents"]) == (104800, 236400)
    assert (base["cost"]["initial_equity_cents"], base["cost"]["final_equity_cents"]) == (114400, 246800)
    assert minimum * 100 == base["min_cash_cents"] == 91000
    assert base["delta_cents"] == 131600 and base["cost"]["delta_cents"] == 132400
    assert base["arrivals_due"] == [[31,12]]
    assert base["payments_due_cents"] == [[31,7200],[32,7200]]
    moved = result["last_order_day30"]
    assert moved == dict(base, arrivals_due=[[32,12]], payments_due_cents=[[31,7200],[33,7200]])
    assert result["close_day29"]["delta_cents"] == 125200
    assert result["close_day29"]["cost"]["delta_cents"] == 129200
    tomorrow = scenario(needs + [18])
    assert [simulate(tomorrow, p)["daily"][-1]["sold"] for p in (plan, shifted)] == [18, 14]
    extended = simulate(scenario(scenario()["demand"] + [0,0]), plan)
    assert extended["cash_cents"] == 231200 and extended["end_stock"] == 26
    assert extended["payable_cents"] == extended["in_transit"] == 0
    print("30 天逐行相符，最低 910 元，清算增量 1316 元，成本增量 1324 元，延长两天尾款结清")


def expiry():
    scene = dict(scenario([0,0,1,9]), stock=2, life_days=3)
    seen = []
    def order(obs):
        seen.append(obs["batches"])
        return int(obs["day"] == 1)
    r = simulate(scene, order)
    assert seen[2:] == [[[1,2],[3,6]], [[2,6]]]
    assert r["daily"][3]["wasted"] == 1 and r["sold"] == 7
    assert r["delta_cents"] == 3000
    zero = simulate(scenario([0]*5), lambda obs: 0)
    assert zero["daily"][-1]["closing_wasted"] == 24
    assert zero["service"] is None and zero["delta_cents"] == -4800
    print("先到期先售，晨废 1 瓶，零需求末晚报废 24 瓶，满足率为空")


def refusal():
    for bad in (-1, 0.5, True, 1, None):
        seen = []
        def order(obs):
            seen.append((obs["day"], obs["max_boxes"], obs["history"][:],
                         obs["pipeline"][:], obs["stock"]))
            obs["history"].clear()
            obs["pipeline"].clear()
            obs["batches"].clear()
            return 1 if obs["day"] == 1 else bad
        scene = dict(scenario([1,0,2,0]), cash_cents=3600, stock=0)
        r = simulate(scene, order)
        assert seen == [(1,1,list(HISTORY),[],0),(2,0,list(HISTORY)+[0],[[1,6]],0)]
        assert len(r["violations"]) == 1 and r["violations"][0]["day"] == 2
        assert [d["boxes"] for d in r["daily"]] == [1,0,0,0]
        assert r["sold"] == 2 and r["service"] == 2/3 and r["end_stock"] == 4
        assert r["cash_cents"] == r["min_cash_cents"] == 2000
        assert r["payable_cents"] == 0 and r["delta_cents"] == -800
    print("5 种非法返回均从第 2 天停订，原单照收照付，余款 20 元")


if __name__ == "__main__":
    if not __debug__:
        sys.exit("核账需要启用断言")
    {"month": month, "expiry": expiry, "refusal": refusal}[sys.argv[1]]()
