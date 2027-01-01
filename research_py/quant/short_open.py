"""Sell the forecaster's top 5 opening picks short at the next open and buy them back the same day.

Prices, series and limits come from NSE's own daily files in bhav/, not from Yahoo.
    python -m quant.short_open
"""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pandas as pd

ORDER = 10_000  # rupees per trade; brokerage is 0.03% up to Rs 20, so the percentage is the same up to Rs 66,000
SLIPPAGE = [0.0, 0.1, 0.25, 0.5]  # percent lost on each side, against the official open and close
SLOTS = 5  # a fifth of the money per pick, no borrowing


def charges() -> float:
    """Intraday round trip in percent of one side, as in src/costs.ts."""
    brokerage = min(ORDER * 0.0003, 20) * 2
    exchange, sebi = ORDER * 2 * 0.0000297, ORDER * 2 * 0.000001
    return (brokerage + exchange + sebi + (brokerage + exchange + sebi) * 0.18 + ORDER * 0.00025 + ORDER * 0.00003) / ORDER * 100


def unsplit(d: pd.DataFrame) -> pd.DataFrame:
    """Repairs the previous close on split and bonus days; rows must be sorted by share and day.

    The exchange's files leave it as it was, so a 1:5 split reads as an 80% fall. Ordinary shares are held within 20% a
    day: an opening 30% below or 40% above the last close is one of those, and counts as no overnight move.
    `split` is the running size of these steps: price / split and qty * split can be compared across days."""
    step = d["o"] / d["prev"].where(d["prev"] > 0)
    step = step.where((step < 0.7) | (step > 1.4), 1.0)
    d["prev"] = d["prev"] * step
    d["split"] = step.groupby(d["s"], sort=False).cumprod()
    return d


def bhav() -> pd.DataFrame:
    old = {"SYMBOL": "s", "SERIES": "series", "OPEN": "o", "HIGH": "h", "LOW": "l", "CLOSE": "c", "PREVCLOSE": "prev", "LAST": "last", "TOTALTRADES": "n", "TOTTRDQTY": "qty", "TOTTRDVAL": "value", "TIMESTAMP": "t"}
    new = {"TckrSymb": "s", "SctySrs": "series", "OpnPric": "o", "HghPric": "h", "LwPric": "l", "ClsPric": "c", "PrvsClsgPric": "prev", "LastPric": "last", "TtlNbOfTxsExctd": "n", "TtlTradgVol": "qty", "TtlTrfVal": "value", "TradDt": "t"}
    parts = []
    for f in Path("bhav").glob("cm*bhav.csv"):
        d = pd.read_csv(f)
        cols = new if "TckrSymb" in d.columns else old
        d = d[list(cols)].rename(columns=cols)
        d = d[d["series"].isin(["EQ", "BE", "BZ"])]
        # one date to a file; a few old files write the year with two figures
        d["t"] = pd.to_datetime(d["t"].iloc[0], dayfirst=cols is old)
        parts.append(d)
    d = pd.concat(parts, ignore_index=True)
    d["s"] = d["s"].str.replace(r"[^A-Za-z0-9]", "_", regex=True)
    return unsplit(d.sort_values(["s", "t"]).drop_duplicates(["s", "t"]).reset_index(drop=True))


def trades(d: pd.DataFrame) -> tuple[pd.DataFrame, int]:
    g = d.groupby("s")
    for col in ("t", "o", "h", "c", "prev", "series"):
        d[f"n_{col}"] = g[col].shift(-1)
    d["after_o"] = g["o"].shift(-2)
    d["turnover"] = g["value"].transform(lambda v: v.rolling(20, min_periods=5).mean())
    picks = pd.DataFrame(json.loads(Path("state/forecast_trail.json").read_text(encoding="utf-8")))
    picks["s"] = picks["s"].str.replace(r"[^A-Za-z0-9]", "_", regex=True)
    picks["t"] = pd.to_datetime(picks["t"])
    x = picks[["t", "s", "pred"]].merge(d, on=["t", "s"], how="inner")
    x = x[x["n_o"].notna() & ((x["n_t"] - x["t"]).dt.days <= 7)]
    return x, len(picks)


