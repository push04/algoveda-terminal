"""What each list said, and what then happened.

python -m quant.scorecard     keeps today's lists, then scores every list whose next trading day is out

A list is kept once, under the date of the data it was made from, so it cannot be rewritten after the result is known.
Scored against the exchange's own daily file, next to what every share trading 2 crore a day or more did.
"""
from __future__ import annotations

import json
import re
from datetime import datetime
from pathlib import Path

import pandas as pd

STORE = Path("state/scorecard.json")
OUT = Path("signals/scorecard.json")
# what past tests (2022-2026, each year scored by a model that saw only earlier years) say to expect
EXPECTED = {"opening": {"openedUp": 74, "closedUp": 47}, "sure: opens higher": {"openedUp": 77}, "sure: closes higher": {"closedUp": 55}, "sure: closes lower": {"closedUp": 38}}
COST = 0.31  # buying and selling the same day, per cent
MONTH_COST = 0.40  # buying, then selling a month later
BUY = ("rise", "big rise", "opening", "day")  # lists read as "these will rise"; the others say what to leave alone
MONTH = 21


def clean(s: str) -> str:
    return re.sub(r"[^A-Za-z0-9]", "_", str(s))


def read(path: str) -> dict | None:
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def in_time(as_of: str, written: pd.Timestamp) -> bool:
    """Was a list made from `as_of`'s prices written before the next session opened? Weekends are skipped; a holiday is
    not known here, so a list written during one is refused, which costs a day's record and never adds a false one."""
    opens = pd.Timestamp(as_of) + pd.offsets.BDay(1) + pd.Timedelta(hours=9, minutes=15)
    return written <= opens.tz_localize("Asia/Kolkata")


def on_time(path: str) -> dict | None:
    """A list file, unless it was written (or written again) after the session it speaks of had opened."""
    got = read(path)
    if not got or not got.get("asOf"):
        return None
    written = pd.Timestamp(Path(path).stat().st_mtime, unit="s", tz="UTC").tz_convert("Asia/Kolkata")
    if in_time(got["asOf"], written):
        return got
    print(f"  {path} was written {written:%d %b %H:%M}, after the next session opened: not kept as a forecast")
    return None


def todays_lists() -> list[dict]:
    out = []
    forecast, movers, crash = on_time("signals/forecast_today.json"), on_time("signals/movers.json"), on_time("state/crash.json")
    if forecast:
        out += [{"list": name, "asOf": forecast["asOf"], "symbols": [r["symbol"] for r in forecast.get(key, [])]}
                for name, key in (("opening", "byGap"), ("day", "byDay"))]
    if movers and movers.get("method") == "rise-minus-fall":
        out.append({"list": "rise", "asOf": movers["asOf"], "symbols": [p["symbol"] for p in movers["picks"]][:20]})
    if crash:
        out += [{"list": name, "asOf": crash["asOf"], "symbols": crash.get(key, [])} for name, key in (("may fall fast", "next"), ("riskiest third", "third"))]
    moves = on_time("signals/bigmoves.json")
    if moves:
        out += [{"list": name, "asOf": moves["asOf"], "symbols": [r["symbol"] for r in moves[key]]} for name, key in (("big rise", "up"), ("big fall", "down"))]
    calls = on_time("signals/direction_calls.json")
    if calls:
        out += [{"list": name, "asOf": calls["asOf"], "symbols": [r["symbol"] for r in calls[key]]} for name, key in (("sure: opens higher", "open_up"), ("sure: closes higher", "close_up"), ("sure: closes lower", "close_down"))]
    factors = on_time("signals/factors.json")
    if factors:
        out += [{"list": name, "asOf": factors["asOf"], "symbols": factors["picks"][key], "hold": MONTH}
                for name, key in (("month: momentum", "momentum"), ("month: strong results", "strong results")) if factors["picks"].get(key)]
    return [x for x in out if x["symbols"]]


def exchange_files() -> dict[str, Path]:
    found = {}
    for f in Path("bhav").glob("cm*bhav.csv"):
        try:
            found[datetime.strptime(f.name[2:-8], "%d%b%Y").strftime("%Y-%m-%d")] = f
        except ValueError:
            continue
    return dict(sorted(found.items()))


def day_of(path: Path) -> pd.DataFrame:
    d = pd.read_csv(path)
    new = "TckrSymb" in d.columns
    names = ({"TckrSymb": "s", "SctySrs": "series", "OpnPric": "o", "ClsPric": "c", "PrvsClsgPric": "prev", "TtlTrfVal": "value"} if new
             else {"SYMBOL": "s", "SERIES": "series", "OPEN": "o", "CLOSE": "c", "PREVCLOSE": "prev", "TOTTRDVAL": "value"})
    d = d[list(names)].rename(columns=names)
    d = d[d["series"].isin(["EQ", "BE", "BZ"])].copy()
    d["s"] = d["s"].map(clean)
    d["gap"], d["day"], d["intra"] = (d["o"] / d["prev"] - 1) * 100, (d["c"] / d["prev"] - 1) * 100, (d["c"] / d["o"] - 1) * 100
    # a price that opens this far from the last close is a split or bonus the previous close was not adjusted for;
    # a move this large made during the day is real and counts
    return d[d["gap"].abs() < 25].drop_duplicates("s").set_index("s")


