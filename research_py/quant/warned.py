"""Warned shares that rise anyway: can they be told apart the evening before (or at the open), and what is the risk?

    PYTHONPATH=research_py python -m quant.warned

The warned shares are the 20 a night the big-fall model names, each year scored by earlier years only. Conditions are
picked on 2023-24 and then looked at on 2025-26, which had no part in picking them.
"""
import numpy as np
import pandas as pd

from .bigmoves import FEATURES, TARGETS, fit, frame

d = frame()
d = d.sort_values(["s", "t"]).reset_index(drop=True)
d["adj"] = np.exp(np.log(d.c / d.prev).groupby(d.s).cumsum())
g = d.groupby("s", sort=False)
buy_at = g.adj.shift(-1) * g.o.shift(-1) / g.c.shift(-1)
d["hold5"] = (g.adj.shift(-5) / buy_at - 1) * 100
x = d[(d.turn20 >= 1e7) & d.n_ret.notna()]
parts = []
for year in (2023, 2024, 2025, 2026):
    train, test = x[x.t < f"{year}-01-01"].iloc[::2], x[(x.t >= f"{year}-01-01") & (x.t < f"{year + 1}-01-01")]
    down, up = (fit(train, TARGETS[k][1](train)) for k in ("down", "up"))
    test = test.assign(pd_=down.predict_proba(test[FEATURES])[:, 1], pu=up.predict_proba(test[FEATURES])[:, 1])
    parts.append(test.sort_values("pd_", ascending=False).groupby("t").head(20))
w = pd.concat(parts)
w["day"] = (w.n_c / w.n_o - 1) * 100 - 0.30
w["five"] = w.hold5 - 0.35
w = w[~w.n_shut.astype(bool)]
early, late = w[w.t < "2025-01-01"], w[w.t >= "2025-01-01"]

CASES = [("all warned shares", lambda r: r.s.notna()),
         ("also rated likely to rise (up chance 20%+)", lambda r: r.pu >= 0.20),
         ("locked at lower limit that day", lambda r: r.lc.astype(bool)),
         ("locked at upper limit that day", lambda r: r.uc.astype(bool)),
         ("closed up that day", lambda r: r.ret > 0),
         ("down 20%+ in 20 days", lambda r: r.r20 <= -20),
         ("up 30%+ in 20 days", lambda r: r.r20 >= 30),
         ("a filing overnight", lambda r: r.filings > 0),
         ("trades Rs 10 crore+ a day", lambda r: r.turn20 >= 1e8),
         ("NEXT OPEN higher by 2%+ (seen at 9:15)", lambda r: r.n_gap >= 2),
         ("next open between -2% and +2%", lambda r: r.n_gap.abs() < 2),
         ("next open lower by 2%+", lambda r: r.n_gap <= -2)]
for name, part in (("2023-24 (picking)", early), ("2025-26 (checking)", late)):
    print(f"\n=== {name}: bought at the open, after costs")
    print(f"{'warned shares that were':46s} {'cases':>6s} | same day: {'rose':>5s} {'average':>8s} {'worst 5%':>9s} | 5 days: {'rose':>5s} {'average':>8s} {'worst 5%':>9s}")
    for label, mask in CASES:
        r = part[mask(part)]
        if len(r) < 60:
            continue
        f = r.five.dropna()
        print(f"{label:46s} {len(r):6,d} |           {(r.day > 0).mean() * 100:4.0f}% {r.day.mean():+7.2f}% {r.day.quantile(.05):+8.1f}% |         {(f > 0).mean() * 100:4.0f}% {f.mean():+7.2f}% {f.quantile(.05):+8.1f}%")

# The one group that gained, looked at harder: could it have been traded?
print("\n=== warned shares that opened 2%+ lower, bought at the open, sold at the close")
g2 = w[w.n_gap <= -2].copy()
g2["move"] = (g2.n_c / g2.n_o - 1) * 100
g2["stuck"] = g2.n_lc.astype(bool)
for y, r in g2.groupby(g2.t.dt.year):
    top = r.day.sort_values(ascending=False)
    print(f"  {y}: {len(r):5,d} cases on {r.t.nunique()} days | middle case {r.day.median():+.2f}% | average {r.day.mean():+.2f}% | without the best 1 in 20: {top.iloc[len(r) // 20:].mean():+.2f}% "
          f"| closed locked at lower limit (cannot be sold) {r.stuck.mean() * 100:.0f}% | never moved all day {(r.move == 0).mean() * 100:.0f}%")
free = g2[g2.move != 0]
for slip in (0, 0.5, 1.0, 2.0):
    print(f"  paying {slip:.1f}% worse than the opening price: average {(((1 + free.move / 100) / (1 + slip / 100) - 1) * 100 - 0.30).mean():+.2f}%  (cases that traded)")
rest = x[(x.t >= "2023-01-01") & (x.n_gap <= -2)]
print(f"  for comparison, EVERY share that opened 2%+ lower: {((rest.n_c / rest.n_o - 1) * 100 - 0.30).mean():+.2f}% average over {len(rest):,} cases")
g2[["s", "t", "n_gap"]].to_pickle("data_history/warned_gapdown.pkl")

# A share locked at its lower limit cannot be sold: keep it until the first later day that it can, and sell at that day's close.
d["free_close"] = d.adj.where(~d.lc.astype(bool))
d["next_free"] = d.groupby("s", sort=False).free_close.bfill()
h = d.groupby("s", sort=False)
d["real"] = (h.next_free.shift(-1) / (h.adj.shift(-1) * h.o.shift(-1) / h.c.shift(-1)) - 1) * 100 - 0.30
g3 = g2[["s", "t"]].merge(d[["s", "t", "real"]], on=["s", "t"]).dropna()
print("\n=== the same group, locked shares sold on the first day they could be")
for y, r in g3.groupby(g3.t.dt.year):
    print(f"  {y}: average {r.real.mean():+.2f}% | rose {(r.real > 0).mean() * 100:.0f}% | worst 1 in 20 {r.real.quantile(.05):+.1f}% | worst case {r.real.min():+.0f}%")
