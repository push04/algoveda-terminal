"""Is the whole market weak? For the evening run, from the exchange's own daily files.

    PYTHONPATH=research_py python -m quant.brake        signals/brake.json and one line a day in state/brake_record.csv

The market is the plain average of the 400 most traded shares. The brake goes on when it closes 2% under its own 100-day average
and comes off when it closes 2% over it. Tested in bench.py on 2009-2018 and 2020-2026 (docs/notes/2027-01-01.md): leaving shares
while it is on cut the worst fall by about a third to a half in both, for about the same or a little less gain. It is
insurance, not a forecast: the market fell in only 11 of its 25 spells, but the big falls were among them. It costs money when the
market turns quickly, as in 2022.
"""
from __future__ import annotations

import json
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import pandas as pd

from . import swing
from .bench import Market, brakes, middle, read, tables
from .scorecard import exchange_files

DAYS = 480  # a year so that a share has an age, 100 days for the average, and some for the brake to settle
OUT, RECORD = Path("signals/brake.json"), Path("state/brake_record.csv")


def state(m: Market) -> dict:
    s = pd.Series(middle(m), index=m.t)
    on = brakes(m)["daily trend 100"] == 0
    i = len(on) - 1
    while i > 0 and on[i - 1] == on[-1]:
        i -= 1
    return {"asOf": str(m.t[-1].date()), "brake": bool(on[-1]), "since": str(m.t[i].date()),
            "over100": round((s.iloc[-1] / s.rolling(100).mean().iloc[-1] - 1) * 100, 1), "month": round((s.iloc[-1] / s.iloc[-21] - 1) * 100, 1)}


def main() -> None:
    files = list(exchange_files().values())[-DAYS:]
    if len(files) < DAYS:
        raise SystemExit(f"brake: only {len(files)} daily files, {DAYS} are needed")
    with ProcessPoolExecutor(3) as ex:
        m = Market(tables(pd.concat(list(ex.map(read, files, chunksize=40)), ignore_index=True)))
    got = state(m)
    try:
        print(f"expected swings written for {swing.write(m)} shares")
    except Exception as e:  # noqa: BLE001 - the brake matters more, and is still written
        print(f"expected swings not written: {e}")
    OUT.write_text(json.dumps(got, indent=1))
    old = pd.read_csv(RECORD) if RECORD.exists() else pd.DataFrame()
    new = pd.concat([old[old.asOf != got["asOf"]] if len(old) else old, pd.DataFrame([got])])
    new.to_csv(RECORD, index=False)
    say = "ON, the market is weak: a 5% fall within a month came about 4 times in 10, against 3 in 10 otherwise" if got["brake"] else "off"
    print(f"market brake after {got['asOf']}: {say} (since {got['since']}; {got['over100']:+.1f}% against its 100-day average, {got['month']:+.1f}% in a month)")


if __name__ == "__main__":
    main()
