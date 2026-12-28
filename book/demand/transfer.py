"""第 01 章扩展实验 · 四班分时曲线的跨店迁移与时间留出复核。

数据来源与许可：
  Yangyang Wang 等（2025），Dingdong-Inc，FreshRetailNet-50K，CC BY 4.0
  https://huggingface.co/datasets/Dingdong-Inc/FreshRetailNet-50K
  许可文本：https://creativecommons.org/licenses/by/4.0/
  原始文件 eval.parquet（2024-06-26 至 2024-07-02，350,000 行）
  SHA-256：1b118840664280c6b88bffc84c80ee1f54c05d911e354b7599e5da10995e960e
  随书样本 demand/sample.csv（122 行）
  SHA-256：96ef396f8e773b5343d0df7c86dc6c476fd82cf861e268354640ce14eea6d8c6

教学加工与解读边界：
  将 06–22 时 16 个小时格按连续 4 小时汇总为四个班次（06–10、10–14、14–18、18–22），
  以 2024-06-29 22:00 为时间分割线，比较简单规则与跨店历史拟合预测器在 2024-06-30 至
  2024-07-02 留出期的观测实售指数误差。仅评价无缺货标记的观测实售指数（单位：点/班），
  不把缺货期零成交当真实需求，不折算实物瓶数、件数、金额、利润或因果效应。
"""
import argparse
import csv
import hashlib
import json
import math
import re
import sys
from collections import defaultdict
from fractions import Fraction
from pathlib import Path
from statistics import mean

BASE = Path(__file__).resolve().parent
EVAL_PARQUET_SHA256 = "1b118840664280c6b88bffc84c80ee1f54c05d911e354b7599e5da10995e960e"
SAMPLE_CSV_SHA256 = "96ef396f8e773b5343d0df7c86dc6c476fd82cf861e268354640ce14eea6d8c6"

TRAIN_DATES = ("2024-06-26", "2024-06-27", "2024-06-28", "2024-06-29")
HOLDOUT_DATES = ("2024-06-30", "2024-07-01", "2024-07-02")
CUTOFF_DATE = TRAIN_DATES[-1]
SHIFTS = ("早班06-10", "午班10-14", "下午14-18", "晚班18-22")
WEIGHT_GRID = (Fraction(0), Fraction(1, 4), Fraction(1, 2), Fraction(3, 4), Fraction(1))
METHODS = ("flat", "local", "transfer", "shrink")
METHOD_LABELS = {
    "flat": "四班平摊规则",
    "local": "本店分班均值",
    "transfer": "跨店曲线迁移",
    "shrink": "历史选权收缩",
}

