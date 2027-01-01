"""Shares that jump 15-20% or lock at a circuit: what came before, and can they be named the evening before?

    PYTHONPATH=research_py python -m quant.bigmoves     (repo root; reads bhav/ and data_history/)

Each year 2023-2026 is scored by a model that saw only earlier years. A list is made from one evening's data and
judged on the next day, and on what a buyer at that next open would have got: a share locked at its upper limit from
the open cannot be bought. Writes signals/bigmoves.json. With --today only tonight's lists are made (the evening job).
"""
from __future__ import annotations

import json
import sys
import warnings
from pathlib import Path

import numpy as np
import pandas as pd
from lightgbm import LGBMClassifier
from sklearn.metrics import roc_auc_score

from .events import kinds
from .short_open import bhav

warnings.filterwarnings("ignore")
COST = 0.30  # buying and selling the same day, per cent
BANDS = (2, 5, 10, 20)
KINDS = ["Order win", "Results", "Acquisition or merger", "Buyback", "Bonus or split", "Credit rating", "Approval or launch", "Press release"]


def at_band(ret: pd.Series) -> pd.Series:
    """The move is the size of a daily price limit (2, 5, 10 or 20%), to the paisa the exchange rounds to."""
    return np.logical_or.reduce([(ret.abs() > b - 0.25) & (ret.abs() < b + 0.06) for b in BANDS])


LIST_MADE = pd.Timedelta(hours=20)  # the evening job writes the lists at about this time


def list_day(when: pd.Series, days: np.ndarray, overnight: bool) -> np.ndarray:
    """Which day's row a filing belongs to, as a place in `days`. Normally the first evening list made after it, or the
    newest day for one already in tonight's file. `overnight`: the last day before the next open, for asking afterwards
    what was public by 9:15 (-1: before the first day)."""
    if overnight:
        return days.searchsorted((when - pd.Timedelta(hours=9, minutes=15)).values, side="right") - 1
    return np.minimum(days.searchsorted((when - LIST_MADE).values, side="left"), len(days) - 1)


