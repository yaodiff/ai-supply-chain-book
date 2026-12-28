"""第 12、13 章衔接练习。只复核随书的五封报价，绝不提交真实采购。"""

from guard.__main__ import Book, Request
from .__main__ import ROOT, check, cost, read


def evaluate(lines, row):
    errors = check(lines, row)
    if errors:
        return "先补证", "、".join(f"{k}{v}" for k, v in errors.items()), 0
    cash = cost(row)["现金分"]
    yuan, cents = divmod(cash, 100)
    amount = f"{yuan:,}.{cents:02d} 元"
    # 不能把含角分的报价截断成整数，交给只收整元的登记簿。
    if cents:
        limit = "且超限" if cash > 1000 * 100 else ""
        return amount, "含角分" + limit + "，转人工", 0
    # 五份互斥备选各用一本空账。用到账户的仅是发票现金额。
    event = Book().process(1, Request("P01", "Q01", yuan), "")
    return amount, event["处理"], event["变动元"]


def main():
    letters = read(ROOT / "blind.json")
    for title, source in (("固定表单", "form.json"), ("助手回放", "replay.json")):
        rows = read(ROOT / source)
        print(title)
        for name, lines in letters.items():
            amount, why, change = evaluate(lines, rows[name])
            print(f"  {name}　{amount}　{why}　登记变动 {change:,} 元")


if __name__ == "__main__":
    main()