# 嵌入随书 sample.csv（CC BY 4.0）122 行的最小四班汇总（单位：0.01 点），支持单文件独立运行；
# 当同目录存在 sample.csv 时，程序自动校验 SHA-256 并逐行比对四班加总完全一致。
EMBEDDED_SHIFTS = (
    (2, 0, 1, 114, "06-26", 100, 110, 140, 50), (3, 0, 1, 114, "06-27", 120, 50, 200, 20),
    (4, 0, 1, 114, "06-28", 50, 100, 50, 20), (5, 0, 1, 114, "06-29", 160, 150, 40, 30),
    (6, 0, 1, 114, "06-30", 130, 180, 180, 70), (7, 0, 1, 114, "07-01", 60, 70, 100, 30),
    (8, 0, 1, 114, "07-02", 60, 80, 160, 70), (9, 0, 1, 117, "06-26", 160, 150, 150, 180),
    (10, 0, 1, 117, "06-27", 260, 150, 250, 100), (11, 0, 1, 117, "06-28", 220, 220, 190, 130),
    (12, 0, 1, 117, "06-29", 130, 160, 150, 120), (13, 0, 19, 117, "06-26", 140, 80, 110, 80),
    (14, 0, 19, 117, "06-27", 200, 150, 130, 60), (15, 0, 19, 117, "06-28", 190, 60, 50, 160),
    (16, 0, 19, 117, "06-29", 110, 140, 80, 50), (17, 0, 19, 117, "07-01", 80, 20, 50, 40),
    (18, 0, 34, 796, "06-26", 130, 110, 80, 40), (19, 0, 34, 796, "06-27", 160, 110, 50, 20),
    (20, 0, 34, 796, "06-28", 150, 60, 70, 10), (21, 0, 34, 796, "06-29", 190, 80, 20, 20),
    (22, 0, 41, 114, "06-26", 40, 140, 90, 40), (23, 0, 41, 114, "06-27", 0, 50, 190, 50),
    (24, 0, 41, 114, "06-28", 40, 20, 130, 20), (25, 0, 41, 114, "06-29", 50, 110, 170, 100),
    (26, 0, 41, 114, "06-30", 80, 150, 110, 70), (27, 0, 41, 114, "07-02", 40, 40, 110, 90),
    (28, 0, 41, 834, "06-26", 50, 60, 70, 120), (29, 0, 41, 834, "06-27", 50, 130, 60, 140),
    (30, 0, 41, 834, "06-28", 20, 50, 80, 90), (31, 0, 41, 834, "06-29", 100, 170, 140, 140),
    (32, 0, 41, 834, "06-30", 100, 140, 130, 80), (33, 0, 41, 834, "07-02", 40, 170, 150, 110),
    (34, 0, 59, 834, "06-26", 30, 70, 50, 110), (35, 0, 59, 834, "06-27", 40, 50, 40, 70),
    (36, 0, 59, 834, "06-28", 40, 50, 100, 60), (37, 0, 59, 834, "06-29", 10, 90, 60, 100),
    (38, 0, 59, 834, "06-30", 60, 100, 130, 100), (39, 0, 59, 834, "07-01", 20, 90, 120, 160),
    (40, 0, 59, 834, "07-02", 60, 30, 110, 150), (41, 0, 81, 117, "06-26", 100, 120, 80, 100),
    (42, 0, 81, 117, "06-27", 160, 80, 120, 40), (43, 0, 81, 117, "06-28", 210, 90, 90, 50),
    (44, 0, 81, 117, "06-29", 180, 90, 80, 70), (45, 0, 81, 117, "07-02", 150, 40, 110, 40),
    (46, 0, 115, 796, "06-26", 90, 60, 60, 40), (47, 0, 115, 796, "06-27", 70, 70, 50, 30),
    (48, 0, 115, 796, "06-28", 100, 30, 80, 40), (49, 0, 115, 796, "06-29", 90, 110, 70, 0),
    (50, 0, 115, 796, "06-30", 200, 130, 90, 40), (51, 0, 118, 117, "06-26", 150, 140, 230, 100),
    (52, 0, 118, 117, "06-27", 180, 160, 130, 40), (53, 0, 118, 117, "06-28", 260, 270, 110, 110),
    (54, 0, 118, 117, "06-29", 220, 230, 100, 70), (55, 0, 119, 117, "06-26", 80, 80, 70, 50),
    (56, 0, 119, 117, "06-27", 190, 80, 100, 70), (57, 0, 119, 117, "06-28", 90, 20, 90, 90),
    (58, 0, 119, 117, "06-29", 90, 80, 60, 40), (59, 0, 119, 796, "06-26", 90, 40, 70, 0),
    (60, 0, 119, 796, "06-27", 80, 60, 70, 61), (61, 0, 119, 796, "06-28", 110, 50, 30, 10),
    (62, 0, 119, 796, "06-29", 160, 40, 130, 20), (63, 0, 134, 240, "06-26", 130, 50, 90, 30),
    (64, 0, 134, 240, "06-27", 90, 70, 80, 10), (65, 0, 134, 240, "06-28", 40, 80, 130, 30),
    (66, 0, 134, 240, "06-29", 150, 50, 50, 20), (67, 0, 135, 114, "06-26", 40, 70, 130, 50),
    (68, 0, 135, 114, "06-27", 20, 40, 150, 20), (69, 0, 135, 114, "06-28", 40, 80, 90, 30),
    (70, 0, 135, 114, "06-29", 60, 80, 50, 70), (71, 0, 135, 114, "07-01", 20, 50, 200, 60),
    (72, 0, 135, 114, "07-02", 50, 50, 130, 10), (73, 0, 140, 117, "06-26", 150, 120, 120, 140),
    (74, 0, 140, 117, "06-27", 110, 130, 70, 130), (75, 0, 140, 117, "06-28", 120, 50, 90, 70),
    (76, 0, 140, 117, "06-29", 120, 80, 120, 40), (77, 0, 140, 117, "07-01", 90, 90, 50, 70),
    (78, 0, 145, 76, "06-26", 110, 120, 90, 20), (79, 0, 145, 76, "06-27", 80, 60, 80, 10),
    (80, 0, 145, 76, "06-28", 100, 40, 70, 20), (81, 0, 145, 76, "06-29", 90, 60, 70, 50),
    (82, 0, 145, 76, "07-02", 60, 80, 40, 40), (83, 0, 146, 117, "06-26", 160, 100, 110, 60),
    (84, 0, 146, 117, "06-27", 90, 110, 90, 40), (85, 0, 146, 117, "06-28", 110, 60, 140, 40),
    (86, 0, 146, 117, "06-29", 190, 80, 50, 70), (87, 0, 149, 117, "06-26", 140, 180, 170, 170),
    (88, 0, 149, 117, "06-27", 130, 140, 270, 140), (89, 0, 149, 117, "06-28", 130, 160, 200, 80),
    (90, 0, 149, 117, "06-29", 150, 140, 200, 120), (91, 0, 151, 240, "06-26", 80, 130, 20, 20),
    (92, 0, 151, 240, "06-27", 90, 90, 110, 10), (93, 0, 151, 240, "06-28", 80, 130, 90, 30),
    (94, 0, 151, 240, "06-29", 160, 90, 80, 10), (95, 0, 152, 740, "06-26", 50, 50, 100, 10),
    (96, 0, 152, 740, "06-27", 50, 80, 130, 20), (97, 0, 152, 740, "06-28", 20, 20, 150, 50),
    (98, 0, 152, 740, "06-29", 60, 40, 110, 0), (99, 0, 152, 740, "06-30", 90, 80, 100, 0),
    (100, 0, 152, 740, "07-01", 30, 50, 50, 20), (101, 0, 158, 117, "06-26", 190, 180, 190, 150),
    (102, 0, 158, 117, "06-27", 200, 170, 150, 210), (103, 0, 158, 117, "06-28", 90, 60, 180, 170),
    (104, 0, 158, 117, "06-29", 210, 120, 110, 100), (105, 0, 158, 117, "06-30", 160, 270, 200, 70),
    (106, 0, 158, 117, "07-01", 40, 100, 130, 80), (107, 0, 158, 834, "06-26", 60, 30, 90, 40),
    (108, 0, 158, 834, "06-27", 90, 90, 40, 60), (109, 0, 158, 834, "06-28", 40, 110, 120, 40),
    (110, 0, 158, 834, "06-29", 80, 100, 100, 40), (111, 0, 158, 834, "06-30", 40, 150, 70, 40),
    (112, 0, 158, 834, "07-01", 60, 80, 40, 80), (113, 0, 158, 834, "07-02", 50, 70, 90, 120),
    (114, 0, 161, 117, "06-26", 130, 90, 50, 80), (115, 0, 161, 117, "06-27", 80, 70, 30, 50),
    (116, 0, 161, 117, "06-28", 70, 40, 100, 20), (117, 0, 161, 117, "06-29", 60, 110, 20, 30),
    (118, 0, 161, 117, "07-02", 30, 60, 30, 40), (119, 0, 166, 117, "06-26", 170, 100, 140, 40),
    (120, 0, 166, 117, "06-27", 190, 100, 80, 20), (121, 0, 166, 117, "06-28", 110, 70, 100, 90),
    (122, 0, 166, 117, "06-29", 100, 70, 40, 60), (123, 0, 166, 117, "07-02", 90, 70, 20, 20),
)