def frame(overnight: bool = False) -> pd.DataFrame:
    d = bhav()
    d = d[(d.c > 0) & (d.o > 0) & (d.prev > 0)].copy()
    d["ret"] = (d.c / d.prev - 1) * 100
    d = d[d.ret.abs() < 25].reset_index(drop=True)  # larger is a misprint or a special day, not a move
    d["adj"], d["adj_h"] = d.c / d.split, d.h / d.split  # splits and bonuses taken out, so that days can be compared
    locked = at_band(d.ret)
    d["uc"] = locked & (d.ret > 0) & (d.h - d.c < 0.001 * d.c)
    d["lc"] = locked & (d.ret < 0) & (d.c - d.l < 0.001 * d.c)
    d["gap"] = (d.o / d.prev - 1) * 100
    d["shut"] = d.uc & (d.l - d.c > -0.001 * d.c)  # never traded below the limit: nobody could buy
    g = d.groupby("s", sort=False)
    d["turn20"] = g.value.transform(lambda x: x.rolling(20, min_periods=10).median())
    d["surge"] = d.value / g.value.transform(lambda x: x.rolling(20, min_periods=10).mean().shift(1))
    for n in (5, 20, 60):
        d[f"r{n}"] = (d.adj / g.adj.shift(n) - 1) * 100
    d["vol20"] = g.ret.transform(lambda x: x.rolling(20, min_periods=10).std())
    d["max20"] = g.ret.transform(lambda x: x.rolling(20, min_periods=10).max())
    d["uc10"] = g.uc.transform(lambda x: x.astype(float).rolling(10, min_periods=1).sum())
    d["lc10"] = g.lc.transform(lambda x: x.astype(float).rolling(10, min_periods=1).sum())
    d["range"] = (d.h - d.l) / d.prev * 100
    d["closepos"] = (d.c - d.l) / (d.h - d.l).replace(0, np.nan)
    d["from_high"] = (d.adj / g.adj_h.transform(lambda x: x.rolling(250, min_periods=20).max()) - 1) * 100
    d["age"] = g.cumcount()
    d["trade2trade"] = (d.series != "EQ").astype(int)
    d["price"] = np.log(d.c)
    d["turn"] = np.log10(d.turn20)
    days = np.sort(d.t.unique())
    d["mkt"] = d.groupby("t").ret.transform("median")
    d["mkt_ucs"] = d.groupby("t").uc.transform("mean") * 100

    # a filing counts for the first list made after it; one made later that night was not known to the list
    f = pd.read_csv("data_history/announcements.csv.gz").fillna("")
    f["when"] = pd.to_datetime(f["at"], format="%d-%b-%Y %H:%M:%S", errors="coerce")
    f = f.dropna(subset=["when"])
    f["kind"] = kinds(f)
    f["s"] = f.symbol.str.replace(r"[^A-Za-z0-9]", "_", regex=True)
    at = list_day(f.when, days, overnight)
    f = f[at >= 0].assign(t=days[at[at >= 0]])
    n = f.groupby(["s", "t"]).size().rename("filings")
    k = pd.get_dummies(f.set_index(["s", "t"]).kind).groupby(level=[0, 1]).max().reindex(columns=KINDS, fill_value=0)
    d = d.join(n, on=["s", "t"]).join(k, on=["s", "t"])
    d[["filings", *KINDS]] = d[["filings", *KINDS]].fillna(0).astype(int)

    dl = pd.read_csv("data_history/delivery.csv.gz")
    dl = pd.DataFrame({"s": dl.symbol.astype(str).str.replace(r"[^A-Za-z0-9]", "_", regex=True), "t": pd.to_datetime(dl.t), "deliv": pd.to_numeric(dl.deliv, errors="coerce")}).drop_duplicates(["s", "t"])
    d = d.merge(dl, on=["s", "t"], how="left")

    # the next trading day, only if the share traded on the very next day of the exchange
    nxt = d[["s", "t", "ret", "uc", "lc", "gap", "shut", "o", "c", "h", "prev"]].copy()
    nxt = nxt[nxt.t > days[0]]  # the first day of all follows nothing
    nxt["t"] = days[days.searchsorted(nxt.t.values) - 1]
    nxt = nxt.rename(columns={c: "n_" + c for c in nxt.columns if c not in ("s", "t")})
    d = d.merge(nxt, on=["s", "t"], how="left")
    d.loc[d.t == days[-1], [c for c in d.columns if c.startswith("n_")]] = np.nan
    return d


FEATURES = ["ret", "gap", "r5", "r20", "r60", "vol20", "max20", "uc10", "lc10", "range", "closepos", "from_high", "age", "trade2trade", "price", "turn", "surge",
            "deliv", "mkt", "mkt_ucs", "filings", "uc", "lc", *KINDS]
TARGETS = {"up": ("locks at its upper limit or closes 10% up", lambda d: d.n_uc.astype(bool) | (d.n_ret >= 10)),
           "jump15": ("closes 15% or more up", lambda d: d.n_ret >= 15),
           "down": ("locks at its lower limit or closes 10% down", lambda d: d.n_lc.astype(bool) | (d.n_ret <= -10))}


def fit(d: pd.DataFrame, y: pd.Series) -> LGBMClassifier:
    return LGBMClassifier(n_estimators=250, learning_rate=0.02, num_leaves=31, min_child_samples=300, subsample=0.7, subsample_freq=1,
                          colsample_bytree=0.7, reg_lambda=10.0, verbose=-1).fit(d[FEATURES], y)


