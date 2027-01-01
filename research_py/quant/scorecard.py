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
EXPECTED = {"opening": {"openedUp": 71, "closedUp": 47}}


def clean(s: str) -> str:
    return re.sub(r"[^A-Za-z0-9]", "_", str(s))


def read(path: str) -> dict | None:
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def todays_lists() -> list[dict]:
    out = []
    forecast, movers, crash = read("signals/forecast_today.json"), read("signals/movers.json"), read("state/crash.json")
    if forecast:
        out += [{"list": name, "asOf": forecast["asOf"], "symbols": [r["symbol"] for r in forecast.get(key, [])]}
                for name, key in (("opening", "byGap"), ("day", "byDay"))]
    if movers and movers.get("method") == "rise-minus-fall":
        out.append({"list": "rise", "asOf": movers["asOf"], "symbols": [p["symbol"] for p in movers["picks"]][:20]})
    if crash:
        out += [{"list": name, "asOf": crash["asOf"], "symbols": crash.get(key, [])} for name, key in (("may fall fast", "next"), ("riskiest third", "third"))]
    moves = read("signals/bigmoves.json")
    if moves:
        out += [{"list": name, "asOf": moves["asOf"], "symbols": [r["symbol"] for r in moves[key]]} for name, key in (("big rise", "up"), ("big fall", "down"))]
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
        out.append({"list": name, "days": len(mine), **{k: mean(lambda r: r[k]) for k in ("openedUp", "closedUp", "up4", "down4", "avgDay")},
                    "marketDay": mean(lambda r: r["market"]["avgDay"]), "expected": EXPECTED.get(name)})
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
    rows = score(kept, files)
    OUT.parent.mkdir(exist_ok=True)
    OUT.write_text(json.dumps({"rows": rows, "summary": summarise(rows)}, allow_nan=False), encoding="utf-8")
    print(f"scorecard: {len(kept)} lists kept, {len(rows)} scored")
    newest = max((r["on"] for r in rows), default=None)
    for r in (r for r in rows if r["on"] == newest):
        print(f"  {r['list']:15s} on {r['on']}: {r['n']:3d} shares, opened higher {r['openedUp']:.0f}%, closed up {r['closedUp']:.0f}%, average {r['avgDay']:+.2f}% (market {r['market']['avgDay']:+.2f}%)")


if __name__ == "__main__":
    main()
