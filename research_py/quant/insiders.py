"""Company insiders' own trades as NSE published them (SEBI insider-trading rule 7), each with the time it became public.

    PYTHONPATH=research_py python -m quant.insiders        collect what is missing into data_history/insider.csv.gz

The exchange's old list stops filling in May 2026, when the filings became separate files.
"""
from __future__ import annotations

import http.cookiejar
import json
import time
import urllib.request
from pathlib import Path

import numpy as np
import pandas as pd

FILE = Path("data_history/insider.csv.gz")
NEWER = Path("data_history/tigzig/vigil.insider_trading.csv.gz")
PAGE = "https://www.nseindia.com/companies-listing/corporate-filings-insider-trading"
API = "https://www.nseindia.com/api/corporates-pit?index=equities&from_date={:%d-%m-%Y}&to_date={:%d-%m-%Y}"
AGENT = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
         "Accept": "application/json,text/html,*/*", "Accept-Language": "en-US,en;q=0.9"}
KEEP = {"symbol": "symbol", "date": "at", "acqfromDt": "from", "acqtoDt": "to", "personCategory": "who", "acqName": "name", "acqMode": "mode",
        "tdpTransactionType": "side", "secType": "type", "secAcq": "qty", "secVal": "value", "befAcqSharesPer": "before", "afterAcqSharesPer": "after", "did": "id"}


def opener():
    o = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
    o.open(urllib.request.Request(PAGE, headers=AGENT), timeout=20).read()
    return o


def month(start: pd.Timestamp) -> pd.DataFrame:
    end = start + pd.offsets.MonthEnd(0)
    for attempt in range(4):
        try:
            got = json.loads(opener().open(urllib.request.Request(API.format(start, end), headers={**AGENT, "Referer": PAGE}), timeout=60).read())
            return pd.DataFrame(got["data"], columns=list(KEEP)).rename(columns=KEEP)
        except Exception:
            time.sleep(3 * (attempt + 1))
    raise RuntimeError(f"{start:%b %Y} could not be fetched")


def both() -> pd.DataFrame:
    """The exchange's list, and from its last month on the filings read one by one by TigZig (the same times and sums where the two overlap)."""
    d = pd.read_csv(FILE, low_memory=False, dtype={"id": str})
    d["at"] = pd.to_datetime(d["at"], format="%d-%b-%Y %H:%M")
    if NEWER.exists():
        n = pd.read_csv(NEWER, low_memory=False, dtype={"did": str}).rename(columns={"did": "id", "person_category": "who", "acq_mode": "mode", "sec_type": "type", "sec_value": "value", "acq_name": "name"})
        n["at"] = pd.to_datetime(n.broadcast_datetime, format="%Y-%m-%d %H:%M:%S")
        n = n[(n["at"] >= "2026-04-01") & ~n.id.isin(set(d.id))]
        d = pd.concat([d, n[["symbol", "at", "who", "name", "mode", "type", "value", "id"]]], ignore_index=True)
    d["value"] = pd.to_numeric(d.value, errors="coerce")
    return d.drop_duplicates(["symbol", "at", "name", "mode", "value"])


def tables(m) -> dict:
    """For a bench.Market: rupees promoters bought in the market over the last 60 sessions, what they sold, and whether a lender sold
    pledged shares in the last 250, as known each evening at 19:00."""
    d = both()
    d = d[d.type.astype(str).str.contains("Equity") & d.value.between(1e5, 5e9)]
    evening = (d["at"] + pd.Timedelta(hours=5)).dt.normalize()
    d["i"], d["s"] = np.searchsorted(m.t, evening), d.symbol.astype(str).str.replace(r"[^A-Za-z0-9]", "_", regex=True)
    col = {s: k for k, s in enumerate(m.s)}
    d = d[(d.i < len(m.t)) & (evening >= m.t[0]) & d.s.isin(col)]
    promoter = d.who.astype(str).str.contains("Promoter")
    def rolled(x, n):
        a = np.zeros(m.f.shape)
        np.add.at(a, (x.i.to_numpy(int), x.s.map(col).to_numpy(int)), x.value.to_numpy(float))
        c = np.vstack([np.zeros((1, a.shape[1])), np.cumsum(a, 0)])
        return c[1:] - c[np.maximum(0, np.arange(1, len(a) + 1) - n)]
    return {"bought": rolled(d[promoter & (d["mode"] == "Market Purchase")], 60), "sold": rolled(d[promoter & (d["mode"] == "Market Sale")], 60),
            "invoked": rolled(d[d["mode"].astype(str).str.contains("Invocation")], 250) > 0}


def main() -> None:
    have = pd.read_csv(FILE, dtype=str) if FILE.exists() else pd.DataFrame(columns=["month"])
    now = pd.Timestamp.now().normalize().replace(day=1)
    parts, failed = [have], []
    for start in pd.date_range("2016-01-01", now, freq="MS"):
        if f"{start:%Y-%m}" in set(have["month"]) and start < now - pd.DateOffset(months=1):
            continue
        try:
            parts.append(month(start).assign(month=f"{start:%Y-%m}"))
        except RuntimeError as e:
            failed.append(str(e))
        time.sleep(0.3)
    d = pd.concat(parts, ignore_index=True).drop_duplicates("id", keep="last")
    d.to_csv(FILE, index=False)
    print(len(d), "trades;", "; ".join(failed) or "nothing missing")
    if failed:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
