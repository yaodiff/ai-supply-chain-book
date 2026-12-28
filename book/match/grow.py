"""酸奶首课回归树离线教学实验。在 book 下运行 python3 -B -m match.grow。"""
import argparse
import json
from pathlib import Path
from statistics import mean

from common import HISTORY, scenario
from ledger.engine import simulate
from match.swap import mean7, ticket

# 读者实验配置行：只改这一行，再从 book 目录运行 python3 -B -m match.grow
CASE, DEPTH, DAY, DISTANCE = "H02", 3, 1, 1

FEATURES = ("周内位置", "最近实售", "上周同期")
DISTANCE_LABELS = {1: "今天（距离 1）", 2: "明天（距离 2）", 3: "后天（距离 3）"}
DEPTHS = (1, 2, 3)
DISTANCES = (1, 2, 3)
MIN_LEAF = 3

__all__ = [
    "CASE", "DEPTH", "DAY", "DISTANCE",
    "FEATURES", "DEPTHS", "DISTANCES", "MIN_LEAF",
    "load_cases", "feature_row", "make_samples", "query_features",
    "score_candidates", "fit_tree", "trace_query", "collect_leaves",
    "predict_distance", "predict_three", "tree_forecaster",
    "compare_same_ticket", "simulate_strategy", "compare_month",
]


def load_cases():
    """读取 match/demand.json 中的冻结合成客流。"""
    path = Path(__file__).with_name("demand.json")
    return json.loads(path.read_text(encoding="utf-8"))


def _check_params(distance=1, depth=3):
    if distance not in DISTANCES:
        raise ValueError(f"预测距离须为 {DISTANCES} 之一，收到 {distance!r}")
    if depth not in DEPTHS:
        raise ValueError(f"树深度须为 {DEPTHS} 之一，收到 {depth!r}")


def feature_row(history, target_index, distance):
    """按原书口径取目标日下标的三个特征：周内位置、最近可见实售、同期实售。"""
    lag = max(7, distance)
    return (
        target_index % 7,
        history[target_index - distance],
        history[target_index - lag],
    )


def make_samples(history, distance=1):
    """用截至昨天的实售构造训练样本。历史日从 1 开始编号，不读取当天及未来需求。"""
    if distance not in DISTANCES:
        raise ValueError(f"预测距离须为 {DISTANCES} 之一，收到 {distance!r}")
    seq = tuple(history)
    lag = max(7, distance)
    return [
        dict(
            history_day=i + 1,
            index=i,
            features=feature_row(seq, i, distance),
            target=seq[i],
        )
        for i in range(lag, len(seq))
    ]


def query_features(history, distance=1):
    """构造签单前预测未来第 distance 天的查询特征（1=今天，2=明天，3=后天）。"""
    if distance not in DISTANCES:
        raise ValueError(f"预测距离须为 {DISTANCES} 之一，收到 {distance!r}")
    seq = tuple(history)
    target_idx = len(seq) + distance - 1
    lag = max(7, distance)
    if len(seq) == 0 or target_idx < lag:
        return None
    return feature_row(seq, target_idx, distance)


def _group_stats(samples):
    size = len(samples)
    targets = [row["target"] for row in samples]
    total = sum(targets)
    avg = total / size
    sse = sum((y - avg) ** 2 for y in targets)
    return dict(
        count=size,
        total=total,
        mean=avg,
        sse=sse,
        days=[row["history_day"] for row in samples],
        targets=targets,
    )


