"""Made-up prices, filings and deals, and what quant.intraday.panel() makes of them. The phone's Kotlin port must
make the same. No exchange data: the files go into a public repository.

    PYTHONPATH=research_py python research_py/tests/make_panel_fixture.py OUT_DIR
"""
import gzip
import os
import sys
import tempfile
from pathlib import Path

import numpy as np
import pandas as pd

out = Path(sys.argv[1]).resolve()
out.mkdir(parents=True, exist_ok=True)
rng = np.random.default_rng(7)
days = pd.bdate_range("2024-01-01", periods=330)
names = ["AAA", "BBB", "CCC", "DDD", "M&M", "EEE-X", "FFF", "GGG", "HHH", "III", "JJJ", "KKK"]

rows = []
for k, name in enumerate(names):
    close = float([100, 260, 45, 22, 900, 130, 3000, 75, 510, 66, 240, 1500][k])
    # absences that leave exactly 7 and 8 calendar days to the next trade, either side of the rule
    mondays = [j for j, d in enumerate(days) if d.weekday() == 0]
    absent = {"BBB": set(range(mondays[20] + 1, mondays[20] + 5)), "CCC": set(range(mondays[30] + 1, mondays[30] + 6))}.get(name, set())
    for j, day in enumerate(days):
        if j in absent:
            continue
        always = name in ("BBB", "CCC") and j in (mondays[20], mondays[21], mondays[30], mondays[31] + 1)
        if (rng.random() < 0.03 and not always) or (name == "KKK" and j < 90):  # did not trade, or not yet listed
            continue
        prev = close
        o = round(prev * (1 + rng.normal(0, 0.01)), 2)
        c = round(o * (1 + rng.normal(0, 0.02)), 2)
        h, l = round(max(o, c) * (1 + abs(rng.normal(0, 0.008))), 2), round(min(o, c) * (1 - abs(rng.normal(0, 0.008))), 2)
        if rng.random() < 0.01:
            h = l = o = c  # a day at one price
        if rng.random() < 0.012:  # a shock: beyond both the limit on a day's return and on the next day's move
            c = round(o * float(rng.choice([0.62, 0.7, 1.35, 1.55])), 2)
            h, l = max(o, c), min(o, c)
        qty = int(rng.lognormal(13, 0.8)) + 1
        if name == "DDD":
            qty //= 40  # too thin to pass the turnover rule on most days
        series = "BE" if name == "JJJ" and j % 50 < 8 else "EQ"
        rows.append((name, series, o, h, l, c, prev, round(c * (1 + rng.normal(0, 0.001)), 2), max(1, qty // int(rng.integers(20, 200))), qty, round(qty * (h + l) / 2 * 7, 2), day.strftime("%Y-%m-%d")))
        close = c
bars = pd.DataFrame(rows, columns=["s", "series", "o", "h", "l", "c", "prev", "last", "n", "qty", "value", "t"])
# one share splits 1:5 and, as in the exchange's files, its previous close is left as it was on that day
after = (bars.s == "HHH") & (bars.t >= days[200].strftime("%Y-%m-%d"))
first = bars.index[after][0]
bars.loc[after, ["o", "h", "l", "c", "last"]] = (bars.loc[after, ["o", "h", "l", "c", "last"]] / 5).round(2)
bars.loc[after & (bars.index != first), "prev"] = (bars.loc[after & (bars.index != first), "prev"] / 5).round(2)
bars.loc[after, "qty"] *= 5
# a series that is not traded shares (left out, though heavily traded), and a few rows published twice
bonds = bars[bars.s == "AAA"].assign(s="GBOND", series="GB", value=9e9, o=lambda x: x.o * 1.1)
bars = pd.concat([bars, bonds], ignore_index=True)
bars = pd.concat([bars, bars.iloc[[10, 500, 900]], bars.iloc[[20, 600]].assign(series="GB", c=1.0)], ignore_index=True)

work = Path(tempfile.mkdtemp())
os.chdir(work)
for folder in ("bhav", "data_history", "data_global"):
    Path(folder).mkdir()
header = {"s": "SYMBOL", "series": "SERIES", "o": "OPEN", "h": "HIGH", "l": "LOW", "c": "CLOSE", "prev": "PREVCLOSE", "last": "LAST", "n": "TOTALTRADES", "qty": "TOTTRDQTY", "value": "TOTTRDVAL", "t": "TIMESTAMP"}
for day, part in bars.groupby("t"):
    d = pd.Timestamp(day)
    part.assign(t=d.strftime("%d-%b-%Y").upper()).rename(columns=header).to_csv(f"bhav/cm{d.strftime('%d%b%Y')}bhav.csv", index=False)

deliv = bars.loc[rng.random(len(bars)) < 0.92, ["t", "s"]].rename(columns={"s": "symbol"})
deliv["deliv"] = np.round(rng.uniform(5, 95, len(deliv)), 2)
subjects = [("Bagging/Receiving of orders/contracts", "new order"), ("Financial Result Updates", ""), ("Outcome of Board Meeting", "result approved"), ("Acquisition", ""), ("Buyback", ""),
            ("Bonus", ""), ("Credit Rating", ""), ("Updates", "USFDA approval"), ("Press Release", ""), ("General Updates", "letter of intent received"), ("Change in Directors", "")]
filed = []
for _ in range(700):
    name, day = names[rng.integers(len(names))], days[rng.integers(len(days))]
    at = day + pd.Timedelta(minutes=int(rng.integers(0, 3 * 24 * 60)))  # some at night, some over a weekend
    desc, text = subjects[rng.integers(len(subjects))]
    filed.append((name, at.strftime("%d-%b-%Y %H:%M:%S"), desc, text))
filed = pd.DataFrame(filed, columns=["symbol", "at", "desc", "text"])
deals = pd.DataFrame({"day": [days[i].strftime("%Y-%m-%d") for i in rng.integers(len(days), size=300)], "symbol": [names[i] for i in rng.integers(len(names), size=300)],
                      "client": "X", "side": rng.choice(["BUY", "SELL"], 300), "qty": rng.integers(1000, 500000, 300), "price": np.round(rng.uniform(20, 2000, 300), 2)})
world = {}
for name in ("SP500", "NASDAQ", "NIKKEI", "CRUDE", "COPPER", "ALUMINIUM", "ZINC"):  # some missing, as on a new machine
    seen = pd.date_range("2023-12-01", "2025-05-30")
    seen = seen[rng.random(len(seen)) < 0.62]  # their holidays are not ours
    world[name] = pd.DataFrame({"t": seen.strftime("%Y-%m-%d"), "c": np.round(100 * np.exp(np.cumsum(rng.normal(0, 0.012, len(seen)))), 4)})

deliv.to_csv("data_history/delivery.csv.gz", index=False)
filed.to_csv("data_history/announcements.csv.gz", index=False)
deals.to_csv("data_history/bulk_deals.csv.gz", index=False)
for name, x in world.items():
    x.to_csv(f"data_global/{name}.csv", index=False)

from quant.intraday import features, panel  # noqa: E402  (it reads the files above from this folder)


def keep(name: str, frame: pd.DataFrame) -> None:
    with open(out / f"{name}.csv.gz", "wb") as f, gzip.GzipFile(fileobj=f, mode="wb", mtime=0) as z:
        z.write(frame.to_csv(index=False, lineterminator="\n").encode())


keep("bars", bars)
keep("delivery", deliv)
keep("announcements", filed)
keep("bulk_deals", deals)
for name, x in world.items():
    keep(f"world_{name}", x)
for label, today in (("panel", None), ("panel_today", days[-1] + pd.offsets.BDay(1))):
    d = panel(today=today)
    cols = features(d)
    got = d[["s", "t", "n_t"] + cols + ["y"]].copy()
    got["t"], got["n_t"] = got["t"].dt.strftime("%Y-%m-%d"), got["n_t"].dt.strftime("%Y-%m-%d")
    keep(label, got.sort_values(["s", "t"]))
    print(label, len(got), "rows,", len(cols), "inputs:", " ".join(cols))
