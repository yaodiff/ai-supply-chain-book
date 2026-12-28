"""酸奶店服务合约赔付、四笔对照与非可加差额复算实验（Python 3.10+ 标准库）。

日常练习与签定仅使用 Python 标准库读取同目录 contract.csv，无需安装第三方包：
- 固定基准：三层回归树 + 6 瓶到货目标余量（tree+6）；
- 读者可选：模型 mean / tree / lightgbm / mlp，安全余量 3 / 6 / 9 瓶，
  月底未达 95% 服务线（售出 * 100 < 需求 * 95）的单月赔付 0..300 整数元；
- 默认参数：model="lightgbm", extra=9, penalty=150；
- 赔付仅在月底从当月 net 扣一次整数元，不改变日常现金、采购上限与补货箱数；
- 先练习 12 个月（P01..P12），显式签定当前已练参数后才展示独立第 4 批 100 个月（B001..B100）；
- 改参立即作废旧练习与旧签定，不得挪用旧练习；揭晓后在本进程内标记重看（不写磁盘，不冒称防作弊）；
- 可选通过 verify_with_advanced() 调用同目录 advanced.run_all(extra=..., batch=4) 重建核对。
"""

from __future__ import annotations

import argparse
import csv
from dataclasses import dataclass
from fractions import Fraction
import importlib.util
from math import ceil, isfinite
from pathlib import Path
from statistics import mean
import sys
from typing import Any, Sequence

HERE = Path(__file__).resolve().parent

MODELS = ("mean", "tree", "lightgbm", "mlp")
MODEL_LABELS = {
    "mean": "近七天均值",
    "tree": "三层回归树",
    "lightgbm": "LightGBM",
    "mlp": "小型神经网络(MLP)",
}
EXTRAS = (3, 6, 9)
PENALTY_MIN = 0
PENALTY_MAX = 300

BASELINE_MODEL = "tree"
BASELINE_EXTRA = 6

DEFAULT_MODEL = "lightgbm"
DEFAULT_EXTRA = 9
DEFAULT_PENALTY = 150

PHASES = ("practice", "blind")
PRACTICE_MONTH_COUNT = 12
BLIND_MONTH_COUNT = 100
BLIND_BATCH = 4
OPENING_STOCK = 24

LEG_KEYS = ("baseline", "model_only", "extra_only", "both")
LEG_TITLES = {
    "baseline": "固定基准",
    "model_only": "只换模型",
    "extra_only": "只调余量",
    "both": "两项一起改",
}

CSV_COLUMNS = (
    "phase",
    "month",
    "model",
    "mae",
    "net",
    "passed",
    "missed",
    "wasted",
    "batch",
    "extra",
    "demand",
    "sold",
    "stock",
    "transit",
    "own_mae",
)


def validate_model(model: str) -> str:
    """校验预测模型代号。"""
    if type(model) is not str or model not in MODELS:
        raise ValueError(f"model 必须为 {MODELS} 之一，收到 {model!r}")
    return model


def validate_extra(extra: int) -> int:
    """校验安全余量（严格要求 int，拒绝 bool 与 float）。"""
    if type(extra) is not int or extra not in EXTRAS:
        raise ValueError(f"extra 必须为 {EXTRAS} 中的整数瓶，收到 {extra!r}")
    return extra


def validate_penalty(penalty: int) -> int:
    """校验单月失约赔付金额（0..300 的整数元，拒绝 bool 与 float）。"""
    if type(penalty) is not int or not (PENALTY_MIN <= penalty <= PENALTY_MAX):
        raise ValueError(
            f"penalty 必须为 {PENALTY_MIN}..{PENALTY_MAX} 的整数元，收到 {penalty!r}"
        )
    return penalty


def validate_phase(phase: str) -> str:
    if phase not in PHASES:
        raise ValueError(f"phase 必须为 {PHASES} 之一，收到 {phase!r}")
    return phase


def policy_code(model: str, extra: int) -> str:
    return f"{model}+{extra}"


def policy_cn(model: str, extra: int) -> str:
    return f"{MODEL_LABELS[model]}+{extra}瓶"


def make_token(
    model: str = DEFAULT_MODEL,
    extra: int = DEFAULT_EXTRA,
    penalty: int = DEFAULT_PENALTY,
) -> str:
    """生成绑定当前（模型、余量、赔付）三项参数的签定确认码。"""
    validate_model(model)
    validate_extra(extra)
    validate_penalty(penalty)
    return f"model={model},extra={extra},penalty={penalty}"


def parse_token(token: str) -> tuple[str, int, int]:
    """解析签定确认码；格式不符立即报错。"""
    if type(token) is not str or not token.strip():
        raise ValueError("签定码不能为空，请先运行 12 个练习月获取当前参数的签定码")
    parts = [seg.strip() for seg in token.strip().split(",")]
    if len(parts) != 3:
        raise ValueError(
            f"签定码格式错误：{token!r}，应形如 'model=lightgbm,extra=9,penalty=150'"
        )
    kv: dict[str, str] = {}
    for seg in parts:
        if "=" not in seg:
            raise ValueError(f"签定码字段缺少 '='：{token!r}")
        k, v = seg.split("=", 1)
        kv[k.strip()] = v.strip()
    if set(kv.keys()) != {"model", "extra", "penalty"}:
        raise ValueError(f"签定码字段不完整：{token!r}")
    model = validate_model(kv["model"])
    try:
        extra_val = _strict_parse_int(kv["extra"], "extra")
        pen_val = _strict_parse_int(kv["penalty"], "penalty")
    except ValueError as exc:
        raise ValueError(f"签定码数值非法（{token!r}）：{exc}") from exc
    return model, validate_extra(extra_val), validate_penalty(pen_val)


def _strict_parse_int(raw: str, name: str) -> int:
    text = raw.strip()
    if not text or not (text.isdigit() or (text[0] in "+-" and text[1:].isdigit())):
        raise ValueError(f"{name} 必须为整数，收到 {raw!r}")
    return int(text)


def min_sold_for_95(demand: int) -> int:
    """计算达到 95% 月服务线（售出 * 100 >= 需求 * 95）所需的最少实售瓶数。"""
    if type(demand) is not int or demand <= 0:
        raise ValueError(f"demand 必须为正整数，收到 {demand!r}")
    return (95 * demand + 99) // 100


def resolve_csv_path(csv_path: str | Path | None = None) -> Path:
    """支持在实验目录（.）、书籍目录（book/）或书根目录用相对路径定位 contract.csv。"""
    if csv_path is not None:
        candidate = Path(csv_path)
        if not candidate.is_file():
            raise FileNotFoundError(f"找不到指定的合成账表：{csv_path}")
        return candidate

    for rel in (
        Path("contract.csv"),
        Path("labs/contract.csv"),
        Path("book/labs/contract.csv"),
    ):
        if rel.is_file():
            return rel

    sibling = HERE / "contract.csv"
    if sibling.is_file():
        return sibling
    raise FileNotFoundError(
        "未找到 contract.csv；请确认 contract.csv 与 contract.py 位于同一目录。"
    )


def display_rel_path(path: Path) -> str:
    """仅展示相对路径或文件名，不输出本机绝对目录。"""
    if not path.is_absolute():
        return path.as_posix()
    try:
        return path.resolve().relative_to(Path.cwd().resolve()).as_posix()
    except ValueError:
        return path.name


