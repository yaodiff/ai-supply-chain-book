"""从示例单前 16 列复算盘点和采购建议。"""

import csv
import json
import sys
from pathlib import Path

BOX, COST, TARGET, CAPACITY = 6, 6, 6, 6


def decide(row):
    def count(key):
        value = int(row[key])
        if value < 0 and key != "已批调整瓶":
            raise ValueError(key)
        return value

    received = count("收货瓶")
    transit = count("期初在途瓶") + count("新增订货瓶") - received
    book = (count("期初店内瓶") + received - count("销售瓶")
            - count("报损瓶") + count("已批调整瓶"))
    if min(book, transit) < 0:
        raise ValueError("店内或在途为负，请核对流水")
    zones = [count(k) if row[k] else None
             for k in ("货架瓶", "后仓瓶", "未上架瓶", "冻结瓶")]
    actual = None if None in zones else sum(zones)
    gap = None if actual is None else actual - book
    result = dict(期末在途瓶=transit, 账面瓶=book, 实盘瓶=actual, 差异瓶=gap,
                  可售瓶=None, 动作="人工复点", 后仓移至架上瓶=0,
                  建议新增箱=None, 新增货款元=None, 移位后四区瓶=None)
    if row["可见度"] != "清楚" or row["人工核对"] != "已核" or gap != 0:
        return result

    shelf, back, pending, frozen = zones
    if shelf > CAPACITY:
        return result
    move = min(back, CAPACITY - shelf)
    available = shelf + back
    result.update(可售瓶=available, 后仓移至架上瓶=move,
                  移位后四区瓶=[shelf + move, back - move, pending, frozen])
    if move:
        result["动作"] = "补架"
    elif available:
        result["动作"] = "维持陈列"
    elif pending or frozen:
        result["动作"] = "核验未上架" if pending else "核查冻结"
    elif count("销售瓶") == 0 or count("报损瓶") or count("已批调整瓶"):
        result["动作"] = "核查清零原因"
        return result
    else:
        result["动作"] = "真售罄跟催在途" if transit >= TARGET else "真售罄送采购核价"

    shortage = max(0, TARGET - available - transit)
    if shortage and (pending or frozen):
        return result
    boxes = (shortage + BOX - 1) // BOX
    result.update(建议新增箱=boxes, 新增货款元=boxes * BOX * COST)
    return result


def experiment():
    path = Path(__file__).parent / "forms" / "02-example.csv"
    with path.open(encoding="utf-8-sig", newline="") as f:
        cases = {r["记录"]: decide(r) for r in csv.DictReader(f)}
    return {"门店": "槐荫小铺", "商品": "原味酸奶", "目标瓶": TARGET,
            "每箱瓶": BOX, "每瓶进价元": COST, "架容量瓶": CAPACITY,
            "盘点": cases}


if __name__ == "__main__":
    if sys.argv[1:] != ["02"]:
        raise SystemExit("用法 python3 -m shelf 02")
    print(json.dumps(experiment(), ensure_ascii=False, indent=2))
