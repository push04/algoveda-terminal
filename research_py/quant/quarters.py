"""Everything by quarter: shares judged on their last four quarters, on quarterly results, and accounts judged quarter by quarter.

    PYTHONPATH=research_py python -m quant.quarters        after quant.bench build old / new and quant.results

Only buying, 20 shares of the 400 most traded, next opening, 0.4% for a round trip. Price rules are chosen on 2009-18 and checked on
2020-26. Results figures begin in 2019, so those rules are chosen on 2020-22 and checked on 2023-26. All written down before running.
"""
from __future__ import annotations

from concurrent.futures import ProcessPoolExecutor

import numpy as np
import pandas as pd

from .bench import Market, account, best, braked, brakes, middle, rank
from .results import growth

Q = 63  # sessions in a quarter


def price_rules(m: Market) -> dict:
    lr = pd.DataFrame(np.log(np.where(m.traded, m.f, 1)).astype("float64"))
    vol = lr.rolling(60).std().to_numpy()
    mid = middle(m)
    back = lambda i, u, a, b: m.adj[i - b, u] / m.adj[i - a, u] - 1
    beat = lambda i, u, k: back(i, u, (k + 1) * Q, k * Q) - (mid[i - k * Q] / mid[i - (k + 1) * Q] - 1)  # k quarters ago, over the market
    good = lambda i, u: sum((beat(i, u, k) > 0).astype(float) for k in range(4) if i - (k + 1) * Q >= 0)
    return {
        "12 months, calm (momentum)": lambda i, u: rank(back(i, u, 250, 20)) + .5 * rank(-vol[i, u]),
        "last quarter's rise": lambda i, u: back(i, u, Q, 0),
        "last quarter's fall": lambda i, u: -back(i, u, Q, 0),
        "the three quarters before the last": lambda i, u: back(i, u, 4 * Q - 2, Q),
        "beat the market in most of 4 quarters": lambda i, u: good(i, u) + .5 * rank(-vol[i, u]),
        "worst of its 4 quarters was good": lambda i, u: np.min([beat(i, u, k) for k in range(4) if i - (k + 1) * Q >= 0], axis=0),
        "momentum and 4 good quarters": lambda i, u: rank(back(i, u, 250, 20)) + .5 * rank(-vol[i, u]) + .25 * good(i, u),
        "same quarter a year ago": lambda i, u: back(i, u, 250, 250 - Q),
    }


def known(m: Market) -> dict[str, np.ndarray]:
    """Each evening, the figures of a share's latest results already filed, for up to 100 sessions."""
    g = growth()
    col = {s: j for j, s in enumerate(m.s)}
    g["j"] = g.s.map(col)
    g = g.dropna(subset=["j"]).sort_values("at")
    g["i"] = m.t.searchsorted(g["at"].dt.normalize())  # filed by midnight of a session, used at the next opening
    g = g[(g.i < len(m.t) - 1) & (g.i > 1)].astype({"j": int})
    both = ((g.sales_g > 0) & (g.profit_g > 0)).astype(float)
    g["row"] = both.groupby(g.s).transform(lambda v: v.rolling(4, min_periods=2).mean())
    # from the close before the filing to the close of the first full session after it, over the usual share
    mid = middle(m)
    after = np.minimum(g.i + 1, len(m.t) - 1)
    g["react"] = (m.adj[after, g.j] / m.adj[g.i - 1, g.j] - mid[after] / mid[g.i - 1]) * 100
    out = {}
    for name in ("sales_g", "profit_g", "margin_ch", "profit_acc", "sales_acc", "row", "react"):
        a = np.full(m.adj.shape, np.nan, "float32")
        at = after if name == "react" else g.i
        a[at, g.j] = g[name]
        out[name] = pd.DataFrame(a).ffill(limit=100).to_numpy()
    return out


def results_rules(m: Market) -> dict:
    k, mom = known(m), price_rules(m)["12 months, calm (momentum)"]
    r = lambda name: lambda i, u: rank(k[name][i, u])
    have = lambda i, u: np.where(np.isfinite(k["sales_g"][i, u]), 0, -9)
    both = lambda i, u: r("sales_g")(i, u) + r("margin_ch")(i, u) + r("react")(i, u)
    return {
        "12 months, calm (momentum)": mom,
        "sales growth": r("sales_g"), "profit growth": r("profit_g"), "margin better": r("margin_ch"), "liked by the market on results": r("react"),
        "growth speeding up": lambda i, u: r("sales_acc")(i, u) + r("profit_acc")(i, u) + have(i, u),
        "4 growing quarters in a row": lambda i, u: np.nan_to_num(k["row"][i, u], nan=-1) + .5 * r("react")(i, u),
        "sales, margin and liked": lambda i, u: both(i, u) + have(i, u),
        "the same with momentum": lambda i, u: both(i, u) / 3 + .67 * mom(i, u) + have(i, u),
        "momentum, results not bad": lambda i, u: mom(i, u) - 9 * (r("react")(i, u) < .5) - 9 * (k["profit_g"][i, u] < 0),
    }


def by_quarter(c: pd.Series) -> pd.Series:
    last = c.groupby(c.index.to_period("Q")).last()
    return (last / last.shift(1).fillna(c.iloc[0]) - 1) * 100