def load_ledger(
    csv_path: str | Path | None = None,
) -> dict[str, Any]:
    """读取并校验 contract.csv 全部 1,344 行合成账本（双轨核算恒等式与 95% 服务线）。"""
    path = resolve_csv_path(csv_path)
    with path.open("r", encoding="utf-8-sig", newline="") as fh:
        reader = csv.DictReader(fh)
        if reader.fieldnames is None:
            raise ValueError("contract.csv 缺少表头")
        missing_cols = [c for c in CSV_COLUMNS if c not in reader.fieldnames]
        if missing_cols:
            raise ValueError(f"contract.csv 缺少必要列：{missing_cols}")
        raw_rows = list(reader)

    expected_total = (PRACTICE_MONTH_COUNT + BLIND_MONTH_COUNT) * len(MODELS) * len(EXTRAS)
    if len(raw_rows) != expected_total:
        raise ValueError(
            f"contract.csv 行数不符：预期 {expected_total} 行，实际 {len(raw_rows)} 行"
        )

    by_key: dict[tuple[str, str, str, int], dict[str, Any]] = {}
    by_phase_combo: dict[tuple[str, str, int], list[dict[str, Any]]] = {
        (ph, m, ex): [] for ph in PHASES for m in MODELS for ex in EXTRAS
    }
    demands_by_month: dict[tuple[str, str], int] = {}

    for idx, r in enumerate(raw_rows, 2):
        phase = validate_phase(r["phase"])
        month = r["month"].strip()
        model = validate_model(r["model"].strip())
        extra = validate_extra(_strict_parse_int(r["extra"], "extra"))
        batch = _strict_parse_int(r["batch"], "batch")
        demand = _strict_parse_int(r["demand"], "demand")
        sold = _strict_parse_int(r["sold"], "sold")
        missed = _strict_parse_int(r["missed"], "missed")
        wasted = _strict_parse_int(r["wasted"], "wasted")
        stock = _strict_parse_int(r["stock"], "stock")
        transit = _strict_parse_int(r["transit"], "transit")
        net = _strict_parse_int(r["net"], "net")
        mae = float(r["mae"])
        own_mae = float(r["own_mae"])

        if r["passed"] not in ("True", "False"):
            raise ValueError(f"第 {idx} 行 passed 非布尔字面量：{r['passed']!r}")
        passed = r["passed"] == "True"

        expected_batch = 0 if phase == "practice" else BLIND_BATCH
        if batch != expected_batch:
            raise ValueError(
                f"第 {idx} 行 {month} 批次错误：{phase} 阶段预期 batch={expected_batch}，收到 {batch}"
            )
        if not (isfinite(mae) and mae >= 0.0 and isfinite(own_mae) and own_mae >= 0.0):
            raise ValueError(f"第 {idx} 行 {month} MAE 非法")
        if demand <= 0 or min(sold, missed, wasted, stock, transit) < 0:
            raise ValueError(f"第 {idx} 行 {month} 瓶数非法")
        if sold + missed != demand:
            raise ValueError(f"第 {idx} 行 {month} 实售+缺货 != 需求")
        if passed != (sold * 100 >= demand * 95):
            raise ValueError(f"第 {idx} 行 {month} 95% 达标判定不一致")

        left = stock + transit
        expected_net = 4 * sold - 6 * wasted - 4 * (left - OPENING_STOCK)
        if net != expected_net:
            raise ValueError(
                f"第 {idx} 行 {month} 原账本双轨净增不符：net={net} != {expected_net}"
            )

        key = (phase, month, model, extra)
        if key in by_key:
            raise ValueError(f"contract.csv 存在重复记录：{key}")
        m_key = (phase, month)
        if m_key in demands_by_month and demands_by_month[m_key] != demand:
            raise ValueError(f"{month} 在不同方案下需求不一致")
        demands_by_month[m_key] = demand

        parsed = {
            "phase": phase,
            "month": month,
            "model": model,
            "extra": extra,
            "batch": batch,
            "demand": demand,
            "min_sold_95": min_sold_for_95(demand),
            "sold": sold,
            "missed": missed,
            "wasted": wasted,
            "stock": stock,
            "transit": transit,
            "left": left,
            "left_excess": left - OPENING_STOCK,
            "net": net,
            "passed": passed,
            "mae": mae,
            "own_mae": own_mae,
        }
        by_key[key] = parsed
        by_phase_combo[(phase, model, extra)].append(parsed)

    practice_ids = [f"P{i:02d}" for i in range(1, PRACTICE_MONTH_COUNT + 1)]
    blind_ids = [f"B{i:03d}" for i in range(1, BLIND_MONTH_COUNT + 1)]
    for ph, expected_ids in (("practice", practice_ids), ("blind", blind_ids)):
        for m in MODELS:
            for ex in EXTRAS:
                bucket = by_phase_combo[(ph, m, ex)]
                bucket.sort(key=lambda item: int(item["month"][1:]))
                got_ids = [item["month"] for item in bucket]
                if got_ids != expected_ids:
                    raise ValueError(f"{ph} {m}+{ex} 月份序列不完整")

    return {
        "source_label": display_rel_path(path),
        "row_count": len(raw_rows),
        "practice_months": tuple(practice_ids),
        "blind_months": tuple(blind_ids),
        "by_key": by_key,
        "by_phase_combo": by_phase_combo,
    }


def settle_month(row: dict[str, Any], penalty: int) -> dict[str, Any]:
    """按月底一次性扣款规则结算单月合约账目（不改日常现金与补货结果）。"""
    validate_penalty(penalty)
    passed = row["sold"] * 100 >= row["demand"] * 95
    penalty_yuan = 0 if passed else penalty
    raw_net = row["net"]
    adjusted_net = raw_net - penalty_yuan
    out = dict(row)
    out["raw_net"] = raw_net
    out["penalty_yuan"] = penalty_yuan
    out["adjusted_net"] = adjusted_net
    return out


