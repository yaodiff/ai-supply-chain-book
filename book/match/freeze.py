"""仅复核需求生成过程。评测直接读冻结副本。"""
from random import Random

from common import scenario


def generate():
    cases = {"DEV": scenario()["demand"]}
    for i in range(1, 21):
        rng = Random(140000 + i)
        shift = rng.randint(-2, 2)
        cases[f"H{i:02d}"] = [
            (8, 9, 8, 10, 12, 16, 15)[d % 7] + shift + rng.randint(-4, 4)
            for d in range(30)
        ]
    cases["S01"] = [10] * 10 + [28] * 8 + [2] * 12
    cases["S02"] = [10] * 12 + [0] * 7 + [18] * 11
    return cases
