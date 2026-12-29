# 动手学 AI 供应链

[English](README.en.md)

**你是街角小店的店长。柜里还有 24 瓶酸奶，每箱 6 瓶，今天订的货后天早上才到。今天订几箱？**

**[▶ 签第一张单（1 分钟，不用安装）](https://yaodiff.github.io/ai-supply-chain-book/try.html)**　·　**[读全书](https://yaodiff.github.io/ai-supply-chain-book/read/)**　·　**[互动版](https://yaodiff.github.io/ai-supply-chain-book/)**

![选好箱数，签单，看后天货架上是缺货还是有剩](assets/try-demo.gif)

这本书教你判断：**AI 说该订几箱、该不该派车、这辆车值多少钱，到底能不能听。**

每道题都一样：先给你当时能看到的材料，你自己写个数，再翻开后来发生的事，把账算清楚。会加减乘除就能读，想改代码的也有 Python 实验。

## 先看三个会让人意外的结果

- **预测更准，反而少赚。** 一家店换上误差更小的预测，月底少赚 16 元。差在哪三天？[第 14 章](https://yaodiff.github.io/ai-supply-chain-book/read/ch14.html)
- **天天都算着能赚，90 天下来却亏了。** 十家店只在算着划算时才派车，20 局里还是亏了 19 局。[十店 90 天](https://yaodiff.github.io/ai-supply-chain-book/read/chain90.html)
- **助手查出更多问题，却不值得请。** 它圈错一张，排在后面的两张都查晚了。[第 30 章](https://yaodiff.github.io/ai-supply-chain-book/read/ch30.html)

这些数来自书里编好的练习场景，不是真实门店的业绩。

## 从哪开始

| 你想 | 去哪 |
| --- | --- |
| 先玩一下 | [签第一张单](https://yaodiff.github.io/ai-supply-chain-book/try.html)，再去[百月挑战](https://yaodiff.github.io/ai-supply-chain-book/index.html#lab-duel)和 AI 比 100 个月 |
| 安静地读 | [文字版](https://yaodiff.github.io/ai-supply-chain-book/read/)，每章一页，手机上打开快 |
| 当一回老板 | [互动版](https://yaodiff.github.io/ai-supply-chain-book/)：酸奶店 30 天、十家店 90 天、二手车场 180 天 |
| 改代码 | [运行笔记本](运行笔记本.md)，改订货函数、重跑四种预测模型 |
| 用表格算 | [Excel 练习簿](book/workbook/经营练习簿.xlsx)，每章一页，改一个格就重算 |
| 断网看 | [下载单文件离线版](https://github.com/yaodiff/ai-supply-chain-book/releases/latest) |

全书 34 章，从一瓶酸奶写到十店调货、供应商报价、二手车定价和 AI 助手。[完整目录](https://yaodiff.github.io/ai-supply-chain-book/read/)

## 自己跑一遍

只要 Python 3.11，不用装别的：

```sh
git clone https://github.com/yaodiff/ai-supply-chain-book.git
cd ai-supply-chain-book/book
python3 -B demo.py
```

会看到同一个月里，七日均值赚 **1,192 元**，小型回归树赚 **1,344 元**。换成 `python3 -B demo.py --case H02`，输赢就反过来。

更多玩法、存档、核账和命令，见[玩法与命令手册](玩法与命令手册.md)。

## 别把它当成什么

- **不是收益证明。** 除第 01 章和跨店预测实验用了公开零售数据，其余门店、车辆和订单都是为练习编的。
- **没有调用在线大模型。** 第 12、13、30、31 章的助手内容是事先写好的回放。
- **还没有真人试读结果。** 哪里看不懂、哪里算得不对，欢迎[提个 issue](https://github.com/yaodiff/ai-supply-chain-book/issues)。

## 许可

[第 01 章](book/demand/01.md)使用 Dingdong-Inc 的 [FreshRetailNet-50K](https://huggingface.co/datasets/Dingdong-Inc/FreshRetailNet-50K) 公开数据，引用记录与派生样本按 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 署名使用。书中的销量指数经过缩放，不能直接换算成瓶数或收入。数据版本、文件校验值、查询和遮挡实验见[数据与核算说明](book/SOURCES.md)。

除上述公开数据及其派生材料外，书中的门店、车辆、供应商、订单、报价和需求路径均为原创合成教学内容。**这些原创内容，包括正文、代码、练习簿和页面，都按 [MIT 许可](LICENSE)开放**：可以使用、修改、转载和商用，保留版权与许可声明即可。上面的公开数据及其派生材料不在 MIT 范围内，仍按 CC BY 4.0 署名使用。补充自己的例子时，请看[贡献说明](book/CONTRIBUTING.md)。
