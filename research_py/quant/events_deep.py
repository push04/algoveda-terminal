"""Filings and large trades, tested harder. Run after quant.events (which downloads the filings).

ALGOVEDA_DATA=data_bhav python -m quant.events_deep
1. Bad news filings: does the stock keep falling (a reason to sell or stay away)?
2. Bulk deals: after someone buys or sells a large block, what next?
3. Speed: for filings made during market hours, buy 5 minutes later (last 60 days of 5 minute bars).
"""
from __future__ import annotations

import datetime as dt
import json
import time
import urllib.request
from pathlib import Path

import numpy as np
import pandas as pd

from .data import BENCH, load_prices
from .events import FILE, HEADERS, kinds
from .fill_check import bars5

DEALS = Path("data_history/bulk_deals.csv.gz")
BAD = [
    ("Auditor or CFO quits", r"resignation of (the )?(statutory )?auditor|auditor.{0,30}resign|resignation.{0,30}chief financial|cfo.{0,20}resign"),
    ("Rating downgrade", r"downgrad"),
    ("Default or insolvency", r"default|insolvency|\bcirp\b"),
    ("Penalty or raid", r"penalty|fine imposed|show cause|search and seizure|\braid|demand order|gst.{0,20}order"),
    ("Fire or stoppage", r"\bfire\b|strike|lockout|shutdown|suspension of operation"),
]


def table(rows, title):
    print(f"\n{title}\n{'what':30s} {'period':8s} {'cases':>6s} {'next day':>9s} {'5 days':>8s} {'20 days':>8s} {'20d vs index':>13s}")
    for name, g in rows.groupby("kind"):
        for label, part in (("2021-23", g[g.day < "2024-01-01"]), ("2024 on", g[g.day >= "2024-01-01"])):
            if len(part) >= 30:
                print(f"{name:30s} {label:8s} {len(part):6d} {part.r1.mean():8.2f}% {part.r5.mean():7.2f}% {part.r20.mean():7.2f}% {part.x20.mean():12.2f}%")


def after(events, prices, nifty):
    """events: symbol, day (first day it can be traded), kind. Returns from that day's open, before cost."""
    rows = []
    for sym, g in events.groupby("symbol"):
        p = prices.get(sym)
        if p is None:
            continue
        liquid = ((p.c * p.v).rolling(60).median().shift(1) >= 5e7).values
        for r in g.itertuples():
            i = p.index.searchsorted(r.day)
            if i < 1 or i + 20 >= len(p) or not liquid[i] or (p.index[i] - r.day).days > 5:
                continue
            j = nifty.index.searchsorted(p.index[i])
            if j + 20 >= len(nifty):
                continue
            row = {"kind": r.kind, "symbol": sym, "day": p.index[i]}
            for h in (1, 5, 20):
                row[f"r{h}"] = (p.c.iloc[i + h - 1] / p.o.iloc[i] - 1) * 100
            row["x20"] = row["r20"] - (nifty.c.iloc[j + 19] / nifty.o.iloc[j] - 1) * 100
            rows.append(row)
    return pd.DataFrame(rows).drop_duplicates(["kind", "symbol", "day"])


def deals(update=False):
    old = pd.read_csv(DEALS) if DEALS.exists() else None
    if old is not None and not update:
        return old
    rows = []
    # a day that did not answer is asked for again on later runs, not skipped for good once a newer day is in
    have = set() if old is None else set(pd.to_datetime(old["day"]))
    start = pd.Timestamp("2021-01-01") if old is None else max(have) - pd.Timedelta(days=14)
    missing = []
    for d in pd.bdate_range(start, dt.date.today()):
        if d in have:
            continue
        url = f"https://www.nseindia.com/api/historicalOR/bulk-block-short-deals?optionType=bulk_deals&from={d:%d-%m-%Y}&to={d:%d-%m-%Y}"
        for attempt in range(3):
            try:
                got = json.load(urllib.request.urlopen(urllib.request.Request(url, headers=HEADERS), timeout=25))["data"]
                rows += [(d.date(), a["BD_SYMBOL"], a["BD_CLIENT_NAME"], a["BD_BUY_SELL"], a["BD_QTY_TRD"], a["BD_TP_WATP"]) for a in got]
                break
            except Exception:
                time.sleep(3 * (attempt + 1))
        else:
            missing.append(f"{d:%d %b}")
        if d.day <= 3 and d.month in (1, 7):
            print(f"  deals to {d.date()}: {len(rows):,}", flush=True)
        time.sleep(0.25)
    x = pd.DataFrame(rows, columns=["day", "symbol", "client", "side", "qty", "price"])
    if old is not None:
        x = pd.concat([old, x.astype({"day": str})]).sort_values("day", kind="stable") if len(x) else old
    x.to_csv(DEALS, index=False)
    if missing:
        print(f"  bulk deals: no answer for {', '.join(missing)}; asked for again next time", flush=True)
    return x


