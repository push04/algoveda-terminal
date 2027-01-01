"""The swing rules that stood up, looked at quarter by quarter, with good quarterly results as a filter and with gold beside them.

    PYTHONPATH=research_py python -m quant.swing_plan      after quant.swing_rules

Not the single best rule is taken but the best kind of entry and the best kind of exit of 2009-18: strongest risers, trailing stop, brake on.
The two breakouts are shown beside it. Every rule is run 8 times with a quarter of the shares left out by chance; random buying 8 times too.
Good results: in the better half of the market by sales growth, margin change and the move on results day together (2020 on).
"""
from __future__ import annotations

from concurrent.futures import ProcessPoolExecutor

import numpy as np
import pandas as pd

from .bench import CASH, Market, brakes
from .quarters import by_quarter, known
from .swing_rules import prepare, trade

RULES = ["strongest risers", "break out of a calm spell", "new year high on volume", "random"]


def gold() -> pd.Series:
    """The gold fund's closes; the split of 2019 is taken out."""
    g = pd.read_csv("data_history/GOLDBEES.csv")
    g.columns = [c.lower() for c in g.columns]
    c = g.set_index(pd.to_datetime(g.iloc[:, 0]))[next(x for x in ("close", "c") if x in g.columns)].astype(float).sort_index()
    r = c.pct_change().fillna(0)
    return (1 + r.where(r.abs() < .3, 0)).cumprod()


def figures(c: pd.Series) -> dict:
    r = c.pct_change().dropna()
    q = by_quarter(c)
    return {"a year": ((c.iloc[-1] / c.iloc[0]) ** (365.25 / (c.index[-1] - c.index[0]).days) - 1) * 100, "worst fall": ((c / c.cummax()).min() - 1) * 100, "sharpe": (r.mean() * 250 - CASH) / (r.std() * 250 ** .5), "a quarter": q.mean(),
            "quarters up": (q > 0).mean() * 100, "worst quarter": q.min(), "best quarter": q.max(), "a day": r.mean() * 100, "days of 1%": (r >= .01).mean() * 100}


def mixed(c: pd.Series, g: pd.Series) -> pd.Series:
    """70% in the rule, 30% in gold, set right at each quarter's start."""
    r, x = c.pct_change().fillna(0), g.reindex(c.index).ffill().pct_change().fillna(0)
    one = lambda v: (1 + v).groupby(c.index.to_period("Q")).cumprod()
    within = .7 * one(r) + .3 * one(x)
    ends = within.groupby(c.index.to_period("Q")).last().cumprod().shift(1).fillna(1)
    return within * ends.reindex(c.index.to_period("Q")).to_numpy()


def part(job: tuple) -> list[dict]:
    which, rule, good = job
    m = Market(which)
    p, b = prepare(m), brakes(m)["daily trend 100"]
    only = None
    if good:
        k = known(m)
        rk = lambda a: pd.DataFrame(a).rank(axis=1, pct=True).to_numpy()
        total = rk(k["sales_g"]) + rk(k["margin_ch"]) + rk(k["react"])
        only = pd.DataFrame(total).rank(axis=1, pct=True).to_numpy() >= .5
    return [{"which": which, "rule": rule, "good": good, "run": s, **{k_: r[k_] for k_ in ("curve", "trades", "won", "each", "kept", "inside")}}
            for s in range(9) for r in [trade(m, p, rule, days=250, trail=1.5, brake=b, seed=s, only=only, missed=.25 if s and rule != "random" else 0)]]


def main() -> None:
    jobs = [(w, r, False) for w in ("old", "new") for r in RULES] + [("new", r, True) for r in RULES]
    with ProcessPoolExecutor(6) as ex:
        runs = [x for p in ex.map(part, jobs) for x in p]
    g = gold()
    rows = []
    for x in runs:
        cut = pd.Timestamp("2023-01-01")
        c = x["curve"]
        spans = {"2009-18": c} if x["which"] == "old" else {"2020-26": c, "2020-22": c[c.index < cut], "2023-26": c[c.index >= cut]}
        for span, v in spans.items():
            for lab, w in (("", v), (" + gold", mixed(v, g))):
                rows.append({"span": span, "rule": x["rule"] + (", good results" if x["good"] else "") + lab, "run": x["run"], "trades": x["trades"], "won": x["won"], "each": x["each"], "inside": x["inside"], **figures(w)})
    d = pd.DataFrame(rows)
    d.to_pickle("data_history/swing_plan.pkl")
    for span in ("2009-18", "2020-26", "2020-22", "2023-26"):
        t = d[d.span == span].groupby("rule")
        out = t.median(numeric_only=True).drop(columns="run")
        out.insert(1, "least", t["a year"].min())
        out.insert(2, "most", t["a year"].max())
        print(f"\n{span}, middle of 9 runs\n", out.round(2).sort_values("sharpe", ascending=False).to_string())
    print("\nquarter by quarter, run with every share, %")
    table = {f"{x['rule'][:16]}{' good' if x['good'] else ''}": by_quarter(x["curve"]) for x in runs if x["run"] == 0 and x["which"] == "new"}
    print(pd.DataFrame(table).round(1).to_string())


if __name__ == "__main__":
    main()
