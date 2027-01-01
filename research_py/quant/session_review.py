"""Today's session against what was predicted before the open: run while the market is open or after it.

    PYTHONPATH=research_py python -m quant.session_review      (repo root)

Prices are Yahoo 5-minute bars for every share that trades Rs 1 crore a day, so run during the day it is a part-day
reading and says nothing final. Lists are read as they stood last evening. Writes state/session_review.json.
"""
from __future__ import annotations

import datetime as dt
import html
import json
import re
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import pandas as pd

from .bigmoves import at_band, frame
from .events import fetch, kinds

AGENT = {"User-Agent": "Mozilla/5.0"}


def get(url: str) -> bytes | None:
    for _ in range(3):
        try:
            return urllib.request.urlopen(urllib.request.Request(url, headers=AGENT), timeout=25).read()
        except Exception:
            time.sleep(1.5)
    return None


def today_of(symbol: str, today: dt.date) -> dict | None:
    body = get(f"https://query1.finance.yahoo.com/v8/finance/chart/{urllib.parse.quote(symbol)}.NS?interval=5m&range=1d")
    if not body:
        return None
    r = json.loads(body)["chart"]["result"][0]
    if "timestamp" not in r:
        return None
    q = r["indicators"]["quote"][0]
    b = pd.DataFrame({"ts": r["timestamp"], "o": q["open"], "h": q["high"], "l": q["low"], "c": q["close"], "v": q["volume"]}).dropna()
    b = b[pd.to_datetime(b.ts + 19800, unit="s").dt.date == today]
    if b.empty:
        return None
    return {"s": symbol, "open": b.o.iloc[0], "high": b.h.max(), "low": b.l.min(), "now": b.c.iloc[-1], "vol": b.v.sum()}


def headlines(name: str) -> list[str]:
    body = get("https://news.google.com/rss/search?hl=en-IN&gl=IN&ceid=IN:en&q=" + urllib.parse.quote(f'"{name}" when:3d'))
    titles = re.findall(r"<item><title>(.*?)</title>", (body or b"").decode("utf-8", "replace"))
    return [html.unescape(t)[:130] for t in titles if not re.search(r"share price|stock price", t, re.I)][:2]


