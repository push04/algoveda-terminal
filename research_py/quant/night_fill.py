"""Could the overnight list really be bought? Last 60 days, 5-minute bars: the list is made from prices at 15:10 and bought at 15:15, then sold
at the next official opening or at the price five minutes into the session. Beside it: the same list bought at the official close.

    PYTHONPATH=research_py python -m quant.night_fill          after quant.bars5
"""
import numpy as np
import pandas as pd

from .bench import Market


def tables(m, got):
    """Prices at 15:10, 15:15 and, the next morning, 9:20, each against that day's official close."""
    first = max(260, int(np.searchsorted(m.t, pd.Timestamp("2026-10-06"))))
    spot = {k: np.full((len(m.t) - first, len(m.s)), np.nan) for k in ("p1510", "p1515", "p0920", "last")}
    where = {s: j for j, s in enumerate(m.s)}
    at = {t: i for i, t in enumerate(m.t[first:])}
    for s, b in got.items():
        b = b[~b.index.duplicated()]
        for name, clock in (("p1510", "15:05"), ("p1515", "15:10"), ("p0920", "09:15")):
            x = b[b.index.strftime("%H:%M") == clock]
            k = [at.get(t) for t in x.index.normalize()]
            for a, c in zip(k, x.c):
                if a is not None:
                    spot[name][a, where[s]] = c
    return first, spot


def main():
    m = Market("new")
    first, spot = tables(m, pd.read_pickle("data_history/bars5.pkl"))
    price = m.price[first:]
    rel = {k: np.where(np.abs(v / price - 1) < .2, v / price, np.nan) for k, v in spot.items()}
    gap = np.where(m.traded, m.f * m.o - 1, np.nan)
    n60 = pd.DataFrame(np.where(np.abs(gap) < .2, gap, np.nan)).rolling(60, min_periods=30).mean().to_numpy()
    out = []
    for i in range(first, len(m.t) - 1):
        r = i - first
        for pool in (200, 500):
            u = m.universe(i - 1, pool)  # the most traded up to the day before: today's trading is not complete at 15:10
            u = u[np.isfinite(rel["p1510"][r, u]) & np.isfinite(rel["p1515"][r, u]) & np.isfinite(gap[i + 1, u]) & np.isfinite(rel["p0920"][r + 1, u])]
            if len(u) < 50:
                continue
            place = lambda v: pd.Series(v).rank(pct=True).to_numpy()
            late = place(n60[i, u]) + place(1 / m.o[i, u])
            early = place(n60[i, u]) + place(rel["p1510"][r, u] / m.o[i, u])
            opened, c920 = m.f[i + 1, u] * m.o[i + 1, u], m.f[i + 1, u] * rel["p0920"][r + 1, u]
            slip = .002 * np.sqrt(10 / np.maximum(.5, m.turn[i - 1, u] / 1e7)).clip(.3, 3)
            for name, s, paid, got in (("official close, next open", late, 1, opened), ("list at 15:10, bought at close", early, 1, opened), ("list at 15:10, bought 15:15", early, rel["p1515"][r, u], opened), ("the same, sold 9:20", early, rel["p1515"][r, u], c920), ("every share, bought 15:15", None, rel["p1515"][r, u], opened)):
                k = np.arange(len(u)) if s is None else np.argsort(-s)[:10]
                v = (got / paid - 1)[k]
                out.append((m.t[i], pool, name, v.mean() * 100, (v - .0022 - slip[k]).mean() * 100, (v > 0).mean() * 100))
    d = pd.DataFrame(out, columns="t pool how gross net up".split())
    d["half"] = np.where(d.t < d.t.unique()[len(d.t.unique()) // 2], "first half", "second half")
    print(d.t.nunique(), "nights")
    print(d.groupby(["pool", "how", "half"], sort=False)[["gross", "net", "up"]].mean().unstack().round(2).to_string())


if __name__ == "__main__":
    main()
