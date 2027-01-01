"""When in the day should a swing share be bought? The same rules, the same evenings, four moments to buy.

    PYTHONPATH=research_py python -m quant.timing

Shares tend to gain overnight and give some back during the day. A list written in the evening and bought at the next opening pays for the
night without having had it. Moments: the next open (as now), the next day's close, that close only when the share opens higher ("wait"),
and the close of the signal's own day, which needs the signal shortly before the close. Nothing here is chosen by its result: all are shown.
"""
from concurrent.futures import ProcessPoolExecutor

import numpy as np
import pandas as pd

from . import swing_rules as sr
from .reach import ready

WHEN = ("open", "next close", "wait", "same close")
RULES = {"ten, 800 shares": dict(entry="either breakout", pool=800), "ten, 400 shares": dict(entry="either breakout", pool=400), "five highs on volume": dict(entry="new year high on volume", pool=800, places=5)}


def part(job):
    which, rule, seed = job
    m, p, b = ready(which)
    z = np.load(f"data_history/bench_{which}.npz")
    p["ended_high"] = (z["hi"] < 1.002) & (m.ret > .018)
    sr.COST, out = .6, []
    for when in WHEN:
        kw = dict(RULES[rule])
        r = sr.trade(m, p, kw.pop("entry"), days=10 ** 6, trail=1.5, brake=b, seed=seed, missed=.25 if seed else 0, when=when, **kw)
        c = r["curve"]
        out.append({"rule": rule, "when": when, "which": which, "seed": seed, "a year": r["a_year"], "worst": r["worst"], "each": r["each"], "won": r["won"], "trades": r["trades"], "quarters": c.groupby(c.index.to_period("Q")).last().pct_change()})
    return out


if __name__ == "__main__":
    with ProcessPoolExecutor(4) as ex:
        d = pd.DataFrame([x for got in ex.map(part, [(w, r, s) for w in ("old", "new") for r in RULES for s in range(4)]) for x in got])
    d.to_pickle("data_history/timing.pkl")
    print("middle of 4 runs, three of them with a quarter of the shares left out by chance")
    print(d.groupby(["rule", "which", "when"], sort=False)[["a year", "worst", "each", "won", "trades"]].median().round(1).to_string())
    for (rule, when), g in d[d.when != "open"].groupby(["rule", "when"], sort=False):
        base = d[(d.when == "open") & (d.rule == rule)].set_index(["which", "seed"])
        g = g.set_index(["which", "seed"])
        x = pd.concat([pd.concat([g.quarters[w, s] - base.quarters[w, s] for s in range(4)], axis=1).mean(axis=1) for w in ("old", "new")]).dropna()
        x = x[x != 0]
        print(f"{rule:22s} {when:11s} against the open: better in {(x > 0).sum()} of {len(x)} quarters, {x.mean() * 100:+.2f}% a quarter, t {x.mean() / x.std() * len(x) ** .5:+.1f}; runs better {(g['a year'] > base['a year']).sum()} of 8")
