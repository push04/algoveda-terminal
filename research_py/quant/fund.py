"""What the fund builder (src/terminal/fund.ts) needs from the tested years and the quarterly results.

    PYTHONPATH=research_py python -m quant.fund             state/fund_results.json: newest quarterly figures of each share
    PYTHONPATH=research_py python -m quant.fund history     state/fund_history.json as well: after quant.bench build old / new

History is the daily worth of twelve steady risers of the 400 most traded shares, chosen afresh each month, with the market brake and
0.4% a round trip, and of the gold fund, in 2009-18 and 2020-26. Gold for the older years is the world price in rupees.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import pandas as pd

from .bench import Market, account, best, braked, brakes, rank
from .quarter_events import world
from .results import growth
from .swing_plan import gold

RESULTS, HISTORY = Path("state/fund_results.json"), Path("state/fund_history.json")


def results() -> int:
    g = growth().sort_values("at").groupby("s").tail(1)
    g = g[g["at"] >= g["at"].max() - pd.Timedelta(days=200)]
    num = lambda x: None if pd.isna(x) else round(float(x), 1)
    out = {str(r.s): {"quarterEnd": str(pd.Timestamp(r.qe).date()), "filed": str(r.at.date()), "salesGrowthPct": num(r.sales_g), "profitChangePctOfSales": num(r.profit_g), "marginPct": num(r.margin), "marginChange": num(r.margin_ch), "loss": bool(r.loss)} for r in g.itertuples()}
    RESULTS.write_text(json.dumps(out))
    return len(out)


def history() -> None:
    parts = []
    for which in ("old", "new"):
        m = Market(which)
        lr = pd.DataFrame(m.ret).rolling(60).std().to_numpy()
        steady = lambda i, u: rank(m.adj[i - 20, u] / m.adj[i - 250, u] - 1) + .5 * rank(-lr[i, u])
        c = braked(account(m, best(m, steady, size=12, keep=24), start="2020-01-01" if which == "new" else None), m, brakes(m)["daily trend 100"])["curve"]
        w = world()
        g = (gold() if which == "new" else w.gold * w.rupee).reindex(c.index, method="ffill")
        parts.append({"name": f"{c.index[0].year}-{c.index[-1].year}", "t": [str(x.date()) for x in c.index], "shares": [round(float(x), 5) for x in c / c.iloc[0]], "gold": [round(float(x), 5) for x in g / g.iloc[0]]})
        yrs = (c.index[-1] - c.index[0]).days / 365.25
        print(parts[-1]["name"], f"shares {((c.iloc[-1] / c.iloc[0]) ** (1 / yrs) - 1) * 100:.1f}% a year, worst {((c / c.cummax()).min() - 1) * 100:.1f}%; gold {((g.iloc[-1] / g.iloc[0]) ** (1 / yrs) - 1) * 100:.1f}%, worst {((g / g.cummax()).min() - 1) * 100:.1f}%")
    HISTORY.write_text(json.dumps(parts))


if __name__ == "__main__":
    print(f"fund figures: newest results of {results()} companies")
    if "history" in sys.argv[1:]:
        history()
