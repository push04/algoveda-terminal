# Algoveda

A terminal and research engine for Indian equities that runs on your own computer: stock lookup and screening, charts, headlines, strategy backtests, forecasts with a graded track record, and paper trading.

> Research tooling, not investment advice. It places **no real orders** by itself. One dashboard panel can open Zerodha Kite with an order filled in, and only you can confirm it there.

## Where it stands (29 December 2026)

Nothing here reliably predicts what a stock will do next. Older figures further down were measured before these tests; this table replaces them.

| Question | Result of testing |
| --- | --- |
| Up or down over a week | Right 51% of the time |
| Stocks momentum (`stocks` profile), 2023-26 | 5% to 18% a year depending only on which day of the month it trades. Average about 11%, near the index. Worst drop 19% to 33% |
| Stocks, gold and cash (`mix`), 2023-26 | 12% a year, worst drop 11%, on one trading day only |
| GPU monthly ranking model, 2024 on | 9% a year (middle of 21 start days, -6% to +25%). Not adopted |
| Sell every winner at +5% (`highwin`) | Wins 85% of trades, loses 4% a year in 2020-22 |
| Stocks that will touch +5% | Found 4 times in 10, but no exit rule made money |
| Buying on filings, overnight holding, candlestick patterns | No usable edge after costs |

Reproduce with the scripts in `research_py/quant/` (`selective`, `winrate_account`, `monthly_check`) and `npm run bot -- backtest --profile stocks day=5`.

## Start

Double click `Start_Algoveda.bat`, or:

```bash
npm install
npm start          # opens at http://localhost:4177
```

With no price data yet, run `npm run bot -- fetch` once (needs internet).

## Online data

These need the internet, no account and no key. Each panel names its source and time. Online data is held in memory only and is never written into the price folders.

| Code | Shows | Source |
| --- | --- | --- |
| `TCS Q`, `MON` | live quote, indices, movers | NSE MCP server (official) |
| `MOOD`, `VAL`, `TCS CACT`, `TCS CHK` | breadth, valuation, corporate actions, stored prices checked against NSE | NSE MCP server (official) |
| `ANN`, `EVTS` | company filings, board meetings, ex dates | NSE RSS feeds |
| `FII` | institutional buying and selling | NSE website endpoint (may change) |
| `WEI`, `TCS GIP` | world markets, today's chart | Yahoo Finance (unofficial) |
| `TCS CN`, `TCS DES` | stored headlines plus a fresh search | Google News RSS |
| `WN`, `REG` | world news, big earthquakes, RBI, SEBI, PIB, Fed, ECB | public RSS, USGS, GDELT |
| `FX`, `YC`, `ECO` | currencies, US yield curve, economies | Frankfurter (ECB), US Treasury, World Bank |
| `MF`, `CRYPTO` | fund NAVs, crypto prices | AMFI, CoinGecko |
| `ALRT TCS > 4000` | price alerts while the panel is open | NSE MCP server |
| `MCP` | every tool of every connected MCP server | `config/mcp.json` |

To add another MCP server, put its address in `config/mcp.json`. Only tools that read can be run. Set `ALGOVEDA_OFFLINE=1` to stop all online requests from the terminal functions.

**Terms.** NSE provides its data for information only: no redistribution, commercial use or model training. Google News feeds are for personal, non commercial reading. Keep this program on your own computer; putting it on a public website would break those terms.

## Terminal

Type a function, or a stock and then a function, and press Enter. The loaded stock carries into the next function. Up to four panels, each with its own command line. `Alt+1` to `Alt+4` switch panels, `/` jumps to the command line, up and down arrows recall earlier commands.

| Type | Shows |
|---|---|
| `RELIANCE DES` | Price, returns against Nifty, trend, forecast, headlines |
| `TCS GP`, `TCS HP` | Chart, daily history |
| `MOST`, `SEC`, `WEI` | Movers, sectors, world markets |
| `EQS rsi < 35 and close > sma200` | Screener |
| `COMP TCS INFY` | Returns, risk and correlation |
| `SBIN BT supertrend`, `SIG` | Strategy test on one stock, today's signals |
| `FCST`, `TRACK`, `PORT` | Forecast, its track record, practice portfolio |
| `CN`, `W`, `DATA`, `HELP` | Headlines, watchlist, how old the data is, all functions |