def score_candidates(samples, min_leaf=MIN_LEAF):
    """枚举当前节点全部合法切分候选，保留原书分数、平方误差下降及左右组统计。"""
    size = len(samples)
    if size < 2 * min_leaf:
        return []
    total = sum(row["target"] for row in samples)
    candidates = []
    for col, name in enumerate(FEATURES):
        ordered = sorted(samples, key=lambda row: row["features"][col])
        left_sum = 0
        for k, row in enumerate(ordered, 1):
            val = row["features"][col]
            left_sum += row["target"]
            if k < min_leaf or size - k < min_leaf or ordered[k]["features"][col] == val:
                continue
            # 与 orders.policies._tree 完全同式：score = size * sse_drop。
            score = (size * left_sum - k * total) ** 2 / (k * (size - k))
            sse_drop = score / size
            left_part = ordered[:k]
            right_part = ordered[k:]
            left_info = _group_stats(left_part)
            right_info = _group_stats(right_part)
            candidates.append(dict(
                feature=col,
                feature_name=name,
                threshold=val,
                score=score,
                sse_drop=sse_drop,
                left_count=k,
                right_count=size - k,
                left_mean=left_info["mean"],
                right_mean=right_info["mean"],
                left_sse=left_info["sse"],
                right_sse=right_info["sse"],
                left_days=sorted(left_info["days"]),
                right_days=sorted(right_info["days"]),
            ))
    return candidates


def fit_tree(history, distance=1, depth=3, *, min_leaf=MIN_LEAF):
    """拟合完整最小二乘回归树（深度 1/2/3，距离 1/2/3），保留原书样本与平手规则。"""
    _check_params(distance, depth)
    if type(min_leaf) is not int or min_leaf < 1:
        raise ValueError("min_leaf 须为正整数")
    seq = tuple(history)
    samples = make_samples(seq, distance)
    if len(samples) < 2 * min_leaf:
        window = seq[-7:]
        fallback = sum(window) / max(1, len(window))
        return dict(
            kind="fallback",
            distance=distance,
            max_depth=depth,
            min_leaf=min_leaf,
            sample_count=len(samples),
            window=list(window),
            value=fallback,
            mean=fallback,
            reason=f"训练样本 {len(samples)} 行不足 {2 * min_leaf} 行，退回最近至多七天实售均值",
        )

    def build(subset, level, path_rules):
        stats = _group_stats(subset)
        base = dict(
            level=level,
            path_rules=list(path_rules),
            count=stats["count"],
            total=stats["total"],
            mean=stats["mean"],
            value=stats["mean"],
            sse=stats["sse"],
            days=stats["days"],
            targets=stats["targets"],
            samples=list(subset),
        )
        if level >= depth or stats["count"] < 2 * min_leaf:
            return dict(base, kind="leaf", candidates=[])

        candidates = score_candidates(subset, min_leaf)
        best_score = 0
        winner = None
        # 平手规则：严格大于才更新，故同分时按特征列顺序、同列按阈值从小到大取先遇到的。
        for cand in candidates:
            if cand["score"] > best_score:
                best_score = cand["score"]
                winner = cand
        if winner is None:
            return dict(base, kind="leaf", candidates=candidates)

        col, val = winner["feature"], winner["threshold"]
        name = winner["feature_name"]
        ties = [
            c for c in candidates
            if abs(c["score"] - winner["score"]) <= 1e-12
        ]
        left_rows = [r for r in subset if r["features"][col] <= val]
        right_rows = [r for r in subset if r["features"][col] > val]
        return dict(
            base,
            kind="split",
            feature=col,
            feature_name=name,
            threshold=val,
            score=winner["score"],
            sse_drop=winner["sse_drop"],
            candidates=candidates,
            ties=ties,
            left=build(left_rows, level + 1, [*path_rules, f"{name} <= {val}"]),
            right=build(right_rows, level + 1, [*path_rules, f"{name} > {val}"]),
        )

    root = build(samples, 0, [])
    root["distance"] = distance
    root["max_depth"] = depth
    root["history_length"] = len(seq)
    return root


def collect_leaves(tree):
    """按从左到右顺序收集真实树的所有叶节点，供核查全树分组与叶均值。"""
    if tree["kind"] == "fallback":
        return [dict(
            level=0,
            path_rules=["样本不足 6 行 -> 最近至多七天均值"],
            count=tree["sample_count"],
            total=sum(tree["window"]),
            mean=tree["value"],
            sse=0.0,
            days=[],
            targets=list(tree["window"]),
        )]
    leaves = []

    def walk(node):
        if node["kind"] == "leaf":
            leaves.append(dict(
                level=node["level"],
                path_rules=node["path_rules"],
                count=node["count"],
                total=node["total"],
                mean=node["mean"],
                sse=node["sse"],
                days=node["days"],
                targets=node["targets"],
            ))
            return
        walk(node["left"])
        walk(node["right"])

    walk(tree)
    return leaves


