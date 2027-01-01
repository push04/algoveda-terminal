"""Swing trading: buying shares and holding them for days to weeks. Which entry and which exit, chosen on 2009-18, checked on 2020-26?

    PYTHONPATH=research_py python -m quant.swing_rules        after quant.bench build old / new

Only buying, no borrowing, no selling within the day. Every rule is looked at after the close and acted on at the next opening. Ten places
of equal size; a place not filled stays in cash. 0.4% for a round trip. The 400 most traded shares of that evening. All rules were
written down before any was run. The entry "random" buys at random: an entry is worth something only if it beats that.
"""
from __future__ import annotations

import sys
from concurrent.futures import ProcessPoolExecutor

import numpy as np
import pandas as pd

from .bench import CASH, COST, Market, brakes, rank

PLACES = 10
ENTRIES = ["new year high on volume", "break out of a calm spell", "dip in a strong riser", "back over its 20-day average", "two bad days in a riser", "jump on huge volume", "gap up that held", "strongest risers", "random"]
# days at most, stop under the buying price, target over it, fall from the best close in expected monthly swings, sold under its average of n days
EXITS = {"10 days": dict(days=10), "20 days": dict(days=20), "20 days, stop 8%": dict(days=20, stop=.08), "+10% or -5%": dict(days=40, target=.10, stop=.05),
         "+20% or -8%": dict(days=60, target=.20, stop=.08), "let it run (trailing stop)": dict(days=250, trail=1.5), "under its 50-day average": dict(days=250, under=50)}


def prepare(m: Market) -> dict:
    a = pd.DataFrame(m.adj)
    lr = pd.DataFrame(np.log(np.where(m.traded, m.f, 1)).astype("float64"))
    v20, v60 = lr.rolling(20).std(), lr.rolling(60).std()
    avg = {n: a.rolling(n).mean().to_numpy() for n in (5, 20, 50, 200)}
    usual = pd.DataFrame(np.where(m.traded, m.value, 0)).rolling(20, min_periods=10).mean().shift(1).to_numpy()
    busy = m.value / np.where(usual > 0, usual, np.nan)
    ret = lambda n, gap=0: (a.shift(gap) / a.shift(n) - 1).to_numpy()
    year, r5, r2, day = ret(250, 20), ret(5), ret(2), m.ret
    gap = m.o * m.adj / a.shift(1).to_numpy() - 1  # the opening is kept against the same day's close
    up = (m.adj > avg[200]) & (year > .15)
    return {"avg": avg, "swing": (np.exp(.047 * np.log(lr.rolling(5).std().clip(lower=1e-4)) + .129 * np.log(v20.clip(lower=1e-4)) + .448 * np.log(v60.clip(lower=1e-4)) - 1.454) * 21 ** .5).to_numpy(), "year": year, "vol": v60.to_numpy(),
            "new year high on volume": (m.adj >= a.rolling(250).max().to_numpy()) & (busy >= 1.5),
            "break out of a calm spell": (m.adj >= a.rolling(50).max().to_numpy()) & (v20 / v60 < .8).shift(1, fill_value=False).to_numpy() & (ret(120) > 0),
            "dip in a strong riser": up & (r5 <= -.05),
            "back over its 20-day average": up & (m.adj > avg[20]) & (a.shift(1).to_numpy() < pd.DataFrame(avg[20]).shift(1).to_numpy()),
            "two bad days in a riser": up & (r2 <= -.05) & (day < 0),
            "jump on huge volume": (day >= .05) & (busy >= 3) & ~m.shut,
            "gap up that held": (gap >= .03) & (m.o <= 1) & (busy >= 2)}