A new function is one entry in `src/terminal/functions.ts`.

## Layout

| Folder | Holds |
|---|---|
| `src/` | Backtest engine, strategies, forecaster, paper trading, command line |
| `src/terminal/` | Terminal functions, screener language, headlines |
| `src/pulse/` | News, sentiment and signal pipeline for the Supabase dashboard ([docs](docs/pulse.md)) |
| `dashboard/` | The web app and its local server |
| `research_py/` | Python models |
| `docs/` | Research on the Bloomberg Terminal and open-source terminals ([report](docs/terminal-research.md)) |

Prices are daily closes, not live quotes. Data comes from unofficial Yahoo and public NSE sources, for your own use; showing it to others generally needs a licence.

## Command line

```bash
npm run bot -- compare                                  # every strategy side by side
npm run bot -- backtest --strategy trend_ensemble --report
npm run news                                            # headlines
npm run pulse                                           # pipeline (needs .env)
npm test
```

## What makes it trustworthy

| Concern | How it's handled |
|---|---|
| Lookahead bias | Signals form on bar *t*'s close, fill at bar *t+1*'s open. Indicators are causal, and **a test re-runs every strategy with the future truncated and requires identical decisions**. |
| Unrealistic fills | Slippage (bps), gap-aware stops (a gap below the stop fills at the open), stop wins if stop & target hit the same bar, liquidity cap (% of 20-day volume). |
| Costs | Indian delivery/intraday models: STT, stamp duty, exchange & SEBI fees, GST, DP charge. Presets in `src/costs.ts`; `stress` re-runs at 2x–5x. |
| Overfitting | `optimize` reports **neighbour stability** (plateau vs lucky spike); `walkforward` reports only stitched out-of-sample results + efficiency; `montecarlo` bootstraps the equity path. |
| Blow-ups | Position sizing by risk (ATR stop), per-position cap, max positions, portfolio **drawdown kill-switch** with cooldown, optional benchmark regime filter. |
| Dirty data | Loader sorts, de-dupes, repairs OHLC and drops impossible bars. Yahoo data is split/dividend-adjusted. |

## Commands

```
fetch | info                               data
strategies | backtest | compare           research
tournament [--split DATE]                 all strategies, design years vs held-out years
optimize k=a,b,c ... --objective sharpe   grid search with stability
walkforward --train 504 --test 126        rolling out-of-sample
montecarlo --paths 2000                   path uncertainty
stress                                    cost/slippage stress
signals --strategy S                      what to do at the next open
predict [--with-costs --no-globals]       daily forecaster: opening gaps, trade or cash call, learning log
paper init|run|status [name] ...          persistent paper-trading session
```

Common flags: `--symbols A,B --from --to --capital --max-positions --sizing risk|fixed|volTarget --risk 0.01 --cost delivery|intraday|none --slippage 5 --kill 0.25 --regime-sma 200`.
Strategy parameters are passed as `k=v`, e.g. `backtest --strategy donchian entryN=40 exitN=15`.

## Strategies

`sma_cross`, `rsi_reversion`, `donchian`, `supertrend`, `bollinger_reversion`, `macd_adx`,
`momentum_rotation` (cross-sectional), `nse_momentum` (NSE momentum index method), `factor_rank`, `trend_ensemble` (6 votes), `ml_scores` (external model), `buy_hold`.
Add one by creating a `StrategyDef` in `src/strategies/` — return `Decision`s from `onBar`; the engine does sizing, fills, stops and costs.

## Daily paper-trading loop

```bash
npm run bot -- fetch                                  # refresh data (online)
npm run bot -- paper init mybook --strategy momentum_rotation   # once
npm run bot -- paper run mybook                       # every evening: fills yesterday's orders, queues tomorrow's
npm run bot -- paper status mybook
```
State is saved atomically in `state/`; the replay is deterministic.

## Python ML layer

See "How the bot works now" below. `python -m quant.run all --fast --sample-every 4` (intraday target) or `--target y_gap1` (overnight) runs the walk-forward self-learning loop and writes `signals/`, `state/` and a tearsheet. The older `research_py/train_ml.py` is superseded.

## Honest limitations

