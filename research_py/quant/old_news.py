"""Years of headlines with their exact times, from the archive sitemaps that publishers offer to search engines.

    PYTHONPATH=research_py python -m quant.old_news [first year]     data_history/headlines/old/<paper>-<year>-<month>.csv.gz

A sitemap gives each story's address and the time it was last changed. The headline is read from the address. Months already
here are not fetched again, except the newest, so a daily run is small. A story changed long after it was written carries the
later time: its number, which only ever rises, gives it away, and it is left out.
"""
from __future__ import annotations

import gzip
import re
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import pandas as pd

DIR = Path("data_history/headlines/old")
MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
PAPERS = {
    "et": lambda y, m: f"https://economictimes.indiatimes.com/etstatic/sitemaps/et/news/{y}-{MONTHS[m - 1]}-1.xml",
    "mc": lambda y, m: f"https://www.moneycontrol.com/news/sitemap/sitemap-post-{y}-{m:02d}.xml",
}
BUSINESS = re.compile(r"market|business|industry|econom|compan|earning|stock|ipo|finance|wealth|commodit|forex|policy|tech|prime|mutual", re.I)
LATE = 12  # hours


def parse(text: str) -> pd.DataFrame:
    rows = []
    for url, at in re.findall(r"<loc>\s*([^<\s]+)\s*</loc>\s*<lastmod>\s*([^<\s]+)", text):
        path = url.split("/", 3)[-1]
        number = re.search(r"articleshow/(\d+)", path) or re.search(r"-(\d+)\.html", path)
        parts = re.sub(r"/articleshow/\d+.*$", "", path).split("/")
        slug = re.sub(r"-\d+\.html$", "", parts[-1])
        if number and slug.count("-") >= 2:
            rows.append((at, int(number.group(1)), "/".join(parts[:-1]), slug.replace("-", " ")))
    d = pd.DataFrame(rows, columns=["at", "id", "section", "title"])
    d["at"] = pd.to_datetime(d["at"], errors="coerce", utc=True)
    return d.dropna(subset=["at"]).drop_duplicates("id")


def as_written(d: pd.DataFrame) -> pd.DataFrame:
    """Without the stories changed long after they were written: their time is far later than that of their neighbours by number."""
    d = d.sort_values("id").reset_index(drop=True)
    hours = ((d["at"] - d["at"].min()) / pd.Timedelta(hours=1)).to_numpy()
    usual = pd.Series(hours).rolling(101, center=True, min_periods=20).median().to_numpy()
    return d[~(np.abs(hours - usual) > LATE)]


def fetch(job: tuple[str, int, int]) -> str:
    paper, y, m = job
    out = DIR / f"{paper}-{y}-{m:02d}.csv.gz"
    for attempt in range(3):
        try:
            time.sleep(0.5)
            req = urllib.request.Request(PAPERS[paper](y, m), headers={"User-Agent": "Mozilla/5.0 (compatible; Algoveda)", "Accept-Encoding": "gzip"})
            raw = urllib.request.urlopen(req, timeout=60).read()
            d = parse((gzip.decompress(raw) if raw[:2] == b"\x1f\x8b" else raw).decode("utf-8", "replace"))
            if len(d) < 50:
                raise ValueError(f"only {len(d)} stories")
            keep = as_written(d)
            keep = keep[keep.section.str.contains(BUSINESS)]
            tmp = out.with_suffix(".tmp")
            keep.sort_values("at").to_csv(tmp, index=False, compression="gzip")
            tmp.replace(out)
            return f"{out.stem[:-4]}: {len(keep):,} of {len(d):,} kept"
        except Exception as e:  # noqa: BLE001 - said, and the other months go on
            why = f"{paper} {y}-{m:02d} FAILED: {str(e)[:80]}"
            time.sleep(3)
    return why


def main(first: int = 2019) -> int:
    DIR.mkdir(parents=True, exist_ok=True)
    now = pd.Timestamp.now(tz="Asia/Kolkata")
    last = (now - pd.DateOffset(months=1))
    jobs = []
    for paper in PAPERS:
        for y in range(first, now.year + 1):
            for m in range(1, 13):
                new = (y, m) in ((now.year, now.month), (last.year, last.month))
                if (y, m) <= (now.year, now.month) and (new or not (DIR / f"{paper}-{y}-{m:02d}.csv.gz").exists()):
                    jobs.append((paper, y, m))
    with ThreadPoolExecutor(4) as ex:
        said = list(ex.map(fetch, jobs))
    bad = [s for s in said if "FAILED" in s]
    print("\n".join(bad))
    print(f"old headlines: {len(said) - len(bad)} months fetched, {len(bad)} failed, {len(list(DIR.glob('*.csv.gz')))} here")
    return 1 if len(bad) > len(said) / 2 else 0


if __name__ == "__main__":
    sys.exit(main(int(sys.argv[1]) if len(sys.argv) > 1 else 2019))
