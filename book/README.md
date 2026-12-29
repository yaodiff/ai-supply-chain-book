# 动手学 AI 供应链

**昨天卖了 15 瓶酸奶，今天要不要再订一箱？**

订多了会过期，订少了顾客白跑一趟。AI 可以帮你猜明天卖几瓶，可猜得更准，月底不一定赚得更多。

这本书有 34 道这样的经营题，从一家小店、十家连锁，写到二手车场。每道题都先给你当时能看到的材料，等你做完决定，再揭开后来发生的事。你会用到 AI，也会看到它在哪里帮不上忙。

读前几章，会加减乘除就够了。想改代码，再装 Python。

## 从这里开始

**先订一箱酸奶。** 打开网页版，柜里有 24 瓶，今天订的货后天才到。选个箱数，签单，看看后天有没有人空手离开。大约一分钟。

然后读[第 03 章](orders/03.md)，弄清刚才为什么会缺货或剩货。再读[第 14 章](match/14.md)，看换一种 AI 预测，月底到底多赚还是少赚。

## 接着读什么

| 你关心的事 | 按这个顺序读 |
| --- | --- |
| 管一家店 | [账上有货却买不到](shelf/02.md) → [今天订几箱](orders/03.md) → [月底钱去哪了](ledger/04.md) → [安全库存留几天](buffer/19.md) |
| 管很多家店 | [跨店调货](network/07.md) → [缺货时先给谁](network/08.md) → [每天送还是隔天送](freight/20.md) → [主仓停了怎么办](reserve/24.md) |
| 管二手车 | [最多出多少钱收](cars/10.md) → [降价还是再等](cars/11.md) → [没卖掉的车怎么算](appraisal/27.md) → [收贵的还是便宜的](portfolio/28.md) |
| 判断 AI 值不值得用 | [预测和订法谁在赚钱](match/14.md) → [报价让 AI 来读](quotes/12.md) → [错单谁来拦](guard/13.md) → [助手早上先查什么](assistantcase/30.md) |

## 想亲手比一比

网页版的「实验」里可以直接玩，不用写代码：

- **新手挑战**　先用 12 个月练手，再拿没见过的 100 个月检验你的订法。
- **四种模型**　同一家店换四种预测方法，看谁月底赚得多。
- **供货合同**　缺货要赔钱时，该换模型，还是多备几瓶？

想改代码，从这几份笔记本里选：[自己训练一棵树](match/first_tree.ipynb)、[自己写订货规则](labs/duel.ipynb)、[比较四种模型](labs/advanced.ipynb)、[改赔付合同](labs/contract.ipynb)。下载时请保留整个文件夹，它们要用到旁边的文件。

## 三十四个经营决定

