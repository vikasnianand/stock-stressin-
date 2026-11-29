![JavaScript](https://img.shields.io/badge/JAVASCRIPT-d9b94a?style=for-the-badge&logo=javascript&logoColor=white)
![Python](https://img.shields.io/badge/PYTHON-d4829f?style=for-the-badge&logo=python&logoColor=white)
![Pandas](https://img.shields.io/badge/PANDAS-6aa58f?style=for-the-badge&logo=pandas&logoColor=white)
![scikit-learn](https://img.shields.io/badge/SCIKIT--LEARN-d9884f?style=for-the-badge&logo=scikitlearn&logoColor=white)
![NumPy](https://img.shields.io/badge/NUMPY-7a85c4?style=for-the-badge&logo=numpy&logoColor=white)
![GitHub Pages](https://img.shields.io/badge/GITHUB%20PAGES-9a8580?style=for-the-badge&logo=github&logoColor=white)

# The Sleep Test: could you hold through your worst year?

liveee demo: https://vikasnianand.github.io/stock-stressin-/

Add the stocks you hold once. The Sleep Test shows how they've moved, gives you a quick brief on any company when you hover over it, lists the latest headlines for your stocks, and runs a **stress test** of your next 12 months so you can see how rough a bad year could get. It runs in the browser. Your stocks are kept on your own device and never uploaded.

> **Important: the prices in this repo are a simulated DEMO set, and the demo has no news.** I built and tested everything with generated prices (`python build_data.py --demo`) because I could not download real prices or news while building. The app shows a **Demo prices** label until you replace them. Run `python build_data.py` once (see below) to switch to real prices and real headlines.

## Why I built it

I buy stocks and hold them. Most tools show what *did* happen. I wanted one screen for my own stocks: how they're moving, what's being said about them, and what could go wrong, including the ugly dips, before it happens.

## How to use it

1. Open `index.html` in a browser (no install, no server).
2. Pick your currency (**S$** or **US$**), then type your stocks and the amount of each in that currency, or **Import from my broker's CSV** (it reads your buys and works out what you still hold), or press **Try an example**. Press **See my stocks**. They're remembered next time you open the page on this device.
3. On the dashboard, **hover over (or tap) any stock** for a brief: what the company does in one line, a 12-month price line, its recent moves, and how much of your money and your risk it is.
4. Use the **News** tab for headlines about your stocks and the **Movers** tab for the biggest risers and fallers this week among the stocks I cover (with a "+ add" link).
5. Set your **sell-off line**: the fall from a high that would make you want out (default 20%).
6. Press **Run the stress test**. 2,000 versions of the next 12 months play out. Each one turns red the day it falls to your line, a live counter shows how many have, and the three result numbers roll like a slot machine before locking in. The finale shows the **worst of all 2,000 versions** and a one-word ride feel (Smooth ride, Bumpy, Rollercoaster, Brace yourself). The result page's gut-check slider is the same line, so the chart recolours as you drag.

## The machine-learning parts

Two small, real ML methods, each chosen because it changes what the page tells you.

**1. Calm or stormy market (k-means clustering, in `build_data.py`).** For every day I measure two things using only days up to that day: how jumpy an S&P 500 fund was over the last 21 trading days (annualised volatility), and how far it sat below its highest level of the last 126 days. scikit-learn's k-means then splits all days into 2 groups, and the group with the higher average volatility is called "stormy". The labels are saved in `prices.js`. In the app, a calm or stormy year is built only from 10-day chunks that start on that kind of day, so you can compare your range in each. Each card shows the yearly swing, how many versions of the year reach your sell-off line, and the rough-12-months number.
- *Check that it found something real:* the month after a stormy day should be clearly jumpier than the month after a calm day. The build log prints that ratio (3.1x on the demo data). `test_regimes.py` also checks the model on a made-up market where I know which stretches are stormy.
- *What it isn't:* it describes the past (the clusters are fitted on all the history), so it's not a trading signal, and the stormy years are scenarios. A chunk's mood is the label of the day *before* it starts, so a chunk never uses its own future. Stormy years can still end higher because sell-offs are often followed by rebounds; the yearly swing is the number to read. Only a few stormy episodes exist in 5 years.

**2. Same-bet finder (hierarchical clustering, in `risk.js`).** Every stock you hold starts as its own group, and the two groups that move most alike (highest average correlation) are joined, until none average 0.6 or more. Groups with 2 or more stocks are shown with their share of your money and of the ups and downs. If nothing groups, it shows the closest pair and its correlation. Checked against scipy's average-linkage clustering.

Both run on data the page already has. The model training happens once in Python when you build the data; the browser only reads the labels.

**Not included:** news sentiment (a language model scoring headlines) and an LLM that writes summaries. They'd be reasonable next steps, but a static page can't safely hold an API key, and headline mood is unlikely to predict prices.

## Currency

Every stock is tagged USD or SGD (`.SI` tickers are SGD). You choose S$ or US$ once and type every amount in that currency. Stocks priced in the other currency are converted with the daily USD/SGD exchange rate (`SGD=X`), so a falling US dollar counts as a loss on US stocks for someone thinking in S$. For a US stock viewed in S$ the daily return is `(1 + r)(1 + fx) - 1`; for a Singapore stock viewed in US$ it is `(1 + r) / (1 + fx) - 1`. Price levels (used when importing a CSV) use the latest rate. If the exchange-rate series is missing, the app says so and adds amounts as they are. The S&P 500 comparison is converted the same way.

## What the stress test does (and doesn't)

It is **not a forecast**. Nobody can tell you how much you'll gain or lose. It builds 2,000 possible versions of the next 12 months out of pieces of real price history and shows the *range*. "2,000" is just the number of tries: with that many, the rough-year number barely moves between runs (under 2% in my tests with 4,000), and more tries wouldn't make it more accurate about the future. What limits accuracy is how much history I have (about 5 years), not the count.

## Switching to real prices and news

```
pip install yfinance pandas numpy scikit-learn
python build_data.py
```

That rewrites `prices.js` (with the USD/SGD exchange rate, and 5 years of daily adjusted prices for the 61 stocks and funds listed in `build_data.py`: US stocks, popular ETFs, bonds, gold and a few Singapore tickers) and `news.js` (for each stock: headline, source, link and date, up to 3 each; no article text, so the app links out to the original source). To add a stock, add a line to the `U` table and the `INFO` table. Use `--no-news` to skip the headlines. `build_log.txt` lists anything dropped or blanked as a likely data error.

A plain web page can't fetch live news by itself, so **headlines are only as fresh as the last time the script ran**. `.github/workflows/refresh-prices.yml` runs it every weekday on GitHub. **It is untested.** Run it once by hand and check the log.

The one-line company descriptions in the hover card are written by hand in `build_data.py` (the `INFO` table), not pulled from anywhere. Moves ("this week", "this month") are worked out from the price data: 5, 21 and 252 trading days.

## What's on the screens

| Screen | What it has |
|---|---|
| Dashboard | Your total and currency, how your mix moved this week / month / year, a table of your stocks (amount, share, week, month), a News / Movers panel, and a one-line stress-test answer with your sell-off line |
| Hover card | Company in one line, which currency it's priced in, 12-month price line, week / month / year moves, your share of the money and of the ups and downs |
| Stress test | Fan chart of 150 of the 2,000 versions (red once they hit your sell-off line), the worst of all 2,000, a rough / typical / great 12 months, a ride-feel label, how far it fell from a high on the way (vs an S&P 500 fund), the gut-check slider with a 100-dot picture, money share vs risk share per stock, and a reality check of the worst and best real 12-month stretches |

## How the stress test works

1. **Load history.** `prices.js` holds each stock's daily % change (whole numbers in units of 0.01%), from adjusted closes.
2. **Find shared days.** Only days where *every* chosen stock has a price are used, so a young stock shortens the history.
3. **Simulate (block bootstrap).** Each version is 252 days built from random 10-day chunks of real history. Every stock uses the *same* days in a chunk, so stocks that fell together in the past fall together here. This keeps real crashes, fat tails and correlation without assuming a bell curve.
4. **Buy and hold.** Each stock's money grows on its own (no selling, no rebalancing, no topping up). If you chose a home currency, each stock's daily return is first adjusted for the exchange-rate change (see Currency).
5. **Measure.** Percentiles of the final value, the biggest fall from a running high on each path, the share of paths that hit a chosen fall, the day each path first hits it (for the red lines), and the single worst ending.
   **Ride feel** is my own rule of thumb from the fall that 1 version in 10 reaches: under 15% Smooth ride, under 30% Bumpy, under 45% Rollercoaster, otherwise Brace yourself. It is a label, not a statistical measure.
6. **Risk share.** From the covariance of daily returns: stock *i*'s share is `w_i x (Sigma w)_i / (w' Sigma w)`. The shares add to 100%.
7. **Reality check.** Buy the same amounts on every possible day in the history and hold 252 days.

## How I tested it

- `node test.js`: 265 checks. Hand-worked cases include currency conversion (a flat US stock gains 1% a day in S$ when the US dollar rises 1%, S$13 is US$10 at 1.30, no data means no conversion), the day a path first falls to a chosen line, the ride-feel boundaries, and constant returns, two stocks that keep their own dollars, a +10% / -20% / +5% path (ends at 924, biggest fall exactly 20%), a risk split worked out by hand (an uncorrelated pair where one stock is twice as jumpy gives 20% / 80%), and the week / month / portfolio moves and top movers on tiny data sets. It also checks percentiles, sampling structure, error messages, that every stock has a description, and the differences you'd expect (one jumpy stock is worse than the index; spreading out lowers the swing).
- `reference.py`: recomputes six cases in numpy/pandas (US only in US$; a US + Singapore mix in S$ and in US$; and three calm/stormy cases that only start chunks on one kind of day), plus the same-bet clusters with scipy with its own Python copy of the random number generator. `test.js` checks the JavaScript engine matches it (percentiles, falls, real-history windows, risk shares, the worst version, the day each path hits a 20% fall, and the first simulated year day by day), so a match proves the sampling is the same, not just the arithmetic.
- `test_regimes.py`: the calm/stormy model on a made-up market with known stormy stretches (it labels them correctly, the labels are repeatable, and they don't depend on later days).
- `test_news.py`: checks the headline parser against both formats yfinance has used, drops an unsafe link, and survives a failing ticker.
- `ui_test.py`: a headless-browser run of the whole flow (about 90 checks, including the calm/stormy cards, same-bet groups, and the page with the regime data removed): the S$/US$ switch and row hints, currency tags and exchange-rate note, the live red-line counter, the slot-machine roll, the worst-of-all finale, the sliders staying in sync, red-pixel counts on the chart, a missing exchange-rate file, errors, saved stocks, hover and keyboard cards, headlines (escaped, links open safely, unsafe link never shown), movers and "+ add", the stress test and skip, edit and broker import, no headlines invented in the demo, reduced motion, and phone width with tap. It uses a copy of the app with clearly fake "TEST HEADLINE" news.

**Not tested:** `build_data.py` in real mode (no internet where I built it, so real prices, real news and the real exchange-rate download have never been fetched) and the nightly workflow. Test both before relying on them.

## Limits (read these)

- **Past moves are not predictions.** "Up this week" says what happened, not what will.
- **The future can be worse than the past I have.** About 5 years of history can't show every kind of crash.
- **Today's stocks only.** Companies that failed aren't in the history, which makes results look kinder than reality.
- **Buy and hold for one year** in the stress test. No selling, rebalancing or topping up.
- **Only USD and SGD are handled.** Currency conversion uses one USD/SGD rate series. The rate in the demo is simulated.
- **Stocks are converted as if you held the currency exposure.** It shows how exchange-rate moves change your S$ or US$ total, not how a broker would charge conversion fees.
- **News is headlines only, as fresh as the last data refresh,** and not checked for relevance or accuracy.
- **Only the 61 stocks and funds in the data can be checked.**
- **Saved stocks live in your browser** on this device. Clearing site data removes them.
- **Not advice.** It shows a range of outcomes, not what to buy or sell.

## Skills this shows

Machine learning (k-means regime labelling checked against known stretches; hierarchical clustering checked against scipy), time-series data cleaning (missing days, different market calendars, bad-move checks), Monte Carlo / block-bootstrap simulation, risk measures (percentiles, maximum drawdown, covariance and risk contribution), pulling and cleaning data from an API with defensive parsing and a refresh pipeline, validating a model two independent ways, and a no-framework front end (canvas animation, hover cards, keyboard and touch support, safe handling of outside text). It deliberately differs from my other two projects: those are a data pipeline and a prediction model; this one is statistics, simulation, unsupervised learning and a usable product. The ML here doesn't predict prices; it labels the past and finds stocks that move together.

## Files

| File | What it is |
|---|---|
| `index.html` | The app (open this) |
| `risk.js` | The engine: shared days, currency conversion, sampling, simulation, risk measures, moves and movers |
| `trade-report.js` | CSV reader reused from my Trade Report Card (for the broker import) |
| `prices.js` | Price data, USD/SGD rate and company one-liners (**demo** until you run `build_data.py`) |
| `news.js` | Headlines (empty in demo mode) |
| `build_data.py` | Builds `prices.js` and `news.js` (real mode, or `--demo`) |
| `reference.py`, `reference.json` | The independent numpy check |
| `test.js`, `test_news.py`, `test_regimes.py`, `ui_test.py` | Tests |
| `.github/workflows/refresh-prices.yml` | Weekday data refresh (untested) |
| `sleep-test-standalone.html` | Everything in one file, for sharing |

## Questions I should be able to answer

1. What is a bootstrap simulation, and why use it instead of assuming returns follow a bell curve?
2. Why sample 10-day chunks instead of single random days? What changes with 1-day or 60-day chunks?
3. Why must every stock use the same days within a chunk?
4. What does "a rough 12 months, 1 in 10" mean in terms of percentiles, and how is a percentile computed?
5. What is the difference between the ending value and the biggest fall from a high? Why show both?
6. How is each stock's share of the risk calculated? Why can it be bigger than its share of the money, or even negative?
7. Why 2,000 tries? Why does the answer change a little each run, and what actually limits accuracy?
8. Why model buy-and-hold with no rebalancing, and what would rebalancing change?
9. What can't 5 years of history tell you? What is survivorship bias and how does it affect these results?
10. How did I check the engine was right? What did the hand-worked cases catch that the numpy match couldn't, and the reverse?
11. Why are returns stored as whole numbers in units of 0.01%, and what does that cost in precision?
12. How are missing days handled (new listings, different market holidays, data errors)?
13. How does the news step handle API shape changes, unsafe links and failures? Why show only headlines and links?
14. Why can't a static page fetch live news, and what are the options (server, scheduled job, paid API)?
15. Why does a US stock in a S$ portfolio need the exchange rate? Show the formula and why exchange-rate moves can add to or cut the loss.
16. What does the sell-off line change, and what does it not change about the simulation?
17. How does k-means work? Why 2 clusters, why standardise the two measures, and how do I know the clusters mean something?
18. Why is a chunk's mood the label of the day before it starts? What would go wrong otherwise?
19. Why can a "stormy" year end higher than a calm one, and which number should you read instead?
20. How does average-linkage clustering decide which stocks to join, and why a 0.6 cut-off?
21. Why is this ML but not a prediction? What would I need to do to claim it predicts anything?