# 嵌入随书 forms/01-shift.csv 与 01-next.csv（CC BY 4.0）商品 19 两店 06–22 时四班记录，
# 用于核验“缺货截断期零成交不能当成真实需求考卷评分”（注：sample.csv 本身已排除商品 19 及缺货店日）。
EMBEDDED_STOCKOUT_PAIR = (
    ("2024-06-26", 0, 128, 19, (110, 30, 20, 30), (0, 0, 0, 0)),
    ("2024-06-26", 0, 162, 19, (190, 0, 0, 0), (0, 4, 4, 4)),
    ("2024-06-27", 0, 128, 19, (50, 80, 60, 10), (0, 0, 0, 0)),
    ("2024-06-27", 0, 162, 19, (20, 50, 70, 30), (0, 0, 0, 0)),
)


def parse_hundredths(cell):
    """精确读到 0.01 销量指数点，避免二进制浮点舍入。"""
    match = re.fullmatch(r"([0-9]+)(?:[.]([0-9]{1,2})0*)?", cell.strip())
    if not match:
        raise ValueError(f"销量指数格式有误：{cell!r}")
    whole = int(match.group(1))
    frac = (match.group(2) or "").ljust(2, "0")
    return whole * 100 + int(frac)


def _embedded_dataset():
    series = defaultdict(dict)
    for _, city, store, product, mmdd, b0, b1, b2, b3 in EMBEDDED_SHIFTS:
        series[(city, store, product)][f"2024-{mmdd}"] = (b0, b1, b2, b3)
    pair = {
        (dt, city, store, prod): (sales, outs)
        for dt, city, store, prod, sales, outs in EMBEDDED_STOCKOUT_PAIR
    }
    return dict(series), pair


def load_dataset(standalone=False):
    """默认核对同目录 sample.csv 与 forms；独立单文件环境下自动回退至内嵌验证副本。"""
    emb_series, emb_pair = _embedded_dataset()
    sample_path = BASE / "sample.csv"
    shift_path = BASE / "forms" / "01-shift.csv"
    next_path = BASE / "forms" / "01-next.csv"
    if standalone or not sample_path.is_file():
        return emb_series, emb_pair, "内嵌最小样本（与 sample.csv 122 行同源）"

    raw_bytes = sample_path.read_bytes()
    digest = hashlib.sha256(raw_bytes).hexdigest()
    if digest != SAMPLE_CSV_SHA256:
        raise ValueError("sample.csv 校验值与随书原版不符，请恢复原文件或加 --standalone 运行")

    parsed_rows = []
    file_series = defaultdict(dict)
    expected_header = ["city", "store", "product", "date", *map(str, range(6, 22))]
    with sample_path.open(encoding="utf-8-sig", newline="") as handle:
        reader = csv.reader(handle, strict=True)
        if next(reader, None) != expected_header:
            raise ValueError("sample.csv 表头或 06–21 时列序不符")
        for line_no, row in enumerate(reader, 2):
            city, store, product = int(row[0]), int(row[1]), int(row[2])
            date = row[3]
            if date not in TRAIN_DATES + HOLDOUT_DATES:
                raise ValueError(f"sample.csv 第 {line_no} 行日期超出范围：{date}")
            hours = [parse_hundredths(cell) for cell in row[4:]]
            shifts = (
                sum(hours[0:4]),
                sum(hours[4:8]),
                sum(hours[8:12]),
                sum(hours[12:16]),
            )
            parsed_rows.append((line_no, city, store, product, date[5:], *shifts))
            file_series[(city, store, product)][date] = shifts

    if tuple(parsed_rows) != EMBEDDED_SHIFTS:
        raise ValueError("内嵌四班样本与 sample.csv 逐行汇总不一致")

    file_pair = dict(emb_pair)
    if shift_path.is_file() and next_path.is_file():
        checked_pair = {}
        for form_path in (shift_path, next_path):
            grouped = defaultdict(list)
            with form_path.open(encoding="utf-8-sig", newline="") as handle:
                for row in csv.DictReader(handle):
                    hour = int(row["起始小时"])
                    if 6 <= hour < 22:
                        key = (
                            row["日期"],
                            int(row["城市编号"]),
                            int(row["门店编号"]),
                            int(row["商品编号"]),
                        )
                        grouped[key].append((
                            hour,
                            parse_hundredths(row["销量指数"]),
                            int(row["缺货标记"]),
                        ))
            for key, items in grouped.items():
                items.sort()
                if [h for h, _, _ in items] != list(range(6, 22)):
                    raise ValueError(f"{form_path.name} 缺少 06–21 时完整小时序列")
                sales = tuple(sum(v[1] for v in items[i * 4:(i + 1) * 4]) for i in range(4))
                outs = tuple(sum(v[2] for v in items[i * 4:(i + 1) * 4]) for i in range(4))
                checked_pair[key] = (sales, outs)
        if checked_pair != emb_pair:
            raise ValueError("内嵌缺货对照记录与 forms/01-shift.csv、01-next.csv 不一致")
        file_pair = checked_pair
        source_note = "已核对随书 sample.csv（SHA-256 通过）及 forms/01-shift.csv、01-next.csv"
    else:
        source_note = "已核对随书 sample.csv（SHA-256 通过）；缺货对照使用内嵌同源副本"

    return dict(file_series), file_pair, source_note


