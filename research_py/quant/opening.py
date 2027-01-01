"""Picks the opening list with a second model. It starts from the forecaster's own number for every share and adds what
the share and the market did that day and what the US did the session before: the list is made while the US is still
trading. Tested on years it had not seen (2022-26) its 15 picks opened 0.58% higher (71% of them up), against 0.50% for
the forecaster alone and 0.21% for every share. Bought at that open they lost 0.42% by the close, before costs.

    python -m quant.opening    rewrites the gap list in signals/forecast_today.json (run after the predict step)
"""
from __future__ import annotations

import json
import time
import warnings
from pathlib import Path

import lightgbm as lgb
import numpy as np
import pandas as pd

from .pumps import table

MODEL, TODAY, ALL = Path("state/opening_evening.txt"), Path("signals/forecast_today.json"), Path("signals/forecast_all.json")
DUMP = Path("signals/rls_gap.csv")
GLOBALS = ("SP500", "NASDAQ", "USVIX", "CRUDE", "USDINR", "US10Y", "DOLLAR")
FEATURES = ["rls", "day", "intra", "gap", "rng", "pos", "vol", "vr", "gap5", "gap60", "intra20", "m5", "m20", "m250", "turnover", "fh", "deliv",
            "mday", "mintra", "mgap", *GLOBALS]


def clean(s: pd.Series) -> pd.Series:
    return s.str.replace(r"[^A-Za-z0-9]", "_", regex=True)


def finished(path: Path) -> pd.DataFrame:
    """A global series without the day that was still trading when it was downloaded. The model learnt from finished
    days only: a half-done US session read as a crash and marked every Indian share to open lower."""
    d = pd.read_csv(path)
    d["t"] = pd.to_datetime(d["t"]).astype("datetime64[ns]")
    got = pd.Timestamp(path.stat().st_mtime, unit="s", tz="UTC").tz_convert("America/New_York")
    return d[d["t"] <= got.tz_localize(None).normalize() - pd.Timedelta(days=0 if got.hour >= 17 else 1)]


def add_world(u: pd.DataFrame, name: str, series: pd.DataFrame) -> pd.DataFrame:
    """The latest move of a world series from a session dated BEFORE each row's day; the same day's ends after the list is made."""
    x = pd.DataFrame({"t": series["t"], name: series["c"].pct_change() * 100})
    return pd.merge_asof(u.sort_values("t"), x.sort_values("t"), on="t", allow_exact_matches=False)


def frame() -> pd.DataFrame:
    u = table().sort_values(["s", "t"]).reset_index(drop=True)
    u["t"] = pd.to_datetime(u["t"]).astype("datetime64[ns]")
    g = u.groupby("s")
    u["day"] = (u["night"] * u["c"] / u["o"] - 1) * 100
    u["gap"] = (u["night"] - 1) * 100
    u["intra"] = (u["c"] / u["o"] - 1) * 100
    u["vol"] = g["r"].transform(lambda v: v.rolling(60, min_periods=30).std())
    for n in (5, 20, 250):
        u[f"m{n}"] = np.expm1(g["cum"].shift(1) - g["cum"].shift(n + 1)) * 100
    u["turn"] = g["turnover"].shift(1)
    u["fh"] = g["from_high"].shift(1)
    u["rng"] = (u["h"] - u["l"]) / u["c"] * 100
    u["pos"] = (u["c"] - u["l"]) / (u["h"] - u["l"]).replace(0, np.nan)
    u["vr"] = u["turnover"] / u["turn"]
    for name, col, n, low in (("gap5", "gap", 5, 3), ("gap60", "gap", 60, 20), ("intra20", "intra", 20, 10)):
        u[name] = g[col].transform(lambda v: v.rolling(n, min_periods=low).mean())
    u["ngap"], u["nday"] = g["gap"].shift(-1), g["day"].shift(-1)
    market = u[u["turnover"] >= 2e7].groupby("t").agg(mday=("day", "median"), mintra=("intra", "median"), mgap=("gap", "median"))
    u = u.join(market, on="t").sort_values("t")
    for name in GLOBALS:
        u = add_world(u, name, finished(Path(f"data_global/{name}.csv")))
    return u


def model(u: pd.DataFrame) -> lgb.Booster:
    """Trained on every past forecast, and again once it is a month old."""
    if MODEL.exists() and time.time() - MODEL.stat().st_mtime < 30 * 86400:
        return lgb.Booster(model_file=str(MODEL))
    r = pd.read_csv(DUMP)
    r = pd.DataFrame({"t": pd.to_datetime(r["date"]).astype("datetime64[ns]"), "s": clean(r["symbol"]), "rls": r["gap"]})
    x = u.merge(r, on=["t", "s"])
    x = x[x["ngap"].notna() & (x["ngap"].abs() < 20) & (x["nday"].abs() < 25)]
    m = lgb.train(dict(objective="huber", learning_rate=0.02, num_leaves=31, min_data_in_leaf=1500, feature_fraction=0.7, lambda_l2=10, verbosity=-1),
                  lgb.Dataset(x[FEATURES], x["ngap"].clip(-6, 6)), 400)
    m.save_model(str(MODEL))
    return m


def main() -> None:
    today, every = json.loads(TODAY.read_text()), json.loads(ALL.read_text())
    day = pd.Timestamp(today["asOf"])
    u = frame()
    if every["asOf"] != today["asOf"] or not (u["t"] == day).any():
        return print(f"opening list left as the forecaster wrote it: no exchange file for {today['asOf']} yet")
    f = pd.DataFrame(every["list"])
    f["s"] = clean(f["symbol"])
    x = u[u["t"] == day].merge(f[["s", "gapPct"]].rename(columns={"gapPct": "rls"}), on="s")
    x["p"] = model(u).predict(x[FEATURES])
    top = x.sort_values("p", ascending=False).head(15)
    rows = f.set_index("s")
    today["byGap"] = [{**{k: None if pd.isna(v) else v for k, v in rows.loc[r.s].to_dict().items()}, "gapPct": round(float(r.p), 4),
                       "netPct": round(float(r.p - rows.loc[r.s, "costPct"]), 4)} for r in top.itertuples()]
    today["gapModel"] = "second model"
    # the call and the market figure must come from the same numbers as the list under them
    today["exp5"] = float(np.mean([r["netPct"] for r in today["byGap"][:5]]))
    today["call"] = "trade" if today["exp5"] >= today["gatePct"] else "cash"
    today["expectedMarketGap"] = round(float(x["p"].mean()), 4)
    # NaN is not JSON: the dashboard could not read the file at all
    TODAY.write_text(json.dumps(today, allow_nan=False))
    print(f"opening list for after {day:%d %b}: " + ", ".join(r["symbol"] for r in today["byGap"][:8]))


if __name__ == "__main__":
    warnings.filterwarnings("ignore")
    main()