def outcome(x: pd.DataFrame, stop: float | None) -> pd.DataFrame:
    """Gross percent made by each short, before charges and slippage."""
    x = x[x["n_series"] == "EQ"].copy()  # BE and BZ are trade to trade: no selling what you do not hold
    x["gap"] = (x["n_o"] / x["n_prev"] - 1) * 100
    rise = (x["n_c"] / x["n_prev"] - 1) * 100
    # closed at the day's high near a price limit: no sellers, so the share cannot be bought back that day
    x["locked"] = (x["n_h"] - x["n_c"] < 0.001 * x["n_c"]) & (((rise > 4.8) & (rise < 5.1)) | ((rise > 9.8) & (rise < 10.1)) | (rise > 19.8))
    cover = np.where(x["locked"] & x["after_o"].notna(), x["after_o"], x["n_c"])
    x["gross"] = (1 - cover / x["n_o"]) * 100
    if stop:
        hit = (x["n_h"] / x["n_o"] - 1) * 100 >= stop
        x.loc[hit, "gross"] = -stop
    return x[x["gross"].abs() < 60]  # larger moves overnight are splits, not trades


def account(x: pd.DataFrame, cost: float, days: pd.DatetimeIndex) -> dict:
    net = x["gross"] - cost
    daily = (net.groupby(x["n_t"]).sum() / SLOTS / 100).reindex(days, fill_value=0.0)
    eq = (1 + daily).cumprod()
    years = len(days) / 250
    return {"trades": len(x), "per trade %": net.mean(), "won %": (net > 0).mean() * 100,
            "a year %": (eq.iloc[-1] ** (1 / years) - 1) * 100, "worst drop %": (eq / eq.cummax().clip(lower=1) - 1).min() * 100,
            "worst day %": daily.min() * 100, "worst trade %": net.min()}


RULES = {
    "every pick": (lambda x: x, None),
    "every pick, stop 3%": (lambda x: x, 3.0),
    "only if it opened higher": (lambda x: x[x["gap"] > 0], None),
    "only if it opened 1%+ higher": (lambda x: x[x["gap"] >= 1], None),
    "only shares trading Rs 50 crore a day": (lambda x: x[x["turnover"] >= 5e8], None),
}


def main() -> None:
    d = bhav()
    x, total = trades(d)
    base = charges()
    print(f"{total} picks, {len(x)} found in NSE files, {x['t'].min():%d %b %Y} to {x['n_t'].max():%d %b %Y}")
    print(f"charges {base:.3f}% a trade; slippage is added on both sides")
    eq = x[x["n_series"] == "EQ"]
    print(f"not allowed intraday (trade to trade): {len(x) - len(eq)}; locked at upper limit at the close: {int(outcome(x, None)['locked'].sum())}")

    # is it the picks, or does every share tend to fall after the open?
    every = d[(d["n_series"] == "EQ") & (d["turnover"] >= 5e7) & (d["prev"] >= 20) & (d["t"] >= x["t"].min())]
    fall = (every["n_c"] / every["n_o"] - 1) * 100
    print(f"open to close, any liquid share: {fall[fall.abs() < 60].mean():+.3f}%; the picks: {-outcome(x, None)['gross'].mean():+.3f}%")

    calendar = pd.DatetimeIndex(sorted(x["n_t"].unique()))
    for label, days in [("2019-2022, for choosing", calendar[calendar < "2023-01-01"]), ("2023-2026, the test", calendar[calendar >= "2023-01-01"])]:
        for slip in SLIPPAGE:
            rows = {}
            for name, (rule, stop) in RULES.items():
                o = outcome(x, stop)
                o = rule(o[o["n_t"].isin(days)])
                rows[name] = account(o, base + 2 * slip, days)
            print(f"\n{label}, slippage {slip}% a side")
            print(pd.DataFrame(rows).T.round(2).to_string())


if __name__ == "__main__":
    main()