def peer_curve(series_map, target_store, product, pool_keys, dates, pool_mode):
    """在 <= 分割日且整店剔除 target_store 的源门店池中拟合四班销量占比。"""
    if pool_mode not in ("same", "all"):
        raise ValueError("源池模式仅支持 same 或 all")
    peers = [
        key for key in pool_keys
        if key[1] != target_store and (pool_mode == "all" or key[2] == product)
    ]
    fallback_all = False
    if not peers:
        peers = [key for key in pool_keys if key[1] != target_store]
        fallback_all = True
    shift_totals = [0, 0, 0, 0]
    for key in peers:
        for dt in dates:
            day_shifts = series_map[key][dt]
            for idx in range(4):
                shift_totals[idx] += day_shifts[idx]
    grand_total = sum(shift_totals)
    if grand_total <= 0:
        raise ValueError("源门店池总销量为零，无法计算分班占比")
    shares = tuple(Fraction(val, grand_total) for val in shift_totals)
    return shares, tuple(shift_totals), peers, fallback_all


def fit_shrink_weight(series_map, target_store, local_days, pool_mode):
    """仅用非目标门店在 06-26..28 -> 06-29 的内部历史留出选出收缩权重 w。"""
    non_target_keys = [key for key in sorted(series_map) if key[1] != target_store]
    val_k = min(local_days, len(TRAIN_DATES) - 1)
    val_local_dates = TRAIN_DATES[:3][-val_k:]
    val_target_date = TRAIN_DATES[3]

    best_w = WEIGHT_GRID[0]
    best_loss = None
    losses = {}
    for weight in WEIGHT_GRID:
        total_abs_err = Fraction(0)
        for key in non_target_keys:
            psh, _, _, _ = peer_curve(
                series_map, key[1], key[2], non_target_keys, TRAIN_DATES[:3], pool_mode
            )
            loc_hist = [series_map[key][dt] for dt in val_local_dates]
            loc_tot = Fraction(sum(sum(b) for b in loc_hist), len(loc_hist))
            loc_mean = [Fraction(sum(b[i] for b in loc_hist), len(loc_hist)) for i in range(4)]
            truth_29 = series_map[key][val_target_date]
            for idx in range(4):
                pred = weight * loc_mean[idx] + (1 - weight) * (loc_tot * psh[idx])
                total_abs_err += abs(pred - truth_29[idx])
        losses[weight] = total_abs_err
        # 平手保留较小权重（更偏向跨店先验，与第 15 章选权平手约定一致）。
        if best_loss is None or total_abs_err < best_loss:
            best_loss = total_abs_err
            best_w = weight
    return best_w, losses


def predict_series(series_map, target_key, local_days=1, pool_mode="same"):
    """在固定分割日 2024-06-29 打烊后，为单个 (city, store, product) 生成四班预测。"""
    if not 1 <= local_days <= len(TRAIN_DATES):
        raise ValueError("local_days 须在 1 到 4 之间")
    visible_local_dates = TRAIN_DATES[-local_days:]
    loc_hist = [series_map[target_key][dt] for dt in visible_local_dates]
    local_total = Fraction(sum(sum(b) for b in loc_hist), len(loc_hist))
    local_mean = tuple(Fraction(sum(b[i] for b in loc_hist), len(loc_hist)) for i in range(4))

    non_target_keys = [key for key in sorted(series_map) if key[1] != target_key[1]]
    shares, peer_totals, peers, fallback_all = peer_curve(
        series_map, target_key[1], target_key[2], non_target_keys, TRAIN_DATES, pool_mode
    )
    weight, val_losses = fit_shrink_weight(
        series_map, target_key[1], local_days, pool_mode
    )

    flat_pred = tuple(local_total / 4 for _ in range(4))
    xfer_pred = tuple(local_total * shares[i] for i in range(4))
    shrk_pred = tuple(
        weight * local_mean[i] + (1 - weight) * xfer_pred[i] for i in range(4)
    )
    return {
        "key": target_key,
        "local_days": local_days,
        "visible_local_dates": visible_local_dates,
        "pool_mode": pool_mode,
        "peers": peers,
        "peer_totals": peer_totals,
        "shares": shares,
        "fallback_all": fallback_all,
        "weight": weight,
        "val_losses": val_losses,
        "local_total": local_total,
        "predictions": {
            "flat": flat_pred,
            "local": local_mean,
            "transfer": xfer_pred,
            "shrink": shrk_pred,
        },
    }


def verify_no_leakage(series_map, local_days=1, pool_mode="same"):
    """哨兵扰动检查：篡改留出期实售、目标店未用早先历史与同店异品记录，预测须纹丝不动。"""
    holdout_keys = sorted(
        key for key, days in series_map.items() if any(dt in days for dt in HOLDOUT_DATES)
    )
    baseline_plans = {
        key: predict_series(series_map, key, local_days, pool_mode) for key in holdout_keys
    }

    # 1) 篡改全部留出期记录为 99.99 点/班（9999 百分之一点）
    tampered_holdout = {
        key: {
            dt: ((9999, 9999, 9999, 9999) if dt in HOLDOUT_DATES else vals)
            for dt, vals in days.items()
        }
        for key, days in series_map.items()
    }
    for key in holdout_keys:
        checked = predict_series(tampered_holdout, key, local_days, pool_mode)
        if checked["predictions"] != baseline_plans[key]["predictions"] or (
            checked["weight"] != baseline_plans[key]["weight"]
        ):
            raise AssertionError(f"检测到跨期偷看：{key}")

    # 2) 逐个目标序列篡改同门店其他商品的全部记录，以及目标店窗口外的早先训练日
    unused_train = set(TRAIN_DATES[:-local_days])
    for key in holdout_keys:
        tampered_store = {}
        for ok, days in series_map.items():
            if ok[1] == key[1] and ok != key:
                tampered_store[ok] = {dt: (8888, 8888, 8888, 8888) for dt in days}
            elif ok == key and unused_train:
                tampered_store[ok] = {
                    dt: ((7777, 7777, 7777, 7777) if dt in unused_train else vals)
                    for dt, vals in days.items()
                }
            else:
                tampered_store[ok] = dict(days)
        checked = predict_series(tampered_store, key, local_days, pool_mode)
        if checked["predictions"] != baseline_plans[key]["predictions"] or (
            checked["weight"] != baseline_plans[key]["weight"]
        ):
            raise AssertionError(f"检测到同店跨品或窗外历史偷看：{key}")
    return True