def _summarize_single_leg(
    leg_key: str,
    rows: Sequence[dict[str, Any]],
    *,
    model: str,
    extra: int,
    penalty: int,
    baseline_settled: Sequence[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    settled = [settle_month(r, penalty) for r in rows]
    n = len(settled)
    total_demand = sum(r["demand"] for r in settled)
    total_sold = sum(r["sold"] for r in settled)
    passed_months = sum(1 for r in settled if r["passed"])
    failed_months = n - passed_months
    raw_total_net = sum(r["raw_net"] for r in settled)
    total_penalty = sum(r["penalty_yuan"] for r in settled)
    adjusted_total_net = sum(r["adjusted_net"] for r in settled)
    total_missed = sum(r["missed"] for r in settled)
    total_wasted = sum(r["wasted"] for r in settled)
    total_left_excess = sum(r["left_excess"] for r in settled)

    if total_penalty != penalty * failed_months:
        raise AssertionError("赔付总额与失约月数乘积不一致")
    if adjusted_total_net != raw_total_net - total_penalty:
        raise AssertionError("赔付后总额与赔付前减赔付不一致")
    if raw_total_net != 4 * total_sold - 6 * total_wasted - 4 * total_left_excess:
        raise AssertionError("赔付前总额未通过双轨瓶数恒等核对")

    wins = draws = losses = 0
    if baseline_settled is not None:
        for cur, base in zip(settled, baseline_settled):
            if cur["adjusted_net"] > base["adjusted_net"]:
                wins += 1
            elif cur["adjusted_net"] < base["adjusted_net"]:
                losses += 1
            else:
                draws += 1

    return {
        "leg_key": leg_key,
        "leg_title": LEG_TITLES[leg_key],
        "model": model,
        "model_label": MODEL_LABELS[model],
        "extra": extra,
        "code": policy_code(model, extra),
        "label_cn": policy_cn(model, extra),
        "penalty": penalty,
        "months": n,
        "total_demand": total_demand,
        "total_sold": total_sold,
        "overall_service": total_sold / total_demand,
        "passed_months": passed_months,
        "failed_months": failed_months,
        "total_missed": total_missed,
        "mean_missed": total_missed / n,
        "total_wasted": total_wasted,
        "mean_wasted": total_wasted / n,
        "total_left_excess": total_left_excess,
        "mean_mae": mean(r["mae"] for r in settled),
        "mean_own_mae": mean(r["own_mae"] for r in settled),
        "raw_total_net": raw_total_net,
        "raw_mean_net": raw_total_net / n,
        "total_penalty": total_penalty,
        "mean_penalty": total_penalty / n,
        "adjusted_total_net": adjusted_total_net,
        "adjusted_mean_net": adjusted_total_net / n,
        "vs_baseline_wdl": (wins, draws, losses),
        "monthly": settled,
    }


def _decompose_metric(
    legs: dict[str, dict[str, Any]],
    field: str,
) -> dict[str, int | float]:
    b00 = legs["baseline"][field]
    b10 = legs["model_only"][field]
    b01 = legs["extra_only"][field]
    b11 = legs["both"][field]
    d_model = b10 - b00
    d_extra = b01 - b00
    additive = d_model + d_extra
    d_both = b11 - b00
    interaction = d_both - additive
    return {
        "baseline": b00,
        "model_only": b10,
        "extra_only": b01,
        "both": b11,
        "model_effect": d_model,
        "extra_effect": d_extra,
        "additive_sum": additive,
        "both_effect": d_both,
        "interaction": interaction,
    }


def summarize_four_ways(
    ledger: dict[str, Any],
    *,
    phase: str,
    model: str = DEFAULT_MODEL,
    extra: int = DEFAULT_EXTRA,
    penalty: int = DEFAULT_PENALTY,
) -> dict[str, Any]:
    """在同一份合成账上对照基准、只换模型、只调余量与两项一起改，并拆解非可加交互项。"""
    validate_phase(phase)
    validate_model(model)
    validate_extra(extra)
    validate_penalty(penalty)

    combo_specs = {
        "baseline": (BASELINE_MODEL, BASELINE_EXTRA),
        "model_only": (model, BASELINE_EXTRA),
        "extra_only": (BASELINE_MODEL, extra),
        "both": (model, extra),
    }

    base_rows = ledger["by_phase_combo"][(phase, BASELINE_MODEL, BASELINE_EXTRA)]
    base_settled = [settle_month(r, penalty) for r in base_rows]

    legs: dict[str, dict[str, Any]] = {}
    for leg_key in LEG_KEYS:
        m_code, ex_val = combo_specs[leg_key]
        legs[leg_key] = _summarize_single_leg(
            leg_key,
            ledger["by_phase_combo"][(phase, m_code, ex_val)],
            model=m_code,
            extra=ex_val,
            penalty=penalty,
            baseline_settled=base_settled,
        )

    n = legs["baseline"]["months"]
    decomp_fields = (
        "adjusted_total_net",
        "raw_total_net",
        "total_penalty",
        "passed_months",
        "failed_months",
        "total_sold",
        "total_missed",
        "total_wasted",
        "total_left_excess",
    )
    decomposition: dict[str, Any] = {
        field: _decompose_metric(legs, field) for field in decomp_fields
    }
    decomposition["adjusted_mean_net"] = {
        k: v / n for k, v in decomposition["adjusted_total_net"].items()
    }
    decomposition["raw_mean_net"] = {
        k: v / n for k, v in decomposition["raw_total_net"].items()
    }

    sold_inter = int(decomposition["total_sold"]["interaction"])
    waste_inter = int(decomposition["total_wasted"]["interaction"])
    left_inter = int(decomposition["total_left_excess"]["interaction"])
    raw_inter = int(decomposition["raw_total_net"]["interaction"])
    pass_inter = int(decomposition["passed_months"]["interaction"])
    penalty_saving_inter = penalty * pass_inter
    adj_inter = int(decomposition["adjusted_total_net"]["interaction"])

    if raw_inter != 4 * sold_inter - 6 * waste_inter - 4 * left_inter:
        raise AssertionError("赔付前交互差额未通过瓶数分项恒等核对")
    if adj_inter != raw_inter + penalty_saving_inter:
        raise AssertionError("赔付后交互差额未通过经营+赔付分项恒等核对")

    synergy_pass_months: list[str] = []
    overlap_saved_months: list[str] = []
    regressed_fail_months: list[str] = []
    other_pass_inter_months: list[str] = []

    for m00, m10, m01, m11 in zip(
        legs["baseline"]["monthly"],
        legs["model_only"]["monthly"],
        legs["extra_only"]["monthly"],
        legs["both"]["monthly"],
    ):
        p00, p10, p01, p11 = m00["passed"], m10["passed"], m01["passed"], m11["passed"]
        ip = int(p11) - int(p10) - int(p01) + int(p00)
        mid = m00["month"]
        if ip > 0:
            if (not p00) and (not p10) and (not p01) and p11:
                synergy_pass_months.append(mid)
            else:
                other_pass_inter_months.append(mid)
        elif ip < 0:
            if (not p00) and p10 and p01 and p11:
                overlap_saved_months.append(mid)
            elif (p10 or p01) and (not p11):
                regressed_fail_months.append(mid)
            else:
                other_pass_inter_months.append(mid)

    decomposition["interaction_breakdown"] = {
        "sales_gross_interaction_yuan": 4 * sold_inter,
        "waste_cost_interaction_yuan": -6 * waste_inter,
        "ending_left_interaction_yuan": -4 * left_inter,
        "raw_net_interaction_yuan": raw_inter,
        "passed_months_interaction": pass_inter,
        "penalty_saving_interaction_yuan": penalty_saving_inter,
        "adjusted_net_interaction_yuan": adj_inter,
        "synergy_pass_months": synergy_pass_months,
        "overlap_saved_months": overlap_saved_months,
        "regressed_fail_months": regressed_fail_months,
        "other_pass_inter_months": other_pass_inter_months,
    }

    return {
        "phase": phase,
        "batch": 0 if phase == "practice" else BLIND_BATCH,
        "months": n,
        "model": model,
        "extra": extra,
        "penalty": penalty,
        "token": make_token(model, extra, penalty),
        "legs": legs,
        "decomposition": decomposition,
    }


def pair_break_even(
    leg_ref: dict[str, Any],
    leg_cand: dict[str, Any],
) -> dict[str, Any]:
    """计算任意两笔方案（leg_cand 相对 leg_ref）在 0..300 整数元赔付下的打平阈值与胜出区间。"""
    delta_raw = int(leg_cand["raw_total_net"] - leg_ref["raw_total_net"])
    delta_passed = int(leg_cand["passed_months"] - leg_ref["passed_months"])

    cand_wins = [
        p
        for p in range(PENALTY_MIN, PENALTY_MAX + 1)
        if delta_raw + p * delta_passed > 0
    ]
    ties = [
        p
        for p in range(PENALTY_MIN, PENALTY_MAX + 1)
        if delta_raw + p * delta_passed == 0
    ]

    exact_fraction: Fraction | None = None
    exact_float: float | None = None
    if delta_passed != 0:
        exact_fraction = Fraction(-delta_raw, delta_passed)
        exact_float = float(exact_fraction)

    if delta_passed == 0:
        if delta_raw > 0:
            rule_cn = f"达标月数相同，0..300 元全区间恒多赚 {delta_raw:+,} 元"
        elif delta_raw < 0:
            rule_cn = f"达标月数相同，0..300 元全区间恒少赚 {delta_raw:+,} 元"
        else:
            rule_cn = "两方案完全相同，0..300 元全区间恒打平（0 元）"
    elif delta_passed > 0:
        assert exact_fraction is not None
        if delta_raw > 0:
            rule_cn = (
                f"赔付前已多 {delta_raw:+,} 元且少失约 {delta_passed} 月，"
                "0..300 元全区间恒占优"
            )
        elif delta_raw == 0:
            rule_cn = (
                f"赔付前打平且少失约 {delta_passed} 月，"
                "0 元打平，1..300 元恒占优"
            )
        else:
            need_tie_or_win = ceil((-delta_raw) / delta_passed)
            exact_str = (
                f"{exact_fraction.numerator} 元"
                if exact_fraction.denominator == 1
                else f"{exact_fraction}（≈{exact_float:.2f}）元"
            )
            if need_tie_or_win > PENALTY_MAX:
                rule_cn = (
                    f"少失约 {delta_passed} 月但赔付前差 {delta_raw:+,} 元；"
                    f"理论打平点 {exact_str}，超出 0..300 元上限，区间内恒落后"
                )
            elif (-delta_raw) % delta_passed == 0:
                win_part = (
                    f"，{need_tie_or_win + 1}..300 元反超"
                    if need_tie_or_win < PENALTY_MAX
                    else "（已达上限 300 元）"
                )
                rule_cn = f"少失约 {delta_passed} 月；赔付 = {need_tie_or_win} 元恰好打平{win_part}"
            else:
                rule_cn = (
                    f"少失约 {delta_passed} 月；理论打平点 {exact_str}，"
                    f"整数赔付 >= {need_tie_or_win} 元（{need_tie_or_win}..300 元）反超"
                )
    else:
        assert exact_fraction is not None
        more_fail = -delta_passed
        if delta_raw < 0:
            rule_cn = (
                f"赔付前已少 {delta_raw:+,} 元且多失约 {more_fail} 月，"
                "0..300 元全区间恒落后"
            )
        elif delta_raw == 0:
            rule_cn = f"赔付前打平但多失约 {more_fail} 月，0 元打平，1..300 元恒落后"
        else:
            max_keep = delta_raw // more_fail
            exact_str = (
                f"{exact_fraction.numerator} 元"
                if exact_fraction.denominator == 1
                else f"{exact_fraction}（≈{exact_float:.2f}）元"
            )
            if max_keep >= PENALTY_MAX:
                if delta_raw % more_fail == 0 and max_keep == PENALTY_MAX:
                    rule_cn = "0..299 元占优，300 元恰好打平"
                else:
                    rule_cn = f"赔付前优势足够大（打平点 {exact_str}），0..300 元全区间仍占优"
            elif delta_raw % more_fail == 0:
                win_prefix = f"0..{max_keep - 1} 元占优，" if max_keep > 0 else ""
                rule_cn = (
                    f"多失约 {more_fail} 月；{win_prefix}{max_keep} 元打平，"
                    f"{max_keep + 1}..300 元被反超"
                )
            else:
                rule_cn = (
                    f"多失约 {more_fail} 月；理论打平点 {exact_str}，"
                    f"仅 0..{max_keep} 元占优，>= {max_keep + 1} 元被反超"
                )

    return {
        "ref_leg": leg_ref["leg_key"],
        "ref_code": leg_ref["code"],
        "cand_leg": leg_cand["leg_key"],
        "cand_code": leg_cand["code"],
        "delta_raw_net": delta_raw,
        "delta_passed_months": delta_passed,
        "exact_break_even": exact_fraction,
        "exact_break_even_float": exact_float,
        "cand_win_count_0_300": len(cand_wins),
        "cand_win_min": cand_wins[0] if cand_wins else None,
        "cand_win_max": cand_wins[-1] if cand_wins else None,
        "tie_penalties_0_300": ties,
        "rule_cn": rule_cn,
    }


def compute_thresholds(summary: dict[str, Any]) -> dict[str, Any]:
    """汇总四笔方案两两打平赔付阈值，以及 0..300 整数元区间内的最优方案分段。"""
    legs = summary["legs"]
    pairs = [
        pair_break_even(legs["baseline"], legs["both"]),
        pair_break_even(legs["baseline"], legs["model_only"]),
        pair_break_even(legs["baseline"], legs["extra_only"]),
        pair_break_even(legs["extra_only"], legs["both"]),
        pair_break_even(legs["model_only"], legs["both"]),
    ]

    intervals: list[dict[str, Any]] = []
    for p in range(PENALTY_MIN, PENALTY_MAX + 1):
        scores = {
            k: legs[k]["raw_total_net"] - p * legs[k]["failed_months"]
            for k in LEG_KEYS
        }
        best_val = max(scores.values())
        winners = tuple(
            f"{LEG_TITLES[k]}({legs[k]['code']})"
            for k in LEG_KEYS
            if scores[k] == best_val
        )
        if intervals and intervals[-1]["winners"] == winners:
            intervals[-1]["end_penalty"] = p
        else:
            intervals.append(
                {
                    "start_penalty": p,
                    "end_penalty": p,
                    "winners": winners,
                }
            )

    return {
        "phase": summary["phase"],
        "pairs": pairs,
        "winner_intervals_0_300": intervals,
    }


def inspect_month_detail(
    ledger: dict[str, Any],
    month_id: str,
    *,
    model: str = DEFAULT_MODEL,
    extra: int = DEFAULT_EXTRA,
    penalty: int = DEFAULT_PENALTY,
) -> dict[str, Any]:
    """复算具体单月的四笔账单、瓶数拆解、非可加差额与单月打平赔付阈值。"""
    validate_model(model)
    validate_extra(extra)
    validate_penalty(penalty)
    mid = month_id.strip().upper()
    if mid.startswith("P"):
        phase = "practice"
    elif mid.startswith("B"):
        phase = "blind"
    else:
        raise ValueError(f"无效月份编号 {month_id!r}，请填 P01..P12 或 B001..B100")

    by_key = ledger["by_key"]
    if (phase, mid, BASELINE_MODEL, BASELINE_EXTRA) not in by_key:
        valid_range = "P01..P12" if phase == "practice" else "B001..B100"
        raise ValueError(f"未找到月份 {mid!r}，{phase} 阶段可选范围为 {valid_range}")

    combo_specs = {
        "baseline": (BASELINE_MODEL, BASELINE_EXTRA),
        "model_only": (model, BASELINE_EXTRA),
        "extra_only": (BASELINE_MODEL, extra),
        "both": (model, extra),
    }
    legs: dict[str, dict[str, Any]] = {}
    for leg_key, (m_code, ex_val) in combo_specs.items():
        settled = settle_month(by_key[(phase, mid, m_code, ex_val)], penalty)
        settled["leg_key"] = leg_key
        settled["leg_title"] = LEG_TITLES[leg_key]
        settled["code"] = policy_code(m_code, ex_val)
        legs[leg_key] = settled

    def _m_decomp(field: str) -> dict[str, int]:
        v00 = int(legs["baseline"][field])
        v10 = int(legs["model_only"][field])
        v01 = int(legs["extra_only"][field])
        v11 = int(legs["both"][field])
        dm = v10 - v00
        de = v01 - v00
        dt = v11 - v00
        return {
            "model_effect": dm,
            "extra_effect": de,
            "additive_sum": dm + de,
            "both_effect": dt,
            "interaction": dt - (dm + de),
        }

    raw_dec = _m_decomp("raw_net")
    adj_dec = _m_decomp("adjusted_net")
    sold_dec = _m_decomp("sold")
    waste_dec = _m_decomp("wasted")
    left_dec = _m_decomp("left_excess")
    pass_inter = (
        int(legs["both"]["passed"])
        - int(legs["model_only"]["passed"])
        - int(legs["extra_only"]["passed"])
        + int(legs["baseline"]["passed"])
    )

    if raw_dec["interaction"] != (
        4 * sold_dec["interaction"]
        - 6 * waste_dec["interaction"]
        - 4 * left_dec["interaction"]
    ):
        raise AssertionError("单月经营交互差额校验失败")
    if adj_dec["interaction"] != raw_dec["interaction"] + penalty * pass_inter:
        raise AssertionError("单月赔付后交互差额校验失败")

    # 构造单月伪汇总结构，直接复用 pair_break_even 计算单月打平赔付点
    def _wrap_single(item: dict[str, Any]) -> dict[str, Any]:
        return {
            "leg_key": item["leg_key"],
            "code": item["code"],
            "raw_total_net": item["raw_net"],
            "passed_months": 1 if item["passed"] else 0,
        }

    month_pair_vs_base = pair_break_even(
        _wrap_single(legs["baseline"]), _wrap_single(legs["both"])
    )
    month_pair_vs_extra = pair_break_even(
        _wrap_single(legs["extra_only"]), _wrap_single(legs["both"])
    )

    return {
        "phase": phase,
        "month": mid,
        "demand": legs["baseline"]["demand"],
        "min_sold_95": legs["baseline"]["min_sold_95"],
        "penalty": penalty,
        "legs": legs,
        "raw_decomposition": raw_dec,
        "adjusted_decomposition": adj_dec,
        "sold_decomposition": sold_dec,
        "wasted_decomposition": waste_dec,
        "left_decomposition": left_dec,
        "passed_interaction": pass_inter,
        "penalty_saving_interaction": penalty * pass_inter,
        "both_vs_baseline_threshold": month_pair_vs_base,
        "both_vs_extra_only_threshold": month_pair_vs_extra,
    }


def find_examples(summary: dict[str, Any], *, limit: int = 3) -> dict[str, list[dict[str, Any]]]:
    """从当前阶段结果中提取正交互月（合改大于单改之和）与负交互月（重叠或回退）。"""
    legs = summary["legs"]
    positives: list[dict[str, Any]] = []
    negatives: list[dict[str, Any]] = []

    for m00, m10, m01, m11 in zip(
        legs["baseline"]["monthly"],
        legs["model_only"]["monthly"],
        legs["extra_only"]["monthly"],
        legs["both"]["monthly"],
    ):
        dm = m10["adjusted_net"] - m00["adjusted_net"]
        de = m01["adjusted_net"] - m00["adjusted_net"]
        dt = m11["adjusted_net"] - m00["adjusted_net"]
        inter = dt - (dm + de)
        raw_inter = (m11["raw_net"] - m00["raw_net"]) - (
            (m10["raw_net"] - m00["raw_net"]) + (m01["raw_net"] - m00["raw_net"])
        )
        rec = {
            "month": m00["month"],
            "demand": m00["demand"],
            "min_sold_95": m00["min_sold_95"],
            "passed_tuple": (m00["passed"], m10["passed"], m01["passed"], m11["passed"]),
            "adjusted_tuple": (
                m00["adjusted_net"],
                m10["adjusted_net"],
                m01["adjusted_net"],
                m11["adjusted_net"],
            ),
            "model_effect": dm,
            "extra_effect": de,
            "additive_sum": dm + de,
            "both_effect": dt,
            "interaction": inter,
            "raw_interaction": raw_inter,
        }
        if inter > 0:
            positives.append(rec)
        elif inter < 0:
            negatives.append(rec)

    positives.sort(key=lambda r: (-r["interaction"], r["month"]))
    negatives.sort(key=lambda r: (r["interaction"], r["month"]))
    return {
        "positive_interaction": positives[:limit],
        "negative_interaction": negatives[:limit],
    }


@dataclass
class ContractSession:
    """进程内练习—签定—揭晓—重看状态机（不写磁盘，不冒称防作弊，改参不得挪用旧练习）。"""

    csv_path: str | Path | None = None
    model: str = DEFAULT_MODEL
    extra: int = DEFAULT_EXTRA
    penalty: int = DEFAULT_PENALTY

    def __post_init__(self) -> None:
        validate_model(self.model)
        validate_extra(self.extra)
        validate_penalty(self.penalty)
        self._ledger: dict[str, Any] | None = None
        self.practiced_params: tuple[str, int, int] | None = None
        self.signed_params: tuple[str, int, int] | None = None
        self.marked_review: bool = False
        self.reveal_count: int = 0
        self.first_revealed_params: tuple[str, int, int] | None = None

    @property
    def active_params(self) -> tuple[str, int, int]:
        return (self.model, self.extra, self.penalty)

    def _ensure_ledger(self) -> dict[str, Any]:
        if self._ledger is None:
            self._ledger = load_ledger(self.csv_path)
        return self._ledger

    def configure(
        self,
        *,
        model: str | None = None,
        extra: int | None = None,
        penalty: int | None = None,
    ) -> dict[str, Any]:
        """更新参数；只要与上次已练参数不一致，立即清空练习与签定状态（改参回锁）。"""
        new_model = self.model if model is None else validate_model(model)
        new_extra = self.extra if extra is None else validate_extra(extra)
        new_penalty = self.penalty if penalty is None else validate_penalty(penalty)
        new_tuple = (new_model, new_extra, new_penalty)

        invalidated = False
        if self.practiced_params is not None and new_tuple != self.practiced_params:
            self.practiced_params = None
            self.signed_params = None
            invalidated = True
        elif self.signed_params is not None and new_tuple != self.signed_params:
            self.signed_params = None
            invalidated = True

        self.model, self.extra, self.penalty = new_tuple
        return {
            "active_params": new_tuple,
            "token_preview": make_token(*new_tuple),
            "practiced": self.practiced_params == new_tuple,
            "signed": self.signed_params == new_tuple,
            "invalidated_previous": invalidated,
            "marked_review": self.marked_review,
            "reveal_count": self.reveal_count,
        }

    def practice(
        self,
        *,
        model: str | None = None,
        extra: int | None = None,
        penalty: int | None = None,
    ) -> dict[str, Any]:
        """仅在 12 个练习月（P01..P12）上计算四笔对照；绝不返回第 4 批数据。"""
        self.configure(model=model, extra=extra, penalty=penalty)
        ledger = self._ensure_ledger()
        cur = self.active_params
        self.practiced_params = cur
        # 重新练习后需显式重新确认签定
        self.signed_params = None

        summary = summarize_four_ways(
            ledger,
            phase="practice",
            model=self.model,
            extra=self.extra,
            penalty=self.penalty,
        )
        summary["thresholds"] = compute_thresholds(summary)
        summary["examples"] = find_examples(summary)
        summary["source_label"] = ledger["source_label"]
        summary["marked_review"] = self.marked_review
        summary["reveal_count"] = self.reveal_count
        return summary

    def sign(self, token: str) -> dict[str, Any]:
        """核对当前参数已完成 12 个月练习且签定码完全一致，才允许解锁第 4 批。"""
        cur = self.active_params
        expected_token = make_token(*cur)
        if self.practiced_params is None:
            raise ValueError(
                f"尚未运行当前参数（{expected_token}）的 12 个练习月；"
                "改参后不得挪用旧练习，请先完成 12 个月练习后再签定。"
            )
        if self.practiced_params != cur:
            old_token = make_token(*self.practiced_params)
            raise ValueError(
                f"参数已从（{old_token}）改为（{expected_token}），不得挪用旧练习；"
                "请先按新参数重跑 12 个练习月并获取新签定码。"
            )
        parsed = parse_token(token)
        if parsed != cur or token.strip() != expected_token:
            raise ValueError(
                f"签定码与当前已练习参数不匹配：当前需要 {expected_token!r}，收到 {token!r}。"
                "改参后必须使用新练习生成的签定码重新签定。"
            )
        self.signed_params = cur
        return {
            "signed_params": cur,
            "signed_token": expected_token,
            "will_be_review": self.marked_review,
        }

    def reveal(self, *, force_review_flag: bool = False) -> dict[str, Any]:
        """签定通过后展示第 4 批 100 个独立月结果，并在揭晓后于本进程标记重看。"""
        cur = self.active_params
        expected_token = make_token(*cur)
        if self.practiced_params != cur or self.signed_params != cur:
            raise RuntimeError(
                f"签定前不展示第 4 批结果（当前参数 {expected_token} 未完成练习与签定）。"
                "请先运行 12 个练习月并调用 sign(token) 签定。"
            )

        ledger = self._ensure_ledger()
        is_review_now = bool(self.marked_review or force_review_flag)
        self.reveal_count += 1
        if self.first_revealed_params is None:
            self.first_revealed_params = cur
        # 揭晓后立即在本进程标记重看
        self.marked_review = True

        summary = summarize_four_ways(
            ledger,
            phase="blind",
            model=self.model,
            extra=self.extra,
            penalty=self.penalty,
        )
        summary["thresholds"] = compute_thresholds(summary)
        summary["examples"] = find_examples(summary)
        summary["source_label"] = ledger["source_label"]
        summary["is_review"] = is_review_now
        summary["marked_review"] = self.marked_review
        summary["reveal_count"] = self.reveal_count
        summary["first_revealed_params"] = self.first_revealed_params

        both_leg = summary["legs"]["both"]
        dec_adj = summary["decomposition"]["adjusted_total_net"]
        badge = "【重看】" if is_review_now else "【首次签定揭晓】"
        first_note = ""
        if is_review_now and self.first_revealed_params is not None:
            fm, fe, fp = self.first_revealed_params
            first_note = f"（本进程第 {self.reveal_count} 次查看第 4 批，首签 {fm}+{fe} 赔付 {fp} 元）"
        summary["share_badge"] = badge
        summary["share_text"] = (
            f"{badge} 第4批百月合约核账｜所选 {both_leg['code']}（失约赔 {self.penalty} 元）："
            f"达标 {both_leg['passed_months']}/100，赔后总额 {both_leg['adjusted_total_net']:,} 元"
            f"（较 tree+6 {dec_adj['both_effect']:+,} 元，单改相加 {dec_adj['additive_sum']:+,} 元，"
            f"非可加差额 {dec_adj['interaction']:+,} 元）{first_note}"
            "｜重看标志仅本进程有效"
        )
        return summary

    def inspect_month(self, month_id: str) -> dict[str, Any]:
        """复算单月明细；签定前严禁读取 B001..B100 第 4 批月份。"""
        mid = month_id.strip().upper()
        cur = self.active_params
        if mid.startswith("B"):
            if self.practiced_params != cur or self.signed_params != cur:
                raise RuntimeError(
                    f"签定前不展示第 4 批月份 {mid} 的结果；请先完成当前参数 12 个月练习并签定。"
                )
        elif mid.startswith("P"):
            if self.practiced_params != cur:
                raise RuntimeError(
                    f"请先运行当前参数的 12 个练习月，再复算练习月 {mid}。"
                )
        else:
            raise ValueError(f"无效月份编号 {month_id!r}，请填 P01..P12 或 B001..B100")

        return inspect_month_detail(
            self._ensure_ledger(),
            mid,
            model=self.model,
            extra=self.extra,
            penalty=self.penalty,
        )


_PROCESS_SESSION: ContractSession | None = None


def get_process_session(csv_path: str | Path | None = None) -> ContractSession:
    """获取当前 Python 进程共享的会话实例（笔记本重跑参数格时保留本进程重看标志）。"""
    global _PROCESS_SESSION
    if _PROCESS_SESSION is None:
        _PROCESS_SESSION = ContractSession(csv_path=csv_path)
    elif csv_path is not None:
        _PROCESS_SESSION.csv_path = csv_path
        _PROCESS_SESSION._ledger = None
    return _PROCESS_SESSION


def reset_process_session(csv_path: str | Path | None = None) -> ContractSession:
    """重置进程会话（仅用于定向自测）。"""
    global _PROCESS_SESSION
    _PROCESS_SESSION = ContractSession(csv_path=csv_path)
    return _PROCESS_SESSION


def _load_sibling_advanced():
    """仅在显式请求重建核对时动态导入同目录 advanced.py。"""
    adv_path = HERE / "advanced.py"
    if not adv_path.is_file():
        for rel in (Path("advanced.py"), Path("labs/advanced.py"), Path("book/labs/advanced.py")):
            if rel.is_file():
                adv_path = rel.resolve()
                break
    if not adv_path.is_file():
        raise FileNotFoundError(
            "同目录未找到 advanced.py；日常练习直接读 contract.csv 即可，无需重建。"
        )
    loaded = sys.modules.get("advanced")
    if loaded is not None and getattr(loaded, "__file__", None):
        if Path(loaded.__file__).resolve() == adv_path.resolve():
            return loaded
    parent_dir = str(adv_path.parent)
    if parent_dir not in sys.path:
        sys.path.insert(0, parent_dir)
    spec = importlib.util.spec_from_file_location("advanced", adv_path)
    if spec is None or spec.loader is None:
        raise RuntimeError("无法加载同目录 advanced.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules["advanced"] = module
    spec.loader.exec_module(module)
    return module


def verify_with_advanced(
    csv_path: str | Path | None = None,
    *,
    extras: Sequence[int] = EXTRAS,
    batch: int = BLIND_BATCH,
    models: Sequence[str] = MODELS,
) -> dict[str, Any]:
    """可选重建核对：调用 advanced.run_all(extra=..., batch=4) 与 contract.csv 逐行对账。

    注意：
    - 日常练习使用标准库直接读取 contract.csv，不调用本函数；
    - 当 models 包含 lightgbm / mlp 时，需要当前环境已安装 numpy 与 lightgbm；
    - 当 models=("mean", "tree") 时，仅用标准库即可核对 672 行均值与回归树账本。
    """
    for ex in extras:
        validate_extra(ex)
    for m in models:
        validate_model(m)

    ledger = load_ledger(csv_path)
    by_key = ledger["by_key"]
    adv = _load_sibling_advanced()

    checked = 0
    mismatches: list[str] = []
    for ex in extras:
        bundle = adv.run_all(extra=ex, batch=batch, models=tuple(models))
        for row in bundle["table"]:
            key = (row["phase"], row["month"], row["model"], int(row["extra"]))
            if key not in by_key:
                mismatches.append(f"contract.csv 缺少记录 {key}")
                continue
            ref = by_key[key]
            checked += 1
            for int_col in ("batch", "demand", "sold", "missed", "wasted", "stock", "transit", "net"):
                if int(row[int_col]) != int(ref[int_col]):
                    mismatches.append(
                        f"{key} 字段 {int_col} 不一致：重建={row[int_col]} vs CSV={ref[int_col]}"
                    )
            if bool(row["passed"]) != bool(ref["passed"]):
                mismatches.append(f"{key} passed 不一致")
            for float_col in ("mae", "own_mae"):
                if f"{float(row[float_col]):.4f}" != f"{float(ref[float_col]):.4f}":
                    mismatches.append(
                        f"{key} 字段 {float_col} 不一致：重建={row[float_col]:.4f} vs CSV={ref[float_col]:.4f}"
                    )

    if mismatches:
        preview = "；".join(mismatches[:5])
        raise AssertionError(f"重建核对发现 {len(mismatches)} 处差异：{preview}")

    return {
        "checked_rows": checked,
        "extras": tuple(extras),
        "models": tuple(models),
        "batch": batch,
        "matched": True,
    }


def print_comparison_report(summary: dict[str, Any]) -> None:
    """打印四笔对照总账与“两项一起改不能直接相加”的拆解说明。"""
    phase = summary["phase"]
    n = summary["months"]
    pen = summary["penalty"]
    legs = summary["legs"]
    dec = summary["decomposition"]

    if phase == "practice":
        header = f"【练习期 12 个月（P01..P12）四笔合约对照】数据源：{summary.get('source_label', 'contract.csv')}"
    else:
        badge = summary.get("share_badge", "【已签定揭晓】")
        header = (
            f"{badge}【独立第 4 批 100 个月（B001..B100，batch=4）四笔合约对照】"
            f"数据源：{summary.get('source_label', 'contract.csv')}"
        )
    print(header)
    print(
        f"所选参数：模型={summary['model']}（{MODEL_LABELS[summary['model']]}），"
        f"安全余量={summary['extra']} 瓶，未达 95% 月底一次性赔付={pen} 元"
    )
    if phase == "practice" and summary.get("marked_review"):
        print("提示：当前进程此前已揭晓过第 4 批（已标记重看）；若改参重新签定，第 4 批结果将标为【重看】。")
    print("-" * 98)
    print(
        "四笔方案                 | 达标/总月 失约 | 缺货(瓶) 报废(瓶) | "
        "赔付前总额(月均)       | 赔付扣款 | 赔付后总额(月均)       | 较基准差额"
    )
    base_adj = legs["baseline"]["adjusted_total_net"]
    for k in LEG_KEYS:
        lg = legs[k]
        title = f"{lg['leg_title']} ({lg['code']})"
        diff_base = lg["adjusted_total_net"] - base_adj
        print(
            f"{title:<24} | {lg['passed_months']:>3}/{n:<3}   {lg['failed_months']:>3} | "
            f"{lg['total_missed']:>8} {lg['total_wasted']:>8} | "
            f"{lg['raw_total_net']:>8,} ({lg['raw_mean_net']:>7.2f}) | "
            f"{-lg['total_penalty']:>+8,} | "
            f"{lg['adjusted_total_net']:>8,} ({lg['adjusted_mean_net']:>7.2f}) | "
            f"{diff_base:>+9,}"
        )

    print("-" * 98)
    adj_d = dec["adjusted_total_net"]
    adj_m = dec["adjusted_mean_net"]
    raw_d = dec["raw_total_net"]
    pass_d = dec["passed_months"]
    ib = dec["interaction_breakdown"]

    print("【为什么两项一起改 != 只换模型 + 只调余量？】")
    print(
        f"  1. 只换模型 ({legs['model_only']['code']} 较 tree+6)："
        f"赔付后 {adj_d['model_effect']:+,} 元（月均 {adj_m['model_effect']:+.2f} 元），"
        f"其中赔付前 {raw_d['model_effect']:+,} 元、达标月 {pass_d['model_effect']:+d} 个"
    )
    print(
        f"  2. 只调余量 ({legs['extra_only']['code']} 较 tree+6)："
        f"赔付后 {adj_d['extra_effect']:+,} 元（月均 {adj_m['extra_effect']:+.2f} 元），"
        f"其中赔付前 {raw_d['extra_effect']:+,} 元、达标月 {pass_d['extra_effect']:+d} 个"
    )
    print(
        f"  3. 若将两项单改直接相加            ："
        f"赔付后 {adj_d['additive_sum']:+,} 元（月均 {adj_m['additive_sum']:+.2f} 元），"
        f"其中赔付前 {raw_d['additive_sum']:+,} 元、达标月 {pass_d['additive_sum']:+d} 个"
    )
    print(
        f"  4. 实际两项一起改 ({legs['both']['code']} 较 tree+6)："
        f"赔付后 {adj_d['both_effect']:+,} 元（月均 {adj_m['both_effect']:+.2f} 元），"
        f"其中赔付前 {raw_d['both_effect']:+,} 元、达标月 {pass_d['both_effect']:+d} 个"
    )
    print(
        f"  5. 两项不能直接相加的部分（4 - 3） ："
        f"赔付后 {adj_d['interaction']:+,} 元（月均 {adj_m['interaction']:+.2f} 元）"
        f" = 赔付前经营交互 {ib['raw_net_interaction_yuan']:+,} 元"
        f" + 达标赔付交互 {ib['penalty_saving_interaction_yuan']:+,} 元"
    )
    print(
        f"     ├─ 赔付前经营交互拆解：实售毛利 {ib['sales_gross_interaction_yuan']:+,} 元，"
        f"效期报废 {ib['waste_cost_interaction_yuan']:+,} 元，"
        f"期末余货折价 {ib['ending_left_interaction_yuan']:+,} 元"
    )
    print(
        f"     └─ 达标赔付交互拆解（达标月交互 {ib['passed_months_interaction']:+d} 个 × {pen} 元）："
        f"合力跨线月 {ib['synergy_pass_months'] or '无'}，"
        f"重叠救回同一失约月 {ib['overlap_saved_months'] or '无'}，"
        f"合改回退失约月 {ib['regressed_fail_months'] or '无'}"
    )


def print_threshold_report(summary: dict[str, Any]) -> None:
    """打印 0..300 整数元赔付范围内的两两打平阈值与分段最优方案。"""
    th = summary.get("thresholds") or compute_thresholds(summary)
    print("-" * 98)
    print("【赔付阈值复算（单次未达 95% 赔付 0..300 整数元）】")
    for p_info in th["pairs"]:
        print(
            f"  {LEG_TITLES[p_info['cand_leg']]}({p_info['cand_code']}) 对比 "
            f"{LEG_TITLES[p_info['ref_leg']]}({p_info['ref_code']})："
            f"赔付前差 {p_info['delta_raw_net']:+,} 元，达标月差 {p_info['delta_passed_months']:+d} 个 -> {p_info['rule_cn']}"
        )
    seg_parts = []
    for seg in th["winner_intervals_0_300"]:
        s, e = seg["start_penalty"], seg["end_penalty"]
        span = f"{s} 元" if s == e else f"{s}..{e} 元"
        seg_parts.append(f"{span}：{' / '.join(seg['winners'])}")
    print("  四笔中赔付后总额最高分段：" + " ｜ ".join(seg_parts))


def print_month_report(detail: dict[str, Any]) -> None:
    """打印单个具体月的四笔瓶数、赔付、交互差额与单月打平阈值。"""
    print("-" * 98)
    print(
        f"【单月复算 · {detail['month']}】当月需求 {detail['demand']} 瓶，"
        f"95% 达标至少需实售 {detail['min_sold_95']} 瓶，当前设定失约赔付 {detail['penalty']} 元"
    )
    print("方案                     | 实售 缺货 报废 期末余货 | 赔付前净增 达标 赔付扣款 赔付后净增")
    for k in LEG_KEYS:
        lg = detail["legs"][k]
        title = f"{lg['leg_title']} ({lg['code']})"
        ok_cn = "是" if lg["passed"] else "否"
        print(
            f"{title:<24} | {lg['sold']:>4} {lg['missed']:>4} {lg['wasted']:>4} {lg['left']:>8} | "
            f"{lg['raw_net']:>10}   {ok_cn} {-lg['penalty_yuan']:>+8} {lg['adjusted_net']:>10}"
        )
    ad = detail["adjusted_decomposition"]
    rd = detail["raw_decomposition"]
    print(
        f"  单月差额拆解（赔付后）：只换模型 {ad['model_effect']:+,} 元 + 只调余量 {ad['extra_effect']:+,} 元"
        f" = 单改相加 {ad['additive_sum']:+,} 元；实际两项一起改 {ad['both_effect']:+,} 元；"
        f"不能直接相加部分 {ad['interaction']:+,} 元"
        f"（经营交互 {rd['interaction']:+,} 元 + 赔付交互 {detail['penalty_saving_interaction']:+,} 元）"
    )
    print(
        f"  单月打平阈值（两项一起改 对比 固定基准）：{detail['both_vs_baseline_threshold']['rule_cn']}"
    )


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description=(
            "酸奶店服务合约赔付与四笔对照实验（Python 3.10+ 标准库；"
            "默认仅运行 12 个练习月，显式传 --sign 签定码后揭晓第 4 批 100 个月）"
        )
    )
    parser.add_argument(
        "--model",
        type=str,
        default=DEFAULT_MODEL,
        choices=MODELS,
        help=f"预测模型代号（默认 {DEFAULT_MODEL}）",
    )
    parser.add_argument(
        "--extra",
        type=lambda s: validate_extra(_strict_parse_int(s, "extra")),
        default=DEFAULT_EXTRA,
        help=f"到货目标安全余量：3、6 或 9 瓶（默认 {DEFAULT_EXTRA}）",
    )
    parser.add_argument(
        "--penalty",
        type=lambda s: validate_penalty(_strict_parse_int(s, "penalty")),
        default=DEFAULT_PENALTY,
        help=f"未达 95% 服务线月底一次性赔付：0..300 整数元（默认 {DEFAULT_PENALTY}）",
    )
    parser.add_argument(
        "--sign",
        type=str,
        default=None,
        help="填入当前已练习参数的签定码（如 model=lightgbm,extra=9,penalty=150）以揭晓第 4 批 100 个月",
    )
    parser.add_argument(
        "--review",
        action="store_true",
        help="在新启动的命令行进程中显式将本次分享摘要标注为【重看】（同进程二次揭晓会自动标注）",
    )
    parser.add_argument(
        "--month",
        type=str,
        default=None,
        help="复算具体月份的四笔账目与差额（练习期填 P01..P12；填 B001..B100 须同时传有效 --sign）",
    )
    parser.add_argument(
        "--csv",
        type=str,
        default=None,
        help="可选指定 contract.csv 相对路径（默认自动按相对路径查找同目录 contract.csv）",
    )
    parser.add_argument(
        "--rebuild-check",
        action="store_true",
        help="可选：调用同目录 advanced.run_all(extra=..., batch=4) 重建并核对全部 1,344 行（需 numpy 与 lightgbm）",
    )
    parser.add_argument(
        "--rebuild-stdlib",
        action="store_true",
        help="可选：仅用标准库调用 advanced.run_all(extra=..., batch=4, models=('mean','tree')) 核对 672 行",
    )
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)

    try:
        if args.rebuild_check or args.rebuild_stdlib:
            target_models = MODELS if args.rebuild_check else ("mean", "tree")
            info = verify_with_advanced(
                args.csv,
                extras=EXTRAS,
                batch=BLIND_BATCH,
                models=target_models,
            )
            print(
                f"重建核对通过：batch={info['batch']}，余量档位={info['extras']}，"
                f"模型={info['models']}，共 {info['checked_rows']} 行与 contract.csv 逐项一致。"
            )
            return 0

        session = ContractSession(
            csv_path=args.csv,
            model=args.model,
            extra=args.extra,
            penalty=args.penalty,
        )
        practice_summary = session.practice()

        if args.sign is None:
            if args.month is not None and args.month.strip().upper().startswith("B"):
                # 触发未签定读取第 4 批的明确拦截提示
                session.inspect_month(args.month)
            print_comparison_report(practice_summary)
            print_threshold_report(practice_summary)
            if args.month is not None:
                print_month_report(session.inspect_month(args.month))
            print("-" * 98)
            token = practice_summary["token"]
            print("【签定前提示】当前仅展示 12 个练习月（P01..P12），未展示第 4 批 100 个月结果。")
            print(
                f"若确认签定当前参数，请显式传入签定码：--sign \"{token}\"\n"
                "注意：修改 --model、--extra 或 --penalty 后旧签定码即失效，须先重新练习再签定；"
                "本地公开文本不冒称防作弊。"
            )
            return 0

        # 显式签定流程：若改了参数却沿用旧签定码，sign() 会直接拒绝，绝不展示第 4 批结果
        session.sign(args.sign)
        print_comparison_report(practice_summary)
        blind_summary = session.reveal(force_review_flag=args.review)
        print("=" * 98)
        print_comparison_report(blind_summary)
        print_threshold_report(blind_summary)
        if args.month is not None:
            print_month_report(session.inspect_month(args.month))
        else:
            ex = blind_summary["examples"]
            pos_ids = [r["month"] for r in ex["positive_interaction"]]
            neg_ids = [r["month"] for r in ex["negative_interaction"]]
            print("-" * 98)
            print(
                f"可加 --month 复算具体月（正交互代表月：{pos_ids or '无'}；"
                f"负交互代表月：{neg_ids or '无'}）。"
            )
        print("-" * 98)
        print(blind_summary["share_text"])
        return 0
    except (ValueError, RuntimeError, FileNotFoundError) as exc:
        print(f"错误：{exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