* Daily bars only (no intraday / order book). Long-only (Indian cash equities can't be shorted overnight).
* Survivorship bias: the default universe is today's Nifty 50 — past results flatter reality. Use point-in-time constituents for serious work.
* Made-up prices are used only inside the automated tests. The app has no command that writes them.
* Going live needs a broker adapter, order-state reconciliation, and SEBI-compliant algo registration — intentionally out of scope.

---

## Strategy comparison (December 2026, use these figures)

`npm run bot -- tournament` runs every strategy and overlay, ranks them on the years up to 2022, and shows 2023 onward separately. Liquidity is now judged day by day. Costs, 6% on idle cash and a write-off for delisted stocks are included. Held out figures below, with 5 bps slippage:

| Entry | Today's 750 names: CAGR, worst drop | Every NSE stock incl. delisted: CAGR, worst drop | Same, 100 bps slippage | Same, 30 bps, Rs 10 crore a day only |
|---|---|---|---|---|
| `--profile steady` (momentum + index gate) | 23.0%, -7% | 17.0%, -12% | 9.5%, -13% | 12.3%, -14% |
| `nse_momentum regime=true` | 44.6%, -20% | 22.0%, -20% | 15.4%, -21% | 8.7%, -20% |
| `nse_momentum` | 58.3%, -35% | 31.0%, -33% | 24.5%, -35% | 8.3%, -36% |
| `trend_ensemble` + gate | 24.0%, -11% | 11.8%, -17% | 5.4%, -23% | 6.7%, -15% |
| Nifty 50 index, held (price only) | 8.7% | 9.1% | | |

* The first column is inflated: the list holds only companies that survived.
* Much of the edge comes from small companies, where real fills are worst.
* 2020 to 2024 was unusually good for small companies. Do not expect these rates to repeat.
* `nse_momentum` gate, run with `--max-positions 20 --max-position-pct 0.1 --sizing fixed regime=true`.

## Low loss mix (`--profile shield`)

30% momentum stocks (3 names, no new buys below Nifty's 200 day average), 30% gold fund (GOLDBEES), 40% liquid fund at 6%. Rs 30,000, every NSE stock including delisted, 30 bps slippage:

| | 2020 to 2022 (used to choose) | 2023 to 2026 |
|---|---|---|
| Return a year / worst drop / worst month | 15.7% / -6.6% / -2.7% | 9.2% / -10.2% / -3.6% |
| Same with no stocks (20% gold, 80% fund) | 7.3% / -2.2% / -0.7% | 9.2% / -4.4% / -1.5% |

The stock part added nothing from 2023 on, and gold rallied hard in that period. Start it with `npm run bot -- history gold`, then `paper init lowloss --profile shield --capital 30000` with `ALGOVEDA_DATA=data500`.

## Older results for the trend and momentum strategies (superseded)

These were measured with a liquidity screen that used today's turnover for past years, which lets a backtest see the future. Kept for the record.

Method: parameters chosen on **2016–2022 only**; **2023-01 → 2026-12 was run once as an untouched hold-out**.
Costs (STT, stamp, GST, DP), 5 bps slippage, liquidity cap and 6% cash yield are all included.

| Strategy / universe | Hold-out CAGR | Hold-out max DD | Sharpe | Nifty 50 (same period) |
|---|---|---|---|---|
| `trend_ensemble`, Nifty 100 (large caps) | 15.9% | -24.6% | 0.62 | 9.2% CAGR, -15.8% DD, Sharpe 0.26 |
| `trend_ensemble`, Nifty 500 | 35.6% | -23.8% | 1.39 | |
| ↳ `--profile balanced` (+graded de-risk) | 33.7% | **-21.1%** | 1.38 | |
| ↳ `--profile defensive` (+vol target) | 28.4% | **-19.2%** | 1.26 | |
| `momentum_rotation`, 575 stocks, 8 names | 37.2% | -33.7% | 1.27 | |
| ↳ `--profile aggressive` | 29.3% | -23.7% | 1.15 | |
| `momentum_rotation`, Nifty 100 only | 7.7% | -22.5% | 0.15 | ≈ no edge over the index |

### Why you must NOT expect the big numbers forward
* **Survivorship bias.** The universe is *today's* NSE constituents; stocks that were delisted or fell out of the indices are missing. The wider the universe (more small/micro-caps), the bigger the inflation. The large-cap rows are the most trustworthy; 35–40% CAGR is not a forecast.
* **2023–26 was a small/mid-cap bull market**, which flatters trend/momentum on broad universes.
* The honest large-cap estimate is roughly **index return + 5–7%/yr with a similar-sized drawdown**, and only if the regime resembles the test period.

### What was tried and rejected (so you don't repeat it)
Market-regime entry filter (hurt return, didn't cut drawdown) · tighter 3-ATR stops (hurt) · symbol cooldown after losses and
losing-streak risk brake (each cost ~2% CAGR) · ML scores on synthetic data (correctly found no signal).
What worked: **graded drawdown de-risking** (cut hold-out max drawdown 2–10 pts for ~2–8 pts of CAGR) and, in-sample, volatility targeting.

### Learning ("self-improvement")
`--strategy adaptive base=trend_ensemble [lessons=state/lessons.json]` tags every entry with its context (trend strength, extension,
RSI, volatility, regime, relative strength), studies its own closed trades, vetoes contexts proven to lose (needs ≥25 trades and
a confidence bound below 0R) and sizes by learned expectancy. `learn --to DATE` pre-trains on the past; `lessons` shows what it learned.
Measured effect is small (≈ +0.7% CAGR, within noise) — it is a safety net against repeating a proven mistake, not a profit engine.

### Universe
`universe` builds `config/universe.json` from NSE lists (751 unique stocks by default; `--index all` adds every listing, mostly
illiquid). `fetch --missing --workers 4` resumes downloads. `--min-turnover` (default ₹1 cr/day) screens out untradeable names.

## Dashboard and one-click start

`Start_Algoveda.bat` installs what is missing on first run, picks the price folder, and opens http://localhost:4177.
Tabs: Terminal, Tonight (trade or stay in cash, plus the opening forecasts), Track record, What it learned, Practice portfolio, Prices. The "evening routine" button downloads prices, forecasts, rebuilds the shortlist and updates the practice portfolio. Nothing places real orders.
The launcher uses `data500` (Yahoo prices) unless `ALGOVEDA_DATA` is set. The survivorship-free numbers below come from `data_bhav`.

## How the bot works now

Daily idea: buy near the close, sell at the next open ("overnight gap"), only stocks that could really fill (20 day turnover of Rs 5 crore or more, price Rs 20 or more, not locked at a price limit), index and commodity funds excluded, realised moves capped at 20% (the NSE band).

* **Online forecaster** (`npm run bot -- predict`): regression that updates one result at a time. A long-memory expert (about a year) and a short-memory expert (about a month) run side by side; each day it measures which ranked stocks better and shifts trust toward it (never below 10%). Every forecast is graded before it learns from it; big misses are logged with a reason. It also reads overnight global markets (below).
* **Tree models** (`python -m quant.run all --target y_gap1`): LightGBM, XGBoost, histogram boosting, ridge and an ensemble, retrained every 126 days. The champion is picked on recent rank-IC, past misses get more weight, and memory is shortened when the market has drifted.
* **Blend** (`python -m quant.blend`): average of the two rankings.
* **Trade or stay in cash**: the bot trades only when the top five are expected to open at least 0.2% higher.
* **Costs are off by default** so numbers read as raw expected moves. Add `--with-costs` to `predict` (0.20% fees and taxes plus slippage that grows as turnover shrinks), or `--cost-pct` to the Python runner.

## Data tools

* `python -m quant.global_data`: 26 free overnight series via yfinance (US, Europe, Asia indices, oil, gold, silver, both VIXs, Bank Nifty, USD/INR, dollar index, US 10 year). Related markets are averaged into one block each. US and Europe close before the next Indian open, so nothing looks ahead. GIFT Nifty has no free history on Yahoo and is not included.
* `python -m quant.bhav_download` then `python -m quant.bhav_build`: NSE daily bhavcopy since 2019 for every stock that traded (delisted and trade-for-trade included) into `data_bhav/`. NSE's own adjusted previous close is chained so splits do not create fake gaps. Index funds and symbols failing a previous-close check are dropped (296).
* Yahoo opens match NSE official opens (checked on 12 stocks with `jugaad-data`).

## Measured results (overnight gap, top 5 picks a day, out of sample)

Before fees and taxes, which is how the dashboard shows them:

| Method | Years | Average per day | Deepest drop |
|---|---|---|---|
| Online forecaster, survivorship-free data | 2021 to 2026 | +0.58% | -13% |
| Tree models, Yahoo data | 2020 to 2026 | +0.68% (85% winning days, 32% of days at +1%) | -31% |
| Tree models, hold-out only (decided on 2020 to 2023) | 2024 onward | about +0.35% after 0.25% cost | -10% |

With realistic costs (about 0.2% fees plus 0.1% to 0.6% slippage depending on liquidity) the forecaster measures **+0.23% a day** (top 5), deepest drop -29%, after the December 2026 fix to its regression and with trade-for-trade stocks included. It ranks stocks usefully but its error on the size of a gap (1.04%) is still no better than guessing zero (0.96%). The tree model rows above were not re-run. A steady 1% to 2% a day was not reached and nothing here supports expecting it.

What each addition did:

* Global overnight data: does not help choose between stocks (a US move lifts all stocks alike) but predicts the market-wide opening (correlation 0.41 between predicted and real average gap). That is what makes the stay-in-cash call useful.
* Blending the two rankings: small gain in average and a smaller worst day.
* Fine tuning pick count, volatility tilts, score weighting and conviction gates (`python -m quant.tune`): nothing beat plain top 5 by more than noise.

Mistakes caught on the way (kept as tests): stocks locked at the upper circuit produced a fake +1.5% a day; ETF opening prices in the bhavcopy are unreliable; unadjusted corporate actions (+412%, -90% moves) produced a fake +1% a day in a next-day-close variant, which truly measures about -0.06%.

## Limits that remain

* The NSE close is the average of the last 30 minutes, so buying exactly at it is not possible.
* A stock suspended before delisting shows no final loss.
* Fees, taxes and slippage are not in the headline numbers; they can take a large share of a gain this small.
* Some funds with unusual names may still pass the filter.
* News sentiment and fundamentals are not used by the backtests: there is no free historical, point-in-time archive, so they cannot be backtested honestly.

## Libraries (Python)

Data: yfinance, nselib, jugaad-data, pandas-datareader, alpha_vantage, finnhub-python (needs a free key in `FINNHUB_API_KEY`, US focused, not used yet).
Modelling: scikit-learn, LightGBM, XGBoost, statsmodels, arch, hmmlearn, optuna, shap, tsfresh, feature-engine.
Portfolio and risk: PyPortfolioOpt, skfolio, riskfolio-lib, quantstats, empyrical-reloaded, pyfolio-reloaded, alphalens-reloaded.
Backtesting and indicators: vectorbt, backtesting.py, TA-Lib, ta.
The pipeline itself uses the modelling, portfolio and TA-Lib ones; the rest are installed for research. Tests: `npm test` and `python -m pytest research_py/tests`.
## More screens

| Code | What it shows |
|---|---|
| OMON, DLV, DEALS | Options chain with max pain, implied volatility and delta; delivery share; bulk and block deals |
| TA, RV, CRD, SHP | Technical readings, peer comparison, credit, shareholding |
| POI, PRED, OWN, RES, WX | Participant positions in index derivatives; event odds; insider and large holder filings; result filings; farm belt rain |
| COT, CBRT, FRED, ECFC | Futures positioning, central bank rates, US series, economic forecasts |
| RISK, SIZE | Value at risk, stress and limit breaches; position size from `config/risk.json` |
| NA, BRIEF, VIEWS | News reading, a five day view of one stock, and how past views turned out |
| SCORE | What each prediction list said and what then happened |

`npm run schedule` runs the evening job daily at 19:00 (`npm run unschedule` removes it).
NA and BRIEF use Gemini when `GEMINI_API_KEY` is set in `.env`. Free tier limits are low and Google may use free tier requests for training. NSE MCP data is never sent to it.

Command line runs read real prices from `data500` unless `ALGOVEDA_DATA` names another folder.

## Dashboard

`npm start`, then open http://localhost:4177.

- **Overview** shows the practice portfolios, waiting orders, the market filter, warnings and what testing has shown (`config/scorecard.json`).
- **Paper testing** places your own pretend trades, which fill at the next day's opening price, and starts or removes strategy tests. No real order is ever sent.

## Database (optional)

The news pipeline (`npm run pulse`) writes to Supabase. In a new project, run the files in `src/pulse/db/` starting with `schema.sql`, then turn on row level security for every table so only the secret key can read or write. Keys go in `.env`, which git ignores.

## Website

Everything runs on your computer. `site/` is a read-only page that Vercel serves (`vercel.json`), showing a copy your computer sends to Supabase every 5 minutes while the dashboard runs, or on `npm run sync`. The copy is encrypted with `SITE_USERNAME` and `SITE_PASSWORD` from `.env`, and the page asks you to sign in with them. Set it up once: run `src/pulse/db/site_snapshot.sql` in Supabase, then `npm run site-login`.

`Start_Algoveda.bat` also adds Windows tasks for the evening job (19:00), the news database (08:00) and a website refresh every 30 minutes while the dashboard is closed. Remove them with `powershell -File scripts\schedule.ps1 -Remove`. Portfolios are stored on the computer that runs them, so run this on one computer only.

### Practice trading on the website

Run `src/pulse/db/site_trading.sql` once in the database. Orders (market, limit, stop, stop-loss and target) are filled by the database itself from Yahoo prices, checked every minute of the trading day, so no computer needs to be on. On the Portfolio page, or the website's Trade page, you can have any share you hold or are buying sell itself at so many per cent up (with an optional stop-loss), and see the profit taken and still open on each share beside how far it moved that day. The dashboard's Control page shows each scheduled job and whether it worked, runs or switches them off, and restarts the dashboard; a failed step of the evening run is tried once more by itself. News stories list the shares they could lift or hurt; each call is recorded and scored against a later close.

### News while the computer is off

The database refreshes the site's news and filings by itself while your computer is off (see "News with the PC off" below). Portfolios and research update only from your computer.

## Pass or fail test, and the current lead

A strategy gets real money only after six months of practice trading, ahead of the Nifty after charges, never more than 15% below its best (`src/terminal/scoreboard.ts`; shown on the website). `split-1` to `split-4` are the stock picker in four parts trading in different weeks: from 2023 it backtests at 11.9% a year against 8.7% for the Nifty price index, with the same worst drop (15.8%).

Current lead: a GPU ensemble ranking stocks by their chance of beating the typical stock over 21 days (`research_py/gpu/extra`, checked with `quant.picks_account`). It is a lead, not proof: many variants were looked at, 2023-26 has been seen before, and drops were measured only at the end of each holding period. The smaller local version (`quant.model_picks`) did not hold up. The research price folder has stocks only to 18 December 2026.

### Morning record (intraday model, no money)

Every weekday at 8:15 (`scripts/morning.cmd`, set up by `npm run schedule`) `quant.morning` brings NSE files and filings up to date (the risk ratings follow afterwards) and writes the shares `quant.intraday` expects to fall into `state/morning_record.csv`, before the open. No order is placed. The next morning's run adds what each did. Put `y` or `n` under `broker_allowed`, then `python -m quant.morning show` (with `PYTHONPATH=research_py`) gives the totals. Past tests flatter it: they assume every pick could be shorted at the official open.

### Weekly forward test

Every Saturday (`scripts/weekly_picks.cmd`, set up by `npm run schedule`) `quant.weekly_picks` refreshes NSE prices, delivery figures and filings, runs the model on a Kaggle GPU (private dataset and notebook), records its top 20 in `state/model_picks.json` and scores earlier lists: bought at the first open after recording, held 21 trading days, 0.6% costs. The computer has to be on, or the run happens when it next is. It appears on the website as "Weekly GPU model".

### Company warnings and money flows

`src/sources/tigzig.ts` reads TigZig's free public files (built from NSE, NSDL, AMFI and RBI publications) once a day: surveillance lists, promoter pledges, serious filings and rating cuts as warnings on each stock; foreign and domestic flows, futures positions, sector money, bank lending, mutual fund buying and large funds on the website's Market page. No licence is stated beyond "as is", so keep it to your own use. None of it has been tested as a price signal.

### Data library, funds and past headlines

`npm run library` (also part of the evening job) condenses every TigZig dataset into one encrypted row for the website's Data and Funds pages and the company records on each stock page, and adds new headlines to the `news_archive` table. Run `src/pulse/db/site_library.sql` once first. Any mutual fund can be searched and charted live through the database.

### Email briefs (works with the PC off)

The database sends a mail at 6:00, 12:00, 15:00, 18:00 and 21:00 IST, each with the news and filings since the one before: your practice shares, 16 Indian and world stories, 5 from the United States, up to 15 exchange filings and, morning and night, the 15 largest bulk and block deals of the last trading day. With `GEMINI_API_KEY` in `.env`, each story and filing gets one plain sentence saying what happened and why it could matter, and the mail opens with a short summary of the day.

1. Run `src/pulse/db/site_digest.sql` once.
2. Make a free key at resend.com, signing up with the address that should receive the mail (without your own domain Resend only delivers to that address).
3. Add `RESEND_API_KEY=...` and `DIGEST_TO=...` to `.env`, then `npm run digest`. It stores them in the database and sends one mail at once. `DIGEST_TO` can list several addresses, separated by commas. To reach addresses other than your Resend account's, verify a domain at resend.com/domains and add `DIGEST_FROM=Algoveda <brief@yourdomain>`.

### US market

The website has an India / US switch. US mode has its own dollar practice account, S&P 500 shares and popular ETFs, news with the shares it could move, indices and sectors, a momentum test (flattered by using today's members, and labelled so), and on each company page its figures, filings and insider trades from the SEC. The dashboard's "US market" link opens the same pages locally.

Set up: run `src/pulse/db/site_trading.sql` and `src/pulse/db/site_us.sql`, add `SEC_CONTACT=your-email` to `.env` (the SEC requires it), then `npm run us`. `npm run schedule` adds the daily US update.

### News with the PC off

`src/pulse/db/site_live.sql` makes the database itself collect headlines and exchange filings every 15 minutes and read new headlines with Gemini twice an hour. It replaces the earlier GitHub Actions job, so no repository secrets are needed.

### Every listed share, and company pages

`src/pulse/db/site_stocks.sql` keeps the whole NSE list (main board and SME) with the last day's prices, refreshed by the database each evening, and files headlines and filings under the companies they name. `npm run stocks` adds company figures and quarterly results from Yahoo (part of the evening job; `-- --all` for everything at once). The stock page shows these with five years of prices and volume, trend measures, and companies in the same business.

## Live prices, risky shares and accounts

- **Live strip** (dashboard and website): Nifty, Sensex, a countdown in the last 10 minutes before 9:15, and live prices for what is held. The dashboard asks NSE and BSE; BSE refuses cloud servers, so the website's Sensex comes from Yahoo and can run late.
- **Risky shares** page: shares up 30% or more in 20 sessions, with what happened to past rises like them (`python -m quant.pumps now`).
- **Terminal:** `TCS FA` (company accounts), `FUT`, `BOND`, `FXX`.

## Splits and bonus issues

The practice account adjusts itself on the ex date, as soon as a price from that day exists and before any stop-loss is
judged: extra shares are entered at ₹0 (so what was paid is unchanged and the average falls), and stop-losses, targets and
waiting orders move by the same ratio. Fractions are dropped. Reverse splits, rights issues and demergers are not adjusted,
and nor are price alerts set on the phone.

## Android app

`android/` is a self-contained app: its screens are inside the APK and it talks straight to the online database, so
orders, prices, charts, news, filings and notifications work with the computer off. The research lists are whatever the
computer last sent. English and Hindi, light and dark.

Notifications are the phone checking the database (about every 15 minutes, or every minute with *Instant alerts*); no
Google push service is involved. `src/pulse/db/site_fresh.sql` and `site_events.sql`
hold what the app adds to the database: results dates, dividends, splits and holidays are read from NSE twice a day.
Official quotes, market breadth and past dividends come from NSE's MCP server, asked by the phone itself. A home screen
widget shows the account.

"Why did it move?" shows, under any share that moved 2% or more in a day, its own NSE filings and the headlines that name
it (`site_why.sql`; NSE and Google News, read when asked). It does not claim a story caused the move. Dotted words such as
P/E, VIX and stop-loss explain themselves in English or Hindi when tapped.

GitHub builds it on every change as a signed release build and starts it on a virtual phone. The website offers it at
`/algoveda.apk`, with instructions at `/download.html`. The signing key is kept in the repository's Actions cache; if it is
ever lost, uninstall before installing.