def main():
    prices = load_prices(min_turnover=1e7)
    nifty = prices[BENCH]
    f = pd.read_csv(FILE)
    f["when"] = pd.to_datetime(f["at"], format="%d-%b-%Y %H:%M:%S", errors="coerce")
    f = f.dropna(subset=["when"])
    text = (f.desc + " " + f.text.fillna("")).str.lower()

    bad = []
    for name, rx in BAD:
        part = f[text.str.contains(rx, regex=True)]
        day = part.when.dt.normalize() + pd.to_timedelta((part.when.dt.hour >= 9).astype(int), unit="D")
        bad.append(pd.DataFrame({"symbol": part.symbol, "day": day, "kind": name}))
    table(after(pd.concat(bad), prices, nifty), "BAD NEWS: return from the first open after the filing, before cost (negative means it kept falling)")

    d = deals()
    d["value"] = d.qty.astype(str).str.replace(",", "").astype(float) * d.price.astype(str).str.replace(",", "").astype(float)
    # trading firms buy and sell the same shares the same day; only what a client kept counts
    d["signed"] = np.where(d.side.str.upper().str.startswith("B"), d.value, -d.value)
    net = d.groupby(["day", "symbol", "client"]).signed.sum().reset_index()
    gross = d.groupby(["day", "symbol", "client"]).value.sum().reset_index()
    net = net[net.signed.abs() >= 0.8 * gross.value]
    s = net.groupby(["day", "symbol"]).signed.sum().reset_index()
    s = s[s.signed.abs() >= 5e7]  # Rs 5 crore or more
    s["kind"] = np.where(s.signed > 0, "Large buyer (Rs 5 cr+)", "Large seller (Rs 5 cr+)")
    s["day"] = pd.to_datetime(s.day) + pd.Timedelta(days=1)  # published after the close, so next session
    table(after(s[["symbol", "day", "kind"]], prices, nifty), "BULK DEALS: return from the next open, before cost")

    f["kind"] = kinds(f)
    recent = f[f.kind.notna() & (f.when >= pd.Timestamp.today().normalize() - pd.Timedelta(days=55))]
    recent = recent[(recent.when.dt.time >= dt.time(9, 15)) & (recent.when.dt.time <= dt.time(14, 30))]
    have = {k for k, p in prices.items() if ((p.c * p.v).tail(60).median() >= 5e7)}
    recent = recent[recent.symbol.isin(have)]
    cache, rows = {}, []
    for r in recent.itertuples():
        if r.symbol not in cache:
            cache[r.symbol] = bars5(r.symbol)
            time.sleep(0.15)
        b = cache[r.symbol]
        if b is None:
            continue
        day = b[b.index.date == r.when.date()]
        later = day[day.index >= r.when + pd.Timedelta(minutes=5)]
        before = day[day.index <= r.when - pd.Timedelta(minutes=5)]
        if len(later) < 10 or len(before) < 1:
            continue
        buy = later.o.iloc[0]
        rows.append({"kind": r.kind, "symbol": r.symbol, "day": r.when.normalize(), "already": (buy / before.c.iloc[-1] - 1) * 100,
                     "to_close": (later.c.iloc[-1] / buy - 1) * 100, "half_hour": (later.c.iloc[min(5, len(later) - 1)] / buy - 1) * 100})
    x = pd.DataFrame(rows).drop_duplicates(["kind", "symbol", "day"])
    print(f"\nSPEED: bought 5 minutes after a filing made in market hours, last 55 days ({len(x)} cases), after 0.3% cost")
    print(f"{'kind':24s} {'cases':>6s} {'moved before buy':>17s} {'30 min later':>13s} {'by close':>9s} {'winners':>8s}")
    for kind, g in x.groupby("kind"):
        if len(g) >= 15:
            print(f"{kind:24s} {len(g):6d} {g.already.mean():16.2f}% {g.half_hour.mean() - 0.3:12.2f}% {g.to_close.mean() - 0.3:8.2f}% {(g.to_close > 0.3).mean() * 100:7.0f}%")


if __name__ == "__main__":
    main()