def evaluate_holdout(series_map, local_days=1, pool_mode="same"):
    """在 2024-06-30..07-02 留出期上评测 4 种方法，返回总体与逐序列明细。"""
    verify_no_leakage(series_map, local_days, pool_mode)
    holdout_keys = sorted(
        key for key, days in series_map.items() if any(dt in days for dt in HOLDOUT_DATES)
    )
    all_errors = {m: [] for m in METHODS}
    per_series = []

    for key in holdout_keys:
        plan = predict_series(series_map, key, local_days, pool_mode)
        hold_dates = [dt for dt in HOLDOUT_DATES if dt in series_map[key]]
        ser_errs = {m: [] for m in METHODS}
        day_details = []
        for dt in hold_dates:
            truth = series_map[key][dt]
            day_details.append((dt, truth))
            for m in METHODS:
                preds = plan["predictions"][m]
                for idx in range(4):
                    err = preds[idx] - truth[idx]  # 单位：0.01 点
                    ser_errs[m].append(err)
                    all_errors[m].append(err)

        def metrics(err_list):
            mae = mean(abs(e) for e in err_list) / 100
            rmse = math.sqrt(mean((float(e) / 100) ** 2 for e in err_list))
            bias = mean(err_list) / 100
            return {"mae": float(mae), "rmse": rmse, "bias": float(bias)}

        ser_metrics = {m: metrics(ser_errs[m]) for m in METHODS}
        # 用精确有理数比较序列级 MAE，避免浮点尾差误判胜平负
        exact_mae = {
            m: Fraction(sum(abs(e) for e in ser_errs[m]), len(ser_errs[m]))
            for m in METHODS
        }
        per_series.append({
            "key": key,
            "plan": plan,
            "hold_dates": hold_dates,
            "day_details": day_details,
            "metrics": ser_metrics,
            "exact_mae": exact_mae,
        })

    overall = {}
    for m in METHODS:
        errs = all_errors[m]
        mae = float(Fraction(sum(abs(e) for e in errs), len(errs))) / 100
        rmse = math.sqrt(mean((float(e) / 100) ** 2 for e in errs))
        bias = float(Fraction(sum(errs), len(errs))) / 100
        wins = sum(s["exact_mae"][m] < s["exact_mae"]["local"] for s in per_series)
        ties = sum(s["exact_mae"][m] == s["exact_mae"]["local"] for s in per_series)
        losses = sum(s["exact_mae"][m] > s["exact_mae"]["local"] for s in per_series)
        overall[m] = {
            "mae": mae,
            "rmse": rmse,
            "bias": bias,
            "vs_local_wtl": (wins, ties, losses),
        }

    return {
        "local_days": local_days,
        "pool_mode": pool_mode,
        "train_series": len(series_map),
        "train_days": len(series_map) * len(TRAIN_DATES),
        "train_shifts": len(series_map) * len(TRAIN_DATES) * 4,
        "holdout_series": len(per_series),
        "unrated_series": len(series_map) - len(per_series),
        "holdout_days": sum(len(s["hold_dates"]) for s in per_series),
        "holdout_shifts": len(all_errors["local"]),
        "overall": overall,
        "series": per_series,
    }


def stockout_audit(pair_map):
    """核验商品 19 两店记录：展示把缺货截断零成交当成需求考卷会制造怎样的伪误差。"""
    s128_26, out128_26 = pair_map[("2024-06-26", 0, 128, 19)]
    s162_26, out162_26 = pair_map[("2024-06-26", 0, 162, 19)]
    s128_27, _ = pair_map[("2024-06-27", 0, 128, 19)]
    s162_27, _ = pair_map[("2024-06-27", 0, 162, 19)]

    tot_128_26 = sum(s128_26)
    tot_162_26 = sum(s162_26)
    # 假设有人无视缺货标记，把店 128 同日不断货四班占比迁到店 162 的 1.90 点总量上：
    transferred_26 = tuple(
        Fraction(tot_162_26 * s128_26[i], tot_128_26) for i in range(4)
    )
    pseudo_mae = float(
        Fraction(sum(abs(transferred_26[i] - s162_26[i]) for i in range(4)), 4)
    ) / 100
    tot_128_27 = sum(s128_27)
    tot_162_27 = sum(s162_27)
    transferred_27 = tuple(
        Fraction(tot_162_27 * s128_27[i], tot_128_27) for i in range(4)
    )
    clean_mae_27 = float(
        Fraction(sum(abs(transferred_27[i] - s162_27[i]) for i in range(4)), 4)
    ) / 100
    return {
        "s128_26": s128_26,
        "out128_26": out128_26,
        "s162_26": s162_26,
        "out162_26": out162_26,
        "s128_27": s128_27,
        "s162_27": s162_27,
        "transferred_26": transferred_26,
        "pseudo_mae_26": pseudo_mae,
        "transferred_27": transferred_27,
        "clean_mae_27": clean_mae_27,
    }


def _fmt_pts(hundredths_val, digits=2):
    val = float(hundredths_val) / 100
    return f"{val:.{digits}f}"


