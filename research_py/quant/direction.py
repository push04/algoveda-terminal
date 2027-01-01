"""Judges gpu/direction: up or down after one night to 63 days, and the opening list. Every opinion came from a model trained on earlier days only.

    PYTHONPATH=research_py python -m quant.direction

Fixed before the answers were read:
- A direction call is compared with always saying what was more common until then. "Sure" calls are the tenth, and the hundredth, of calls furthest from
  even odds, with the limit taken from earlier quarters only.
- The opening list is the ten shares of the day with the highest opinion, bought at the close and sold at the next opening, leaving out shares that ended at
  their high after a rise (nobody sells them). Costs: 0.22% taxes and charges, and a slippage that grows as the share trades less (0.06 to 0.6% in all).
- The list may stay out on days when its ten are not expected to cover the cost; the limit comes from the days before.
- Good only if it holds in 2012-18 and 2020-26, and in 2025-26, where the present list failed.
"""
import sys

import numpy as np
import pandas as pd

from .bench import Market

FOLDER = "data_history/kaggle_direction"
SPANS = {"2012-18": ("2012", "2019"), "2020-24": ("2020", "2025"), "2025-26": ("2025", "2028")}


def load():
    k = np.load(f"{FOLDER}/keep.npz")
    z = np.load(f"{FOLDER}/said.npz")
    d = pd.DataFrame({"i": k["i"], "j": k["j"], "t": pd.to_datetime(k["t"]), "locked": k["locked"], **{f"y_{n}": k["Y"][:, a] for a, n in enumerate(k["names"])}, **{f"p_{n}": z[n].astype("float32") for n in z}})
    old, new = Market("old"), Market("new")
    first = len(old.t)
    w = (d.i >= first).to_numpy()
    d["turn"] = np.where(w, new.turn[np.where(w, d.i - first, 0), d.j], old.turn[np.where(w, 0, d.i), np.where(w, 0, d.j)])
    d["day"] = np.where(w, 1 / new.o[np.where(w, d.i - first, 0), d.j] - 1, 1 / old.o[np.where(w, 0, d.i), np.where(w, 0, d.j)] - 1)
    for which, m, part in (("old", old, ~w), ("new", new, w)):
        gap = np.where(m.traded, m.f * m.o - 1, np.nan)
        mean = pd.DataFrame(np.where(np.abs(gap) < .2, gap, np.nan)).rolling(60, min_periods=30).mean().to_numpy()
        d.loc[part, "night60"] = mean[d.i[part] - (first if which == "new" else 0), d.j[part]]
    d["cost"] = .0022 + 2 * np.clip(.001 * np.sqrt(10 / np.maximum(.5, d.turn / 1e7)), .0003, .003)
    return d[d.t >= "2012"].reset_index(drop=True)


def calls(d):
    d["q"] = d.t.dt.to_period("Q")
    print("UP OR DOWN. right, all calls (always saying the usual side) | surest tenth: right, its usual side, part 'up' | surest hundredth")
    for name in [c[2:] for c in d if c.startswith("p_") and "_up_" in c]:
        x = d[["t", "q", "p_" + name, "y_" + name.split("_")[0]]].set_axis(["t", "q", "p", "y"], axis=1).dropna()
        x = x[x.y != 0]
        x["sure"], x["ok"] = (x.p - .5).abs(), (x.p > .5) == (x.y > 0)
        g = x.groupby("q")
        usual = (x.y > 0).groupby(x.q).mean()
        side = x.q.map(usual.expanding().mean().shift(1) >= .5).fillna(True).astype(bool)
        x["base"] = side == (x.y > 0)
        line = []
        for a, b in SPANS.values():
            v = x[(x.t >= a) & (x.t < b)]
            text = f"{v.ok.mean() * 100:.1f} ({v.base.mean() * 100:.1f})"
            for part in (.9, .99):
                limit = x.q.map(g.sure.quantile(part).expanding().mean().shift(1))
                s = v[v.sure >= limit[v.index]]
                text += f" | {s.ok.mean() * 100:.1f} ({s.base.mean() * 100:.1f}, {(s.p > .5).mean() * 100:.0f}% up)"
            line.append(text)
        print(f"  {name:20s}" + "  ||  ".join(line))


def lists(d):
    r = lambda v: v.groupby(d.i).rank(pct=True)
    pick = {"past nights + today's day (no model)": r(d.night60) + r(d.day)}
    pick |= {c[2:]: d[c] for c in d if c.startswith("p_night") and "late" not in c}
    pick["all night models together"] = sum(r(d[c]) for c in d if c.startswith("p_night") and "late" not in c)
    pick["models + no-model rule"] = r(pick["all night models together"]) + r(pick["past nights + today's day (no model)"])
    ok = ~d.locked & d.y_night.notna()
    print("\nOPENING LIST, ten shares, % a night: before costs, after costs (t), opened higher")
    keep = {}
    for name, s in pick.items():
        x = d[ok].assign(s=s[ok] - 0)
        x = x[x.s.notna()].sort_values(["i", "s"], ascending=[True, False]).groupby("i").head(10)
        day = x.assign(net=x.y_night - x.cost, up=x.y_night > 0).groupby("t")[["y_night", "net", "up"]].mean()
        keep[name] = day
        line = []
        for a, b in SPANS.values():
            v = day[(day.index >= a) & (day.index < b)]
            line.append(f"{v.y_night.mean() * 100:+.2f} {v.net.mean() * 100:+.2f} (t {v.net.mean() / v.net.std() * len(v) ** .5:+.1f}) {v.up.mean() * 100:.0f}%")
        print(f"  {name:38s}" + "  ||  ".join(line))
    return keep


if __name__ == "__main__":
    d = load()
    if "lists" not in sys.argv:
        calls(d)
    keep = lists(d)
    pd.to_pickle(keep, "data_history/direction_lists.pkl")
    y = pd.DataFrame({k: v.net.groupby(v.index.year).mean() * 100 for k, v in keep.items()}).T
    print("\nafter costs, by year\n", y.round(2).to_string())
