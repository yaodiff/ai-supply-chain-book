"""只读本地报价。人工参考标注仅用于事后评分。"""
import argparse
import json
import re
from decimal import Decimal
from pathlib import Path

ROOT = Path(__file__).parent
PATTERNS = {
    "单价分": r"单价([0-9]+[.][0-9]{2})元/",
    "单位": r"单价[0-9]+[.][0-9]{2}元/([件箱])(?=走|[，。]|$)",
    "箱规": r"每箱([0-9]+)件",
    "另税": r"货款另加税([0-9]+)%",
    "起订": r"起订([0-9]+)箱",
    "运费": r"整票运费([0-9]+)元",
    "晚天": r"预计晚([0-9]+)天",
    "次品": r"次品率([0-9]+)%",
}
TARGET = 1000


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def inspect(lines, key, cell):
    if not isinstance(cell, list) or len(cell) < 2:
        return "缺字段或出处"
    value, *refs = cell
    if any(type(i) is not int or not 1 <= i <= len(lines) for i in refs):
        return "出处越界"
    if refs != sorted(set(refs)):
        return "出处重复或乱序"
    hits = {}
    for i, line in enumerate(lines, 1):
        matches = re.findall(PATTERNS[key], line)
        if key == "单位" and len(matches) != line.count("单价"):
            return "计价单位不明"
        for raw in matches:
            if key == "单价分":
                raw = int(Decimal(raw) * 100)
            elif key != "单位":
                raw = int(raw)
            hits.setdefault(raw, set()).add(i)
    if not hits:
        return "缺明确条款"
    if len(hits) > 1:
        return "原文冲突"
    only = next(iter(hits))
    if type(value) is not type(only) or value != only or set(refs) != hits[only]:
        return "值或出处不符"
    if (key in ("单价分", "起订", "箱规") and value == 0) or (
        key == "次品" and value >= 100
    ):
        return "范围错误"
    return None


def cost(row, daily=80):
    price, unit, pack, tax, minimum, freight, late, defects = (
        row[k][0] for k in PATTERNS
    )
    yield100 = pack * (100 - defects)
    boxes = max(minimum, (100 * TARGET + yield100 - 1) // yield100)
    pieces = boxes * pack
    goods = price * (pieces if unit == "件" else boxes)
    extra = (goods * tax + 50) // 100
    cash = goods + extra + freight * 100
    return {"订箱": boxes, "到件": pieces, "合格件": pieces * (100 - defects) // 100,
            "货款分": goods, "税分": extra, "运分": freight * 100, "现金分": cash,
            "延误分": late * daily * 100, "总分": cash + late * daily * 100}


def check(lines, row):
    errors = {}
    for key in PATTERNS:
        reason = inspect(lines, key, row.get(key))
        if reason:
            errors[key] = reason
    if set(row) - PATTERNS.keys():
        errors["格式"] = "多余字段"
    return errors


def score(docs, rows, gold, minutes, fee):
    if rows.keys() != docs.keys():
        raise ValueError("报价编号须与盲标材料一致")
    details = {}
    correct = missed = false = held = raw_misses = 0
    for name, lines in docs.items():
        row = rows[name] if isinstance(rows[name], dict) else {}
        errors = check(lines, row)
        wrong = [k for k in PATTERNS if json.dumps(row.get(k)) != json.dumps(gold[name][k])]
        correct += len(PATTERNS) - len(wrong)
        should_hold = any(c[0] in (None, "冲突") for c in gold[name].values())
        flagged = any(isinstance(c, list) and c and c[0] in (None, "冲突")
                      for c in row.values())
        raw_misses += should_hold and not flagged
        missed += should_hold and not errors
        false += bool(errors) and not should_hold
        held += bool(errors)
        details[name] = {"提取": row, "错字段": wrong, "停单原因": errors,
                         "核算": None if errors else cost(row)}
    review = len(docs) + held * 3
    labor = (minutes * len(docs) + review) * 100
    return {"成本假设": {"每单录入分钟": minutes, "每单复核分钟": 1,
                     "停单追加分钟": 3, "每分钟人工分": 100, "每单调用分": fee},
            "正确": correct, "字段数": len(docs) * len(PATTERNS),
            "校验前漏报": raw_misses, "校验后漏报": missed, "误拦": false,
            "停单": held, "录入分钟": minutes * len(docs), "复核分钟": review,
            "人工分": labor, "假设调用分": fee * len(docs),
            "处理总分": labor + fee * len(docs), "逐单": details}


def run(replay):
    docs = read(ROOT / "blind.json")
    form = read(ROOT / "form.json")
    gold = read(ROOT / "labels.json")
    result = {"模式": "原创模拟，离线回放，无真实调用",
              "真实模型质量": "未实测", "真实调用费": "未实测", "真实延迟": "未实测",
              "真实人工用时": "未实测", "假设日损元": 80,
              "原文": docs, "目标件": TARGET,
              "固定表单": score(docs, form, gold, 2, 0),
              "辅助回放": score(docs, replay, gold, 1, 60)}
    for group in ("固定表单", "辅助回放"):
        data = result[group]
        a, b = (data["逐单"][name]["核算"] for name in "甲乙")
        data["乙减甲分"] = b["总分"] - a["总分"] if a and b else None
        data["日损10元乙减甲分"] = (
            cost(data["逐单"]["乙"]["提取"], 10)["总分"]
            - cost(data["逐单"]["甲"]["提取"], 10)["总分"] if a and b else None
        )
    return result


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("chapter", choices=["12"])
    parser.add_argument("--replay", type=Path, default=ROOT / "replay.json")
    args = parser.parse_args()
    print(json.dumps(run(read(args.replay)), ensure_ascii=False, indent=2, allow_nan=False))


if __name__ == "__main__":
    main()
