"""The figures inside quarterly results, as filed with NSE, each with the time the exchange published it.

    PYTHONPATH=research_py python -m quant.results            collect what is new (the first time: everything since 2019)

One row per share and quarter: the first filing of it, consolidated where there is one. Kept in
data_history/results.csv.gz for this computer's own use.
"""
from __future__ import annotations

import datetime as dt
import json
import re
import threading
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import pandas as pd

FILE = Path("data_history/results.csv.gz")
CACHE = Path("data_history/results_raw.jsonl")  # every filing already read, so that a stopped run carries on
HEADERS = {"User-Agent": "Mozilla/5.0", "Accept": "*/*", "Referer": "https://www.nseindia.in/"}
API = "https://www.nseindia.in/api/"
FIELDS = {
    "rev": ("RevenueFromOperations", "InterestEarned"),
    "income": ("Income",),
    "other": ("OtherIncome",),
    "interest": ("FinanceCosts",),
    "dep": ("DepreciationDepletionAndAmortisationExpense",),
    "exceptional": ("ExceptionalItemsBeforeTax", "ExceptionalItems"),
    "pbt": ("ProfitBeforeTax", "ProfitLossFromOrdinaryActivitiesBeforeTax"),
    "pat": ("ProfitLossForPeriod", "ProfitLossForThePeriod"),
    "eps": ("BasicEarningsLossPerShareFromContinuingOperations", "BasicEarningsPerShareAfterExtraordinaryItems"),
}
TAG = re.compile(r"<(?:[\w-]+:)?(\w+)\b[^>]*?contextRef=\"OneD\"[^>]*>\s*(-?[\d.]+(?:E-?\d+)?)\s*<")


def get(url: str) -> bytes:
    for attempt in range(4):
        try:
            return urllib.request.urlopen(urllib.request.Request(url, headers=HEADERS), timeout=60).read()
        except Exception as e:
            if getattr(e, "code", 0) == 404:
                return b""
            time.sleep(3 * (attempt + 1))
    raise RuntimeError(f"could not read {url}")


