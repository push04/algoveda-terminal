"""Each quarter by itself: what happened in it, how the swing rules did, and what could be known on its first day.

    PYTHONPATH=research_py python -m quant.quarter_events      after quant.reach curves

1. A table of every quarter since 2009: the market, world prices, and the words that were unusually common in that quarter's headlines.
2. Which of ten readings at a quarter's start go with that quarter's result, in 2009-18 and again in 2020-26.
3. Walking forward: at each quarter's start one of the swing rules is picked from earlier quarters only, in six ways, and held for that quarter.
   A change of rule costs 0.4% of the money. Picks are judged against the plain average of all rules. Nothing later than the quarter is used.
"""
from __future__ import annotations

import re
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
import pandas as pd

from .bench import COST, Market, brakes, middle

CURVES, WORLD = Path("data_history/reach_curves.pkl"), Path("data_history/world_long.csv")
TICKERS = {"us": "^GSPC", "rupee": "INR=X", "oil": "CL=F", "gold": "GC=F", "fear": "^VIX"}
KEY = ["entry", "places", "trail", "pool", "add"]
# known to everyone, and from before this project's headlines begin
EVENTS = {"2008Q3": "Lehman fails", "2008Q4": "world financial crisis", "2009Q2": "election, clear majority", "2010Q2": "Greek debt crisis", "2011Q3": "US loses its top rating, euro crisis", "2012Q3": "reforms, ECB promise",
          "2013Q2": "US hints at less money (taper)", "2013Q3": "rupee crisis", "2014Q2": "election, change of government", "2015Q3": "China devalues", "2016Q1": "China scare, oil at its low", "2016Q2": "Britain votes to leave the EU",
          "2016Q4": "old banknotes withdrawn, US election", "2017Q3": "GST begins", "2018Q1": "tax on long-term share gains", "2018Q3": "IL&FS fails, lenders in trouble"}
STOP = set("the a an of to in for on and at by with from as is are be after over its it this that how why what will may can says say said new india indian rs crore lakh pct per cent percent up down vs not you your who has have more than out into all top stock stocks market markets share shares sensex nifty "
           "should day today week month year years q1 q2 q3 q4 fy jan feb mar apr jun jul aug sep oct nov dec january february march april may june july august september october november december ltd limited buy sell price target bank news "
           "here know key check best big one two first".split())


def world() -> pd.DataFrame:
    if not WORLD.exists():
        import yfinance as yf
        got = {}
        for name, t in TICKERS.items():
            d = yf.download(t, start="2007-06-01", auto_adjust=False, progress=False)
            if isinstance(d.columns, pd.MultiIndex):
                d.columns = d.columns.get_level_values(0)
            got[name] = d["Close"].dropna()
        pd.DataFrame(got).to_csv(WORLD, index_label="t")
    return pd.read_csv(WORLD, index_col="t", parse_dates=True).ffill()


def words(job: tuple[str, list]) -> tuple[str, Counter, int]:
    q, files = job
    c, n = Counter(), 0
    for f in files:
        for t in pd.read_csv(f, usecols=["title"]).title.dropna():
            w = [x for x in re.findall(r"[a-z][a-z&]+", str(t).lower()) if x not in STOP and len(x) > 2]
            c.update(set(w) | {f"{a} {b}" for a, b in zip(w, w[1:])})
            n += 1
    return q, c, n


def unusual(ex: ProcessPoolExecutor) -> dict[str, str]:
    """Words much more common in a quarter than in the four quarters before it."""
    by: dict[str, list] = {}
    for f in sorted(Path("data_history/headlines/old").glob("*.csv.gz")):
        y, mth = re.search(r"(\d{4})-(\d\d)", f.name).groups()
        by.setdefault(f"{y}Q{(int(mth) + 2) // 3}", []).append(f)
    got = sorted(ex.map(words, by.items()))
    out = {}
    for k, (q, c, n) in enumerate(got):
        before = got[max(0, k - 4):k] or got[1:5]
        m = sum(x[2] for x in before)
        score = {w: np.log((v / n) / ((sum(x[1][w] for x in before) + 3) / m)) * v ** .5 for w, v in c.items() if v / n > .002}
        took: list[str] = []
        for w in sorted(score, key=score.get, reverse=True):
            if not any(set(w.split()) & set(t.split()) for t in took):
                took.append(w)
            if len(took) == 5:
                break
        out[q] = ", ".join(took)
    return out