def trace_query(tree, query=None):
    """沿已训练的回归树执行一次查询，返回预测值及每层候选、阈值、左右组与叶节点。"""
    if tree["kind"] == "fallback":
        return dict(
            fallback=True,
            query=None if query is None else tuple(query),
            prediction=tree["value"],
            reason=tree["reason"],
            steps=[],
            leaf=dict(
                level=0,
                path_rules=["退回最近至多七天实售均值"],
                count=len(tree["window"]),
                total=sum(tree["window"]),
                mean=tree["value"],
                sse=0.0,
                days=[],
                targets=list(tree["window"]),
            ),
        )
    if query is None:
        raise ValueError("非退回树查询须提供三个查询特征")
    q = tuple(query)

    steps = []
    node = tree
    while node["kind"] == "split":
        col, val = node["feature"], node["threshold"]
        name = node["feature_name"]
        q_val = q[col]
        go_left = q_val <= val
        left_node, right_node = node["left"], node["right"]
        ranked = sorted(
            node["candidates"],
            key=lambda c: (-c["score"], c["feature"], c["threshold"]),
        )
        steps.append(dict(
            level=node["level"] + 1,
            node_count=node["count"],
            node_mean=node["mean"],
            node_sse=node["sse"],
            feature=col,
            feature_name=name,
            threshold=val,
            query_value=q_val,
            direction="left" if go_left else "right",
            rule_text=(
                f"{name}={q_val} <= {val} -> 走左组"
                if go_left else
                f"{name}={q_val} > {val} -> 走右组"
            ),
            score=node["score"],
            sse_drop=node["sse_drop"],
            after_sse=left_node["sse"] + right_node["sse"],
            ties=node["ties"],
            candidates=node["candidates"],
            top_candidates=ranked[:5],
            left_group=dict(
                count=left_node["count"],
                total=left_node["total"],
                mean=left_node["mean"],
                sse=left_node["sse"],
                days=left_node["days"],
                targets=left_node["targets"],
            ),
            right_group=dict(
                count=right_node["count"],
                total=right_node["total"],
                mean=right_node["mean"],
                sse=right_node["sse"],
                days=right_node["days"],
                targets=right_node["targets"],
            ),
        ))
        node = left_node if go_left else right_node

    return dict(
        fallback=False,
        query=q,
        prediction=node["value"],
        steps=steps,
        leaf=dict(
            level=node["level"],
            path_rules=node["path_rules"],
            count=node["count"],
            total=node["total"],
            mean=node["mean"],
            sse=node["sse"],
            days=node["days"],
            targets=node["targets"],
        ),
    )


def predict_distance(history, distance=1, depth=3):
    """训练单棵回归树并返回对第 distance 天的预测瓶数。"""
    _check_params(distance, depth)
    seq = tuple(history)
    tree = fit_tree(seq, distance=distance, depth=depth)
    if tree["kind"] == "fallback":
        return tree["value"]
    return trace_query(tree, query_features(seq, distance))["prediction"]


def predict_three(history, depth=3):
    """依次预测今天、明天、后天的销量，供 match.swap.ticket 直接调用。"""
    if depth not in DEPTHS:
        raise ValueError(f"树深度须为 {DEPTHS} 之一，收到 {depth!r}")
    seq = tuple(history)
    return tuple(predict_distance(seq, d, depth) for d in DISTANCES)


def tree_forecaster(depth=3):
    """生成固定深度的三天预测函数。"""
    if depth not in DEPTHS:
        raise ValueError(f"树深度须为 {DEPTHS} 之一，收到 {depth!r}")
    return lambda history: predict_three(history, depth=depth)