def trade(m: Market, p: dict, entry: str, days: int, stop=None, target=None, trail=None, under=None, brake=None, places: int = PLACES, seed: int = 0, pool: int = 400, only=None, missed: float = 0, order=None, add: bool = False, when: str = "open") -> dict:
    """One account, day by day. only: shares that may be bought that evening; missed: part of them left out by chance, to see how much is luck;
    order: a score a day and share to choose by, in place of steady rise; add: buys as much again once a share is up by its usual monthly swing;
    when: buys at the next "open", at the "next close", at the "same close" unless p["ended_high"] (no sellers), or "wait": at the
    next open if it opens lower, else at that day's close."""
    rng = np.random.default_rng(seed)
    first = 260 if str(m.t[0])[:4] == "2008" else int(np.searchsorted(m.t, pd.Timestamp("2020-01-01")))
    cash, held, line, done, inside = 1.0, {}, [], [], []
    worth = lambda: cash + sum(h["n"] * h["last"] for h in held.values())
    sell, buy, more = [], [], []
    for i in range(first, len(m.t)):
        opens = m.adj[i] * m.o[i]
        for j in sell:  # a share that does not trade is sold on the day it does; one gone for good is written down by half
            h = held[j]
            if m.traded[i, j] and np.isfinite(opens[j]) and not (m.shut[i, j] and m.ret[i, j] < 0):
                cash += h["n"] * opens[j] * (1 - COST / 200)
                done.append((opens[j] / h["paid"] - 1 - COST / 100, i - h["at"]))
                del held[j]
            elif i > m.gone[j]:
                cash += h["n"] * h["last"] * .5
                done.append((h["last"] * .5 / h["paid"] - 1, i - h["at"]))
                del held[j]
        total = worth()
        for j in buy:
            if len(held) >= places:
                break
            if j not in held and m.traded[i, j] and np.isfinite(opens[j]) and not (m.shut[i, j] and m.ret[i, j] > 0):
                spend = min(total / places, cash)
                if spend > total / places * .3:
                    late = when == "next close" or (when == "wait" and opens[j] > m.adj[i - 1, j])
                    at = m.adj[i, j] if late else opens[j]
                    held[j] = {"n": spend * (1 - COST / 200) / at, "paid": at, "at": i, "best": at, "last": at}
                    cash -= spend
        for j in more:
            h = held.get(j)
            spend = min(total / places, cash)
            if h and spend > total / places * .3 and m.traded[i, j] and np.isfinite(opens[j]) and not (m.shut[i, j] and m.ret[i, j] > 0):
                n = spend * (1 - COST / 200) / opens[j]
                h["paid"], h["n"], h["added"] = (h["paid"] * h["n"] + opens[j] * n) / (h["n"] + n), h["n"] + n, True
                cash -= spend
        sell, buy, more = [], [], []
        cash *= 1 + CASH / 250
        out = brake is not None and brake[i] == 0
        for j, h in held.items():
            if m.traded[i, j]:
                h["last"] = m.adj[i, j]
            c = h["last"]
            h["best"] = max(h["best"], c)
            if (out or i - h["at"] + 1 >= days or (stop and c <= h["paid"] * (1 - stop)) or (target and c >= h["paid"] * (1 + target)) or i >= m.gone[j]
                    or (trail and c <= h["best"] * (1 - trail * np.nan_to_num(p["swing"][i, j], nan=.1))) or (under and c < p["avg"][under][i, j])):
                sell.append(j)
            elif add and "added" not in h and c >= h["paid"] * (1 + np.nan_to_num(p["swing"][i, j], nan=.1)):
                more.append(j)
        line.append(worth())
        inside.append(1 - cash / line[-1])
        free = places - len(held) + len(sell)
        if free > 0 and not out and i < len(m.t) - 1:
            u = m.universe(i, pool)
            if only is not None:
                u = u[only[i, u]]
            if missed:
                u = u[rng.random(len(u)) >= missed]
            if entry == "random":
                u = rng.permutation(u)
            else:
                good = rank(p["year"][i, u]) + .5 * rank(-p["vol"][i, u]) if order is None else np.nan_to_num(order[i, u], nan=-1e9)
                u = u[np.argsort(-good)]
                if entry != "strongest risers":
                    u = u[p[entry][i, u]]
            buy = [j for j in u if j not in held][:free + 3]
            if when == "same close":
                for j in [j for j in buy if not p["ended_high"][i, j] and not m.shut[i, j]][:max(0, places - len(held))]:
                    spend = min(line[-1] / places, cash)
                    if spend > line[-1] / places * .3:
                        c = m.adj[i, j]
                        held[j] = {"n": spend * (1 - COST / 200) / c, "paid": c, "at": i, "best": c, "last": c}
                        cash -= spend
                buy = []
    c, d = pd.Series(line, index=m.t[first:]), np.array(done or [(0, 0)])
    r = c.pct_change().dropna()
    years = c.groupby(c.index.year).last()
    return {"a_year": ((c.iloc[-1] / c.iloc[0]) ** (365.25 / (c.index[-1] - c.index[0]).days) - 1) * 100, "worst": float((c / c.cummax()).min() - 1) * 100, "sharpe": (r.mean() * 250 - CASH) / (r.std() * 250 ** .5),
            "trades": len(done), "won": (d[:, 0] > 0).mean() * 100, "each": d[:, 0].mean() * 100, "kept": d[:, 1].mean(), "a_day": r.mean() * 100, "days1": (r >= .01).mean() * 100,
            "years": {int(y): round(v * 100) for y, v in (years / years.shift(1).fillna(c.iloc[0]) - 1).items()}, "curve": c, "inside": float(np.mean(inside)) * 100, "in": pd.Series(inside, index=c.index)}