| 章 | 今天遇到的事 | 要交的单据 |
| --- | --- | --- |
| 01 | [两家店卖得一样多，真的一样好卖吗？](demand/01.md) | [补货证据](demand/forms/01-blank.csv) |
| 02 | [账上有货，顾客怎么还买不到？](shelf/02.md) | [盘点差异](shelf/forms/02-blank.csv) |
| 03 | [开门前，今天该订几箱？](orders/03.md) | [首单对照](orders/forms/03-first-blank.csv) · [整箱订货](orders/forms/03-blank.csv) |
| 04 | [卖得挺好，月底钱去哪了？](ledger/04.md) | [现金月结](ledger/forms/04-blank.csv) · 纸笔 |
| 05 | [面包明天烤多少？](fresh/05.md) | [明日备货](fresh/forms/05-blank.csv) |
| 06 | [先卖哪一批，能少扔几箱？](fresh/06.md) | [批次出库](fresh/forms/06-blank.csv) |
| 07 | [乙、丙还是不派车？](network/07.md) | [跨店调货](network/forms/07-blank.csv) |
| 08 | [货只到了一半，先给哪家店？](network/08.md) | [限量分货](network/forms/08-blank.csv) |
| 09 | [甲店多赚十元，公司为什么反而少赚？](network/09.md) | [总部对账](network/forms/09-blank.csv) · 纸笔 |
| 10 | [标价十万元，最多出多少钱收？](cars/10.md) | [收车报价](cars/forms/10-blank.csv) |
| 11 | [降价五千，还是再等两周？](cars/11.md) | [库龄与调价](cars/forms/11-blank.csv) |
| 12 | [供应商报价便宜五个点，要换吗？](quotes/12.md) | [采购比价](quotes/forms/12-blank.csv) |
| 13 | [重复下单，谁来拦？](guard/13.md) | [异常拦截](guard/forms/13-blank.csv) |
| 14 | [赚到的钱来自预测，还是订货方法？](match/14.md) | [四组成绩](match/forms/14-blank.csv) · [第二天的两张单](match/forms/14-day2-blank.csv) |
| 15 | [十店能共用畅销榜吗？](assort/15.md) | [分店选品](assort/forms/15-blank.csv) |
| 16 | [货架只有一米，谁上架？](assort/16.md) | [货架陈列](assort/forms/16-blank.csv) |
| 17 | [晚七点要不要降价？](bakery/17.md) | [晚间折价](bakery/forms/17-blank.csv) |
| 18 | [销量翻倍，追不追单？](bakery/18.md) | [追单判断](bakery/forms/18-blank.csv) · 纸笔 |
| 19 | [安全库存留几天？](buffer/19.md) | [补货点](buffer/forms/19-blank.csv) |
| 20 | [每天送还是隔天送？](freight/20.md) | [发车计划](freight/forms/20-blank.csv) |
| 21 | [多卖一箱，为何工厂多排一车？](freight/21.md) | [四级订单](freight/forms/21-blank.csv) · 纸笔 |
| 22 | [千家店在哪开仓？](hub/22.md) | [仓网选址](hub/forms/22-blank.csv) |
| 23 | [货放仓里还是店里？](reserve/23.md) | [库存分配](reserve/forms/23-blank.csv) |
| 24 | [一个仓停摆能扛几天？](reserve/24.md) | [停仓应急](reserve/forms/24-blank.csv) |
| 25 | [一笔预算，扩店还是扩仓？](capital/25.md) | [投资建议](capital/forms/25-blank.csv) · 纸笔 |
| 26 | [一车一况，怎么挑可比车？](appraisal/26.md) | [可比车筛选](appraisal/forms/26-blank.csv) |
| 27 | [没卖掉的车怎么算周转？](appraisal/27.md) | [未售周转](appraisal/forms/27-blank.csv) |
| 28 | [收一台贵车还是几台便宜车？](portfolio/28.md) | [收车组合](portfolio/forms/28-blank.csv) |
| 29 | [零食和车的压货风险差在哪？](capital/29.md) | [退出清算](capital/forms/29-blank.csv) · 纸笔 |
| 30 | [助手早上先查什么？](assistantcase/30.md) | [早班核查](assistantcase/forms/30-blank.csv) |
| 31 | [店长与采购意见冲突，谁决定？](assistantcase/31.md) | [审批与撤回](assistantcase/forms/31-blank.csv) · 纸笔 |
| 32 | [换个城市还能照抄吗？](migration/32.md) | [新城派车](migration/forms/32-blank.csv) · 纸笔 |
| 33 | [每天更新准时率，派车决定会更好吗？](arrival/33.md) | [逐日派车](arrival/forms/33-blank.csv) |
| 34 | [没派过的车，能从签收单算出值不值吗？](arrival/34.md) | [换规则核算](arrival/forms/34-blank.csv) |

## 用命令行核账

下面几节给想用 Python 复算的读者。只读书、玩网页可以跳过。

### 不装第三方包，先跑一个例子

把整份资料解压到本机，在含有本文件和 `demo.py` 的目录下使用 Python 3.11。以下三行分别演示教学月、只改第一笔订单、换月后再做同样的改变。Windows 可把 `python3` 换成 `py -3.11`。

