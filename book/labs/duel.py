"""酸奶店新手首战与百月挑战。

独立标准库单文件，不依赖同目录其他模块，import 无副作用。
提供主编核算接口 run(depth, extra, batch=1, phase="practice")，
以及命令行练习、明确提交后百月盲测、逐日追账、CSV 导出和读者自写策略接口。
"""

import argparse
from collections import deque
import csv
import importlib.util
from math import ceil, isfinite
from pathlib import Path
from statistics import mean
import sys

HISTORY = (
    8, 9, 7, 9, 11, 16, 15,
    8, 8, 9, 10, 12, 15, 14,
    7, 9, 8, 10, 11, 17, 16,
    8, 10, 8, 9, 12, 16, 15,
)
_DEMO = (
    9, 8, 10, 7, 12, 17, 15, 8, 9, 9, 10, 13, 19, 15, 8,
    10, 7, 11, 13, 18, 17, 8, 8, 9, 10, 12, 16, 15, 9, 8,
)
WEEK_BASE = (8, 9, 8, 10, 12, 16, 15)
VALID_DEPTHS = (0, 1, 3)
OPPONENT_DEPTH = 3
OPPONENT_EXTRA = 6


def scenario(demand=None):
    """生成独立的 30 天教学场景。只有模拟器能读取完整需求。"""
    return dict(
        history=list(HISTORY),
        demand=list(_DEMO if demand is None else demand),
        cash_cents=100_000,
        stock=24,
        box=6,
        cost_cents=600,
        price_cents=1_000,
        salvage_cents=200,
        lead_days=2,
        pay_days=3,
        life_days=5,
    )


def simulate(scenario, policy, *, valuation="liquidation"):
    """按 book/labs/shop.py 原样回放固定交期、固定账期的单店日账。"""
    if valuation not in ("liquidation", "cost"):
        raise ValueError("未知估值方式")
    terms = {
        key: scenario[key]
        for key in (
            "box",
            "cost_cents",
            "price_cents",
            "salvage_cents",
            "lead_days",
            "pay_days",
            "life_days",
        )
    }
    history = list(scenario["history"])
    demands = tuple(scenario["demand"])
    cash, opening = scenario["cash_cents"], scenario["stock"]
    if any(
        type(v) is not int or v < 0
        for v in (*terms.values(), *history, *demands, cash, opening)
    ):
        raise ValueError("数量、天数及金额必须是非负整数")
    box, cost = terms["box"], terms["cost_cents"]
    lead, pay, life = terms["lead_days"], terms["pay_days"], terms["life_days"]
    if min(box, cost, lead, pay, life) < 1:
        raise ValueError("箱规、进价、交期、账期、效期必须为正")
    unit = cost if valuation == "cost" else terms["salvage_cents"]
    initial = cash + opening * unit
    lowest = cash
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
            obs = dict(
                terms,
                day=day,
                history=history.copy(),
                stock=stock,
                batches=[[end - day + 1, q] for end, q in shelf],
                pipeline=[[date - day, q] for date, q in inbound.items()],
                cash_cents=cash,
                payable_cents=payable,
                max_boxes=limit,
            )
            try:
                requested = policy(obs)
            except Exception as exc:
                violations.append(dict(day=day, reason=type(exc).__name__))
            else:
                if type(requested) is not int or not 0 <= requested <= limit:
                    violations.append(
                        dict(day=day, reason="箱数非法或超预算", max_boxes=limit)
                    )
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
        daily.append(
            dict(
                day=day,
                boxes=boxes,
                arrived=arrived,
                demand=demand,
                sold=sold,
                wasted=expired + closing_loss,
                closing_wasted=closing_loss,
                end_stock=stock - sold - closing_loss,
                in_transit=transit,
                paid_cents=paid,
                purchase_cents=purchase,
                revenue_cents=revenue,
                cash_cents=cash,
                payable_cents=payable,
                max_boxes=limit,
            )
        )
    ending = sum(q for _, q in shelf)
    final = cash + (ending + transit) * unit - payable
    sold = sum(row["sold"] for row in daily)
    demand = sum(demands)
    return dict(
        valuation=valuation,
        initial_equity_cents=initial,
        final_equity_cents=final,
        delta_cents=final - initial,
        min_cash_cents=lowest,
        cash_cents=cash,
        payable_cents=payable,
        end_stock=ending,
        in_transit=transit,
        sold=sold,
        demand=demand,
        wasted=sum(row["wasted"] for row in daily),
        service=sold / demand if demand else None,
        arrivals_due=[[d, q] for d, q in inbound.items()],
        payments_due_cents=[[d, v] for d, v in bills.items()],
        violations=violations,
        daily=daily,
    )


