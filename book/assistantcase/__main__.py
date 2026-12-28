"""从同一批原件编排两份日报，排完再对答案。"""
import argparse
import csv
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent


def read_json(path):
    def unique(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise ValueError(f"{path.name} 原号重复 {key}")
            result[key] = value
        return result

    return json.loads(path.read_text(encoding="utf-8"), object_pairs_hook=unique)


def hard(row):
    field = row["表单"]
    if row["类型"] == "报价":
        if field not in ("待补", "含运"):
            raise ValueError(field)
        return field == "待补"
    if row["类型"] != "申请" or int(field) <= 0:
        raise ValueError(row)
    return int(field) > 1000


def schedule(rows, hints):
    queue = []
    for row in rows:
        code = row["原号"]
        hit = hard(row)
        quote = hints[code] if hints is not None else ""
        if not isinstance(quote, str) or quote not in row["原件摘录"]:
            raise ValueError(code)
        queue.append(dict(row, 硬拦=hit, 引句=quote))
    queue.sort(key=lambda r: 0 if r["硬拦"] else 1 if r["引句"] else 2)
    clock = 0
    for row in queue:
        reported = row["硬拦"] or bool(row["引句"])
        row["上报"] = reported
        if reported:
            clock += int(row["查证分钟"])
        row["完成分钟"] = clock if reported else None
    return queue


def score(queue, labels, fee, wage):
    counts = dict(原件数=0, 异常数=0, 正常数=0, 硬拦数=0, 报告数=0,
                  命中数=0, 漏报数=0, 误报数=0, 按时命中数=0,
                  逾期命中数=0, 复核分钟=0, 调用费分=0)
    failures = []
    for r in queue:
        code = r["原号"]
        label = labels[code]
        bad = label != "正常"
        sent = r["上报"]
        end = r["完成分钟"]
        late = sent and end > int(r["限时分钟"])
        if sent and bad:
            result = "逾期命中" if late else "按时命中"
            counts["命中数"] += 1
        elif sent:
            result = "误报"
        elif bad:
            result = "漏报"
        else:
            result = "正确静默"
        if result != "正确静默":
            counts[result + "数"] += 1
        if result in ("误报", "漏报", "逾期命中"):
            failures.append([code, result])
        minutes = int(r["查证分钟"]) if sent else 0
        r.update(标注=label, 结果=result, 人工分=minutes*wage, 调用费分=fee)
        counts["原件数"] += 1
        counts["异常数" if bad else "正常数"] += 1
        counts["硬拦数"] += r["硬拦"]
        counts["报告数"] += sent
        counts["复核分钟"] += minutes
        counts["调用费分"] += fee
    counts["人工分"] = counts["复核分钟"] * wage
    counts["总成本分"] = counts["人工分"] + counts["调用费分"]
    return dict(统计=counts, 失败单=failures, 逐单=queue)


def run(folder, price, wage):
    with (folder / "records.csv").open(encoding="utf-8", newline="") as f:
        rows = list(csv.DictReader(f))
    hints = read_json(folder / "replay.json")
    ids = {r["原号"] for r in rows}
    if not rows or len(ids) != len(rows) or ids != hints.keys() or "" in ids:
        raise ValueError("原号须唯一且回放须齐全")
    for r in rows:
        if not r["日"] or min(int(r[k]) for k in ("查证分钟", "限时分钟")) <= 0:
            raise ValueError(r)
    days = {d: [r for r in rows if r["日"] == d] for d in dict.fromkeys(
        r["日"] for r in rows)}
    plans = {name: {d: schedule(batch, h) for d, batch in days.items()}
             for name, h in (("固定", None), ("加助手", hints))}
    labels = read_json(folder / "labels.json")
    if ids != labels.keys() or not set(labels.values()) <= {
            "正常", "超限", "缺运费", "重复", "单位冲突"}:
        raise ValueError("检查标注")
    out = dict(每分钟分=wage, 每次分=price, 合成=True)
    for name, plan in plans.items():
        daily = {d: score(q, labels, price if name == "加助手" else 0, wage)
                 for d, q in plan.items()}
        total = {k: sum(v["统计"][k] for v in daily.values())
                 for k in next(iter(daily.values()))["统计"]}
        out[name] = dict(每日=daily, 合计=total)
    return out


def main():
    p = argparse.ArgumentParser()
    p.add_argument("chapter", choices=["30"])
    p.add_argument("--data", type=Path, default=ROOT)
    p.add_argument("--fee", type=int, default=20)
    p.add_argument("--wage", type=int, default=100)
    a = p.parse_args()
    if min(a.fee, a.wage) < 0:
        p.error("费用不能为负")
    print(json.dumps(run(a.data, a.fee, a.wage), ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