def main():
    now = dt.datetime.utcnow() + dt.timedelta(hours=5, minutes=30)
    today = now.date()
    d = frame(overnight=True)
    last = d.t.max()
    assert last.date() < today, "today's exchange file is already in: use the scorecard"
    base = d[(d.t == last) & (d.turn20 >= 1e7)].set_index("s")
    with ThreadPoolExecutor(8) as pool:
        got = [x for x in pool.map(lambda s: today_of(s, today), base.index) if x]
    x = pd.DataFrame(got).set_index("s").join(base)
    x["gap_t"] = (x.open / x.c - 1) * 100
    x["chg"] = (x.now / x.c - 1) * 100
    x["best"] = (x.high / x.c - 1) * 100
    x["since_open"] = (x.now / x.open - 1) * 100
    x = x[(x.gap_t.abs() < 25) & (x.chg.abs() < 25)]
    x["uc_t"] = at_band(x.chg) & (x.chg > 4) & (x.high - x.now < 0.001 * x.now)
    x["lc_t"] = at_band(x.chg) & (x.chg < -4) & (x.now - x.low < 0.001 * x.now)
    x["pace"] = x.vol * x.now / x.turn20  # of a whole usual day's value, already traded
    print(f"=== {today:%d %b %Y}, read at {now:%H:%M} IST{' (PART DAY)' if now.time() < dt.time(15, 30) else ''}: {len(x)} shares")
    print(f"  middle share {x.chg.median():+.2f}% (opened {x.gap_t.median():+.2f}%, since open {x.since_open.median():+.2f}%), {100 * (x.chg > 0).mean():.0f}% up")
    print(f"  upper limit {int(x.uc_t.sum())}, lower limit {int(x.lc_t.sum())}, up 10%+ {int((x.chg >= 10).sum())}, up 15%+ at some point {int((x.best >= 15).sum())}, down 10%+ {int((x.chg <= -10).sum())}")

    f = fetch(update=True)
    f["when"] = pd.to_datetime(f["at"], format="%d-%b-%Y %H:%M:%S", errors="coerce")
    f["kind"] = kinds(f)
    f = f[f.when > last + pd.Timedelta(hours=15, minutes=30)]
    f["s"] = f.symbol.str.replace(r"[^A-Za-z0-9]", "_", regex=True)
    opened = pd.Timestamp(today) + pd.Timedelta(hours=9, minutes=15)
    def told(s: str, early: bool) -> list[str]:
        """Filings since the last close, split at today's open."""
        mine = f[(f.s == s) & ((f.when < opened) == early)]
        return [str(k if isinstance(k, str) else what)[:45] for k, what in zip(mine.kind, mine.desc)][:2]

    saved = json.loads(Path("signals/bigmoves.json").read_text())
    assert saved["asOf"] == str(last.date()), "run quant.bigmoves first"
    named = {k: [r["symbol"] for r in saved[k]] for k in ("up", "jump15", "down")}

    names = json.loads(Path("state/names.json").read_text(encoding="utf-8"))

    big = x[(x.chg >= 10) | (x.best >= 15) | x.uc_t | (x.chg <= -10) | x.lc_t].sort_values("chg", ascending=False)
    show = pd.concat([big[big.chg > 0].head(30), big[big.chg <= 0].tail(12)])
    why = {"carried on from earlier days": 0, "filing before the open": 0, "filing during the day": 0, "nothing on file": 0}
    causes = {}
    for s, a in big[big.chg > 0].iterrows():
        k = "carried on from earlier days" if (a.uc or a.uc10 >= 2 or a.ret >= 8 or a.r20 >= 30) else "filing before the open" if told(s, True) else "filing during the day" if told(s, False) else "nothing on file"
        causes[s] = k
        why[k] += 1
    print(f"\n=== the {len(big[big.chg > 0])} big risers, by what could have been known: {why}")
    print("\n=== big movers")
    unexplained = []
    for s, a in show.iterrows():
        early, late = told(s, True), told(s, False)
        flags = ("UPPER LIMIT " if a.uc_t else "") + ("LOWER LIMIT " if a.lc_t else "")
        print(f"  {s:12s} {a.chg:+6.1f}% (open {a.gap_t:+5.1f}%, high {a.best:+5.1f}%) {flags:12s}| 31st {a.ret:+5.1f}%{' at limit' if a.uc or a.lc else ''}, 20d {a.r20:+4.0f}%, limits {int(a.uc10)}/{int(a.lc10)}, "
              f"Rs {a.turn20 / 1e7:.0f}cr, traded x{a.pace:.1f} | before open: {'; '.join(early) or '-'} | since: {'; '.join(late) or '-'}{' | NAMED by the model' if s in named['up' if a.chg > 0 else 'down'] else ''}")
        if not early and not late and a.chg > 0 and len(unexplained) < 14:
            unexplained.append(s)
    print("\n=== headlines for risers with no filing")
    for s in unexplained:
        print(f"  {s:12s} {' || '.join(headlines(names.get(s, s))) or 'none found'}")

    print("\n=== every list made before the open, so far today")
    lists = {}
    try:
        fc = json.loads(Path("signals/forecast_today.json").read_text())
        lists["opening list (should open higher)"] = [r["symbol"] for r in fc["byGap"]]
        lists["day view (should rise in the day)"] = [r["symbol"] for r in fc["byDay"]]
    except Exception:
        pass
    mv = json.loads(Path("signals/movers.json").read_text())
    lists["rise list (phone suggestions)"] = [r["symbol"] for r in mv["picks"]][:20]
    cr = json.loads(Path("state/crash.json").read_text())
    if cr.get("asOf", "") <= str(last.date()):
        lists["may fall fast"], lists["riskiest third"] = cr.get("next", []), cr.get("third", [])
    log = pd.read_csv("state/morning_record.csv")
    for name, g in log[log.day == str(today)].groupby("list"):
        lists[f"8:15 expected to fall: {name}"] = list(g.symbol)
    for k, v in named.items():
        lists[f"new big-move model: {k}"] = v
    review = []
    for name, symbols in lists.items():
        y = x[x.index.isin([re.sub(r"[^A-Za-z0-9]", "_", s) for s in symbols])]
        if y.empty:
            continue
        row = {"list": name, "n": len(y), "openedUp": round(100 * (y.gap_t > 0).mean()), "upNow": round(100 * (y.chg > 0).mean()), "avg": round(y.chg.mean(), 2), "sinceOpen": round(y.since_open.mean(), 2),
               "big": int(((y.chg >= 10) | y.uc_t).sum()), "bigDown": int(((y.chg <= -10) | y.lc_t).sum())}
        review.append(row)
        print(f"  {name:44s} {row['n']:4d}: opened higher {row['openedUp']:3d}%, up now {row['upNow']:3d}%, average {row['avg']:+.2f}% (since open {row['sinceOpen']:+.2f}%), 10%+ up {row['big']}, down {row['bigDown']}")
        if len(y) <= 25:
            worst = y.sort_values("chg", ascending=not name.startswith(("may", "8:15", "risk", "new big-move model: down"))).head(5)
            print("      furthest from the call: " + ", ".join(f"{s} {a.chg:+.1f}% (open {a.gap_t:+.1f}%)" for s, a in worst.iterrows()))
    Path("state/session_review.json").write_text(json.dumps({"day": str(today), "at": f"{now:%H:%M}", "market": round(float(x.chg.median()), 2), "lists": review, "why": why}, indent=1))


if __name__ == "__main__":
    main()