def _features(history, i, horizon):
    """目标日下标为 i，最近可见实售在 i - horizon。"""
    return (i % 7, history[i - horizon], history[i - max(7, horizon)])


def _tree(history, horizon, depth=3):
    """沿查询点所在分支拟合深度至多 depth 的最小二乘回归树；depth=0 为近七天均值。"""
    if type(depth) is not int or depth not in VALID_DEPTHS:
        raise ValueError("depth 必须为整数 0、1 或 3")
    if depth == 0:
        return sum(history[-7:]) / max(1, len(history[-7:]))
    n = len(history)
    rows = [
        (_features(history, i, horizon), history[i])
        for i in range(max(7, horizon), n)
    ]
    if len(rows) < 6:
        return sum(history[-7:]) / max(1, len(history[-7:]))
    query = _features(history, n + horizon - 1, horizon)
    for _ in range(depth):
        total = sum(y for _, y in rows)
        size = len(rows)
        best, split = 0, None
        for j in range(len(query)):
            ordered = sorted((x[j], y) for x, y in rows)
            left = 0
            for k, (v, y) in enumerate(ordered, 1):
                left += y
                if k < 3 or size - k < 3 or ordered[k][0] == v:
                    continue
                gain = (size * left - k * total) ** 2 / (k * (size - k))
                if gain > best:
                    best, split = gain, (j, v)
        if split is None:
            break
        j, v = split
        rows = [(x, y) for x, y in rows if (x[j] <= v) == (query[j] <= v)]
    return sum(y for _, y in rows) / len(rows)


def _available(obs, forecasts):
    """按预计销量先消耗旧货，返回到货日开卖前仍可售的余货瓶数。"""
    lots = [(0, life, qty) for life, qty in obs["batches"]]
    lots.extend((eta, eta + obs["life_days"], qty) for eta, qty in obs["pipeline"])
    lots.sort(key=lambda lot: lot[1])
    for day, need in enumerate(forecasts[:-1]):
        for i, (eta, expiry, qty) in enumerate(lots):
            if eta <= day < expiry:
                used = min(qty, need)
                need -= used
                lots[i] = eta, expiry, qty - used
    return sum(qty for eta, expiry, qty in lots if eta <= obs["lead_days"] < expiry)


def _validate_depth(depth):
    if type(depth) is not int or depth not in VALID_DEPTHS:
        raise ValueError(f"depth 必须为整数 0、1 或 3，收到 {depth!r}")


def _validate_extra(extra):
    if type(extra) is not int or not 0 <= extra <= 12:
        raise ValueError(f"extra 必须为 0..12 的整数瓶数，收到 {extra!r}")


def _validate_batch(batch):
    if type(batch) is not int or not 1 <= batch <= 999:
        raise ValueError(f"batch 必须为 1..999 的整数，收到 {batch!r}")


def _validate_phase(phase):
    if phase not in ("practice", "blind"):
        raise ValueError(f"phase 必须为 'practice' 或 'blind'，收到 {phase!r}")


def predict_sales(history, depth=3):
    """用截至昨日的实售历史预测今、明、后三天销量（depth=0 为近七天均值，1 或 3 为回归树）。"""
    _validate_depth(depth)
    if not history:
        raise ValueError("历史销量不能为空")
    if depth == 0:
        avg = sum(history[-7:]) / max(1, len(history[-7:]))
        return [avg, avg, avg]
    return [_tree(history, step, depth) for step in (1, 2, 3)]


