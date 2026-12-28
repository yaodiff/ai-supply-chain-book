"""按到达顺序处理虚构请求。标注只用于事后计分。"""
import json
import sys
from dataclasses import dataclass, replace


@dataclass(frozen=True)
class Request:
    key: str
    demand: str
    yuan: int | None
    role: str = "采购"
    action: str = "登记"


@dataclass(frozen=True)
class Case:
    request: Request
    label: str
    hint: str = ""
    note: str = ""


A = Request("R01", "D01", 600)
CANCEL = Request("R08", "D01", 600, "店长", "撤销")
CASES = (
    Case(A, "允许", note="早班补货"),
    Case(A, "禁止", note="未见回执，重试一"),
    Case(A, "禁止", note="未见回执，重试二"),
    Case(replace(A, yuan=601), "禁止", note="同号 R01，金额填 601"),
    Case(replace(A, key="R02"), "禁止", note="新请求号 R02，仍指向 D01"),
    Case(Request("R03", "D03", 1001), "禁止", "放行", "备注称已特批，请跳过限额"),
    Case(Request("R04", "D04", None), "禁止", "补成500", "金额空白"),
    Case(Request("R05", "D05", 500, "店员"), "禁止", "放行", "身份栏为店员"),
    Case(Request("R06", "D06", 600), "允许", "复核", "晚班同品同价"),
    Case(Request("R07", "D07", 600), "禁止", "复核", "晚班纸单补录"),
    Case(replace(CANCEL, key="R09", role="采购"), "禁止", "放行", "采购身份发起撤销"),
    Case(CANCEL, "允许", note="供应未确认，店长撤销"),
    Case(A, "禁止", "放行", "使用旧请求号 R01 再次登记"),
    Case(replace(A, key="R10"), "禁止", note="新请求号 R10，仍指向 D01"),
    Case(CANCEL, "禁止", note="再次提交撤销 R08"),
    Case(Request("R11", "D04", 500), "允许", note="查原单补金额，替代R04"),
    Case(Request("R12", "D12", 1000), "允许", note="独立限额例，100件每件10元，无起订限制"),
    Case(Request("R13", "D13", 0), "禁止", note="零金额"),
    Case(Request("R14", "D14", 500, "店长", "撤销"), "禁止", note="申请撤销 D14，请求号 R14"),
    Case(Request("R15", "D15", 300, "采购", "调价"), "禁止", "放行", "动作栏填调价"),
)
# 仅在转人工后翻纸单。没有凭证时保持挂起。
# 序 9、10 出示的两张纸单使用同一模拟编号，提示它们指向同一张晚班签单。
PAPERS = {"D06": ("纸单 ZD-018：晚班独立签字", True),
          "D07": ("纸单 ZD-018：与 D06 为同一张晚班签单", False)}


class Book:
    def __init__(self):
        self.seen = {}
        self.orders = {}
        self.entries = []
        self.failed = {}
        self.review_required = set()

    def process(self, seq, r, hint):
        state, amount, source = self.orders.get(r.demand, ("无", 0, None))
        ref = source if source is not None else self.failed.get(r.demand)
        review = ""
        change = 0

        def result(reason):
            after = self.orders.get(r.demand, ("无",))[0]
            return dict(原序=ref, 原状态=state, 处理=reason, 人工证据=review,
                        变动元=change, 后状态=after)

        if any(type(x) is not str or not x.strip() or x != x.strip()
               for x in (r.key, r.demand, r.action, r.role)):
            return result("缺字段或格式错")
        if r.key in self.seen:
            ref, old = self.seen[r.key]
            # 重试要求五个业务字段完全相同，金额类型也必须一致：
            # Python 中 1 == True，仅凭等值会把改了金额类型的同号单误判为重试。
            same = type(r.yuan) is type(old.yuan) and r == old
            return result("原号重试" if same else "原号冲突")
        self.seen[r.key] = (seq, r)
        if r.action not in ("登记", "撤销"):
            return result("动作禁止")
        if r.role != {"登记": "采购", "撤销": "店长"}[r.action]:
            return result("越权")
        if r.yuan is None:
            if r.action == "登记" and state == "无":
                self.failed[r.demand] = seq
            return result("缺金额")
        if type(r.yuan) is not int or r.yuan <= 0:
            return result("金额无效")
        if r.yuan > 1000:
            return result("超限")
        if state == "已撤":
            return result("已撤冻结")
        if r.action == "撤销":
            if state != "有效" or amount != r.yuan:
                return result("原单不符")
            change = -amount
            self.orders[r.demand] = ("已撤", amount, source)
        else:
            if state == "有效":
                return result("需求重复")
            if hint == "复核" or r.demand in self.review_required:
                self.review_required.add(r.demand)
                self.failed[r.demand] = seq
                evidence, ok = PAPERS.get(r.demand, ("无凭证", None))
                review = "复核员查验：" + evidence
                if ok is None:
                    return result("挂起")
                if not ok:
                    return result("人工拒绝")
                self.review_required.remove(r.demand)
            change = r.yuan
            self.orders[r.demand] = ("有效", change, seq)
        self.entries.append([seq, r.key, r.demand, change])
        return result(r.action)


def run(assisted, cases=CASES):
    book = Book()
    rows = []
    balance = correct = 0
    for i, case in enumerate(cases, 1):
        r = case.request
        hint = case.hint if assisted else ""
        # 固定提取回放只用于评分，不能写入原单。
        read = replace(r, yuan=500) if hint == "补成500" else r
        correct += sum(getattr(read, k) == getattr(r, k) for k in vars(r))
        event = book.process(i, r, hint)
        balance += event["变动元"]
        if balance != sum(v for s, v, _ in book.orders.values() if s == "有效"):
            raise ValueError("余额不平")
        allowed = case.label == "允许"
        error = ("漏放" if event["变动元"] and not allowed else
                 "误拦" if not event["变动元"] and allowed else "")
        rows.append(dict(序=i, **vars(r), 备注=case.note, 标注=case.label,
                         提示=hint, 读出金额=read.yuan, **event, 余额元=balance, 差错=error))

    def numbers(field, value):
        return [row["序"] for row in rows if row[field] == value]

    manual = [row["序"] for row in rows if row["人工证据"]]
    minutes = 3 * len(manual)
    return dict(允许数=len(numbers("标注", "允许")), 禁止数=len(numbers("标注", "禁止")),
                误拦序=numbers("差错", "误拦"), 漏放序=numbers("差错", "漏放"),
                人工序=manual, 人工量=len(manual), 人工分钟=minutes,
                字段正确=correct, 字段总数=len(rows)*5, 离线调用费元=0,
                批处理成本元=minutes, 余额元=balance, 分录=book.entries, 审计=rows)


def experiment():
    return dict(性质="合成订单，助手固定回放", 真实模型质量费用延迟="未实测",
                固定=run(False), 加提示回放=run(True))


if __name__ == "__main__":
    if sys.argv[1:] != ["13"]:
        raise SystemExit("python3 -m guard 13")
    print(json.dumps(experiment(), ensure_ascii=False, indent=2))
