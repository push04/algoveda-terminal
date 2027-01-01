"""Holding for weeks instead of hours: build the table, train on Kaggle's GPU, and judge what comes back.

    PYTHONPATH=research_py python -m quant.kaggle_factors export     table and private dataset folder
    PYTHONPATH=research_py python -m quant.kaggle_factors lists      the monthly lists for tonight, no GPU
    PYTHONPATH=research_py python -m quant.kaggle_factors score      after `kaggle kernels output` into data_history/kaggle_factors_out
(repo root). Inputs known at one evening's close; bought at the next open. The outcome a model learns is the share's
rank that period among the shares trading Rs 5 crore a day, so that it learns which share, not which way the market.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd

from . import results
from .bigmoves import KINDS, frame, list_day

OUT = Path("data_history/kaggle_factors")
GOT = Path("data_history/kaggle_factors_out/scores.npz")
TABLE = Path("data_history/factors_table.pkl")
COST = 0.40  # one share bought and later sold, per cent: delivery charges, taxes and slippage


def table() -> tuple[pd.DataFrame, list[str]]:
    d = frame(overnight=True).sort_values(["s", "t"]).reset_index(drop=True)
    g = d.groupby("s", sort=False)
    # an index of each share's own daily moves, so that splits and bonus issues are not price moves
    d["adj"] = np.exp(np.log(d.c / d.prev).groupby(d.s, sort=False).cumsum())
    g = d.groupby("s", sort=False)
    roll = lambda col, n, how="mean": getattr(g[col].rolling(n, min_periods=max(5, n // 2)), how)().reset_index(level=0, drop=True)
    for n in (5, 20, 60, 120, 250):
        d[f"m{n}"] = (d.adj / g.adj.shift(n) - 1) * 100
    d["mom12_1"] = d.m250 - d.m20
    d["vol60"] = roll("ret", 60, "std")
    d["high250"] = (d.adj / roll("adj", 250, "max") - 1) * 100
    d["low250"] = (d.adj / roll("adj", 250, "min") - 1) * 100
    d["turn_trend"] = roll("value", 20) / roll("value", 120)
    d["deliv5"] = roll("deliv", 5)
    d["deliv_trend"] = roll("deliv", 5) - roll("deliv", 60)
    d["ticket"] = d.value / d.n.replace(0, np.nan)
    d["ticket_trend"] = roll("ticket", 20) / roll("ticket", 120)
    d["day_part"] = (d.c / d.o - 1) * 100
    for n in (20, 60):
        d[f"overnight{n}"] = roll("gap", n)
        d[f"daytime{n}"] = roll("day_part", n)
    for k in ("uc", "lc"):
        d[f"{k}20"] = d[k].astype(float).groupby(d.s, sort=False).rolling(20, min_periods=5).sum().reset_index(level=0, drop=True)
    for k in ["filings", *KINDS]:
        d[f"n20_{k}"] = d[k].astype(float).groupby(d.s, sort=False).rolling(20, min_periods=1).sum().reset_index(level=0, drop=True)
    # results: how the share took them, on the first session after they were filed, against the middle share
    first = d.Results.astype(bool)
    reaction = (d.n_ret - d.groupby("t").n_ret.transform("median")).where(first)
    d["said"] = reaction.groupby(d.s, sort=False).shift(1)  # known at the close of the reaction day
    d["said_day"] = pd.Series(np.where(d.said.notna(), d.groupby("s", sort=False).cumcount(), np.nan), index=d.index)
    g = d.groupby("s", sort=False)
    d["reaction"] = g.said.ffill()
    d["since_results"] = (g.cumcount() - g.said_day.ffill()).clip(upper=90)
    d.loc[d.since_results >= 90, "reaction"] = np.nan
    bulk = pd.read_csv("data_history/bulk_deals.csv.gz")
    bulk["s"] = bulk.symbol.astype(str).str.replace(r"[^A-Za-z0-9]", "_", regex=True)
    bulk["t"] = pd.to_datetime(bulk.day)
    bulk["net"] = np.where(bulk.side.str.upper().str.startswith("B"), 1.0, -1.0) * bulk.qty * bulk.price
    d = d.join(bulk.groupby(["s", "t"]).net.sum().rename("bulk"), on=["s", "t"])
    d["bulk20"] = d.bulk.fillna(0).groupby(d.s, sort=False).rolling(20, min_periods=1).sum().reset_index(level=0, drop=True) / (d.turn20 * 20)
    # the figures in the newest results, from the evening they were public, for up to 100 days
    got = results.growth()
    days = np.sort(d.t.unique())
    at = list_day(got["at"], days, overnight=False)  # the first evening list made after they were public
    got = got[at >= 0].assign(t=days[at[at >= 0]]).sort_values("t")
    got["filed"] = got.t
    d = pd.merge_asof(d.sort_values("t"), got.drop(columns=["at", "qe"]), on="t", by="s", direction="backward",
                      tolerance=pd.Timedelta(days=100)).sort_values(["s", "t"]).reset_index(drop=True)
    d["result_age"] = (d.t - d.filed).dt.days
    mk = d.groupby("t").ret.median()
    for n in (20, 60):
        d[f"mkt{n}"] = d.t.map(mk.rolling(n).sum())

    # what happens next: bought at the next open, sold at the close n sessions after that evening
    g = d.groupby("s", sort=False)
    open_next = g.adj.shift(-1) * g.o.shift(-1) / g.c.shift(-1)
    last = g.adj.transform("last")
    for n in (5, 21):
        leave = g.adj.shift(-n).fillna(last)  # a share that stopped trading is left at its last price
        d[f"f{n}"] = ((leave / open_next - 1) * 100).clip(-70, 150)
        d.loc[d.t > np.sort(d.t.unique())[-n - 2], f"f{n}"] = np.nan

    features = ["ret", "gap", "r5", "r20", "m5", "m20", "m60", "m120", "m250", "mom12_1", "vol20", "vol60", "max20", "high250", "low250", "turn", "surge",
                "turn_trend", "deliv5", "deliv_trend", "ticket_trend", "overnight20", "overnight60", "daytime20", "daytime60", "uc20", "lc20", "price",
                "age", "trade2trade", "closepos", "range", "reaction", "since_results", "bulk20", "mkt20", "mkt60", *results.NUMBERS, "result_age", *[f"n20_{k}" for k in ["filings", *KINDS]]]
    d = d[(d.turn20 >= 5e7) & (d.age >= 60) & (d.t >= "2020-01-01")].copy()
    return d[["s", "t", "f5", "f21", *features]], features


def export():
    d, features = table()
    d.to_pickle(TABLE)
    X = d[features].to_numpy("float32")
    X[~np.isfinite(X)] = np.nan
    # for the networks: each figure as the share's place that day, from -0.5 to 0.5, missing in the middle
    ranked = (d.groupby("t")[features].rank(pct=True) - 0.5).fillna(0).to_numpy("float32")
    y = {f"y{n}": ((d.groupby("t")[f"f{n}"].rank(pct=True) - 0.5) * 2).to_numpy("float32") for n in (5, 21)}
    OUT.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(OUT / "factors.npz", X=X, ranked=ranked, t=d.t.to_numpy("datetime64[D]").astype("int32"), **y)
    (OUT / "dataset-metadata.json").write_text(json.dumps({"title": "algoveda-factors", "id": "levitatelabs/algoveda-factors", "licenses": [{"name": "other"}]}))
    (Path("research_py/gpu/factors") / "kernel-metadata.json").write_text(json.dumps({"id": "levitatelabs/algoveda-gpu-factors", "title": "algoveda-gpu-factors", "code_file": "train.py",
        "language": "python", "kernel_type": "script", "is_private": True, "enable_gpu": True, "enable_internet": False, "dataset_sources": ["levitatelabs/algoveda-factors"]}, indent=1))
    print(f"{len(d):,} rows, {len(features)} inputs, {d.t.min():%d %b %Y} to {d.t.max():%d %b %Y}, {(OUT / 'factors.npz').stat().st_size / 1e6:.0f} MB")


def portfolios(d: pd.DataFrame, score: str, hold: int, size: int = 30, keep: int = 60, offsets: int = 5) -> pd.DataFrame:
    """Equal sums in the `size` best; one already held stays while it is among the `keep` best. Averaged over several
    starting days, so that no lucky calendar is reported."""
    days = np.sort(d.t.unique())
    by = {t: g for t, g in d[d[score].notna() & d[f"f{hold}"].notna()].groupby("t")}
    rows = []
    for off in range(0, hold, max(1, hold // offsets)):
        held: list[str] = []
        for t in days[off::hold]:
            g = by.get(pd.Timestamp(t))
            if g is None:
                continue
            g = g.sort_values(score, ascending=False)
            top = g.s.head(keep).tolist()
            stay = [s for s in held if s in top][:size]
            fresh = [s for s in g.s.tolist() if s not in stay][:size - len(stay)]
            new = stay + fresh
            turned = len(fresh) / size
            r = g.set_index("s")[f"f{hold}"].reindex(new).mean()
            held = new
            rows.append((off, pd.Timestamp(t), r - COST * turned, turned))
    return pd.DataFrame(rows, columns=["off", "t", "r", "turned"])


def describe(name: str, x: pd.DataFrame, hold: int, market: pd.Series) -> dict:
    per_year = 248 / hold
    out = {"list": name}
    years = {}
    for y, v in x.groupby(x.t.dt.year):
        growth = v.groupby("off").r.apply(lambda r: np.prod(1 + r / 100) - 1).mean() * 100
        years[int(y)] = round(float(growth), 1)
    worst = min(float((np.cumprod(1 + v.r / 100) / np.maximum.accumulate(np.maximum(np.cumprod(1 + v.r / 100), 1)) - 1).min() * 100) for _, v in x.groupby("off"))
    mean = x.groupby("t").r.mean()
    excess = mean - market.reindex(mean.index)
    out.update(a_year=round(float(((1 + x.r.mean() / 100) ** per_year - 1) * 100), 1), worst_fall=round(worst, 1), over_all=round(float(excess.mean()), 2),
               t=round(float(excess.mean() / (excess.std() / np.sqrt(len(excess) / max(1, hold / max(1, hold // 5)))) ), 1), turned=round(float(x.turned.mean()) * 100), years=years)
    return out


def funds() -> set[str]:
    """Gold, index and cash funds trade like shares but are not companies: their ISIN begins INF."""
    newest = max(Path("bhav").glob("cm*bhav.csv"), key=lambda f: pd.to_datetime(f.name[2:-8], format="%d%b%Y"))
    x = pd.read_csv(newest)
    return set(x.loc[x.ISIN.astype(str).str.startswith("INF"), "TckrSymb"].astype(str).str.replace(r"[^A-Za-z0-9]", "_", regex=True))


def strong_results(d: pd.DataFrame, now: pd.DataFrame) -> list[str]:
    """Shares that rose hard on results published in the last 10 sessions: "hard" is the top fifth of the past year's."""
    hard = d[(d.since_results == 0) & (d.t > d.t.max() - pd.Timedelta(days=365))].reaction.quantile(0.8)
    return now[(now.since_results <= 10) & (now.reaction >= hard)].sort_values("reaction", ascending=False).s.head(30).tolist()