def inside(which: str) -> pd.DataFrame:
    m = Market(which)
    s = pd.Series(middle(m), index=m.t)
    above = (m.adj > pd.DataFrame(m.adj).rolling(200).mean().to_numpy())
    breadth = pd.Series([above[i, m.universe(i)].mean() if i >= 260 else np.nan for i in range(len(m.t))], index=m.t)
    return pd.DataFrame({"mkt": s, "breadth": breadth, "over100": s / s.rolling(100).mean() - 1, "vol": s.pct_change().rolling(60).std() * 250 ** .5, "on": brakes(m)["daily trend 100"]})


def quarterly() -> tuple[pd.DataFrame, pd.DataFrame]:
    w = world()
    known, came = [], []
    for which in ("old", "new"):
        d = inside(which)
        e = d.groupby(d.index.to_period("Q")).last()
        x = w.reindex(d.index, method="ffill").groupby(d.index.to_period("Q")).last()
        now = pd.DataFrame({"market, last quarter": e.mkt.pct_change(), "market, last year": e.mkt.pct_change(4), "over its 100-day average": e.over100, "shares over their 200-day average": e.breadth, "how much it swings": e.vol,
                            "US, last quarter": x.us.pct_change(), "dollar in rupees, last quarter": x.rupee.pct_change(), "oil, last quarter": x.oil.pct_change(), "gold, last quarter": x.gold.pct_change(), "US fear gauge": x.fear})
        known.append(now.shift(1))
        top = w.fear.groupby(w.index.to_period("Q")).max()
        came.append(pd.DataFrame({"market": e.mkt.pct_change(), "US": x.us.pct_change(), "rupee": x.rupee.pct_change(), "oil": x.oil.pct_change(), "gold": x.gold.pct_change(), "fear at its top": top.reindex(e.index), "brake on, part of days": 1 - d.on.groupby(d.index.to_period("Q")).mean()}))
    k, c = pd.concat(known), pd.concat(came)
    return k[~k.index.duplicated(keep="last")], c[~c.index.duplicated(keep="last")]


def rules() -> tuple[pd.DataFrame, pd.DataFrame]:
    """Daily and quarterly moves of every rule, both periods one after the other."""
    day = {}
    for r in pd.read_pickle(CURVES):
        day.setdefault(tuple(r[k] for k in KEY), []).append(r["curve"].pct_change().fillna(r["curve"].iloc[0] - 1))
    d = pd.DataFrame({k: pd.concat(v).sort_index() for k, v in day.items()})
    d.columns = pd.MultiIndex.from_tuples(d.columns, names=KEY)
    return d, np.log1p(d).groupby(d.index.to_period("Q")).sum()


def walk(d: pd.DataFrame, q: pd.DataFrame, known: pd.DataFrame, least: int = 12) -> dict[str, pd.Series]:
    """The daily moves of each way of picking."""
    z = known.reindex(q.index)
    ways: dict[str, list] = {n: [] for n in ("best of the last quarter", "best of the last 4", "best of the last 8", "best of all earlier", "best of the 8 most alike quarters", "best of the same season", "ten best of all earlier, shared")}
    for k in range(least, len(q)):
        past, n = q.iloc[:k], q.index[k]
        sd = z.iloc[:k].std()
        far = (((z.iloc[:k] - z.iloc[k]) / sd) ** 2).mean(axis=1).sort_values()
        pick = {"best of the last quarter": past.iloc[-1:], "best of the last 4": past.iloc[-4:], "best of the last 8": past.iloc[-8:], "best of all earlier": past, "best of the 8 most alike quarters": past.loc[far.index[:8]], "best of the same season": past[past.index.quarter == n.quarter]}
        for name, p in pick.items():
            ways[name].append((n, [p.mean().idxmax()]))
        ways["ten best of all earlier, shared"].append((n, list(past.mean().nlargest(10).index)))
    out = {}
    per = d.index.to_period("Q")
    for name, took in ways.items():
        rows, last = [], None
        for n, who in took:
            r = d.loc[per == n, who].mean(axis=1).copy()
            if last is not None and last != who:
                r.iloc[0] -= COST / 100 * len(set(who) - set(last)) / len(who)
            last = who
            rows.append(r)
        out[name] = pd.concat(rows)
    later = per >= q.index[least]
    out["average of all rules"] = d[later].mean(axis=1)
    return out


