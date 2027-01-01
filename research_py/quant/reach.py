"""How much more can swing trading earn, and at what worst fall? Every allowed lever, chosen on 2009-18 and checked on 2020-26.

    PYTHONPATH=research_py python -m quant.reach         after quant.bench build old / new

Only buying. Levers: kind of breakout, fewer places, a wider trailing stop, smaller companies (0.6% a round trip), buying more of what has
risen. The brake is always used. For each worst fall one could bear, the best rule of 2009-18 is taken and looked at in 2020-26, then run
8 more times with a quarter of the shares left out by chance. Borrowed money is put on the chosen ones at the end.
"""
from __future__ import annotations

import sys
from concurrent.futures import ProcessPoolExecutor
from itertools import product

import numpy as np
import pandas as pd

from . import swing_rules as sr
from .bench import Market, brakes

KEY = ["entry", "places", "trail", "pool", "add"]
GRID = list(product(["break out of a calm spell", "new year high on volume", "either breakout", "strongest risers"], [3, 5, 8, 10], [1.5, 2, 3], [400, 800], [False, True]))


def ready(which: str) -> tuple:
    m = Market(which)
    p = sr.prepare(m)
    p["either breakout"] = p["break out of a calm spell"] | p["new year high on volume"]
    return m, p, brakes(m)["daily trend 100"]


def play(m, p, b, entry, places, trail, pool, add, **more) -> dict:
    sr.COST = .4 if pool <= 400 else .6
    r = sr.trade(m, p, entry, days=10 ** 6, trail=trail, places=int(places), pool=int(pool), add=bool(add), brake=b, **more)
    sr.COST = .4
    return r


def part(job: tuple) -> list[dict]:
    which, rules, seeds = job
    m, p, b = ready(which)
    return [{"which": which, **dict(zip(KEY, x)), "seed": s, **{k: r[k] for k in ("a_year", "worst", "sharpe", "trades", "won", "a_day", "days1", "curve", "in")}}
            for x in rules for s in seeds for r in [play(m, p, b, *x, seed=s, missed=.25 if s else 0)]]


def borrowed(c: pd.Series, inside: pd.Series, times: float, rate: float) -> dict:
    """The money in shares multiplied; the borrowed part costs `rate` a year. Set right every day, so kinder than life."""
    r = c.pct_change().fillna(0).to_numpy()
    w = inside.shift(1).fillna(0).to_numpy()
    v = np.cumprod(1 + np.maximum(r * times - (times - 1) * w * rate / 250, -1))
    return {"a year": (v[-1] ** (365.25 / (c.index[-1] - c.index[0]).days) - 1) * 100, "worst fall": (v / np.maximum.accumulate(v)).min() * 100 - 100}


def curves() -> None:
    """Every rule but the three-share ones, with its daily curve, for quant.quarter_events."""
    rules = [g for g in GRID if g[1] != 3]
    with ProcessPoolExecutor(5) as ex:
        pd.to_pickle([r for x in ex.map(part, [(w, rules[k::5], [0]) for w in ("old", "new") for k in range(5)]) for r in x], "data_history/reach_curves.pkl")


def main() -> None:
    with ProcessPoolExecutor(5) as ex:
        d = pd.DataFrame([r for x in ex.map(part, [(w, GRID[k::5], [0]) for w in ("old", "new") for k in range(5)]) for r in x])
        d.drop(columns=["curve", "in"]).to_pickle("data_history/reach.pkl")
        w = d[d.which == "old"].merge(d[d.which == "new"], on=KEY, suffixes=("_old", "_new"))
        show = KEY + [f"{c}_{x}" for x in ("old", "new") for c in ("a_year", "worst", "sharpe", "trades")] + ["a_day_new", "days1_new"]
        print(f"{len(GRID)} rules; link between the periods: gain {w.a_year_old.corr(w.a_year_new, method='spearman'):.2f}, fall {w.worst_old.corr(w.worst_new, method='spearman'):.2f}")
        for k in KEY:
            print(w.groupby(k)[["a_year_old", "worst_old", "sharpe_old", "a_year_new", "worst_new", "sharpe_new"]].median().round(2).to_string())
        print("\nhighest gain of 2009-18, ten rules\n", w.nlargest(10, "a_year_old")[show].round(2).to_string(index=False))
        took = []
        for fall in (-18, -22, -26, -30, -100):
            took.append(w[w.worst_old >= fall].nlargest(1, "a_year_old").assign(bear=fall))
        took = pd.concat(took)
        print("\nbest of 2009-18 for each fall one could bear\n", took[["bear"] + show].round(2).to_string(index=False))
        rules = [tuple(x) for x in took[KEY].drop_duplicates().to_numpy().tolist()]
        again = pd.DataFrame([r for x in ex.map(part, [(w_, [x], range(9)) for w_ in ("old", "new") for x in rules]) for r in x])
    print("\n9 runs each\n", again.groupby(KEY + ["which"])[["a_year", "worst", "sharpe", "a_day"]].agg(["min", "median", "max"]).round(2).to_string())
    print("\nborrowed money at 12% a year, run with every share")
    for r in again[again.seed == 0].itertuples():
        print(r.which, r.entry, r.places, r.trail, r.pool, r.add, {t: {k: round(v) for k, v in borrowed(r.curve, again.loc[r.Index, "in"], t, .12).items()} for t in (1, 1.5, 2, 3)})


if __name__ == "__main__":
    curves() if "curves" in sys.argv[1:] else main()
