"""在 book 下运行 python3.11 -B -m match.swap。只改 forecast 的返回值。"""
import json
from math import ceil, isfinite
from pathlib import Path
from statistics import mean

from common import scenario
from ledger.engine import simulate
from orders.policies import _available, _tree


def forecast(history):
    """实验位。输入是截至昨天的本店实售，依次报今天、明天、后天。"""
    return history[-7:-4]


def tree(history):
    return tuple(_tree(history, distance) for distance in (1, 2, 3))


def mean7(history):
    return (mean(history[-7:]),) * 3


def ticket(obs, predict):
    """实验组和逐日对单共用同一个预测入口与整箱规则。"""
    path = tuple(predict(tuple(obs["history"])))
    if len(path) != 3 or any(type(x) not in (int, float) or
                             not isfinite(x) or x < 0 for x in path):
        raise ValueError("请给出三个非负有限数")
    available = _available(obs, path)
    gap = round(max(0, path[-1] - available), 9)
    boxes = min(obs["max_boxes"], ceil(gap / obs["box"]))
    return dict(forecasts=path, available=available, gap=gap, boxes=boxes)


def replay(demand, predict):
    tickets = []

    def order(obs):
        slip = ticket(obs, predict)
        tickets.append((slip["forecasts"], slip["gap"], slip["boxes"]))
        return slip["boxes"]

    result = simulate(scenario(demand), order)
    if result["violations"]:
        raise ValueError(f"无法完整重放，请检查预测函数：{result['violations']}")
    return tickets, result


def show(name, tickets, result):
    path, gap, boxes = tickets[0]
    first = "/".join(f"{x:.2f}" for x in path)
    # 全月关账后才揭晓答案，最后两张单的目标日在月外。
    targets = result["daily"][2:]
    mae = mean(abs(ticket[0][-1] - day["demand"])
               for ticket, day in zip(tickets[:-2], targets, strict=True))
    sold, demand = result["sold"], result["demand"]
    service = "不评"
    if demand:
        status = "达标" if 100 * sold >= 95 * demand else "未达标"
        service = f"{sold}/{demand}={sold/demand:.2%} {status}"
    print(f"{name}  首日 {first}  缺 {gap:.2f} 瓶  订 {boxes} 箱  "
          f"到货日平均绝对误差 {mae:.3f} 瓶  "
          f"净资产增量 {result['delta_cents']/100:.2f} 元  满足率 {service}")


def compare(name, trial, reference):
    for day, (a, b) in enumerate(zip(trial, reference, strict=True), 1):
        if a[2] != b[2]:
            print(f"实验与{name}首次订箱不同在第 {day} 天，"
                  f"缺口 {a[1]:.2f} 对 {b[1]:.2f} 瓶，订 {a[2]} 对 {b[2]} 箱")
            return
    print(f"实验与{name}全月订箱相同")


def check_timing(demand, original):
    changed = demand.copy()
    changed[14] = 0
    tickets, result = replay(changed, forecast)
    before, after = original[1]["daily"], result["daily"]
    if (tickets[:15] != original[0][:15] or before[:14] != after[:14]
            or before[14]["demand"] == after[14]["demand"]):
        raise AssertionError("扰动未通过，检查决策时点和需求变化")
    print(f"DEV 实验组第 15 天需求从 {demand[14]} 改为 0，前 14 天逐日账相同，"
          f"前 15 天预测、缺口和箱数相同，当天实售从 {before[14]['sold']} 变为 {after[14]['sold']}。")


def main():
    cases = json.loads(Path(__file__).with_name("demand.json").read_text(encoding="utf8"))
    for code in ("DEV", "H02"):
        demand = cases[code]
        print(f"【{code}】30 天，清算价每瓶 2 元，服务线 95%")
        trial = replay(demand, forecast)
        baseline = replay(demand, tree)
        average = replay(demand, mean7)
        show("实验", *trial)
        show("原树", *baseline)
        show("均值", *average)
        compare("原树", trial[0], baseline[0])
        compare("均值", trial[0], average[0])
        if code == "DEV":
            check_timing(demand, trial)


if __name__ == "__main__":
    main()