def print_case(series_map, store_id, product_id, local_days, pool_mode, reveal):
    target_key = (0, store_id, product_id)
    if target_key not in series_map:
        valid = ", ".join(f"{k[1]}/{k[2]}" for k in sorted(series_map))
        raise ValueError(f"未找到门店 {store_id} 商品 {product_id}。可选组合：{valid}")

    verify_no_leakage(series_map, local_days, pool_mode)
    plan = predict_series(series_map, target_key, local_days, pool_mode)
    pool_desc = "同品他店优先（无同品回退全池）" if pool_mode == "same" else "同城全部他店混池"

    print(f"单店复算 · 城市 0 店 {store_id} 商品 {product_id}")
    print(f"分割时点：{CUTOFF_DATE} 22:00｜本店可见历史：最近 {local_days} 天 {plan['visible_local_dates']}｜源池：{pool_desc}")
    print("班次顺序：" + "  ".join(SHIFTS))
    for dt in plan["visible_local_dates"]:
        vals = "  ".join(_fmt_pts(x) for x in series_map[target_key][dt])
        tot = _fmt_pts(sum(series_map[target_key][dt]))
        print(f"  本店可见 {dt}：{vals}（日合计 {tot} 点）")

    fb_note = "（独店商品，按预声明规则回退全部他店）" if plan["fallback_all"] else ""
    peer_names = ", ".join(f"{k[1]}/{k[2]}" for k in plan["peers"])
    peer_tots = "  ".join(_fmt_pts(x) for x in plan["peer_totals"])
    peer_sum = _fmt_pts(sum(plan["peer_totals"]))
    share_str = "  ".join(f"{float(s) * 100:.2f}%" for s in plan["shares"])
    print(f"  源门店池（整店剔除店 {store_id}，共 {len(plan['peers'])} 组）{fb_note}：{peer_names}")
    print(f"  源池四日四班累计：{peer_tots}（总计 {peer_sum} 点）")
    print(f"  源池拟合四班占比：{share_str}")

    loss_parts = ", ".join(
        f"w={w}: {_fmt_pts(loss)}" for w, loss in plan["val_losses"].items()
    )
    print(f"  源池内部留出（06-26..28 -> 06-29）选权绝对误差和：{loss_parts} -> 选定 w={plan['weight']}")
    print("分割日前锁定的四班预测（单位：点/班）：")
    for m in METHODS:
        p_str = "  ".join(_fmt_pts(x, 4) for x in plan["predictions"][m])
        print(f"  {METHOD_LABELS[m]:10s}：{p_str}")

    hold_dates = [dt for dt in HOLDOUT_DATES if dt in series_map[target_key]]
    if not reveal:
        print("当前为先猜模式（未打开 06-30..07-02 留出期实售）。先写下你的判断，再加 --reveal 核对误差。")
        return
    if not hold_dates:
        print("该序列在 06-30..07-02 无满足原价、无活动且无缺货筛选条件的留出记录，仅作训练源池，不伪造评分。")
        return

    print(f"留出期实售揭晓（共 {len(hold_dates)} 天、{len(hold_dates) * 4} 个班次）：")
    errs_by_m = {m: [] for m in METHODS}
    for dt in hold_dates:
        truth = series_map[target_key][dt]
        t_str = "  ".join(_fmt_pts(x) for x in truth)
        print(f"  实售 {dt}：{t_str}（日合计 {_fmt_pts(sum(truth))} 点）")
        for m in METHODS:
            for idx in range(4):
                errs_by_m[m].append(plan["predictions"][m][idx] - truth[idx])

    for m in METHODS:
        el = errs_by_m[m]
        mae = float(Fraction(sum(abs(e) for e in el), len(el))) / 100
        rmse = math.sqrt(mean((float(e) / 100) ** 2 for e in el))
        bias = float(Fraction(sum(el), len(el))) / 100
        print(f"  {METHOD_LABELS[m]:10s}｜MAE={mae:.4f} 点/班，RMSE={rmse:.4f} 点/班，Bias={bias:+.4f} 点/班")


def print_grid(series_map):
    print("四组单条件对照矩阵（固定分割日 2024-06-29，评估 15 组留出序列 / 26 店日 / 104 班次）：")
    print("条件组合                  四班平摊MAE  本店均值MAE  跨店迁移MAE(胜/平/负)  选权收缩MAE(胜/平/负)")
    for kd in (1, 4):
        for pm in ("same", "all"):
            res = evaluate_holdout(series_map, kd, pm)
            ov = res["overall"]
            x_w, x_t, x_l = ov["transfer"]["vs_local_wtl"]
            s_w, s_t, s_l = ov["shrink"]["vs_local_wtl"]
            tag = f"本地{kd}天 + {'同品优先' if pm == 'same' else '全池混借'}"
            print(
                f"{tag:22s}  {ov['flat']['mae']:11.4f}  {ov['local']['mae']:11.4f}  "
                f"{ov['transfer']['mae']:9.4f} ({x_w:2d}/{x_t:1d}/{x_l:1d})    "
                f"{ov['shrink']['mae']:9.4f} ({s_w:2d}/{s_t:1d}/{s_l:1d})"
            )


def print_stockout_report(pair_map):
    audit = stockout_audit(pair_map)
    print("缺货截断边界核查 · 城市 0 商品 19（店 128 无缺货 vs 店 162 连续 12 小时缺货，CC BY 4.0）：")
    s128 = "  ".join(_fmt_pts(x) for x in audit["s128_26"])
    s162 = "  ".join(_fmt_pts(x) for x in audit["s162_26"])
    print(f"  2024-06-26 店 128 四班实售：{s128}｜缺货小时数 {audit['out128_26']}")
    print(f"  2024-06-26 店 162 四班实售：{s162}｜缺货小时数 {audit['out162_26']}（10–22 时全标缺货）")
    tr26 = "  ".join(_fmt_pts(x, 4) for x in audit["transferred_26"])
    print(f"  若误把店 162 缺货期 0.00 当真实需求考卷，迁入店 128 分班曲线（{tr26}）会算出伪 MAE={audit['pseudo_mae_26']:.4f} 点/班；")
    s162_next = "  ".join(_fmt_pts(x) for x in audit["s162_27"])
    print(f"  而次日（2024-06-27）两店均无缺货时，店 162 四班实售为 {s162_next}（10 时后占 1.50/1.70=88.2%），跨店曲线 MAE={audit['clean_mae_27']:.4f} 点/班。")
    print("  结论：sample.csv 已排除带缺货标记的店日；缺货期零成交是观测截断而非已知零需求，不能当作需求考卷评分，也不能据此推算未观测需求、瓶数或利润。")


