"""Do shares rise around the turn of the month? The last session of a month and the first four of the next, against all other days.

    PYTHONPATH=research_py python -m quant.month_turn old|new       (after quant.bench build)

The five days were fixed before looking. Results: docs/notes/2027-01-01.md.
"""
from __future__ import annotations

import sys

import numpy as np
import pandas as pd

from .bench import Market


def places(t: pd.DatetimeIndex) -> tuple[np.ndarray, np.ndarray]:
    """For each session: how many of its month came before it, and how many are still to come."""
    d = pd.Series(t)
    g = d.groupby(d.dt.to_period("M"))
    return g.cumcount().to_numpy(), g.cumcount(ascending=False).to_numpy()


def study(which: str) -> None:
    m = Market(which)
    n, (first, left) = len(m.t), places(m.t)
    turn = (first <= 3) | (left == 0)
    for pool in (50, 400):
        whole, night, day = (np.full(n, np.nan) for _ in range(3))
        for i in range(260, n):
            u = m.universe(i - 1, pool)
            u = u[m.traded[i, u] & np.isfinite(m.o[i, u])]
            x, g = np.clip(m.f[i, u] - 1, -.25, .25), np.clip(m.f[i, u] * m.o[i, u] - 1, -.25, .25)
            whole[i], night[i], day[i] = x.mean(), g.mean(), ((1 + x) / (1 + g) - 1).mean()
        ok = np.isfinite(whole)
        a, b = whole[ok & turn] * 100, whole[ok & ~turn] * 100
        t = (a.mean() - b.mean()) / np.sqrt(a.var() / len(a) + b.var() / len(b))
        print(f"{which}, {pool} busiest shares: {a.mean():+.3f}% a day at the turn, {b.mean():+.3f}% on other days, t {t:.1f}")
    years = m.t.year.to_numpy()
    print("  by year (turn / other): " + " ".join(f"{y}:{whole[ok & turn & (years == y)].mean() * 100:+.2f}/{whole[ok & ~turn & (years == y)].mean() * 100:+.2f}" for y in sorted(set(years[ok]))))
    # bought at the open of the last session of a month, sold at the open five sessions later
    r = [((1 + day[i]) * np.prod(1 + whole[i + 1:i + 5]) * (1 + night[i + 5]) - 1) * 100 for i in np.flatnonzero(ok & (left == 0)) if i + 5 < n]
    for cost in (.4, 1.0):
        x = np.array(r) - cost
        print(f"  one trade a month after {cost}% costs: {x.mean():+.2f}%, rose {(x > 0).mean() * 100:.0f}% of {len(x)}, worst {x.min():.1f}%, t {x.mean() / (x.std(ddof=1) / len(x) ** .5):.1f}")


if __name__ == "__main__":
    study(sys.argv[1])
