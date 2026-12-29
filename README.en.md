# Hands-On AI for Supply Chains

**You run the yogurt shelf in a corner shop. There are 24 bottles on hand, a case holds 6, and what you order today arrives on the morning of Day 3. How many cases do you order?**

**[▶ Play your first order](https://yaodiff.github.io/ai-supply-chain-book/en/try.html)** · **[Read the English chapters](https://yaodiff.github.io/ai-supply-chain-book/en/)** · [中文](README.md)

This is an interactive book about using AI to run shops, store chains and used-car lots. You make the decision first, with only the facts you would have had that day. Then you see what happened and check the result against a ledger. Sometimes the AI model helps. Sometimes a better forecast earns less money, and the book shows you where it went.

## Play in 30 seconds

1. Open the [first-order page](https://yaodiff.github.io/ai-supply-chain-book/en/try.html). There is nothing to install and no account.
2. Pick a number of cases and sign.
3. See whether Day 3 ends with empty shelves or leftover stock. Then try another number and compare.

No network? [Download the project](https://github.com/yaodiff/ai-supply-chain-book/archive/refs/heads/main.zip), unzip it, and open `en/try.html` in your browser. Opening an `.html` file on GitHub itself only shows its source code.

## What you can read in English

Six of the 34 chapters are available in the [English selection](https://yaodiff.github.io/ai-supply-chain-book/en/):

| Chapter | The question |
| --- | --- |
| 01 | Two stores sold the same amount. Is demand really the same? |
| 03 | The shop is about to open. How many cases do you order today? |
| 04 | Sales look good, so where did the money go by month end? |
| 14 | Did the extra profit come from the forecast or from the ordering method? |
| 26 | Every used car is different. Which past sales are fair comparables? |
| 30 | What should an AI assistant check first in the morning? |

New to the subject? Play the first order, then read 03 and 14.

## What is still in Chinese

These parts work today, but their text is in Chinese. Your browser's page translation may help, though we haven't tested it.

- **[The full book](https://yaodiff.github.io/ai-supply-chain-book/)**: all 34 chapters and three longer games. You run a yogurt shop for 30 days, ten stores for 90 days, or a used-car lot for 180 days.
- **[The 100-month challenge](https://yaodiff.github.io/ai-supply-chain-book/index.html#lab-duel)**: choose an ordering method, practice on 12 months, then test it on 100 new ones.
- **[Four forecasting models](https://yaodiff.github.io/ai-supply-chain-book/index.html#lab-models)**: compare an average, a regression tree, LightGBM and a small neural network under the same ordering rules.
- **[The supply contract](https://yaodiff.github.io/ai-supply-chain-book/index.html#lab-contract)**: decide whether to change the model or hold more stock when missing a service target costs money.

The notebooks, script output and [Excel workbook](book/workbook/经营练习簿.xlsx) are in Chinese too.

## Run the Python

The core scripts need Python 3.11 and nothing else. On Windows, replace `python3` with `py -3.11`.

```sh
git clone https://github.com/yaodiff/ai-supply-chain-book.git
cd ai-supply-chain-book/book
python3 -B demo.py
python3 -B demo.py --case H02 --day 1 --boxes 2
```

| Command | What it compares | 30-day net gain |
| --- | --- | --- |
| First | 7-day average and regression tree, teaching month DEV | **¥1,192** and **¥1,344** |
| Second | Regression tree in month H02: its own first order of 1 case, then the same month with that order forced to 2 cases | **¥1,472** and **¥1,424** |

In H02 the 7-day average earns ¥1,512, so it beats the tree by ¥40. One month does not settle which method is better.

To change the ordering rules or retrain the models in Jupyter, run these from the project root. The install step needs a network connection.

```sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements-lab.txt
python start_lab.py
```

On Windows, use `py -3.11 -m venv .venv` and then `.venv\Scripts\activate.bat` for the first two lines.

## What the numbers mean

- **Mostly synthetic data.** The shops, cars, suppliers, quotes, orders and demand were made up for teaching.
- **One public dataset.** Chapter 01 and the cross-store forecasting lab use [FreshRetailNet-50K](https://huggingface.co/datasets/Dingdong-Inc/FreshRetailNet-50K) from Dingdong-Inc. Its sales figures are a scaled index, so they can't be read as bottles or revenue. See the [data notes (in Chinese)](book/SOURCES.md).
- **No real-store results.** Nothing here has been tested in a real shop or car business, and nothing here promises a profit or shows that AI always beats a simple rule.
- **No live AI assistant.** The assistant chapters (12, 13, 30 and 31) replay prepared outputs. They don't call an online model or measure one.
- **No reader trials yet.** We have not tested the book with outside readers.

## License

Original text, code, workbook and pages are under the [MIT License](LICENSE). You may use, change, share and sell them if you keep the copyright and license notice.

FreshRetailNet-50K and the material derived from it are **not** covered by MIT. They remain under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) and need attribution to Dingdong-Inc.