def compare_same_ticket(obs, depths=DEPTHS):
    """同一笔账试算：固定同一份早晨快照（库存、在途、过去实售），只换预测看当单差异。"""
    rows = {"mean7": dict(label="七日均值", **ticket(obs, mean7))}
    for d in depths:
        rows[f"tree_d{d}"] = dict(
            label=f"回归树（深度 {d}）",
            **ticket(obs, tree_forecaster(d)),
        )
    return dict(
        day=obs["day"],
        stock=obs["stock"],
        batches=obs["batches"],
        pipeline=obs["pipeline"],
        cash_cents=obs["cash_cents"],
        payable_cents=obs["payable_cents"],
        recent_7=list(obs["history"][-7:]),
        plans=rows,
    )


def simulate_strategy(demand, predict, *, history=HISTORY, valuation="liquidation"):
    """独立经营一个合成月：逐日仅用该策略自己截至昨天的过去实售，按缺口补整箱。"""
    shop = scenario(demand)
    shop["history"] = list(history)
    snapshots = []
    tickets = []

    def policy(obs):
        snapshots.append(obs)
        slip = ticket(obs, predict)
        tickets.append(slip)
        return slip["boxes"]

    ledger = simulate(shop, policy, valuation=valuation)
    if ledger["violations"]:
        raise ValueError(f"回放出现违规：{ledger['violations']}")
    daily = ledger["daily"]
    lead = shop["lead_days"]
    scored = [
        abs(slip["forecasts"][-1] - row["demand"])
        for slip, row in zip(tickets[:-lead], daily[lead:], strict=True)
    ]
    return dict(
        valuation=valuation,
        snapshots=snapshots,
        tickets=tickets,
        ledger=ledger,
        boxes=sum(row["boxes"] for row in daily),
        demand=ledger["demand"],
        sold=ledger["sold"],
        unmet=ledger["demand"] - ledger["sold"],
        wasted=ledger["wasted"],
        end_stock=ledger["end_stock"],
        in_transit=ledger["in_transit"],
        cash_cents=ledger["cash_cents"],
        payable_cents=ledger["payable_cents"],
        delta_cents=ledger["delta_cents"],
        delta_yuan=ledger["delta_cents"] / 100,
        service=ledger["service"],
        arrival_mae=mean(scored) if scored else None,
    )


def _first_day(seq_a, seq_b, key):
    for day, (a, b) in enumerate(zip(seq_a, seq_b, strict=True), 1):
        if key(a) != key(b):
            return day
    return None