def one(job: tuple[str, str, str, int]) -> dict:
    which, kind, name, hold = job
    m = _market(which)
    start = "2020-01-01" if which == "new" else None
    choose = (lambda i, held: m.universe(i)) if name == "every share" else best(m, _rules(which, kind)[name])
    r = account(m, choose, hold=hold, offsets=3, start=start)
    b = braked(r, m, _brake(which))
    return {"kind": kind, "which": which, "rule": name, "hold": hold, "q": by_quarter(r["curve"]), "qb": by_quarter(b["curve"]), "a_year": r["a_year"], "worst": r["worst"], "sharpe": r["sharpe"],
            "a_year_b": b["a_year"], "worst_b": b["worst"], "sharpe_b": b["sharpe"]}


_kept: dict = {}


def _market(which):
    if ("m", which) not in _kept:
        _kept["m", which] = Market(which)
    return _kept["m", which]


def _rules(which, kind):
    if (kind, which) not in _kept:
        _kept[kind, which] = (price_rules if kind == "price" else results_rules)(_market(which))
    return _kept[kind, which]


def _brake(which):
    if ("b", which) not in _kept:
        _kept["b", which] = brakes(_market(which))["daily trend 100"]
    return _kept["b", which]


def many(jobs: list) -> list[dict]:
    return [one(j) for j in jobs]


def main() -> None:
    price = ["every share", "12 months, calm (momentum)", "last quarter's rise", "last quarter's fall", "the three quarters before the last", "beat the market in most of 4 quarters", "worst of its 4 quarters was good",
             "momentum and 4 good quarters", "same quarter a year ago"]
    res = ["12 months, calm (momentum)", "sales growth", "profit growth", "margin better", "liked by the market on results", "growth speeding up", "4 growing quarters in a row", "sales, margin and liked", "the same with momentum",
           "momentum, results not bad"]
    sets = [[(w, "price", n, h) for n in price for h in (21, Q)] for w in ("old", "new")] + [[("new", "results", n, h) for n in res for h in (21, Q)]]
    with ProcessPoolExecutor(6) as ex:
        d = pd.DataFrame([r for part in ex.map(many, [s[k::2] for s in sets for k in range(2)]) for r in part])
    d.to_pickle("data_history/quarters.pkl")
    grow = lambda q: ((1 + q / 100).prod() ** (4 / len(q)) - 1) * 100
    fall = lambda q: float(((1 + q / 100).cumprod() / np.maximum.accumulate(np.maximum((1 + q / 100).cumprod(), 1)) - 1).min() * 100)
    def show(x, cut=None):
        rows = []
        for r in x.itertuples():
            for lab, q in ((("first", r.q[r.q.index < cut]), ("later", r.q[r.q.index >= cut])) if cut else ((r.which, r.q),)):
                rows.append({"rule": r.rule, "hold": r.hold, "part": lab, "a year %": grow(q), "a quarter %": q.mean(), "quarters up %": (q > 0).mean() * 100, "best quarter": q.max(), "worst quarter": q.min(), "worst fall, quarter ends": fall(q)})
        return pd.DataFrame(rows).pivot(index=["rule", "hold"], columns="part").swaplevel(axis=1).sort_index(axis=1, level=0, sort_remaining=False)
    price_ = show(d[d.kind == "price"])
    for part in ("old", "new"):
        print(f"\nPRICE RULES, {'2009-18' if part == 'old' else '2020-26'}\n", price_[part].round(1).sort_values("a year %", ascending=False).to_string())
    got = show(d[d.kind == "results"], pd.Period("2023Q1"))
    for part in ("first", "later"):
        print(f"\nRESULTS RULES, {'2020-22' if part == 'first' else '2023-26'}\n", got[part].round(1).sort_values("a year %", ascending=False).to_string())
    print("\nwith the market brake: a year / worst fall / sharpe")
    print(d.pivot_table(index=["kind", "rule", "hold"], columns="which", values=["a_year_b", "worst_b", "sharpe_b", "sharpe"]).round(1).to_string())
    print("\nby quarter of the year, held a month: average %, and how many of the years it rose")
    for name in ("every share", "12 months, calm (momentum)"):
        for w in ("old", "new"):
            q = d[(d.kind == "price") & (d.rule == name) & (d.which == w) & (d.hold == 21)].q.iloc[0]
            print(f"  {name:28s} {w}: " + ", ".join(f"{lab} {v.mean():+.1f} ({(v > 0).sum()} of {len(v)})" for lab, v in zip(("Jan-Mar", "Apr-Jun", "Jul-Sep", "Oct-Dec"), (q[q.index.quarter == k] for k in (1, 2, 3, 4)))))
    print("\ndoes the best rule of the last quarter, or of the last four, win the next one? (20 share rules, over their average, % a quarter)")
    for w in ("old", "new"):
        t = pd.DataFrame({(r.rule, r.hold): r.q for r in d[(d.kind == "price") & (d.which == w) & (d.rule != "every share")].itertuples()}).dropna()
        over = t.sub(t.mean(axis=1), axis=0)
        for lab, past in (("last quarter", t), ("last four", t.rolling(4).sum())):
            pick = past.shift(1).dropna().idxmax(axis=1)
            g = pd.Series([over.loc[i, c] for i, c in pick.items()])
            print(f"  {w}, best of the {lab}: {g.mean():+.2f} (t {g.mean() / (g.std() / len(g) ** .5):+.1f})")
    for w in ("old", "new"):
        q = d[(d.kind == "price") & (d.rule == "every share") & (d.which == w) & (d.hold == 21)].q.iloc[0]
        a = q.shift(1)
        print(f"  {w}: market after a rising quarter {q[a > 0].mean():+.1f}%, after a falling one {q[a <= 0].mean():+.1f}%")


if __name__ == "__main__":
    main()