def main() -> None:
    d, q = rules()
    known, came = quarterly()
    with ProcessPoolExecutor(3) as ex:
        said = unusual(ex)
    def family(e):
        return np.expm1(q.xs(e, axis=1, level="entry").mean(axis=1)) * 100
    breakout, all_ = family("break out of a calm spell"), np.expm1(q.mean(axis=1)) * 100
    t = (came * 100).assign(**{"fear at its top": came["fear at its top"]}).reindex(q.index)
    t.insert(0, "rules", all_)
    t.insert(1, "calm breakouts", breakout)
    t["events"] = [EVENTS.get(str(i)) or said.get(str(i), "") for i in t.index]
    t.to_pickle("data_history/quarter_events.pkl")
    print(t.round(0).to_string())
    early = q.index < pd.Period("2019Q1")
    print("\nlink of each reading at a quarter's start with that quarter's result of the rules, and of the rules over the market")
    over = all_ - came.market.reindex(q.index) * 100
    rows = {c: [x[s].corr(known[c].reindex(q.index)[s], method="spearman") for x in (all_, over) for s in (early, ~early)] for c in known}
    print(pd.DataFrame(rows, index=["rules 2009-18", "rules 2020-26", "over market 2009-18", "over market 2020-26"]).T.round(2).to_string(), f"\n(by luck alone up to about {2 / early.sum() ** .5:.2f} and {2 / (~early).sum() ** .5:.2f})")
    print("\nlink with what happened in the same quarter (not known beforehand)")
    print(pd.DataFrame({c: [all_[s].corr(came[c].reindex(q.index)[s], method="spearman") for s in (early, ~early)] for c in came}, index=["2009-18", "2020-26"]).T.round(2).to_string())
    c = came.reindex(q.index)
    kinds = {"US fell 8% or more": c.US <= -.08, "fear gauge over 35": c["fear at its top"] >= 35, "oil up 20% or more": c.oil >= .2, "oil down 20% or more": c.oil <= -.2, "rupee lost 4% or more": c.rupee >= .04, "gold up 8% or more": c.gold >= .08, "none of these": None}
    hit = pd.concat([v for v in kinds.values() if v is not None], axis=1).any(axis=1)
    kinds["none of these"] = ~hit
    print("\nquarters of a kind: how many, average of the rules, of calm breakouts, of the market, and the worst of the rules")
    for name, s in kinds.items():
        print(f"  {name:26s} {s.sum():3d}  {all_[s].mean():+6.1f} {breakout[s].mean():+6.1f} {c.market[s].mean() * 100:+6.1f}  worst {all_[s].min():+.1f}")
    print("\nwalking forward, a quarter at a time")
    got = walk(d, q, known)
    for lab, a, b in (("2012-18", "2012", "2019"), ("2020-22", "2020", "2023"), ("2023-26", "2023", "2028"), ("all", "2000", "2028")):
        print(" ", lab)
        for name, r in got.items():
            r = r[(r.index >= a) & (r.index < b)]
            v, years = (1 + r).cumprod(), len(r) / 249
            per = (1 + r).groupby(r.index.to_period("Q")).prod() - 1
            print(f"    {name:36s} {(v.iloc[-1] ** (1 / years) - 1) * 100:+6.1f}% a year, worst fall {(v / np.maximum(v.cummax(), 1)).min() * 100 - 100:6.1f}%, quarters up {(per > 0).mean() * 100:3.0f}%, worst {per.min() * 100:+6.1f}%, a day {r.mean() * 100:+.3f}%")


if __name__ == "__main__":
    main()
