# 从这里开始 · 学习路线与打开说明

这是一份**可以亲手签单、用账本检验模型**的供应链互动读本与实验包。你不需要先背公式或配置云端环境——先替街角酸奶店签下第一张补货单，看看两天后货架是卖空还是压货，再去和模型对账。

> **重要提醒：GitHub 普通文件预览不可直接运行**
> 在 GitHub 网页上直接点开 `try.html` 或 `index.html`，页面只会展示 HTML 源代码，按钮无法点击；直接点开 `.ipynb` 笔记本也只是静态预览，无法改参数重跑。想直接玩，请打开[在线试玩](https://yaodiff.github.io/ai-supply-chain-book/try.html)或[在线全书](https://yaodiff.github.io/ai-supply-chain-book/)。想断网用或改代码，**请先把项目下载解压（或克隆）到你自己的电脑上再打开。**
> 网页操作都在你自己的浏览器里计算，代码复算在你自己的电脑上完成，不会上传你填的内容。

---

## 一、打开网页的两种方式（均无需安装软件）

### 1. 完全离线打开（推荐新手，断网可用）

把项目压缩包解压到任意本地文件夹（保持文件夹内的相对目录不变）：

- **1 分钟首单试玩**：双击打开根目录的 [try.html](try.html)
  面对 **24 瓶现货、6 瓶一箱、两天交期**，选一个整箱数签单，直观查看后天货架的缺货或余货变化，结束后一键进入百月挑战。
- **完整离线互动书**：双击打开根目录的 [index.html](index.html)
  包含 **酸奶店 30 天**、**十店 90 天**、**车场 180 天** 三场连续经营对局、34 章正文读本，以及顶栏「经营实验室」（新手挑战直达相对路径：`index.html#lab-duel`）。

### 2. 可选本地静态托管（适合习惯用本地 HTTP 地址打开的读者）

`try.html` 与 `index.html` 都是零后端依赖、零外链请求的纯静态文件。如果你希望固定浏览器本地地址或测试静态托管效果，可在解压后的项目根目录打开终端，用本机自带的 Python 启动仅本机可见的静态服务：

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

启动后在本机浏览器访问（仅绑定 `127.0.0.1` 回环地址，不对外网开放）：

- 首单试玩：`http://127.0.0.1:8000/try.html`
- 百月挑战：`http://127.0.0.1:8000/index.html#lab-duel`
- 四模型补货对照：`http://127.0.0.1:8000/index.html#lab-models`
- [供货合同实验](index.html#lab-contract)　先定失约赔付，再比较换模型和多备货。
- 完整离线书首页：`http://127.0.0.1:8000/index.html`

---

## 二、按你的目标选一条路线

### 路线 1 · 新手零代码路线（只用浏览器，约 15–30 分钟）

1. **先签一单看货架（约 1 分钟）**
   打开 [try.html](try.html)，分别试试订 `1 箱` 和 `2 箱`：为什么前三天刚好够卖的订法，放到整月未必更赚？
2. **百月盲测挑战（约 10 分钟）**
   从试玩页点「进百月挑战」打开 [index.html#lab-duel](index.html#lab-duel)（配套阅读 [十分钟练习](book/labs/start.md)）。选一种预测深度和 0–12 瓶安全余量，先在 **12 个练习月**试跑，再锁定提交到 **100 个新月份**，和固定对手「三层树 + 6 瓶」比月均净增与 95% 服务达标月数。
3. **四模型、供货合同与三场对局**
   - 想知道哪一步更值，打开[换模型，还是多备货？](index.html#lab-contract)。先练后签，再沿着同一个月的两笔账核对赔付。第 4 批看过就算复盘。
   - 在经营实验室打开第二个实验 [四模型补货对照](index.html#lab-models)，在同一套箱规、交期与余货清算规则下，对比均值、回归树、LightGBM 与小神经网络的预测误差和补货账单。
   - 回到 [index.html](index.html) 体验 [酸奶店 30 天](book/orders/03.md)（首单拆树见第 14 章）、[十店调拨 90 天](index.html#lab-chain)（运费与晚到）和 [车场估值 180 天](index.html#lab-lot)（车位周转与剩车估价）。
4. **喜欢用纸笔或表格手算？**
   直接打开 [经营练习簿（Excel）](book/workbook/经营练习簿.xlsx)（说明见 [填表说明](book/workbook/README.md)），或从 [第 03 章空白首单表](book/orders/forms/03-first-blank.csv) 开始推演。

---

### 路线 2 · 进阶模型与改代码路线（本地 Python 3.11 + Jupyter）

想自己改订货函数、调整失约赔付或重跑四种预测模型，请在本地运行随书笔记本与脚本。

#### 1. 统一启动笔记本

先阅读根目录的 [运行笔记本.md](运行笔记本.md)，按需准备本地 Python 3.11 与 Jupyter 环境，然后在**项目根目录**执行统一启动命令：

```sh
python3 start_lab.py
```

- **默认打开四模型笔记本**：[start_lab.py](start_lab.py) 默认打开 [book/labs/advanced.ipynb](book/labs/advanced.ipynb)（配套方法与口径见 [book/labs/advanced.md](book/labs/advanced.md)），对照均值、回归树、LightGBM 与小神经网络在同一补货场景下的表现。
- **不自动安装包**：`start_lab.py` 不会在后台联网执行 `pip install`；若本机缺少 Jupyter 或可选模型依赖，程序只会提示缺失项，请按 [运行笔记本.md](运行笔记本.md) 自行安装。
- **浏览器由你自己运行时触发**：只有在你本人运行 `python3 start_lab.py` 时，本机 Jupyter 才会拉起本地浏览器标签页。

#### 2. 全部可改笔记本与标准库脚本索引

| 实验主题 | 交互笔记本（需本地 Jupyter） | 纯标准库脚本 / 阅读说明 |
| --- | --- | --- |
| **四模型补货进阶对照**（默认打开） | [book/labs/advanced.ipynb](book/labs/advanced.ipynb) | [book/labs/advanced.md](book/labs/advanced.md) · [运行笔记本.md](运行笔记本.md) |
| **供货合同 · 模型和余量** | [book/labs/contract.ipynb](book/labs/contract.ipynb) | [核账说明](book/labs/contract.md) · `python3 start_lab.py contract` |
| **百月挑战：自写补货函数** | [book/labs/duel.ipynb](book/labs/duel.ipynb) | [book/labs/duel.md](book/labs/duel.md) · `python3 -B book/labs/duel.py` |
| **课后题：一个失约月值多少钱？** | [book/labs/penalty.ipynb](book/labs/penalty.ipynb) | 完成百月挑战第 1 批后再打开复盘 |
| **第一课：首单与回归树深度** | [book/match/first_tree.ipynb](book/match/first_tree.ipynb) | `python3 -B book/match/first_tree.py` · [第 14 章](book/match/14.md) |
| **三场百局参数改判（酸奶/十店/车场）** | [shop.ipynb](book/labs/shop.ipynb) · [chain.ipynb](book/labs/chain.ipynb) · [lot.ipynb](book/labs/lot.ipynb) | [三个实验说明](book/labs/README.md) · 同目录 `.py` 与 `.csv` |
| **公开零售小时实售跨店预测** | [book/demand/transfer.ipynb](book/demand/transfer.ipynb) | [book/demand/transfer.md](book/demand/transfer.md) · `python3 -B book/demand/transfer.py` |
| **全书 34 章目录与账本复算** | — | [书根目录](book/README.md) · [合订稿](book/动手学AI供应链.md) · `cd book && python3 -B demo.py` |

---

## 三、读数约定

- **合成与公开数据分开**：除第 01 章及跨店预测实验引用的 FreshRetailNet-50K（CC BY 4.0）公开小时销量指数外，门店、车场、订单和客流均为原创合成教学情景，不能直接外推为真实门店收益。
- **先定办法再看留出账**：无论在网页做百月盲测还是在笔记本里改代码，都请先在 12 个练习月定好参数，再去没见过的新批次核账。