def plain(x) -> str:
    """JSON that JavaScript can read too: it refuses a whole file for one NaN."""
    def clean(v):
        if isinstance(v, dict):
            return {k: clean(w) for k, w in v.items()}
        if isinstance(v, (list, tuple)):
            return [clean(w) for w in v]
        return None if isinstance(v, float) and not np.isfinite(v) else v
    return json.dumps(clean(x), indent=1)


def lists():
    """The two monthly lists that need no GPU, from the newest prices and results: for the evening run."""
    results.main()
    d, _ = table()
    d = d[~d.s.isin(funds())]
    now = d[d.t == d.t.max()].copy()
    now["momentum"] = now.mom12_1.rank(pct=True) + now.vol60.rank(pct=True, ascending=False) * 0.5
    stored = Path("signals/factors.json")
    out = json.loads(stored.read_text()) if stored.exists() else {}
    picks = {"momentum": now.sort_values("momentum", ascending=False).s.head(30).tolist(), "strong results": strong_results(d, now)}
    out.update(asOf=str(d.t.max().date()), picks=picks)
    stored.write_text(plain(out))
    print(f"monthly lists after {d.t.max():%d %b}: momentum " + ", ".join(picks["momentum"][:8]) + f"; strong results {len(picks['strong results'])} shares")


