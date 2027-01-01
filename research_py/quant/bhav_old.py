"""NSE's daily price files for 2008 to 2018: years no rule in this project was ever tuned on.

    PYTHONPATH=research_py python -m quant.bhav_old          download (resumable) into data_history/bhav_old, for this computer's own use
"""
from __future__ import annotations

import datetime as dt
import io
import time
import urllib.error
import urllib.request
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

OUT = Path("data_history/bhav_old")
URL = "https://nsearchives.nseindia.com/content/historical/EQUITIES/{0:%Y}/{1}/cm{0:%d}{1}{0:%Y}bhav.csv.zip"


def one(d: dt.date) -> str:
    """ok, have, none (the exchange says there is no such file: a holiday) or failed (try again later)."""
    f, none = OUT / f"cm{d:%Y%m%d}.csv", OUT / f"none{d:%Y%m%d}"
    if f.exists() or none.exists():
        return "have"
    req = urllib.request.Request(URL.format(d, f"{d:%b}".upper()), headers={"User-Agent": "Mozilla/5.0"})
    for attempt in range(3):
        try:
            with zipfile.ZipFile(io.BytesIO(urllib.request.urlopen(req, timeout=30).read())) as z:
                f.write_bytes(z.read(z.namelist()[0]))
            return "ok"
        except urllib.error.HTTPError as e:
            if e.code == 404:
                none.write_text("")
                return "none"
        except Exception:
            pass
        time.sleep(2 + 3 * attempt)
    return "failed"


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    day, end = dt.date(2008, 1, 1), dt.date(2018, 12, 31)
    days = [day + dt.timedelta(n) for n in range((end - day).days + 1)]
    days = [d for d in days if d.weekday() < 5]
    with ThreadPoolExecutor(6) as ex:
        got = list(ex.map(one, days))
    print({k: got.count(k) for k in set(got)}, flush=True)
    if got.count("failed"):
        raise SystemExit(1)


if __name__ == "__main__":
    main()