def part(job: tuple[str, list]) -> list[dict]:
    which, runs = job
    m = Market(which)
    p, b = prepare(m), brakes(m)["daily trend 100"]
    out = []
    for entry, exit_, braked in runs:
        seeds = range(6) if entry == "random" else [0]
        got = [trade(m, p, entry, **EXITS[exit_], brake=b if braked else None, seed=s) for s in seeds]
        mean = {k: float(np.mean([g[k] for g in got])) for k in ("a_year", "worst", "sharpe", "trades", "won", "each", "kept", "a_day", "days1")}
        out.append({"entry": entry, "exit": exit_, "brake": braked, "which": which, **mean, "years": got[0]["years"]})
    return out


def main() -> None:
    runs = [(e, x, b) for e in ENTRIES for x in EXITS for b in (False, True)]
    jobs = [(w, runs[k::3]) for w in ("old", "new") for k in range(3)]
    with ProcessPoolExecutor(6) as ex:
        d = pd.DataFrame([r for part_ in ex.map(part, jobs) for r in part_])
    d.to_pickle("data_history/swing_rules.pkl")
    key = ["entry", "exit", "brake"]
    w = d[d.which == "old"].merge(d[d.which == "new"], on=key, suffixes=("_old", "_new")).sort_values("sharpe_old", ascending=False)
    show = key + [f"{c}_{x}" for x in ("old", "new") for c in ("a_year", "worst", "sharpe", "won", "each", "kept")] + ["a_day_new", "days1_new"]
    print(f"{len(w)} rules, best first by 2009-18 only; link between the two periods {w.sharpe_old.corr(w.sharpe_new, method='spearman'):.2f}")
    print(w[w.entry != "random"][show].head(25).round(2).to_string(index=False))
    print("\nby entry, middle of its rules:\n", w.groupby("entry")[["a_year_old", "worst_old", "sharpe_old", "a_year_new", "worst_new", "sharpe_new"]].median().round(2).sort_values("sharpe_old", ascending=False).to_string())
    print("\nby exit:\n", w[w.entry != "random"].groupby(["exit", "brake"])[["a_year_old", "worst_old", "sharpe_old", "a_year_new", "worst_new", "sharpe_new"]].median().round(2).to_string())


if __name__ == "__main__":
    sys.exit(main())
