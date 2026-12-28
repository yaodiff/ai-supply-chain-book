# %% [markdown]
# # 一箱，还是两箱？
#
# 槐荫小铺还有 **24 瓶**酸奶，订一箱有 6 瓶，要占用 36 元。今天下单，第 3 天早上到，第 4 天开卖前付款。先在纸上写下你会订几箱。
#
# 这份笔记本能单独运行。所有数据都是**教学合成值**。用 Python 3.11 从上往下运行，不需要下载数据。先把 **`DEPTH`** 设成 1，看到月底后再改成 3，从头重跑。每次只动一个条件。

# %%
DEPTH = 1             # 沿着一次预测，最多问几个分组问题？试 1、2、3
MONTH = "H02"         # 先用 H02。写下你的预判，再换 H01。
assert type(DEPTH) is int and DEPTH in {1, 2, 3}
assert MONTH in {"H02", "H01"}

from math import ceil
from statistics import mean

# 每行七天。销售为零也要记，没货时没卖出的部分我们看不到。
HISTORY = (
    8, 9, 7, 9, 11, 16, 15,
    8, 8, 9, 10, 12, 15, 14,
    7, 9, 8, 10, 11, 17, 16,
    8, 10, 8, 9, 12, 16, 15,
)
print("最近七天", HISTORY[-7:], "平均每天售出", round(mean(HISTORY[-7:]), 2), "瓶")

# %% [markdown]
# ## 1　把 28 天变成 21 个题目
#
# 假装回到过去，用当时能看到的数去猜某天实售。下标从 0 开始。要提前三步预测，若目标下标是 7，最近一次可见的下标是 4，不能偷用 5、6。第一周没有上周可查，余下 21 天可以出题。
#
# 下面每行分别记下**七天周期中的位置、当时最后一笔实售、上周同日实售**，再附当时还未知、今天已知的实售作为答案。真正要预测的那天没有答案。

# %%
def examples(history, step):
    def known(i):
        return i % 7, history[i - step], history[i - 7]
    rows = [(known(i), history[i]) for i in range(7, len(history))]
    return rows, known(len(history) + step - 1)

rows, query = examples(HISTORY, 3)
print("训练行数", len(rows), "第一行", rows[0], "后天要查的三个数", query)

# %% [markdown]
# ## 2　为什么先问这个问题？
#
# 猜一个数时，把每个误差平方后相加，报组内均值会让总和最小。把相近的日子分在一起，看看这个总和能降多少。用“七天中的位置 ≤ 4”试切一次，再交给程序遍历可行的切法。每边至少留下三条记录，分数相同就保留先试的那一刀。

# %%
fields = ("周期位置", "最近一次实售", "上周同日实售")

def average(group):
    return sum(y for x, y in group) / len(group)

def loss(group):
    center = average(group)
    return sum((y - center)**2 for x, y in group)

def divide(group, j, t):
    return ([r for r in group if r[0][j] <= t],
            [r for r in group if r[0][j] > t])

left, right = divide(rows, 0, 4)
print("分组前", round(loss(rows), 2), "分组后", round(loss(left) + loss(right), 2), "平方瓶")
print("两边分别有", len(left), "和", len(right), "条记录")

# %% [markdown]
# 两个子组分别有 L、R 条记录，均值是 a、b。把平方展开，误差下降量为 **L × R × (a − b)² ÷ (L + R)**。下面用分数精确比较同一层的候选。零增益时停止。对同一个问题，只沿着要预测的那一边继续训练。

# %%
from fractions import Fraction

def best_cut(group):
    best, choice = 0, None
    for j in range(3):
        for t in sorted({x[j] for x, y in group}):
            a, b = divide(group, j, t)
            na, nb = len(a), len(b)
            if min(na, nb) < 3:
                continue
            sa, sb = sum(y for x, y in a), sum(y for x, y in b)
            gain = Fraction((nb*sa - na*sb)**2, na*nb*(na+nb))
            if gain > best:
                best, choice = gain, (j, t, a, b)
    return choice, best