def compare_month(case="H02", depth=3, *, day=1, cases=None, valuation="liquidation"):
    """将指定深度回归树与七日均值在整月独立对局中比较，并与单日同账试算明确分开。"""
    if depth not in DEPTHS:
        raise ValueError(f"树深度须为 {DEPTHS} 之一，收到 {depth!r}")
    all_cases = load_cases() if cases is None else cases
    if case not in all_cases:
        raise ValueError(f"未知局号 {case!r}，可选：{sorted(all_cases)}")
    demand = list(all_cases[case])
    if not 1 <= day <= len(demand):
        raise ValueError(f"查看日期须在 1 至 {len(demand)} 之间")

    tree_run = simulate_strategy(demand, tree_forecaster(depth), valuation=valuation)
    mean_run = simulate_strategy(demand, mean7, valuation=valuation)

    first_fc = _first_day(
        tree_run["tickets"], mean_run["tickets"], lambda s: tuple(s["forecasts"])
    )
    first_box = _first_day(
        tree_run["tickets"], mean_run["tickets"], lambda s: s["boxes"]
    )
    first_hist = _first_day(
        tree_run["snapshots"], mean_run["snapshots"], lambda o: o["history"]
    )
    first_sold = _first_day(
        tree_run["ledger"]["daily"], mean_run["ledger"]["daily"], lambda r: r["sold"]
    )

    divergence = None
    if first_box is not None:
        t_slip = tree_run["tickets"][first_box - 1]
        m_slip = mean_run["tickets"][first_box - 1]
        divergence = dict(
            day=first_box,
            tree_forecasts=t_slip["forecasts"],
            mean_forecasts=m_slip["forecasts"],
            tree_gap=t_slip["gap"],
            mean_gap=m_slip["gap"],
            tree_boxes=t_slip["boxes"],
            mean_boxes=m_slip["boxes"],
        )

    terms = scenario([])
    unit = terms["cost_cents"] if valuation == "cost" else terms["salvage_cents"]
    margin = terms["price_cents"] - terms["cost_cents"]
    discount = terms["cost_cents"] - unit
    sales_diff_cents = margin * (tree_run["sold"] - mean_run["sold"])
    waste_diff_cents = -terms["cost_cents"] * (tree_run["wasted"] - mean_run["wasted"])
    ending_diff = (
        (tree_run["end_stock"] + tree_run["in_transit"])
        - (mean_run["end_stock"] + mean_run["in_transit"])
    )
    stock_diff_cents = -discount * ending_diff
    net_diff_cents = tree_run["delta_cents"] - mean_run["delta_cents"]
    if sales_diff_cents + waste_diff_cents + stock_diff_cents != net_diff_cents:
        raise AssertionError("月度毛利、报废与期末余货折价桥接不平")

    # 同一笔账对比：固定树在第 day 天的早晨快照，看只换预测会签几箱（不入账）。
    same_on_tree = compare_same_ticket(tree_run["snapshots"][day - 1], depths=DEPTHS)

    return dict(
        case=case,
        days=len(demand),
        depth=depth,
        inspect_day=day,
        valuation=valuation,
        tree=tree_run,
        mean7=mean_run,
        first_forecast_diff_day=first_fc,
        first_order_diff_day=first_box,
        first_history_diff_day=first_hist,
        first_sold_diff_day=first_sold,
        first_divergence=divergence,
        same_ticket_on_tree_day=same_on_tree,
        bridge_yuan=dict(
            sales=sales_diff_cents / 100,
            waste=waste_diff_cents / 100,
            ending_stock=stock_diff_cents / 100,
            total=net_diff_cents / 100,
        ),
    )


def _fmt_num(val):
    text = f"{val:.4f}".rstrip("0").rstrip(".")
    return text if text else "0"


def _pad(text, width):
    cols = sum(2 if ord(ch) > 127 else 1 for ch in text)
    return text + " " * max(1, width - cols)