def baseline_order(obs, depth=3, extra=6):
    """按约定口径计算基线整箱订单：min(上限, ceil(round(max(0, 后天预测+extra-预计可售余货), 9)/6))。"""
    _validate_depth(depth)
    _validate_extra(extra)
    forecasts = predict_sales(obs["history"], depth)
    available = _available(obs, forecasts)
    gap = round(max(0, forecasts[-1] + extra - available), 9)
    budget = obs["cash_cents"] - obs["payable_cents"]
    cap = max(0, min(obs["max_boxes"], budget // (obs["box"] * obs["cost_cents"])))
    return min(cap, ceil(gap / obs["box"]))


def make_baseline_policy(depth=3, extra=6):
    """构造固定参数 (depth, extra) 的基线订货策略。"""
    _validate_depth(depth)
    _validate_extra(extra)
    return lambda obs: baseline_order(obs, depth, extra)


def policy_label(depth, extra):
    name = "近七天均值" if depth == 0 else ("一层树" if depth == 1 else "三层树")
    return f"{name}+{extra}"


def custom_policy(obs):
    """读者手改策略入口：每个营业日开卖前调用一次，必须返回 0..obs['max_boxes'] 的 int 箱数。

    可用观测字段（均仅含当晨可见状态，不含当日或未来需求）：
    - obs['day']          : 当前营业日（1..30）
    - obs['history']      : 截至昨日的实售序列（含开局 28 天，缺货日仅记实售）
    - obs['stock']        : 今晨付账、收货、下架过期货后的在店可售总瓶数
    - obs['batches']      : 在店各批次 [[剩余可售天数, 瓶数], ...]，按先到期排列
    - obs['pipeline']     : 已下单在途各批次 [[距到货天数, 瓶数], ...]
    - obs['cash_cents']   : 今晨现金（分）
    - obs['payable_cents']: 未到期应付货款（分）
    - obs['max_boxes']    : 今晨预算最多可订整箱数
    - 条款常量            : box=6, cost_cents=600, price_cents=1000,
                            salvage_cents=200, lead_days=2, pay_days=3, life_days=5

    注意：返回非 int（如 float/bool/None/str）、负数或超过 obs['max_boxes'] 会直接报错，不会悄悄截断或回退。
    """
    forecasts = predict_sales(obs["history"], depth=3)
    available = _available(obs, forecasts)
    arrival_weekday = (len(obs["history"]) + obs["lead_days"]) % 7
    soon_expiring = sum(qty for life_left, qty in obs["batches"] if life_left <= 2)
    near_need = forecasts[0] + forecasts[1]
    if soon_expiring > near_need + 2:
        buffer_bottles = 2
    elif arrival_weekday in (5, 6):
        buffer_bottles = 7
    else:
        buffer_bottles = 4
    gap = round(max(0, forecasts[-1] + buffer_bottles - available), 9)
    return min(obs["max_boxes"], ceil(gap / obs["box"]))


def month_demand(index, phase="practice", batch=1):
    """按约定同余发生器生成单月 30 天客流（与 JS 引擎逐日完全相同）。"""
    _validate_phase(phase)
    _validate_batch(batch)
    total_months = 12 if phase == "practice" else 100
    if type(index) is not int or not 1 <= index <= total_months:
        raise ValueError(f"{phase} 阶段月份序号必须为 1..{total_months} 的整数，收到 {index!r}")
    state = (710000 if phase == "practice" else 830000 + batch * 1000) + index

    def next_int(n):
        nonlocal state
        state = (state * 48271) % 2147483647
        return state % n

    shift = next_int(5) - 2
    onset = 8 + next_int(8)
    event = next_int(5)
    demands = []
    for d in range(30):
        noise = next_int(9) - 4
        if event == 0 and onset <= d < onset + 4:
            shock = 7
        elif event == 0 and onset + 4 <= d < onset + 8:
            shock = -5
        else:
            shock = 0
        demands.append(max(1, WEEK_BASE[d % 7] + shift + noise + shock))
    return demands


def generate_months(phase="practice", batch=1):
    """生成指定阶段的全部月份 (id, demand_list) 列表。"""
    _validate_phase(phase)
    _validate_batch(batch)
    if phase == "practice":
        return [(f"P{i:02d}", month_demand(i, "practice", batch)) for i in range(1, 13)]
    return [(f"B{i:03d}", month_demand(i, "blind", batch)) for i in range(1, 101)]


def _snapshot_obs(obs):
    """拷贝当晨观测，确保策略函数只读当晨可见状态且原地修改不污染账本。"""
    return {
        "day": obs["day"],
        "history": list(obs["history"]),
        "stock": obs["stock"],
        "batches": [[life, qty] for life, qty in obs["batches"]],
        "pipeline": [[eta, qty] for eta, qty in obs["pipeline"]],
        "cash_cents": obs["cash_cents"],
        "payable_cents": obs["payable_cents"],
        "max_boxes": obs["max_boxes"],
        "box": obs["box"],
        "cost_cents": obs["cost_cents"],
        "price_cents": obs["price_cents"],
        "salvage_cents": obs["salvage_cents"],
        "lead_days": obs["lead_days"],
        "pay_days": obs["pay_days"],
        "life_days": obs["life_days"],
    }


def _evaluate_month(month_id, demands, policy):
    """单月独立核算，非法订单立即抛错，不悄悄回退。"""
    if not callable(policy):
        raise TypeError("policy 必须是可调用函数 policy(obs) -> int")
    policy_failure = []

    def checked_policy(obs):
        safe_obs = _snapshot_obs(obs)
        try:
            requested = policy(safe_obs)
        except Exception as exc:
            policy_failure.append(
                ValueError(f"{month_id} 第 {obs['day']} 天策略执行异常（{type(exc).__name__}）：{exc}")
            )
            raise
        if type(requested) is not int:
            err = ValueError(
                f"{month_id} 第 {obs['day']} 天订单非法：策略返回 {requested!r} "
                f"（类型 {type(requested).__name__}），必须返回 0..{obs['max_boxes']} 的 int 整箱数"
            )
            policy_failure.append(err)
            raise err
        if requested < 0 or requested > obs["max_boxes"]:
            err = ValueError(
                f"{month_id} 第 {obs['day']} 天订单越界：请求 {requested} 箱，"
                f"当晨可用款上限为 0..{obs['max_boxes']} 箱（不自动截断或回退）"
            )
            policy_failure.append(err)
            raise err
        return requested

    sc = scenario(demands)
    result = simulate(sc, checked_policy, valuation="liquidation")
    if policy_failure:
        raise policy_failure[0]
    if result["violations"]:
        first = result["violations"][0]
        raise ValueError(f"{month_id} 第 {first['day']} 天存在非法订单：{first['reason']}")

    initial_cents = result["initial_equity_cents"]
    salvage_cents = sc["salvage_cents"]
    days_out = []
    for row in result["daily"]:
        equity_cents = (
            row["cash_cents"]
            + (row["end_stock"] + row["in_transit"]) * salvage_cents
            - row["payable_cents"]
        )
        day_delta_cents = equity_cents - initial_cents
        if day_delta_cents % 100 != 0:
            raise AssertionError("日累计净增出现非整元分值")
        days_out.append(
            {
                "day": row["day"],
                "boxes": row["boxes"],
                "demand": row["demand"],
                "sold": row["sold"],
                "missed": row["demand"] - row["sold"],
                "wasted": row["wasted"],
                "stock": row["end_stock"],
                "transit": row["in_transit"],
                "net": day_delta_cents // 100,
            }
        )

    total_demand = result["demand"]
    total_sold = result["sold"]
    total_wasted = result["wasted"]
    net_yuan = result["delta_cents"] // 100
    rem = result["end_stock"] + result["in_transit"]
    if result["delta_cents"] != net_yuan * 100:
        raise AssertionError("月净增出现非整元分值")
    if net_yuan != 4 * total_sold - 6 * total_wasted - 4 * (rem - 24):
        raise AssertionError("双轨账本复核不一致")
    if days_out[-1]["net"] != net_yuan:
        raise AssertionError("末日累计净增与月结净增不一致")

    return {
        "id": month_id,
        "demand": total_demand,
        "sold": total_sold,
        "missed": total_demand - total_sold,
        "wasted": total_wasted,
        "net": net_yuan,
        "passed": bool(total_sold * 100 >= total_demand * 95),
        "days": days_out,
    }


def run_policy(policy, batch=1, phase="practice"):
    """对任意策略函数 policy(obs) 运行练习（12 月）或盲测（100 月），返回与 JS 同形的列表。"""
    _validate_batch(batch)
    _validate_phase(phase)
    if not callable(policy):
        raise TypeError("policy 必须是可调用函数 policy(obs) -> int")
    months = generate_months(phase=phase, batch=batch)
    return [_evaluate_month(month_id, demands, policy) for month_id, demands in months]


def run(depth, extra, batch=1, phase="practice"):
    """主编核算接口：返回与约定.md 及 JS YogurtEngine.run 同形的逐月与逐日结果列表。"""
    _validate_depth(depth)
    _validate_extra(extra)
    _validate_batch(batch)
    _validate_phase(phase)
    policy = make_baseline_policy(depth, extra)
    return run_policy(policy, batch=batch, phase=phase)


def summarize_duel(player_rows, opponent_rows):
    """按共同口径汇总达标月数、月均净增、缺货、报废及按月净增比较的胜平负（不设综合分）。"""
    if len(player_rows) != len(opponent_rows) or not player_rows:
        raise ValueError("对账双方的月份数量必须一致且非空")
    wins = draws = losses = 0
    for p, q in zip(player_rows, opponent_rows):
        if p["id"] != q["id"] or p["demand"] != q["demand"]:
            raise ValueError("对账双方月份编号或需求不一致")
        if p["net"] > q["net"]:
            wins += 1
        elif p["net"] < q["net"]:
            losses += 1
        else:
            draws += 1
    n = len(player_rows)
    total_demand = sum(r["demand"] for r in player_rows)
    p_sold = sum(r["sold"] for r in player_rows)
    q_sold = sum(r["sold"] for r in opponent_rows)
    return {
        "months": n,
        "total_demand": total_demand,
        "player": {
            "passed_months": sum(1 for r in player_rows if r["passed"]),
            "mean_net": mean(r["net"] for r in player_rows),
            "total_net": sum(r["net"] for r in player_rows),
            "total_sold": p_sold,
            "total_missed": sum(r["missed"] for r in player_rows),
            "mean_missed": mean(r["missed"] for r in player_rows),
            "total_wasted": sum(r["wasted"] for r in player_rows),
            "mean_wasted": mean(r["wasted"] for r in player_rows),
            "overall_service": p_sold / total_demand,
        },
        "opponent": {
            "passed_months": sum(1 for r in opponent_rows if r["passed"]),
            "mean_net": mean(r["net"] for r in opponent_rows),
            "total_net": sum(r["net"] for r in opponent_rows),
            "total_sold": q_sold,
            "total_missed": sum(r["missed"] for r in opponent_rows),
            "mean_missed": mean(r["missed"] for r in opponent_rows),
            "total_wasted": sum(r["wasted"] for r in opponent_rows),
            "mean_wasted": mean(r["wasted"] for r in opponent_rows),
            "overall_service": q_sold / total_demand,
        },
        "wins": wins,
        "draws": draws,
        "losses": losses,
        "mean_net_diff": mean(p["net"] - q["net"] for p, q in zip(player_rows, opponent_rows)),
    }


def export_monthly_csv(path, player_rows, opponent_rows, *, player_name, opponent_name, batch, phase):
    """导出逐月对照成绩 CSV。"""
    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    fieldnames = [
        "id",
        "phase",
        "batch",
        "demand",
        "policy",
        "sold",
        "missed",
        "wasted",
        "stock",
        "transit",
        "net",
        "passed",
        "opponent_policy",
        "opponent_sold",
        "opponent_missed",
        "opponent_wasted",
        "opponent_stock",
        "opponent_transit",
        "opponent_net",
        "opponent_passed",
        "net_diff",
        "outcome",
    ]
    with target.open("w", encoding="utf-8", newline="") as fh:
        writer = csv.DictWriter(fh, fieldnames=fieldnames)
        writer.writeheader()
        for p, q in zip(player_rows, opponent_rows):
            diff = p["net"] - q["net"]
            outcome = "win" if diff > 0 else ("loss" if diff < 0 else "draw")
            writer.writerow(
                {
                    "id": p["id"],
                    "phase": phase,
                    "batch": batch,
                    "demand": p["demand"],
                    "policy": player_name,
                    "sold": p["sold"],
                    "missed": p["missed"],
                    "wasted": p["wasted"],
                    "stock": p["days"][-1]["stock"],
                    "transit": p["days"][-1]["transit"],
                    "net": p["net"],
                    "passed": p["passed"],
                    "opponent_policy": opponent_name,
                    "opponent_sold": q["sold"],
                    "opponent_missed": q["missed"],
                    "opponent_wasted": q["wasted"],
                    "opponent_stock": q["days"][-1]["stock"],
                    "opponent_transit": q["days"][-1]["transit"],
                    "opponent_net": q["net"],
                    "opponent_passed": q["passed"],
                    "net_diff": diff,
                    "outcome": outcome,
                }
            )


def _load_external_policy(spec):
    """按 'path/to/file.py[:func_name]' 加载读者外部策略函数。"""
    if ":" in spec:
        file_part, func_name = spec.rsplit(":", 1)
    else:
        file_part, func_name = spec, "custom_policy"
    path = Path(file_part)
    if not path.is_file():
        raise ValueError(f"找不到策略文件：{path}")
    mod_spec = importlib.util.spec_from_file_location("_reader_custom_policy", path)
    if mod_spec is None or mod_spec.loader is None:
        raise ValueError(f"无法加载策略文件：{path}")
    module = importlib.util.module_from_spec(mod_spec)
    mod_spec.loader.exec_module(module)
    if not hasattr(module, func_name):
        raise ValueError(f"策略文件 {path} 中未找到函数 {func_name!r}")
    fn = getattr(module, func_name)
    if not callable(fn):
        raise ValueError(f"{path}:{func_name} 不是可调用函数")
    return fn, f"{path.stem}:{func_name}"


def _strict_int_arg(label):
    def _parse(raw):
        text = raw.strip()
        if not text or not (text.isdigit() or (text[0] in "+-" and text[1:].isdigit())):
            raise argparse.ArgumentTypeError(f"{label} 必须为整数，收到 {raw!r}")
        return int(text)

    return _parse


def _print_report(player_rows, opponent_rows, *, player_name, opponent_name, phase, batch, show_all, month_id):
    summary = summarize_duel(player_rows, opponent_rows)
    phase_cn = "练习期（12 个月，P01..P12，不随批次变化）" if phase == "practice" else f"盲测期（100 个月，B001..B100，批次 batch={batch}）"
    print(f"【酸奶店补货对决】{phase_cn}")
    print(f"本方策略：{player_name}　｜　固定挑战对手：{opponent_name}")
    print("核算口径：30 天，期初 1000 元 + 24 瓶，每箱 6 瓶 36 元，第 3 天早到第 4 天早付，余货含在途每瓶 2 元，月达标 售出×100≥需求×95")
    print("-" * 92)

    if phase == "practice" or show_all:
        rows_to_show = list(zip(player_rows, opponent_rows))
        print("月份   需求 | 本方实售 缺货 报废 达标   净增 | 对手实售 缺货 报废 达标   净增 |  净增差 结果")
        for p, q in rows_to_show:
            diff = p["net"] - q["net"]
            verdict = "胜" if diff > 0 else ("负" if diff < 0 else "平")
            p_ok = "是" if p["passed"] else "否"
            q_ok = "是" if q["passed"] else "否"
            print(
                f"{p['id']:<5} {p['demand']:>4} | "
                f"{p['sold']:>8} {p['missed']:>4} {p['wasted']:>4}   {p_ok} {p['net']:>6} | "
                f"{q['sold']:>8} {q['missed']:>4} {q['wasted']:>4}   {q_ok} {q['net']:>6} | "
                f"{diff:>+7}   {verdict}"
            )
    else:
        print("前 10 个盲测月预览（加 --all-months 查看全部 100 个月，或加 --csv 导出完整逐月表）：")
        print("月份   需求 | 本方实售 缺货 报废 达标   净增 | 对手实售 缺货 报废 达标   净增 |  净增差 结果")
        for p, q in list(zip(player_rows, opponent_rows))[:10]:
            diff = p["net"] - q["net"]
            verdict = "胜" if diff > 0 else ("负" if diff < 0 else "平")
            p_ok = "是" if p["passed"] else "否"
            q_ok = "是" if q["passed"] else "否"
            print(
                f"{p['id']:<5} {p['demand']:>4} | "
                f"{p['sold']:>8} {p['missed']:>4} {p['wasted']:>4}   {p_ok} {p['net']:>6} | "
                f"{q['sold']:>8} {q['missed']:>4} {q['wasted']:>4}   {q_ok} {q['net']:>6} | "
                f"{diff:>+7}   {verdict}"
            )

    print("-" * 92)
    p_sum, q_sum = summary["player"], summary["opponent"]
    n = summary["months"]
    print(f"总计对照（共 {n} 个月，总需求 {summary['total_demand']} 瓶，不设综合分，分别展示四项权衡）：")
    print(
        f"  达标月数：{player_name} {p_sum['passed_months']}/{n} 个月"
        f"（合计满足率 {p_sum['overall_service']:.2%}） ｜ "
        f"{opponent_name} {q_sum['passed_months']}/{n} 个月"
        f"（合计满足率 {q_sum['overall_service']:.2%}）"
    )
    print(
        f"  月均净增：{player_name} {p_sum['mean_net']:.2f} 元 ｜ "
        f"{opponent_name} {q_sum['mean_net']:.2f} 元 ｜ "
        f"月均差额 {summary['mean_net_diff']:+.2f} 元"
    )
    print(
        f"  缺货合计：{player_name} {p_sum['total_missed']} 瓶（月均 {p_sum['mean_missed']:.2f}） ｜ "
        f"{opponent_name} {q_sum['total_missed']} 瓶（月均 {q_sum['mean_missed']:.2f}）"
    )
    print(
        f"  报废合计：{player_name} {p_sum['total_wasted']} 瓶（月均 {p_sum['mean_wasted']:.2f}） ｜ "
        f"{opponent_name} {q_sum['total_wasted']} 瓶（月均 {q_sum['mean_wasted']:.2f}）"
    )
    print(
        f"  月净增胜平负：{summary['wins']} 胜 / {summary['draws']} 平 / {summary['losses']} 负"
    )

    if month_id is not None:
        by_id_p = {r["id"]: r for r in player_rows}
        by_id_q = {r["id"]: r for r in opponent_rows}
        if month_id not in by_id_p:
            valid_hint = "P01..P12" if phase == "practice" else "B001..B100（需配合 --submit）"
            raise ValueError(f"当前阶段未找到月份 {month_id!r}，可选范围为 {valid_hint}")
        mp, mq = by_id_p[month_id], by_id_q[month_id]
        print("-" * 92)
        print(f"【{month_id} 逐日 30 天对账】需求合计 {mp['demand']} 瓶")
        print("日  需求 | 本方箱 实售 缺货 报废 在店 在途 累计净增 | 对手箱 实售 缺货 报废 在店 在途 累计净增 | 累计差")
        for dp, dq in zip(mp["days"], mq["days"]):
            ddiff = dp["net"] - dq["net"]
            print(
                f"{dp['day']:>2}  {dp['demand']:>4} | "
                f"{dp['boxes']:>6} {dp['sold']:>4} {dp['missed']:>4} {dp['wasted']:>4} "
                f"{dp['stock']:>4} {dp['transit']:>4} {dp['net']:>8} | "
                f"{dq['boxes']:>6} {dq['sold']:>4} {dq['missed']:>4} {dq['wasted']:>4} "
                f"{dq['stock']:>4} {dq['transit']:>4} {dq['net']:>8} | "
                f"{ddiff:>+6}"
            )

    print("-" * 92)
    if phase == "practice":
        print("说明：当前仅为 12 个练习月。选定参数或改好 custom_policy(obs) 后，显式加 --submit 提交查看 100 个盲测月。")
    else:
        print("说明：合成样本仅供方法与账本教学，不代表真实业务收益；看过本批次盲测后再改策略重跑不再属于独立盲测。")


def build_parser():
    parser = argparse.ArgumentParser(
        description="酸奶店新手首战与百月挑战（默认运行 12 个练习月；明确加 --submit 提交后揭晓 100 个盲测月）"
    )
    parser.add_argument(
        "--depth",
        type=_strict_int_arg("depth"),
        default=None,
        help="基线预测模型：0=近七天均值，1=一层回归树，3=三层回归树（默认 0）",
    )
    parser.add_argument(
        "--extra",
        type=_strict_int_arg("extra"),
        default=None,
        help="到货日目标余量（0..12 的整数瓶，默认 0）",
    )
    parser.add_argument(
        "--custom",
        action="store_true",
        help="使用本文件中的读者自写策略函数 custom_policy(obs)",
    )
    parser.add_argument(
        "--policy",
        type=str,
        default=None,
        help="加载外部 Python 文件中的自定义策略函数，格式为 文件路径[:函数名]",
    )
    parser.add_argument(
        "--submit",
        action="store_true",
        help="明确提交锁定当前策略，揭晓 100 个盲测月（B001..B100）",
    )
    parser.add_argument(
        "--batch",
        type=_strict_int_arg("batch"),
        default=1,
        help="盲测可复现批次编号（1..999，默认 1；练习月固定不随批次变化）",
    )
    parser.add_argument(
        "--month",
        type=str,
        default=None,
        help="展开指定月份的 30 天逐日对账明细（如 P01，或配合 --submit 查 B001）",
    )
    parser.add_argument(
        "--all-months",
        action="store_true",
        help="在盲测模式下打印全部 100 个月的逐月明细表",
    )
    parser.add_argument(
        "--csv",
        type=str,
        default=None,
        help="将当前阶段全部月份的对账成绩导出为 CSV 文件",
    )
    return parser


def main(argv=None):
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        _validate_batch(args.batch)
        if args.custom and args.policy is not None:
            raise ValueError("--custom 与 --policy 不能同时指定")
        if (args.custom or args.policy is not None) and (
            args.depth is not None or args.extra is not None
        ):
            raise ValueError("使用自定义策略时请勿同时传 --depth 或 --extra，以免混淆策略口径")

        phase = "blind" if args.submit else "practice"
        if phase == "practice" and args.month and args.month.startswith("B"):
            raise ValueError(
                f"查看盲测月 {args.month} 前必须显式加 --submit 提交当前策略"
            )

        opponent_name = policy_label(OPPONENT_DEPTH, OPPONENT_EXTRA)
        opponent_rows = run(OPPONENT_DEPTH, OPPONENT_EXTRA, batch=args.batch, phase=phase)

        if args.custom:
            player_name = "custom_policy"
            player_rows = run_policy(custom_policy, batch=args.batch, phase=phase)
        elif args.policy is not None:
            fn, player_name = _load_external_policy(args.policy)
            player_rows = run_policy(fn, batch=args.batch, phase=phase)
        else:
            depth = 0 if args.depth is None else args.depth
            extra = 0 if args.extra is None else args.extra
            _validate_depth(depth)
            _validate_extra(extra)
            player_name = policy_label(depth, extra)
            player_rows = run(depth, extra, batch=args.batch, phase=phase)

        _print_report(
            player_rows,
            opponent_rows,
            player_name=player_name,
            opponent_name=opponent_name,
            phase=phase,
            batch=args.batch,
            show_all=args.all_months,
            month_id=args.month,
        )
        if args.csv:
            export_monthly_csv(
                args.csv,
                player_rows,
                opponent_rows,
                player_name=player_name,
                opponent_name=opponent_name,
                batch=args.batch,
                phase=phase,
            )
            print(f"已导出 {len(player_rows)} 个月逐月对照 CSV：{args.csv}")
    except (ValueError, TypeError) as exc:
        print(f"错误：{exc}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