def main():
    d = frame()
    liquid = d[d.turn20 >= 1e7]  # Rs 1 crore a day: below that a list cannot be used
    now, last = liquid[liquid.t == liquid.t.max()], liquid.t.max()
    x = liquid[liquid.n_ret.notna()]
    out = {"asOf": str(last.date())}
    # the exchange's files spell & and - as _ here; the lists are written with the real symbols
    real = {"".join(c if c.isalnum() else "_" for c in k): k for k in json.loads(Path("state/names.json").read_text(encoding="utf-8"))}
    listed = lambda m: [{"symbol": real.get(a.s, a.s), "chance": round(float(a.p * 100), 1), "close": round(float(a.c), 2)}
                        for a in now.assign(p=m.predict_proba(now[FEATURES])[:, 1]).sort_values("p", ascending=False).head(20).itertuples()]
    if "--today" in sys.argv:
        stored = Path("signals/bigmoves.json")
        out["tests"] = json.loads(stored.read_text()).get("tests", {}) if stored.exists() else {}
        for key, (_, target) in TARGETS.items():
            out[key] = listed(fit(x.iloc[::2], target(x.iloc[::2])))
        stored.write_text(json.dumps(out, indent=1))
        return print(f"big-move lists after {last:%d %b}: may fall hard " + ", ".join(r["symbol"] for r in out["down"][:8]))

    print(f"=== how often, shares trading Rs 1 crore a day, per day ({x.t.min():%Y} to {x.t.max():%b %Y})")
    per = x.groupby("t").agg(n=("s", "size"), uc=("uc", "sum"), lc=("lc", "sum"), up15=("ret", lambda r: (r >= 15).sum()))
    for year, p in per.groupby(per.index.year):
        print(f"  {year}: {p.n.mean():5.0f} shares, upper limit {p.uc.mean():5.1f}, lower limit {p.lc.mean():5.1f}, up 15%+ {p.up15.mean():4.1f}")

    print("\n=== could the move be bought the same day? (2023 on)")
    r = x[x.t >= "2023-01-01"]
    for name, rows in (("closed at upper limit", r[r.uc]), ("closed 15%+ up", r[r.ret >= 15])):
        print(f"  {name}: {len(rows):,}; opened already up {rows.gap.mean():+.1f}% on average; never traded below the limit {rows.shut.mean() * 100:.0f}%; opened under +2% {(rows.gap < 2).mean() * 100:.0f}%")

    print("\n=== what was true the evening before, against every share (2023 on): chance of the next day")
    base = {k: t(r).mean() for k, (_, t) in TARGETS.items()}
    print(f"  {'any share':44s} {len(r):8,d}  " + "  ".join(f"{k} {v * 100:5.2f}%" for k, v in base.items()))
    cases = [("locked at upper limit today", r.uc), ("upper limit 3+ times in 10 days", r.uc10 >= 3), ("locked at lower limit today", r.lc),
             ("up 10%+ today, not locked", (r.ret >= 10) & ~r.uc), ("value traded 5x usual", r.surge >= 5), ("up 30%+ in 20 days", r.r20 >= 30), ("down 20%+ in 20 days", r.r20 <= -20),
             ("trade-to-trade series", r.trade2trade == 1), ("trades Rs 1-5 crore a day", r.turn20 < 5e7), ("trades Rs 100 crore+ a day", r.turn20 >= 1e9), ("price under Rs 50", r.c < 50),
             ("any filing overnight", r.filings > 0), *[(f"filing: {k}", r[k] == 1) for k in KINDS]]
    for name, mask in cases:
        rows = r[mask]
        if len(rows) > 100:
            print(f"  {name:44s} {len(rows):8,d}  " + "  ".join(f"{k} {t(rows).mean() * 100:5.2f}%" for k, (_, t) in TARGETS.items()))

    print("\n=== a model for each, every year scored by earlier years only; 20 names an evening")
    out["tests"] = {}
    for key, (says, target) in TARGETS.items():
        scored = []
        for year in (2023, 2024, 2025, 2026):
            train, test = x[x.t < f"{year}-01-01"], x[(x.t >= f"{year}-01-01") & (x.t < f"{year + 1}-01-01")]
            m = fit(train.iloc[::2], target(train.iloc[::2]))
            scored.append(test.assign(p=m.predict_proba(test[FEATURES])[:, 1], hit=target(test)))
        s = pd.concat(scored)
        top = s.sort_values("p", ascending=False).groupby("t").head(20)
        buy = top[~top.n_shut.astype(bool)]
        trade = (buy.n_c / buy.n_o - 1) * 100 - COST
        res = {"auc": round(float(roc_auc_score(s.hit, s.p)), 3), "base": round(float(s.hit.mean() * 100), 2), "top20": round(float(top.hit.mean() * 100), 1),
               "caught": round(float(top.hit.sum() / s.hit.sum() * 100), 1), "nextDay": round(float(top.n_ret.mean()), 2), "openToCloseNet": round(float(trade.mean()), 2),
               "lockedShut": round(float(top.n_shut.astype(bool).mean() * 100), 1),
               "byYear": {int(y): round(float(v.hit.mean() * 100), 1) for y, v in top.groupby(top.t.dt.year)}}
        out["tests"][key] = res
        print(f"  {says}: AUC {res['auc']}; of 20 named, {res['top20']}% did (any share {res['base']}%), catching {res['caught']}% of all; by year {res['byYear']}")
        print(f"      those 20 averaged {res['nextDay']:+.2f}% next day from the evening's close; bought at the open, sold at the close: {res['openToCloseNet']:+.2f}% after costs; {res['lockedShut']}% could not be bought")

        # tonight's list, from everything with a known result
        m = fit(x.iloc[::2], target(x.iloc[::2]))
        out[key] = listed(m)
        if key == "up":
            gain = pd.Series(m.booster_.feature_importance("gain"), FEATURES).sort_values(ascending=False)
            print("      what it leans on:", ", ".join(f"{k} {v / gain.sum() * 100:.0f}%" for k, v in gain.head(8).items()))

    print(f"\n=== the last full day, {last:%d %b %Y}: big movers, and what showed the evening before")
    days = np.sort(liquid.t.unique())
    before = liquid[liquid.t == days[-2]]
    train = x[x.t < days[-2]].iloc[::2]
    rank = {k: before.assign(p=fit(train, t(train)).predict_proba(before[FEATURES])[:, 1]).set_index("s").p.rank(ascending=False) for k, (_, t) in TARGETS.items() if k != "jump15"}
    big = now[(now.ret >= 10) | (now.ret <= -10) | now.uc | now.lc]
    was = before.set_index("s")
    print(f"  {len(big)} of {len(now)}: upper limit {int(now.uc.sum())}, lower limit {int(now.lc.sum())}, up 15%+ {int((now.ret >= 15).sum())}")
    for a in big[(big.ret >= 12) | (big.ret <= -12)].sort_values("ret", ascending=False).itertuples():
        if a.s not in was.index:
            continue
        w = was.loc[a.s]
        told = [k for k in KINDS if w[k]] or (["filing"] if w.filings else [])
        key = "up" if a.ret > 0 else "down"
        print(f"  {a.s:12s} {a.ret:+6.1f}% open {a.gap:+5.1f}%{' LOCKED' if a.uc or a.lc else '':7s}| day before {w.ret:+5.1f}%, 20d {w.r20:+5.0f}%, value x{w.surge:.1f}, limits {int(w.uc10)}up/{int(w.lc10)}dn, "
              f"Rs {w.turn20 / 1e7:.0f}cr | filing: {', '.join(told) or 'none'} | model rank {rank[key].get(a.s, np.nan):.0f}")
    Path("signals/bigmoves.json").write_text(json.dumps(out, indent=1))
    print("\nfor the next day:", {k: [r["symbol"] for r in out[k][:12]] for k in TARGETS})


if __name__ == "__main__":
    main()