def _print_query_trace(history, day, depth, distance):
    print(f"【一、真实树训练与完整查询路径】第 {day} 天开卖前（可见历史 {len(history)} 天）")
    all_three = []
    chosen_tree = None
    chosen_trace = None
    for d in DISTANCES:
        t = fit_tree(history, distance=d, depth=depth)
        q = query_features(history, distance=d)
        tr = trace_query(t, q)
        all_three.append((d, q, tr["prediction"]))
        if d == distance:
            chosen_tree, chosen_trace = t, tr

    summary = "，".join(
        f"{DISTANCE_LABELS[d]}={_fmt_num(pred)} 瓶（查询 {q}）"
        for d, q, pred in all_three
    )
    print(f"  深度上限 {depth} 的三棵树预测：{summary}")
    q = chosen_trace["query"]
    q_desc = "无" if q is None else "，".join(f"{name}={val}" for name, val in zip(FEATURES, q))
    print(f"  展开 {DISTANCE_LABELS[distance]}：训练样本 {chosen_tree.get('count', chosen_tree.get('sample_count'))} 行"
          f"（历史第 {max(7, distance) + 1} 至 {len(history)} 天），查询点（{q_desc}）")

    if chosen_trace["fallback"]:
        print(f"  {chosen_trace['reason']}，预测 {_fmt_num(chosen_trace['prediction'])} 瓶。")
        return

    if not chosen_trace["steps"]:
        leaf = chosen_trace["leaf"]
        print(f"  未发生切分，直接取叶节点 {leaf['count']} 行均值 {_fmt_num(leaf['mean'])} 瓶。")
    for step in chosen_trace["steps"]:
        print(f"  第 {step['level']} 次切分｜当前节点 {step['node_count']} 行，"
              f"均值 {_fmt_num(step['node_mean'])} 瓶，组内平方误差 SSE={step['node_sse']:.4f}")
        print("    候选切分（按分数降序前 4 项，平手按列序及阈值从小到大取先遇）：")
        for cand in step["top_candidates"][:4]:
            mark = "★胜出" if (
                cand["feature"] == step["feature"] and cand["threshold"] == step["threshold"]
            ) else "  候选"
            print(f"      {mark} {cand['feature_name']} <= {cand['threshold']}  "
                  f"分数={cand['score']:.4f}  误差下降={cand['sse_drop']:.4f}  "
                  f"左 {cand['left_count']} 行(均 {_fmt_num(cand['left_mean'])}) / "
                  f"右 {cand['right_count']} 行(均 {_fmt_num(cand['right_mean'])})")
        if len(step["ties"]) > 1:
            tie_desc = "；".join(
                f"{c['feature_name']} <= {c['threshold']}" for c in step["ties"]
            )
            print(f"    平手记录：共 {len(step['ties'])} 项同分（{tie_desc}），按原书平手规则取第一项。")
        left_g, right_g = step["left_group"], step["right_group"]
        print(f"    左组（{step['feature_name']} <= {step['threshold']}）：{left_g['count']} 行，"
              f"历史日 {left_g['days']}，均值 {_fmt_num(left_g['mean'])} 瓶，SSE={left_g['sse']:.4f}")
        print(f"    右组（{step['feature_name']} > {step['threshold']}）：{right_g['count']} 行，"
              f"历史日 {right_g['days']}，均值 {_fmt_num(right_g['mean'])} 瓶，SSE={right_g['sse']:.4f}")
        print(f"    查询走向：{step['rule_text']}（切后左右 SSE 合计 {step['after_sse']:.4f}）")

    leaf = chosen_trace["leaf"]
    rules = " 且 ".join(leaf["path_rules"]) or "根节点"
    print(f"  到达叶节点（{rules}）：共 {leaf['count']} 行，历史日 {leaf['days']}，"
          f"实售 {leaf['targets']} 瓶，合计 {leaf['total']} 瓶 -> 叶均值 {_fmt_num(leaf['mean'])} 瓶")

    leaves = collect_leaves(chosen_tree)
    print(f"  整棵树共 {len(leaves)} 个叶节点（行数合计 {sum(x['count'] for x in leaves)} 行）：")
    for idx, lf in enumerate(leaves, 1):
        cond = " 且 ".join(lf["path_rules"]) or "无切分"
        print(f"    叶 {idx} [{cond}]：{lf['count']} 行，历史日 {lf['days']} -> 均值 {_fmt_num(lf['mean'])} 瓶")


