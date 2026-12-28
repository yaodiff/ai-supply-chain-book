"""槐荫小铺的合成教学样例。货量以瓶计，金额以分计，订单按箱。"""

HISTORY = (8, 9, 7, 9, 11, 16, 15, 8, 8, 9, 10, 12, 15, 14,
           7, 9, 8, 10, 11, 17, 16, 8, 10, 8, 9, 12, 16, 15)
_DEMO = (9, 8, 10, 7, 12, 17, 15, 8, 9, 9, 10, 13, 19, 15, 8,
         10, 7, 11, 13, 18, 17, 8, 8, 9, 10, 12, 16, 15, 9, 8)


def scenario(demand=None):
    """生成独立的教学场景。只有模拟器能读取完整需求。"""
    return dict(history=list(HISTORY), demand=list(_DEMO if demand is None else demand),
                cash_cents=100_000, stock=24, box=6, cost_cents=600,
                price_cents=1_000, salvage_cents=200, lead_days=2, pay_days=3,
                life_days=5)