def score():
    d = pd.read_pickle(TABLE)
    s = np.load(GOT)
    for k in s.files:
        d[k] = s[k]
    d = d[(d.t >= "2022-01-01") & ~d.s.isin(funds())].copy()
    g = d.groupby("t")
    place = lambda col, sign=1: g[col].rank(pct=True, ascending=sign > 0)
    d["momentum"] = place("mom12_1") + place("vol60", -1) * 0.5
    d["results drift"] = g.reaction.rank(pct=True).where(d.since_results <= 40)
    d["low swing"] = place("vol60", -1)
    for h in (5, 21):
        d[f"both{h}"] = g[f"trees{h}"].rank(pct=True) + g[f"nets{h}"].rank(pct=True)
    d["momentum + model"] = place("momentum") + d.groupby("t").both21.rank(pct=True)
    report = {}
    for hold in (5, 21):
        x = d[d[f"f{hold}"].notna()]
        market = x.groupby("t")[f"f{hold}"].mean()
        names = ["momentum", "results drift", "low swing", f"trees{hold}", f"nets{hold}", f"both{hold}"] + (["momentum + model"] if hold == 21 else [])
        base = pd.concat([pd.DataFrame({"off": o, "t": market.index[o::hold], "r": market.iloc[o::hold].values, "turned": 0.0}) for o in range(0, hold, max(1, hold // 5))])
        rows = [describe("every share (no choosing)", base, hold, market)] + [describe(n, portfolios(x, n, hold), hold, market) for n in names]
        print(f"\n=== 30 shares held {hold} sessions, after {COST}% costs on what is changed, 2022 to {x.t.max():%b %Y}")
        print(f"{'picked by':28s} {'a year':>7s} {'worst fall':>10s} {'over all shares, per period':>28s} {'t':>5s} {'changed':>8s}  by year")
        for r in rows:
            print(f"{r['list']:28s} {r['a_year']:6.1f}% {r['worst_fall']:9.1f}% {r['over_all']:27.2f}% {r['t']:5.1f} {r['turned']:7d}%  " + " ".join(f"{k}:{v:+.0f}" for k, v in r["years"].items()))
        report[str(hold)] = rows
        bottom = x.sort_values(f"both{hold}").groupby("t").head(30).groupby("t")[f"f{hold}"].mean()
        print(f"{'(the 30 rated worst)':28s} averaged {bottom.mean():+.2f}% a period against {market.mean():+.2f}% for every share")
    print("\n=== after results: shares by how they took them, next 21 sessions against every share")
    x = d[(d.since_results == 0) & d.f21.notna()].copy()
    x["over"] = x.f21 - x.t.map(d.groupby("t").f21.mean())
    x["group"] = pd.qcut(x.reaction, 5, labels=["fell hard", "fell", "flat", "rose", "rose hard"])
    for y, v in x.groupby(x.t.dt.year):
        print(f"  {y}: " + "  ".join(f"{k} {w:+.2f}%" for k, w in v.groupby("group", observed=True).over.mean().items()) + f"   ({len(v):,} results)")
    # the list for the newest evening
    now = d[d.t == d.t.max()].copy()
    picks = {n: now.sort_values(n, ascending=False).s.head(30).tolist() for n in ("momentum", "both21", "momentum + model")}
    picks["strong results"] = strong_results(d, now)
    Path("signals/factors.json").write_text(plain({"asOf": str(d.t.max().date()), "report": report, "picks": picks}))
    print(f"\nlists after {d.t.max():%d %b}: " + json.dumps({k: v[:12] for k, v in picks.items()}))


if __name__ == "__main__":
    {"export": export, "score": score, "lists": lists}[sys.argv[1]]()