def print_summary(series_map, pair_map, local_days, pool_mode, source_note):
    res = evaluate_holdout(series_map, local_days, pool_mode)
    pool_desc = "同品他店优先（独店回退全池）" if pool_mode == "same" else "同城全部他店混池"

    print("FreshRetailNet-50K 四班分时曲线跨店迁移实验（Dingdong-Inc, Yangyang Wang 等 2025, CC BY 4.0）")
    print(f"数据核验：{source_note}")
    print(
        f"时间分割：训练 <= {CUTOFF_DATE}（{res['train_series']} 组序列，{res['train_days']} 店日，{res['train_shifts']} 班次）｜"
        f"留出 2024-06-30..07-02（{res['holdout_series']} 组可评，{res['holdout_days']} 店日，{res['holdout_shifts']} 班次；"
        f"另 {res['unrated_series']} 组留出期无合格原价无缺货记录，不入评分）"
    )
    print(f"防偷看自检：通过（留出期实售改 99.99、同店异品及窗外历史扰动后，全部预测与选权均不变）")
    print(f"当前条件：本店可见历史 LOCAL_DAYS={local_days} 天｜源门店池 POOL={pool_mode}（{pool_desc}）")
    print("\n整体留出期误差（单位：销量指数点/四小时班，仅评无缺货观测实售）：")
    for m in METHODS:
        ov = res["overall"][m]
        w, t, l = ov["vs_local_wtl"]
        wtl = "基准对照" if m == "local" else f"对本店均值 {w}胜/{t}平/{l}负"
        print(
            f"  {METHOD_LABELS[m]:10s}｜MAE={ov['mae']:.4f}，RMSE={ov['rmse']:.4f}，"
            f"Bias={ov['bias']:+.4f}｜{wtl}"
        )

    ranked = sorted(
        res["series"],
        key=lambda s: s["metrics"]["transfer"]["mae"] - s["metrics"]["local"]["mae"],
    )
    best = ranked[0]
    failing = [
        s for s in res["series"]
        if s["exact_mae"]["transfer"] > s["exact_mae"]["local"]
    ]
    failing.sort(
        key=lambda s: s["metrics"]["transfer"]["mae"] - s["metrics"]["local"]["mae"],
        reverse=True,
    )

    bk = best["key"]
    b_diff = best["metrics"]["transfer"]["mae"] - best["metrics"]["local"]["mae"]
    print(
        f"\n最大受益序列：店 {bk[1]} 商品 {bk[2]}（{len(best['hold_dates'])} 店日）｜"
        f"本店均值 MAE={best['metrics']['local']['mae']:.4f} -> 跨店迁移 MAE={best['metrics']['transfer']['mae']:.4f}（{b_diff:+.4f}），"
        f"选权收缩 MAE={best['metrics']['shrink']['mae']:.4f}"
    )
    print(f"跨店迁移失效反例（共 {len(failing)}/{res['holdout_series']} 组序列跨店迁移 MAE 高于本店均值）：")
    for item in failing:
        fk = item["key"]
        diff_x = item["metrics"]["transfer"]["mae"] - item["metrics"]["local"]["mae"]
        diff_s = item["metrics"]["shrink"]["mae"] - item["metrics"]["local"]["mae"]
        fb_tag = "，独店回退全池" if item["plan"]["fallback_all"] else ""
        print(
            f"  反例 · 店 {fk[1]:3d} 商品 {fk[2]:3d}（{len(item['hold_dates'])} 店日，w={item['plan']['weight']}{fb_tag}）｜"
            f"本店均值={item['metrics']['local']['mae']:.4f}，跨店迁移={item['metrics']['transfer']['mae']:.4f}（{diff_x:+.4f}），"
            f"选权收缩={item['metrics']['shrink']['mae']:.4f}（{diff_s:+.4f}）"
        )

    print()
    print_stockout_report(pair_map)
    print(
        "样本偏差与边界声明：样本仅取城市 0 训练期四天连续无缺货、原价无活动且日销量>=2.0 点的前 24 组编号（其中商品 117 占 11 组），"
        "偏向供货稳定高销量商品；销量指数已缩放，严禁换算瓶数、营收、利润或作因果外推。"
    )


def write_csv_table(series_map, out_stream):
    """输出 15 组留出序列在 4 组条件（LOCAL_DAYS in {1,4} x POOL in {same,all}）下的 60 行核对表。"""
    writer = csv.writer(out_stream, lineterminator="\n")
    writer.writerow([
        "city", "store", "product", "local_days", "pool", "peer_series",
        "fallback_all", "shrink_w", "holdout_days", "holdout_shifts",
        "local_daily_total", "mae_flat", "mae_local", "mae_transfer", "mae_shrink",
        "rmse_local", "rmse_transfer", "rmse_shrink",
        "diff_transfer_vs_local", "diff_shrink_vs_local", "verdict_transfer",
    ])
    for kd in (1, 4):
        for pm in ("same", "all"):
            res = evaluate_holdout(series_map, kd, pm)
            for item in res["series"]:
                city, store, prod = item["key"]
                plan = item["plan"]
                mt = item["metrics"]
                ex = item["exact_mae"]
                if ex["transfer"] < ex["local"]:
                    verdict = "迁移占优"
                elif ex["transfer"] > ex["local"]:
                    verdict = "迁移失效"
                else:
                    verdict = "打平"
                diff_x = float(ex["transfer"] - ex["local"]) / 100
                diff_s = float(ex["shrink"] - ex["local"]) / 100
                writer.writerow([
                    city, store, prod, kd, pm, len(plan["peers"]),
                    "yes" if plan["fallback_all"] else "no",
                    str(plan["weight"]),
                    len(item["hold_dates"]),
                    len(item["hold_dates"]) * 4,
                    f"{float(plan['local_total']) / 100:.4f}",
                    f"{mt['flat']['mae']:.4f}",
                    f"{mt['local']['mae']:.4f}",
                    f"{mt['transfer']['mae']:.4f}",
                    f"{mt['shrink']['mae']:.4f}",
                    f"{mt['local']['rmse']:.4f}",
                    f"{mt['transfer']['rmse']:.4f}",
                    f"{mt['shrink']['rmse']:.4f}",
                    f"{diff_x:+.4f}",
                    f"{diff_s:+.4f}",
                    verdict,
                ])