def predict_one(history, step, depth, trace=False):
    group, x = examples(history, step)
    for _ in range(depth):
        cut, gain = best_cut(group)
        if cut is None:
            break
        j, t, a, b = cut
        go_left = x[j] <= t
        group = a if go_left else b
        if trace:
            print(f"{fields[j]} ≤ {t}？查到 {x[j]}，走{'左' if go_left else '右'}边。"
                  f"留下 {len(group)} 行，分组让平方误差和少了 {float(gain):.2f}。")
    if trace:
        print("这一组的实售", [y for _, y in group], "均值", round(average(group), 3))
    return average(group)

def tree(history, depth):
    return tuple(predict_one(history, s, depth) for s in (1, 2, 3))

def baseline(history):
    return (mean(history[-7:]),) * 3

predict_one(HISTORY, 3, DEPTH, trace=True)
print("今天、明天、后天各自训练", [round(v, 3) for v in tree(HISTORY, DEPTH)])

# %% [markdown]
# ## 3　先算缺口，再向上取整
#
# 前两天先卖原有的 24 瓶。到货前若已卖光，没买到的人不会排队到后天。首日现货还有五天可卖。账户有 1,000 元，按整箱至多能下 27 箱。改深度后，预测变了，箱数一定跟着变吗？

# %%
def first_order(path):
    left = max(0, 24 - path[0] - path[1])
    gap = round(max(0, path[2] - left), 9)
    return left, gap, min(1000 // 36, ceil(gap / 6))

for name, path in [("七日均值", baseline(HISTORY)), ("你的树", tree(HISTORY, DEPTH))]:
    left, gap, boxes = first_order(path)
    print(f"{name}　到货前余 {left:.2f} 瓶，缺 {gap:.2f} 瓶，签 {boxes} 箱，占用 {36*boxes} 元")

# %% [markdown]
# ## 4　拿同一条客流开两家店
#
# 先写下看法。树在这一个月会多赚吗？为什么？每家店每个早晨只能看到**自己截至昨天的实售**。模拟器在签完单以后才揭示当天有多少人要买。缺货使实售低于需求，明天的训练样本也跟着变。
#
# 按到店日记每批货。到店当天算第一天，第五天打烊后下架。先卖最早到的货。每瓶卖 10 元，期末余货和在途按每瓶 2 元结算，欠供应商的钱仍要扣掉。两家店的开局净资产都是 1,048 元。

# %%
# 账本用合成客流结算。不要把这份表传给预测函数。
customers = {'H01': [8,
         12,
         11,
         8,
         9,
         13,
         20,
         7,
         8,
         6,
         12,
         16,
         19,
         20,
         9,
         9,
         10,
         9,
         17,
         21,
         15,
         5,
         9,
         10,
         12,
         17,
         18,
         19,
         13,
         8],
 'H02': [12,
         8,
         14,
         16,
         12,
         19,
         13,
         14,
         8,
         13,
         13,
         18,
         19,
         14,
         14,
         15,
         12,
         13,
         15,
         18,
         14,
         12,
         12,
         11,
         13,
         15,
         14,
         14,
         10,
         11]}

def sell(lots, day, need):
    sold = 0
    for start in sorted(lots):
        if start <= day < start + 5:
            used = min(need - sold, lots[start])
            lots[start] -= used
            sold += used
    return sold

def month(code, predict):
    sales, lots, bills = list(HISTORY), {1: 24}, {}
    cash, wasted, log = 1000, 0, []
    for day in range(1, 31):
        cash -= bills.pop(day, 0)
        cap = (cash - sum(bills.values())) // 36
        path = predict(tuple(sales))
        copy = lots.copy()
        for offset in (0, 1):
            sell(copy, day + offset, path[offset])
        old = sum(q for s, q in copy.items() if s <= day + 2 < s + 5)
        gap = round(max(0, path[2] - old), 9)
        boxes = min(cap, ceil(gap / 6))
        lots[day+2] = boxes * 6
        bills[day+3] = 36 * boxes

        need = customers[code][day - 1]
        sold = sell(lots, day, need)
        sales.append(sold)
        cash += sold * 10
        wasted += lots.pop(day - 4, 0)
        log.append((boxes, sold, need - sold, path[2]))
    stock, debt = sum(lots.values()), sum(bills.values())
    profit = cash + 2*stock - debt - 1048
    bought = 6*sum(row[0] for row in log)
    assert 24 + bought == sum(sales[28:]) + wasted + stock
    assert profit == 10*sum(sales[28:]) - 6*bought + 2*(stock-24)
    return log, profit, wasted, stock

# %% [markdown]
# ## 5　找出第一张不同的单
#
# 用第 1 到 28 天早晨报出的后天预测，和第 3 到 30 天的模拟需求对齐，计算平均绝对误差。只有模拟器事后知道实际需求。另看缺货、报废和净增。只看一个分数，可能会漏掉经营代价。

# %%
def report(name, run):
    log, net, wasted, stock = run
    shortage = sum(row[2] for row in log)
    errors = [abs(row[3] - y) for row, y in zip(log[:28], customers[MONTH][2:], strict=True)]
    print(f"{name}　误差 {mean(errors):.3f} 瓶，缺 {shortage} 瓶，报废 {wasted} 瓶，"
          f"余货含在途 {stock} 瓶，净增 {net:+} 元")

ref = month(MONTH, baseline)
trial = month(MONTH, lambda h: tree(h, DEPTH))
print("教学月", MONTH)
report("七日均值", ref)
report(f"最多分 {DEPTH} 次", trial)
for day, (a, b) in enumerate(zip(ref[0], trial[0]), 1):
    if a[0] != b[0]:
        print(f"第 {day} 天首次下单不同，均值订 {a[0]} 箱，你的树订 {b[0]} 箱。")
        break
else:
    print("两种办法每天的订箱数相同。")

# %% [markdown]
# ## 6　这笔差额有多少来自首单？
#
# 首日按均值订两箱，改用树只订一箱。先写下你猜的方向，月底会多赚还是少赚？试着把第 2 天起的补货规则固定下来，先都用均值，再都用树。规则相同，两家店随后看到的库存和实售仍可能不同。每行用一箱那家店的净增减去两箱那家店的净增。

# %%
def only_first(h):
    return tree(h, DEPTH) if len(h) == len(HISTORY) else baseline(h)

def after_first(h):
    return baseline(h) if len(h) == len(HISTORY) else tree(h, DEPTH)

one = month(MONTH, only_first)
later = month(MONTH, after_first)
for rule, two, single in [("七日均值", ref, one), ("树", later, trial)]:
    assert (two[0][0][0], single[0][0][0]) == (2, 1)
    print(f"此后都用{rule}　首单两箱 {two[1]:+} 元，一箱 {single[1]:+} 元，"
          f"少订一箱带来的月末差额 {single[1]-two[1]:+} 元")
    sold = sum(b[1]-a[1] for a, b in zip(two[0], single[0], strict=True))
    boxes = sum(b[0]-a[0] for a, b in zip(two[0], single[0], strict=True))
    rest = single[3] - two[3]
    print(f"　全月销售收入 {10*sold:+} 元，减去进货款的影响 {-36*boxes:+} 元，"
          f"期末余货与在途折价差 {2*rest:+} 元")
    assert 10*sold - 36*boxes + 2*rest == single[1]-two[1]
print(f"从全月均值换到全月树，月末差额 {trial[1]-ref[1]:+} 元")

# %% [markdown]
# 再试一次。先只改第一格里的 `DEPTH`，整本重跑，找出“第一天箱数没变，月末结果却变了”的一对设置。然后把 `MONTH` 换成 `"H01"`，保留刚才的设置。把你的结论写成一句附条件的话，交代你比较的是哪两个账本。
#
# 这两个教学月都已经用于讲解。要证明能推广到新门店，还需要事先固定做法，换一批未见过的记录。更多对照见第 14 章。
