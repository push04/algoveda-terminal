"""Can tomorrow's open-to-close move be predicted from what is known before 9:00?

Every liquid NSE share (delisted ones too), each year predicted by a model trained on earlier years only.
A second model also sees the opening jump, which is only roughly known at 9:05 from the pre-open price.
    python -m quant.intraday
"""
from __future__ import annotations

from pathlib import Path

import lightgbm as lgb
import numpy as np
import pandas as pd

from .events import kinds
from .short_open import SLOTS, bhav, charges

YEARS = [2022, 2023, 2024, 2025, 2026]
SLIPPAGE = [0.0, 0.05, 0.1, 0.25]


def clean(s: pd.Series) -> pd.Series:
    return s.astype(str).str.replace(r"[^A-Za-z0-9]", "_", regex=True)


def panel(today: pd.Timestamp | None = None) -> pd.DataFrame:
    """One row a share a day: features as of that evening and the next morning, and what the next day did.

    With `today`, the newest day's rows are kept as well: they are what a forecast for that morning is made from.
    """
    d = bhav()
    d["r"] = np.log(d["c"] / d["prev"]).clip(-0.25, 0.25)
    # shares traded, in today's shares: a split changes their number
    d["qty"], d["n_split"] = d["qty"] * d["split"], d.pop("split")
    d["top"] = d["h"] / d["n_split"]
    d["gap0"] = (d["o"] / d["prev"] - 1) * 100
    d["day0"] = (d["c"] / d["o"] - 1) * 100
    g = d.groupby("s", sort=False)
    roll = lambda col, n, how: getattr(g[col].rolling(n, min_periods=max(3, n // 2)), how)().reset_index(level=0, drop=True)
    for n in (5, 20, 60):
        d[f"ret{n}"] = roll("r", n, "sum")
        d[f"gapavg{n}"], d[f"dayavg{n}"] = roll("gap0", n, "mean"), roll("day0", n, "mean")
    d["vol20"] = roll("r", 20, "std")
    d["turnover"] = roll("value", 20, "mean")
    d["vol_x"] = d["qty"] / roll("qty", 20, "median")
    d["size_x"] = (d["qty"] / d["n"]) / roll("qty", 20, "sum") * roll("n", 20, "sum")
    d["range"] = (d["h"] - d["l"]) / d["prev"] * 100
    d["place"] = (d["c"] - d["l"]) / (d["h"] - d["l"]).replace(0, np.nan)
    d["close_last"] = (d["c"] / d["last"] - 1) * 100
    d["r1"] = d["r"]
    d["high60"] = d["c"] / d["n_split"] / roll("top", 60, "max") - 1

    dl = pd.read_csv("data_history/delivery.csv.gz", usecols=["t", "symbol", "deliv"])
    dl["s"], dl["t"] = clean(dl["symbol"]), pd.to_datetime(dl["t"])
    d = d.merge(dl[["s", "t", "deliv"]].drop_duplicates(["s", "t"]), on=["s", "t"], how="left")
    d["deliv_x"] = d["deliv"] - d.groupby("s")["deliv"].transform(lambda x: x.rolling(20, min_periods=5).median())

    market = d[d["turnover"] >= 5e7].groupby("t")[["r", "gap0", "day0"]].median().add_prefix("mkt_")
    d = d.join(market, on="t")
    for name in ("SP500", "NASDAQ", "USVIX", "NIKKEI", "HANGSENG", "CRUDE", "GOLD", "USDINR", "COPPER", "ALUMINIUM", "ZINC"):
        f = Path(f"data_global/{name}.csv")
        if not f.exists():
            continue
        x = pd.read_csv(f, parse_dates=["t"]).set_index("t")["c"].pct_change() * 100
        # by 9:00 the next morning every market's session of the same date has closed
        cal = pd.DatetimeIndex(sorted(d["t"].unique()))
        d[name] = d["t"].map(x[~x.index.duplicated()].sort_index().reindex(cal, method="ffill", limit=4))

    # a market-wide figure says nothing about which share: this is each share's own past response to the metal
    cal = pd.DatetimeIndex(sorted(d["t"].unique()))
    for name in ("COPPER", "ALUMINIUM", "ZINC"):
        if name not in d.columns:
            continue
        by_day = d.drop_duplicates("t").set_index("t")[name].reindex(cal)
        x = d["t"].map(by_day.shift(1))  # the session before this day's open
        y = d["gap0"] - d["mkt_gap0"]
        sums = pd.DataFrame({"s": d["s"], "x": x, "y": y, "xy": x * y, "xx": x * x}).dropna()
        r = sums.groupby("s")[["x", "y", "xy", "xx"]].rolling(250, min_periods=120).mean().reset_index(level=0, drop=True)
        slope = (r["xy"] - r["x"] * r["y"]) / (r["xx"] - r["x"] ** 2)
        d[f"push_{name}"] = slope.reindex(d.index) * d[name]

    g = d.groupby("s", sort=False)
    for col in ("t", "o", "c", "prev", "h", "l", "last", "series"):
        d[f"n_{col}"] = g[col].shift(-1)
    d["after_o"] = g["o"].shift(-2)
    if today is not None:
        newest = d["t"] == d["t"].max()
        d.loc[newest, "n_t"], d.loc[newest, "n_series"] = today, d.loc[newest, "series"]

    # filings made between this day's close and the next morning's auction
    a = pd.read_csv("data_history/announcements.csv.gz")
    a["when"] = pd.to_datetime(a["at"], format="mixed", dayfirst=True, errors="coerce")
    a = a.dropna(subset=["when"]).reset_index(drop=True)
    a["kind"] = kinds(a).fillna("Other")
    a["s"] = clean(a["symbol"])
    cal = pd.DatetimeIndex(sorted(d["t"].unique()))
    i = cal.searchsorted((a["when"] - pd.Timedelta(hours=15, minutes=30)).dt.normalize(), side="right") - 1
    a = a[i >= 0].assign(t=cal[i[i >= 0]])
    a = a.merge(d[["s", "t", "n_t"]], on=["s", "t"])
    a = a[a["when"] < a["n_t"] + pd.Timedelta(hours=9)]
    top = a["kind"].value_counts().index[:14]
    flags = pd.crosstab([a["s"], a["t"]], a["kind"].where(a["kind"].isin(top), "Other"))
    flags.columns = [f"f{k}" for k in range(len(flags.columns))]
    d = d.join(flags, on=["s", "t"])
    d[list(flags.columns)] = d[list(flags.columns)].fillna(0)

    deals = pd.read_csv("data_history/bulk_deals.csv.gz", parse_dates=["day"])
    deals["s"] = clean(deals["symbol"])
    deals["net"] = deals["qty"] * deals["price"] * np.where(deals["side"].str.upper().str.startswith("B"), 1, -1)
    net = deals.groupby(["s", "day"])["net"].agg(["sum", "count"]).rename(columns={"sum": "deal_net", "count": "deals"})
    d = d.join(net.rename_axis(["s", "t"]), on=["s", "t"])
    d["deal_net"] = (d["deal_net"] / d["turnover"]).fillna(0)
    d["deals"] = d["deals"].fillna(0)

    keep = (d["turnover"] >= 5e7) & (d["prev"] >= 20) & (d["n_series"] == "EQ") & ((d["n_t"] - d["t"]).dt.days <= 7)
    d = d[keep].copy()
    d["n_gap"] = (d["n_o"] / d["n_prev"] - 1) * 100
    d["y"] = ((d["n_c"] / d["n_o"] - 1) * 100).clip(-20, 20)
    return d[d["y"].notna() | (d["n_t"] == today)] if today is not None else d[d["y"].notna()]


def features(d: pd.DataFrame) -> list[str]:
    skip = {"s", "series", "t", "o", "h", "l", "c", "prev", "last", "value", "qty", "n", "y", "r", "deliv_raw", "after_o", "top"}
    return [c for c in d.columns if c not in skip and not c.startswith("n_")]


def train(d: pd.DataFrame, cols: list[str], target: pd.Series, rows: np.ndarray) -> lgb.Booster:
    return lgb.train({"objective": "huber", "alpha": 1.0, "learning_rate": 0.02, "num_leaves": 31, "min_data_in_leaf": 2000,
                      "feature_fraction": 0.7, "bagging_fraction": 0.7, "bagging_freq": 1, "lambda_l2": 10, "verbosity": -1},
                     lgb.Dataset(d.loc[rows, cols], target[rows]), 400)


def walk(d: pd.DataFrame, cols: list[str], target: pd.Series) -> np.ndarray:
    out = np.full(len(d), np.nan)
    for year in YEARS:
        before, test = (d["t"] < f"{year}-01-01").to_numpy(), (d["t"].dt.year == year).to_numpy()
        out[test] = train(d, cols, target, before).predict(d.loc[test, cols])
    return out


def trade(x: pd.DataFrame, side: int, cover: str, cost: float, days: pd.DatetimeIndex) -> dict:
    """side -1 sells the five weakest at the open, +1 buys the five strongest; both are closed the same day."""
    pick = x.sort_values("pred", ascending=side < 0).groupby("n_t").head(SLOTS)
    move = (pick["n_c"] / pick["n_prev"] - 1) * 100
    stuck = (move * side < 0) & ((move.abs().between(4.8, 5.1)) | (move.abs().between(9.8, 10.1)) | (move.abs() > 19.8))
    stuck &= np.where(side < 0, pick["n_h"] - pick["n_c"], pick["n_c"] - pick["n_l"]) < 0.001 * pick["n_c"]
    out = np.where(stuck & pick["after_o"].notna(), pick["after_o"], pick[cover])
    net = side * (out / pick["n_o"] - 1) * 100 - cost
    keep = np.abs(net) < 60
    net, pick = net[keep], pick[keep]
    daily = (net.groupby(pick["n_t"]).sum() / SLOTS / 100).reindex(days, fill_value=0)
    eq = (1 + daily).cumprod()
    return {"per trade %": net.mean(), "won %": (net > 0).mean() * 100, "a year %": (eq.iloc[-1] ** (250 / len(days)) - 1) * 100,
            "worst drop %": (eq / eq.cummax().clip(lower=1) - 1).min() * 100, "worst day %": daily.min() * 100}


def main() -> None:
    d = panel().reset_index(drop=True)
    print(f"{len(d):,} share days, {d['s'].nunique()} shares, {d['t'].min():%b %Y} to {d['n_t'].max():%b %Y}", flush=True)
    base = charges()
    for title, extra in (("KNOWN BEFORE 9:00", []), ("ALSO KNOWING THE OPENING JUMP (9:05)", ["n_gap"])):
        cols = features(d) + extra
        d["pred"] = walk(d, cols, d["y"] - d.groupby("t")["y"].transform("mean"))
        x = d[d["pred"].notna()]
        ic = x.groupby("t")[["pred", "y"]].apply(lambda g: g["pred"].rank().corr(g["y"].rank()))
        print(f"\n=== {title}: {len(cols)} inputs. Rank agreement with what happened (0 is none, 1 is perfect): {ic.mean():.3f}; by year "
              + ", ".join(f"{y} {v:.3f}" for y, v in ic.groupby(ic.index.year).mean().items()))
        days = pd.DatetimeIndex(sorted(x["n_t"].unique()))
        rows = {}
        for side, name in ((-1, "short 5 weakest"), (1, "buy 5 strongest")):
            for cover in ("n_c", "n_last"):
                for slip in SLIPPAGE:
                    # the opening auction has one price for everyone, so slippage is charged on the exit only
                    rows[f"{name}, exit at {'close' if cover == 'n_c' else 'last trade'}, exit slip {slip}%"] = trade(x, side, cover, base + slip, days)
        print(pd.DataFrame(rows).T.round(2).to_string(), flush=True)

    # how big a move is coming is a different question from which way
    big = (d["y"].abs() >= 5).astype(float)
    d["pred"] = walk(d, features(d), big)
    x = d[d["pred"].notna()]
    top = x.sort_values("pred", ascending=False).groupby("t").head(10)
    print(f"\n=== A 5% move between open and close: {big[x.index].mean() * 100:.1f}% of all share days; "
          f"{(top['y'].abs() >= 5).mean() * 100:.1f}% of the ten a day the model flags. Of those that did move, up {(top.loc[top['y'].abs() >= 5, 'y'] > 0).mean() * 100:.0f}%.")


if __name__ == "__main__":
    main()