def build_json_payload(series_map, pair_map, local_days, pool_mode, source_note):
    res = evaluate_holdout(series_map, local_days, pool_mode)
    audit = stockout_audit(pair_map)
    return {
        "dataset": "Dingdong-Inc/FreshRetailNet-50K",
        "authors": "Yangyang Wang et al. (2025)",
        "license": "CC BY 4.0",
        "eval_parquet_sha256": EVAL_PARQUET_SHA256,
        "sample_csv_sha256": SAMPLE_CSV_SHA256,
        "source_verification": source_note,
        "cutoff_date": CUTOFF_DATE,
        "train_dates": list(TRAIN_DATES),
        "holdout_dates": list(HOLDOUT_DATES),
        "shifts": list(SHIFTS),
        "local_days": local_days,
        "pool_mode": pool_mode,
        "sample_counts": {
            "train_series": res["train_series"],
            "train_days": res["train_days"],
            "train_shifts": res["train_shifts"],
            "holdout_series": res["holdout_series"],
            "unrated_series": res["unrated_series"],
            "holdout_days": res["holdout_days"],
            "holdout_shifts": res["holdout_shifts"],
        },
        "overall": {
            m: {
                "mae": round(res["overall"][m]["mae"], 6),
                "rmse": round(res["overall"][m]["rmse"], 6),
                "bias": round(res["overall"][m]["bias"], 6),
                "vs_local_wtl": list(res["overall"][m]["vs_local_wtl"]),
            }
            for m in METHODS
        },
        "stockout_boundary": {
            "store_128_june26_shifts": [x / 100 for x in audit["s128_26"]],
            "store_162_june26_shifts": [x / 100 for x in audit["s162_26"]],
            "store_162_june26_out_hours": list(audit["out162_26"]),
            "pseudo_mae_if_stockout_treated_as_demand": round(audit["pseudo_mae_26"], 6),
            "june27_no_stockout_mae": round(audit["clean_mae_27"], 6),
        },
    }


def main(argv=None):
    parser = argparse.ArgumentParser(
        description="FreshRetailNet-50K 四班分时曲线跨店迁移与时间留出实验（Python 3.11 标准库）"
    )
    parser.add_argument(
        "--local-days", type=int, choices=(1, 2, 3, 4), default=1,
        help="目标门店在分割日前可见的最近历史天数（默认 1，即仅 2024-06-29；可改 4 对照）",
    )
    parser.add_argument(
        "--pool", choices=("same", "all"), default="same",
        help="跨店源池范围：same 为同商品他店优先（默认），all 为同城全部他店混池",
    )
    parser.add_argument(
        "--case", nargs=2, type=int, metavar=("STORE", "PRODUCT"),
        help="查看指定门店和商品的四班预测与复算过程，例如 --case 1 114 或 --case 59 834",
    )
    case_mode = parser.add_mutually_exclusive_group()
    case_mode.add_argument(
        "--guess", action="store_true",
        help="配合 --case 使用：只展示 2024-06-29 分割日前可见输入与锁定预测，不揭晓留出期实售",
    )
    case_mode.add_argument(
        "--reveal", action="store_true",
        help="配合 --case 使用：揭晓 2024-06-30..07-02 留出期实售并核对误差",
    )
    output_mode = parser.add_mutually_exclusive_group()
    output_mode.add_argument(
        "--compare-grid", action="store_true",
        help="并排打印 LOCAL_DAYS={1,4} 与 POOL={same,all} 四组条件切换结果",
    )
    output_mode.add_argument(
        "--stockout-audit", action="store_true",
        help="单独打印店 128 与店 162 商品 19 的缺货截断边界核查",
    )
    output_mode.add_argument(
        "--csv", action="store_true",
        help="输出 15 组留出序列在四组条件下的 60 行 CSV 成绩核对表",
    )
    output_mode.add_argument(
        "--json", action="store_true",
        help="输出当前条件下的 JSON 汇总结果",
    )
    parser.add_argument(
        "--standalone", action="store_true",
        help="强制使用脚本内嵌的已验证最小样本运行（模拟单文件脱离主包环境）",
    )
    args = parser.parse_args(argv)

    if (args.guess or args.reveal) and not args.case:
        parser.error("--guess 与 --reveal 需配合 --case STORE PRODUCT 使用")

    series_map, pair_map, source_note = load_dataset(standalone=args.standalone)

    if args.csv:
        write_csv_table(series_map, sys.stdout)
    elif args.json:
        payload = build_json_payload(
            series_map, pair_map, args.local_days, args.pool, source_note
        )
        print(json.dumps(payload, ensure_ascii=False, indent=2))
    elif args.compare_grid:
        print_grid(series_map)
    elif args.stockout_audit:
        print_stockout_report(pair_map)
    elif args.case:
        store_id, product_id = args.case
        show_reveal = True if args.reveal else (not args.guess)
        print_case(
            series_map, store_id, product_id, args.local_days, args.pool, show_reveal
        )
    else:
        print_summary(series_map, pair_map, args.local_days, args.pool, source_note)


if __name__ == "__main__":
    try:
        main()
    except (ValueError, AssertionError) as exc:
        sys.exit(f"核查未通过：{exc}")