def measure(d: pd.DataFrame) -> dict:
    pct = lambda hit: round(float(100 * hit.mean()), 1)
    return {"n": int(len(d)), "openedUp": pct(d["gap"] > 0), "closedUp": pct(d["day"] > 0), "up4": pct(d["day"] >= 4), "down4": pct(d["day"] <= -4),
            "avgDay": round(float(d["day"].mean()), 2), "openToClose": round(float(d["intra"].mean()), 2)}


def score(kept: list[dict], files: dict[str, Path]) -> list[dict]:
    rows, loaded = [], {}
    for x in kept:
        if x.get("late"):  # written after the session it speaks of had opened: kept to look at, never scored
            continue
        on = next((t for t in files if t > x["asOf"]), None)
        if not on:
            continue
        if on not in loaded:
            loaded[on] = day_of(files[on])
        d = loaded[on]
        mine = d[d.index.isin([clean(s) for s in x["symbols"]])]
        if len(mine):
            rows.append({"list": x["list"], "asOf": x["asOf"], "on": on, **measure(mine), "market": measure(d[d["value"] >= 2e7])})
    return rows


def summarise(rows: list[dict], last: int = 20) -> list[dict]:
    out = []
    for name in dict.fromkeys(r["list"] for r in rows):
        mine = sorted((r for r in rows if r["list"] == name), key=lambda r: r["on"])[-last:]
        mean = lambda pick: round(sum(pick(r) for r in mine) / len(mine), 2)
        bought = {"net": round(mean(lambda r: r["openToClose"]) - COST, 2), "edge": round(mean(lambda r: r["openToClose"] - r["market"]["openToClose"]) - COST, 2)} if name.replace(" (old)", "") in BUY else {}
        out.append({"list": name, "days": len(mine), **bought, **{k: mean(lambda r: r[k]) for k in ("openedUp", "closedUp", "up4", "down4", "avgDay")},
                    "marketDay": mean(lambda r: r["market"]["avgDay"]), "expected": EXPECTED.get(name)})
    return out


def monthly(kept: list[dict], files: dict[str, Path]) -> list[dict]:
    """Lists meant to be held a month: bought at the next open, sold 21 sessions on (or, so far, at the newest close).
    The first list of each month of each kind counts. Splits are no price move: each day is measured from its own previous close."""
    days, loaded, out, seen = list(files), {}, [], set()
    for x in sorted((x for x in kept if x.get("hold") == MONTH), key=lambda x: x["asOf"]):
        if (x["list"], x["asOf"][:7]) in seen:
            continue
        seen.add((x["list"], x["asOf"][:7]))
        # `since`: a list written late is bought at the first open after it was written
        span = [t for t in days if t > x.get("since", x["asOf"])][:MONTH]
        if not span:
            continue
        for t in span:
            if t not in loaded:
                loaded[t] = day_of(files[t])
        growth = 1 + loaded[span[0]]["intra"] / 100
        for t in span[1:]:
            growth = growth * (1 + loaded[t]["day"].reindex(growth.index).fillna(0) / 100)
        held = (growth - 1) * 100
        mine = held[held.index.isin([clean(s) for s in x["symbols"]])]
        every = held[held.index.isin(loaded[span[0]].index[loaded[span[0]]["value"] >= 5e7])]
        if len(mine):
            out.append({"list": x["list"], "asOf": x["asOf"], "sessions": len(span), "done": len(span) == MONTH, "n": int(len(mine)),
                        "net": round(float(mine.mean()) - MONTH_COST, 2), "edge": round(float(mine.mean() - every.mean()) - MONTH_COST, 2)})
    return out


def main() -> None:
    kept = (read(str(STORE)) or {}).get("lists", [])
    seen = {(x["list"], x["asOf"]) for x in kept}
    files = exchange_files()
    newest_file = max(files, default="")
    # a list made (or remade) once the next day's prices are out is not a forecast and is not kept
    kept += [x for x in todays_lists() if (x["list"], x["asOf"]) not in seen and x["asOf"] >= newest_file]
    STORE.parent.mkdir(exist_ok=True)
    STORE.write_text(json.dumps({"lists": kept}), encoding="utf-8")
    rows = score([x for x in kept if x.get("hold") != MONTH], files)
    OUT.parent.mkdir(exist_ok=True)
    OUT.write_text(json.dumps({"rows": rows, "summary": summarise(rows), "monthly": monthly(kept, files)}, allow_nan=False), encoding="utf-8")
    print(f"scorecard: {len(kept)} lists kept, {len(rows)} scored")
    print("  scoreboard (bought at the open, sold at the close, after costs, against all busy shares):")
    for r in summarise(rows):
        if "edge" in r:
            print(f"    {r['list']:18s} {r['days']:3d} days: {r['net']:+.2f}% a day, {r['edge']:+.2f}% against all shares")
    newest = max((r["on"] for r in rows), default=None)
    for r in (r for r in rows if r["on"] == newest):
        print(f"  {r['list']:15s} on {r['on']}: {r['n']:3d} shares, opened higher {r['openedUp']:.0f}%, closed up {r['closedUp']:.0f}%, average {r['avgDay']:+.2f}% (market {r['market']['avgDay']:+.2f}%)")


if __name__ == "__main__":
    main()