def _print_report(report, distance):
    case = report["case"]
    depth = report["depth"]
    day = report["inspect_day"]
    tree_run = report["tree"]
    mean_run = report["mean7"]
    obs_day = tree_run["snapshots"][day - 1]

    print(f"槐荫小铺 · 酸奶首课回归树实验｜合成情景 {case}（{report['days']} 天，清算价每瓶 2 元）")
    print(f"当前参数：case={case}, depth={depth}, day={day}, distance={distance}")
    print()
    _print_query_trace(obs_day["history"], day, depth, distance)

    print()
    same = report["same_ticket_on_tree_day"]
    print(f"【二、同一笔账对比（第 {day} 天早晨固定同一份快照，试算不入账）】")
    print(f"  固定条件：现货 {same['stock']} 瓶，在途 {same['pipeline'] or '无'}，"
          f"近七天实售 {same['recent_7']} 瓶")
    for key in ("mean7", "tree_d1", "tree_d2", "tree_d3"):
        plan = same["plans"][key]
        fc = "/".join(f"{x:.2f}" for x in plan["forecasts"])
        print(f"  {_pad(plan['label'], 18)}今/明/后预测 {fc:<17} 瓶  "
              f"到货前余 {plan['available']:>5.2f} 瓶  缺口 {plan['gap']:>5.2f} 瓶  签 {plan['boxes']} 箱")
    if day > 1 and report["first_order_diff_day"] is not None and report["first_order_diff_day"] < day:
        m_obs = mean_run["snapshots"][day - 1]
        m_slip = mean_run["tickets"][day - 1]
        print(f"  注：上方为固定回归树第 {day} 天快照的同账试算；"
              f"独立经营的七日均值当天实际现货为 {m_obs['stock']} 瓶、在途 {m_obs['pipeline'] or '无'}、"
              f"近七天实售 {m_obs['history'][-7:]}，实际签 {m_slip['boxes']} 箱。")

    print()
    print(f"【三、不同策略独立走完 {report['days']} 天（各自只用本店过去实售，按缺口补整箱）】")
    for label, run in ((f"回归树（深度 {depth}）", tree_run), ("七日实售均值", mean_run)):
        rate = f"{run['service']:.2%}" if run["service"] is not None else "无需求"
        rem = run["end_stock"] + run["in_transit"]
        print(f"  {_pad(label, 18)}订 {run['boxes']:>2} 箱｜销售 {run['sold']:>3}/{run['demand']} 瓶（{rate}）｜"
              f"未满足 {run['unmet']:>3} 瓶｜报废 {run['wasted']:>2} 瓶｜"
              f"余货 {rem:>2} 瓶（架 {run['end_stock']}+途 {run['in_transit']}）｜"
              f"期末净增 {run['delta_yuan']:>7.2f} 元")

    div = report["first_divergence"]
    if div is None:
        print("  第一处分歧：全月每天订箱数均相同。")
    else:
        t_fc = "/".join(f"{x:.2f}" for x in div["tree_forecasts"])
        m_fc = "/".join(f"{x:.2f}" for x in div["mean_forecasts"])
        print(f"  第一处订箱分歧：第 {div['day']} 天｜"
              f"树预测 {t_fc}（缺 {div['tree_gap']:.2f} 瓶 -> 订 {div['tree_boxes']} 箱） 对 "
              f"均值预测 {m_fc}（缺 {div['mean_gap']:.2f} 瓶 -> 订 {div['mean_boxes']} 箱）")
    sold_day = report["first_sold_diff_day"]
    hist_day = report["first_history_diff_day"]
    print(f"  连锁分叉时点：首次三天预测不同在第 {report['first_forecast_diff_day'] or '无'} 天，"
          f"首次当日实售不同在第 {sold_day or '无'} 天，"
          f"首次次日训练实售历史不同在第 {hist_day or '无'} 天。")
    b = report["bridge_yuan"]
    print(f"  月账差额验算（树 减 均值）：销售毛利 {b['sales']:+g} 元，报废影响 {b['waste']:+g} 元，"
          f"期末余货折价 {b['ending_stock']:+g} 元 -> 合计 {b['total']:+g} 元。")
    if b["total"] < 0:
        print(f"  本局提示：{case} 中深度 {depth} 回归树比七日均值少赚 {abs(b['total']):g} 元。"
              "模型在过去四周较低实售上学出分组，遇客流抬升或骤变且缺货截断次日训练实售时，同样会输。")
    print("  声明：所有历史与客流均为合成教学情景，无缺货登记与真实运营干扰，不能据此推断真实门店收益。")


def main(argv=None):
    cases = load_cases()
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--case", type=str.upper, default=CASE, choices=sorted(cases),
                        help=f"合成月份编号（默认取配置行 CASE={CASE!r}）")
    parser.add_argument("--depth", type=int, default=DEPTH, choices=DEPTHS,
                        help=f"回归树最大深度 1/2/3（默认取配置行 DEPTH={DEPTH}）")
    parser.add_argument("--day", type=int, default=DAY,
                        help=f"查看哪一天的查询路径与同账对比，1 至 30（默认 DAY={DAY}）")
    parser.add_argument("--distance", type=int, default=DISTANCE, choices=DISTANCES,
                        help=f"展开哪一预测距离的完整树路径 1/2/3（默认 DISTANCE={DISTANCE}）")
    args = parser.parse_args(argv)
    if not 1 <= args.day <= len(cases[args.case]):
        parser.error(f"--day 须在 1 至 {len(cases[args.case])} 之间")

    report = compare_month(args.case, args.depth, day=args.day, cases=cases)
    _print_report(report, args.distance)


if __name__ == "__main__":
    main()