```bash
python3 demo.py
python3 demo.py --day 1 --boxes 2
python3 demo.py --case H02 --day 1 --boxes 2
```

想自己出题，可以把 `--case` 后面的局号换成 `H01` 至 `H20` 中任意一个编号，或用 `S01`、`S02` 看极端需求。加上 `--valuation cost`，库存就改按进价估值。改动只在内存生效，不写入门店系统。

### 从第一张回单开始核账

在酸奶店、十店或车场签过一天，就能点「看日账」查当天明细。拿第 4 天自己的累计数减去第 3 天的累计数，和只改第 4 天的决定再比较，回答的是两个问题。[第 04 章](ledger/04.md)末尾提供三组成对的日账和[复算程序](ledger/cash.py)，可以任选一组对照，也可以换成自己导出的 CSV。

打开解压后的 `book/ledger` 文件夹，在里面试十店 C07。前三天相同，第四天从停发改成庚店发往戊店。原单在前，改单在后，程序会用改单减原单。

```sh
python3 cash.py forms/C07-d4-hold.csv forms/C07-d4-send.csv --day 4
```

再反过来算，从发车改成停发。哪一个数会变号？

```sh
python3 cash.py forms/C07-d4-send.csv forms/C07-d4-hold.csv --day 4
```

换用自己的账，改名前请核对下载时的局号。把数字 4 换成改签日，程序就只核到那一天。若提前改过别的单，先看两份账最早从哪天不同。想看第 4 天的影响还能留多久，在同一目录运行 `python3 trail.py 6`，再试 `python3 trail.py 90 --model`。[续签核算](ledger/trail.py)用四份固定日账，第 5 天起分别按书中规则、需求与晚到估计继续。不加选项时沿用书中规则。做完回到上一级 `book` 文件夹。

### 核对自己的酸奶店日账

签满 30 天，在对局中点「导出日账」。把原始 CSV 放到 `demo.py` 旁，按局号与实际文件名运行。网页酸奶店有 H02、H01 和 DEV 三局。

```sh
python3 -B demo.py --case H02 --check-ledger "H02-经营日账.csv"
```

程序从「决定」一列读订单，重算你的结账明细、现金、库存和三方累计净增。保留原表头、行序与数字格式。先找你与回归树从领先变为持平或落后的那天，再按当天的实售、订货和报废核差额。只核账目是否相符，签单理由留给自己判断。

### 做完一道题，把时间拉长

| 你在等什么 | 先算一笔 | 再往后查 |
| --- | --- | --- |
| 单店的 30 天 | [第一笔订货](orders/03.md)动了几箱 | [第 14 章](match/14.md)换月后，利润和服务还能同时过关吗？ |
| 十店的 90 天 | [丙店给甲店发一箱](chain90/README.md)，车费 12 元 | 丁店第 75 天在途的货，能算进当天销量吗？ |
| 车场的 180 天 | [两张挂牌单](lot180/README.md)相隔一周调价 | 第 33 天腾出车位，下一辆车什么时候才能接上？ |

后两项是独立附加练习，均用合成情景。第一条命令看十店第 7 局，第二条看车场第 5 局。想先手算，直接点相应题面即可。

```bash
python3 -B -m chain90 --case 7 --day 75
python3 -B -m lot180 --case 5 --detail
```

## 这些数字可以说明什么

第 01 章和跨店分时预测实验取自叮咚的 [FreshRetailNet-50K](https://huggingface.co/datasets/Dingdong-Inc/FreshRetailNet-50K) 公开数据。销量指数经过缩放，不能拿来直接算钱。其他门店、车辆和订单是教学情景，模型与规则在这些条件下的表现不代表真实门店的利润。第 12、13、30、31 章用离线回放或纸笔推演展示怎样读单、复核、拦截和撤回，没有向在线大语言模型发送单据，也未测量真实调用质量、费用或延迟。

[全书合订 Markdown](动手学AI供应链.md) · [数据、核算与复现说明](SOURCES.md) · [怎样补充一个案例](CONTRIBUTING.md)