def integrated(start: dt.date, end: dt.date) -> list[dict]:
    """The exchange returns only so many at once: a busy span is asked for again in halves."""
    got = json.loads(get(f"{API}integrated-filing-results?index=equities&size=20000&from_date={start:%d-%m-%Y}&to_date={end:%d-%m-%Y}") or b"{}")
    rows = got.get("data", [])
    if got.get("totalCount", 0) <= len(rows):
        return rows
    if start < end:
        middle = start + (end - start) // 2
        return integrated(start, middle) + integrated(middle + dt.timedelta(days=1), end)
    for page in range(2, 2 + got["totalCount"] // max(1, len(rows))):  # one very busy day: page through it
        rows += json.loads(get(f"{API}integrated-filing-results?index=equities&size=20000&page={page}&from_date={start:%d-%m-%Y}&to_date={end:%d-%m-%Y}") or b"{}").get("data", [])
    if len(rows) < got["totalCount"]:
        raise RuntimeError(f"only part of the filings of {start} was returned")
    return rows


def listing(since: dt.date) -> pd.DataFrame:
    rows, start = [], since
    while start <= dt.date.today():
        end = min(start + dt.timedelta(days=14), dt.date.today())
        span = f"from_date={start:%d-%m-%Y}&to_date={end:%d-%m-%Y}"
        for a in json.loads(get(API + "corporates-financial-results?index=equities&period=Quarterly&" + span) or b"[]"):
            rows.append((a.get("symbol"), a.get("toDate"), a.get("consolidated") == "Consolidated", a.get("broadCastDate") or a.get("filingDate"), a.get("xbrl")))
        if end >= dt.date(2025, 1, 1):  # from 2025 results arrive inside the "integrated filing"
            for a in integrated(start, end):
                if "Financials" in (a.get("type") or ""):
                    rows.append((a.get("symbol"), a.get("qe_Date"), a.get("consolidated") == "Consolidated", a.get("broadcast_Date") or a.get("creation_Date"), a.get("xbrl")))
        start = end + dt.timedelta(days=1)
        time.sleep(0.2)
    x = pd.DataFrame(rows, columns=["symbol", "qe", "consolidated", "at", "url"])
    x["qe"] = pd.to_datetime(x.qe, format="mixed", dayfirst=True, errors="coerce")
    x["at"] = pd.to_datetime(x["at"], format="mixed", dayfirst=True, errors="coerce")
    return x[x.url.astype(str).str.endswith(".xml")].dropna()


def figures(xml: str) -> dict:
    found: dict[str, float] = {}
    for tag, value in TAG.findall(xml):
        found.setdefault(tag, float(value))
    return {name: next((found[t] for t in tags if t in found), None) for name, tags in FIELDS.items()}


NUMBERS = ["sales_g", "profit_g", "margin", "margin_ch", "profit_acc", "sales_acc", "one_off", "interest_part", "loss", "turned"]


def growth() -> pd.DataFrame:
    """Each filing against the same quarter a year before, on the same basis (consolidated or not)."""
    x = pd.read_csv(FILE, parse_dates=["qe", "at"])
    x = x[x.rev.notna() & x.pat.notna() & (x.rev > 0) & x.symbol.notna()].copy()
    x["s"] = x.symbol.str.replace(r"[^A-Za-z0-9]", "_", regex=True)
    x["q"] = x.qe.dt.year * 4 + (x.qe.dt.month - 1) // 3
    x = x.sort_values("at").drop_duplicates(["s", "q"])
    ago = x[["s", "q", "consolidated", "rev", "pat", "pbt"]].assign(q=x.q + 4)
    x = x.merge(ago, on=["s", "q", "consolidated"], suffixes=("", "_was"), how="left")
    x["sales_g"] = (x.rev / x.rev_was - 1).clip(-1, 3) * 100
    # the change in profit measured against last year's sales, so that a tiny or negative old profit does not explode it
    x["profit_g"] = ((x.pat - x.pat_was) / x.rev_was).clip(-1, 1) * 100
    x["margin"] = (x.pbt / x.rev).clip(-2, 1) * 100
    x["margin_ch"] = (x.margin - (x.pbt_was / x.rev_was).clip(-2, 1) * 100).clip(-100, 100)
    x["one_off"] = (x.exceptional.fillna(0) / x.rev).clip(-1, 1) * 100
    x["interest_part"] = (x.interest.fillna(0) / x.rev).clip(0, 1) * 100
    x["loss"] = (x.pat < 0).astype(float)
    x["turned"] = np.sign(x.pat) - np.sign(x.pat_was)
    before = x[["s", "q", "profit_g", "sales_g"]].assign(q=x.q + 1).rename(columns={"profit_g": "p0", "sales_g": "s0"})
    x = x.merge(before, on=["s", "q"], how="left")
    x["profit_acc"], x["sales_acc"] = x.profit_g - x.p0, x.sales_g - x.s0
    return x.loc[x.sales_g.notna(), ["s", "at", "qe", *NUMBERS]]


def main() -> None:
    old = pd.read_csv(FILE, parse_dates=["qe", "at"]) if FILE.exists() else None
    since = dt.date(2019, 1, 1) if old is None else old["at"].max().date() - dt.timedelta(days=5)
    x = listing(since)
    print(f"{len(x):,} filings listed since {since}", flush=True)
    # the first filing of each share's quarter, consolidated where there is one
    x = x.sort_values(["symbol", "qe", "consolidated", "at"], ascending=[True, True, False, True]).drop_duplicates(["symbol", "qe"])
    traded = Path("data_history/factors_table.pkl")
    if traded.exists():  # only shares that have ever traded Rs 5 crore a day
        keep = set(pd.read_pickle(traded).s.unique())
        x = x[x.symbol.str.replace(r"[^A-Za-z0-9]", "_", regex=True).isin(keep)]
    done: dict[str, dict] = {}
    if CACHE.exists():
        for line in CACHE.read_text().splitlines():
            r = json.loads(line)
            done[r["url"]] = r
    todo = [u for u in x.url if u not in done]
    print(f"{len(x):,} share-quarters wanted, {len(todo):,} still to read", flush=True)
    lock, failed = threading.Lock(), []
    with CACHE.open("a") as cache:
        def read(url):
            try:
                row = {"url": url, **figures(get(url).decode("utf-8", "replace"))}
            except Exception:
                failed.append(url)
                return
            with lock:
                cache.write(json.dumps(row) + "\n")
                done[url] = row
                if len(done) % 2000 == 0:
                    cache.flush()
                    print(f"  {len(done):,} read", flush=True)

        with ThreadPoolExecutor(6) as pool:
            list(pool.map(read, todo))
    new = pd.DataFrame([{**{k: v for k, v in r._asdict().items() if k != "Index"}, **{k: done[r.url].get(k) for k in FIELDS}} for r in x.itertuples() if r.url in done])
    if old is not None:
        new = pd.concat([old, new]).sort_values("at").drop_duplicates(["symbol", "qe"])
    new.to_csv(FILE, index=False)
    print(f"{len(new):,} rows kept, {new.symbol.nunique():,} shares, {len(failed)} filings could not be read", flush=True)
    if failed and len(failed) > len(todo) * 0.05:
        raise SystemExit("too many filings could not be read; run again")


if __name__ == "__main__":
    main()
