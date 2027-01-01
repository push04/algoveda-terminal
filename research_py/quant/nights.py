"""Tomorrow's opening and tomorrow's close: says "up" or "down" only when it is sure, and names the ten shares most likely to gain overnight.

    PYTHONPATH=research_py python -m quant.nights              evening: signals/direction_calls.json and the opening list in signals/forecast_today.json
    ... -m quant.nights live                                   about 15:15: the same list from prices of that minute, signals/night_list.json
    ... -m quant.nights replay                                 the live list on the last 60 days of 5-minute bars, with models that stop before them

Same inputs and settings as gpu/direction, which tested them on 2012-2026 (quant.direction). Trained again at each quarter's start on all earlier days,
so a call never comes from a model that saw its quarter. "Sure" is the limit that a tenth of the calls of earlier quarters passed.
"""
from __future__ import annotations

import json
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import pandas as pd

from .bench import Market, read, tables

POOL = 500
STATE, CALLS, LIVE, TODAY = Path("state/nights"), Path("signals/direction_calls.json"), Path("signals/night_list.json"), Path("signals/forecast_today.json")
RECORD, DATA = Path("state/night_record.jsonl"), Path("data_history/kaggle_direction")
WORLD = {"us": "SP500", "rupee": "USDINR", "oil": "CRUDE", "gold": "GOLD", "fear": "USVIX"}
GOALS = {"better": ("night", "place", None), "better3": ("night", "place", 750), "open": ("night", "up", None), "close": ("cc1", "up", None), "gap": ("night", "size", None)}


def own(m: Market, hi: np.ndarray, lo: np.ndarray) -> dict[str, np.ndarray]:
    """Every share's own readings on every evening."""
    n = len(m.t)
    a = np.where(np.arange(n)[:, None] <= m.gone, m.adj, np.nan)
    opens = np.where(m.traded, a * m.o, np.nan)
    before = np.vstack([np.full(a.shape[1], np.nan), a[:-1]])
    night, day = np.where(m.traded, opens / before - 1, np.nan), np.where(m.traded, a / opens - 1, np.nan)
    night, day = np.where(np.abs(night) < .25, night, np.nan), np.where(np.abs(day) < .25, day, np.nan)
    ret, value = np.where(m.traded, m.ret, np.nan), np.where(m.traded, m.value, np.nan)
    mean = lambda x, k: pd.DataFrame(x).rolling(k, min_periods=k // 2).mean().to_numpy()
    back = lambda k, skip=0: np.vstack([np.full((k, a.shape[1]), np.nan), pd.DataFrame(a).shift(skip).to_numpy()[k:] / a[:-k] - 1])
    wide = hi - lo
    return {"night": night, "day": day, "ret": ret, "close_pos": (1 - lo) / np.where(wide > 0, wide, np.nan), "range": wide, "range20": mean(wide, 20), "busy": value / mean(value, 20),
            "swing": pd.DataFrame(ret).rolling(60, min_periods=30).std().to_numpy(), "turn": np.log(m.turn),
            **{f"night{k}": mean(night, k) for k in (5, 20, 60, 250)}, **{f"day{k}": mean(day, k) for k in (5, 20, 60, 250)}, "nights_up": mean(np.where(np.isfinite(night), night > 0, np.nan), 60),
            **{f"rise{k}": back(k) for k in (5, 20, 60, 120)}, "rise250": back(250, 20), "under_high": a / pd.DataFrame(a).rolling(250, min_periods=200).max().to_numpy(), "over50": a / mean(a, 50), "over200": a / mean(a, 200)}


def moves(t: pd.DatetimeIndex, w: pd.DataFrame) -> pd.DataFrame:
    w = w.reindex(t, method="ffill")
    return pd.concat([w[c].pct_change().rename(f"{c}1") for c in w] + [w[c].pct_change(20).rename(f"{c}20") for c in w], axis=1).assign(fear=w.fear)


def inputs(x: np.ndarray, t: pd.Timestamp, ahead: int, world: np.ndarray) -> np.ndarray:
    """One evening's rows: each share's place among the day's shares, its first eight readings, the day as a whole, the calendar, the world."""
    day = np.r_[np.nanmedian(x, 0), np.nanmean(x[:, :3] > 0, 0), ahead, t.weekday(), t.day, t.month]
    out = np.c_[pd.DataFrame(x).rank(pct=True).to_numpy(), x[:, :8], np.broadcast_to(day, (len(x), len(day))), np.broadcast_to(world, (len(x), len(world)))]
    return np.clip(out, -6e4, 6e4).astype("float16").astype("float32")  # as the test had them


def world_all() -> pd.DataFrame:
    """The long world file, which ends the day it was fetched, carried on by the series the evening job updates."""
    from .quarter_events import world
    long, now = world(), world_now()
    return pd.concat([long, now[now.index > long.index[-1]]])


def refresh(before: pd.Timestamp) -> None:
    """The training table is a file. Once its last day is older than the quarter to be forecast, it is made again."""
    with np.load(DATA / "keep.npz") as k:
        if pd.Timestamp(k["t"].max()) >= before - pd.Timedelta(days=12):
            return
    for cmd in (["-m", "quant.bench", "build", "new"], ["research_py/gpu/export_direction.py"]):
        subprocess.run([sys.executable, "-W", "ignore", *cmd], check=True)


def world_now() -> pd.DataFrame:
    return pd.concat([pd.read_csv(f"data_global/{f}.csv", index_col="t", parse_dates=True).c.rename(k) for k, f in WORLD.items()], axis=1).sort_index().ffill()


def train(before: pd.Timestamp, folder: Path = STATE) -> dict:
    """One model for each goal, from days whose outcome was known before `before`. Kept until the next quarter."""
    import xgboost as xgb

    stamp, models = folder / f"{before:%Y%m%d}.json", {}
    if stamp.exists():
        for g in GOALS:
            models[g] = xgb.Booster(model_file=str(folder / f"{before:%Y%m%d}_{g}.ubj"))
        return models | {"sure": json.loads(stamp.read_text())}
    refresh(before)
    k, z = np.load(DATA / "keep.npz"), np.load(DATA / "upload/direction.npz")
    i, t, names = k["i"], k["t"], [str(x) for x in k["names"]]
    last = int(i[t < np.datetime64(before.date())].max())  # the evening before; its outcome came later
    folder.mkdir(parents=True, exist_ok=True)
    X, E = z["X"], z["E"]
    for g, (name, kind, window) in GOALS.items():
        y = k["Y"][:, names.index(name)]
        rows = np.flatnonzero((i + 1 <= last) & np.isfinite(y) & ((i >= last + 1 - window) if window else (i % 2 == 0)))
        v = pd.Series(y[rows])
        goal = (v > 0).astype("float32") if kind == "up" else v.groupby(i[rows]).rank(pct=True) if kind == "place" else v.clip(-.06, .06) * 100
        shape = dict(nthread=3, tree_method="hist", max_depth=5, learning_rate=.05, subsample=.5, colsample_bytree=.4, min_child_weight=300, reg_lambda=20, max_bin=64, seed=1, objective="binary:logistic" if kind == "up" else "reg:squarederror")
        models[g] = xgb.train(shape, xgb.QuantileDMatrix(np.c_[X[rows], E[rows]].astype("float32"), goal.to_numpy("float32"), max_bin=64), 150)
        models[g].save_model(str(folder / f"{before:%Y%m%d}_{g}.ubj"))
    # how far from even odds a call must be: what a tenth of the calls passed, averaged over the earlier quarters of the test
    said, q, sure = np.load(DATA / "said.npz"), pd.PeriodIndex(pd.to_datetime(t), freq="Q"), {}
    for g, name in (("open", "night_up_all_early"), ("close", "cc1_up_all_early")):
        far = pd.Series(np.abs(said[name].astype("float32") - .5))[(t < np.datetime64(before.date())) & np.isfinite(said[name])]
        sure[g] = float(far.groupby(q[far.index]).quantile(.9).mean())
    stamp.write_text(json.dumps(sure))
    return models | {"sure": sure}


def opinions(m: Market, hi: np.ndarray, lo: np.ndarray, models: dict, ahead: int, days: list[int], known: dict | None = None) -> pd.DataFrame:
    import xgboost as xgb

    known = known or own(m, hi, lo)
    w = moves(m.t, world_now()).shift(1).to_numpy("float32")  # without today's US session, which is not over
    out = []
    for i in days:
        u = m.universe(i, POOL)
        x = xgb.DMatrix(inputs(np.stack([v[i, u] for v in known.values()], 1), m.t[i], ahead, w[i]))
        d = pd.DataFrame({"i": i, "j": u, "s": m.s[u], **{g: models[g].predict(x) for g in GOALS}})
        d["score"] = d.better.rank(pct=True) + d.better3.rank(pct=True)
        d["cost"] = .22 + 200 * np.clip(.001 * np.sqrt(10 / np.maximum(.5, m.turn[i, u] / 1e7)), .0003, .003)
        d["locked"] = (hi[i, u] < 1.002) & (m.ret[i, u] > .018)  # ended at its high after a rise: no sellers
        out.append(d)
    return pd.concat(out, ignore_index=True)


def recent(count: int = 330) -> dict:
    files = sorted(Path("bhav").glob("cm*.csv"), key=lambda f: pd.to_datetime(f.stem[2:10], format="%Y%m%d") if f.stem[2:10].isdigit() else pd.to_datetime(f.stem[2:11], format="%d%b%Y"))
    return tables(pd.concat([read(f) for f in files[-count:]], ignore_index=True))


def quarter(t: pd.Timestamp) -> pd.Timestamp:
    """The start of the quarter in which the forecast day, the next weekday, falls."""
    return (t + pd.offsets.BDay(1)).to_period("Q").start_time


def sides(d: pd.DataFrame, sure: dict) -> dict:
    out = {}
    for g in ("open", "close"):
        far = d[(d[g] - .5).abs() >= sure[g]]
        for side, v in (("up", far[far[g] > .5].sort_values(g, ascending=False)), ("down", far[far[g] <= .5].sort_values(g))):
            out[f"{g}_{side}"] = [{"s": r.s, "chance": round(float(getattr(r, g) if side == "up" else 1 - getattr(r, g)) * 100, 1)} for r in v.itertuples()]
    return out


def keep(row: dict) -> None:
    old = [json.loads(x) for x in RECORD.read_text().splitlines()] if RECORD.exists() else []
    RECORD.write_text("".join(json.dumps(x) + "\n" for x in [*(x for x in old if x["asOf"] != row["asOf"]), row]))


def score(rows: list[dict], files: dict, day_of) -> list[dict]:
    """What each kept list made from the price it was listed at to the next official opening, after costs, beside every share traded 5 crore or more."""
    for x in rows:
        on = next((t for t in files if t > x["asOf"]), None)
        if "made" in x or not on or x["asOf"] not in files:
            continue
        a, b = day_of(files[x["asOf"]]), day_of(files[on])
        made = {p["s"]: float((1 + b.gap[p["s"]] / 100) * a.c[p["s"]] / p["price"] * 100 - 100 - p["cost"]) for p in x["picks"] if p["s"] in a.index and p["s"] in b.index}
        if made:
            x.update(made=round(float(np.mean(list(made.values()))), 3), up=sum(v > 0 for v in made.values()), n=len(made), market=round(float(b.gap[b.value >= 5e7].mean()), 3))
    return rows


def live(now: pd.Timestamp | None = None, fetch=None) -> dict | None:
    """The list from the prices of this minute. Only between 15:00 and 15:29 on a day that is trading, or it would be a list nobody could buy."""
    from .fill_check import bars5

    now = now or pd.Timestamp.now(tz="Asia/Kolkata").tz_localize(None)
    if not "15:00" <= f"{now:%H:%M}" <= "15:29":
        return print("The overnight list is made between 15:00 and 15:29, while it can still be bought.")
    z = recent()
    m = Market(z)
    u = m.universe(len(m.t) - 1, POOL)
    names = [str(s) for s in z["s"][u]]
    with ThreadPoolExecutor(16) as ex:
        got = list(ex.map(fetch or bars5, [{"M_M": "M&M", "J_KBANK": "J&KBANK"}.get(n, n) for n in names]))
    row = {k: np.full(len(u), np.nan) for k in ("f", "o", "value", "price", "hi", "lo")}
    newest = None
    for x, b in enumerate(got):
        b = None if b is None else b[b.index >= now.normalize()]
        if b is None or b.empty:
            continue
        newest = b.index[-1] if newest is None else max(newest, b.index[-1])
        c, f = float(b.c.iloc[-1]), float(b.c.iloc[-1]) / float(z["price"][-1, u[x]])
        if .75 < f < 1.25:  # a larger step is a split the last close is not adjusted for
            row["f"][x], row["o"][x], row["price"][x], row["value"][x], row["hi"][x], row["lo"][x] = f, b.o.iloc[0] / c, c, float((b.c * b.v).sum()), b.h.max() / c, b.l.min() / c
    priced = int(np.isfinite(row["f"]).sum())
    if priced < 300 or now - newest > pd.Timedelta(minutes=15):
        return print(f"No overnight list: {priced} shares have a price today" + (f", the newest from {newest:%H:%M}" if newest is not None else ""))
    z2 = {k: np.vstack([v[:, u], row[k] if k in row else np.zeros(len(u), bool)]).astype(v.dtype) for k, v in z.items() if k not in ("t", "s")}
    m = Market({**z2, "t": np.r_[z["t"], np.datetime64(now.date())], "s": z["s"][u]})
    models = train(quarter(pd.Timestamp(now.date())))
    d = opinions(m, z2["hi"], z2["lo"], models, max(1, (now.normalize() + pd.offsets.BDay(1) - now.normalize()).days), [len(m.t) - 1])
    top = d[~d.locked].sort_values("score", ascending=False).head(10)
    out = {"asOf": f"{now:%Y-%m-%d}", "at": f"{now:%H:%M}", "looked": len(d), "picks": [{"s": r.s, "price": round(float(m.price[-1, r.j]), 2), "expected": round(float(r.gap), 2), "cost": round(float(r.cost), 2), "chance": round(float(r.open) * 100)} for r in top.itertuples()]}
    LIVE.write_text(json.dumps(out, allow_nan=False))
    keep(out)
    print(f"overnight list at {out['at']}: " + ", ".join(p["s"] for p in out["picks"]))
    return out


def evening() -> None:
    z = recent()
    m = Market(z)
    i, day = len(m.t) - 1, m.t[-1]
    models = train(quarter(day))
    d = opinions(m, z["hi"], z["lo"], models, max(1, (day + pd.offsets.BDay(1) - day).days), [i])
    every = pd.DataFrame(json.loads(Path("signals/forecast_all.json").read_text())["list"])
    every["s"] = every.symbol.str.replace(r"[^A-Za-z0-9]", "_", regex=True)
    name = dict(zip(every.s, every.symbol))
    calls = {k: [{"symbol": name.get(x["s"], x["s"]), "chance": x["chance"]} for x in v] for k, v in sides(d, models["sure"]).items()}
    CALLS.write_text(json.dumps({"asOf": f"{day:%Y-%m-%d}", "looked": len(d), **calls}, allow_nan=False))
    print(f"up or down after {day:%d %b}: opening {len(calls['open_up'])} up, {len(calls['open_down'])} down; close {len(calls['close_up'])} up, {len(calls['close_down'])} down; no view on the rest of {len(d)}")
    if RECORD.exists():
        from .scorecard import day_of, exchange_files
        rows = score([json.loads(x) for x in RECORD.read_text().splitlines()], exchange_files(), day_of)
        RECORD.write_text("".join(json.dumps(x) + "\n" for x in rows))
    today = json.loads(TODAY.read_text())
    if today["asOf"] != f"{day:%Y-%m-%d}":
        return print(f"opening list left as it was: the forecast is for {today['asOf']}")
    rows = every.drop_duplicates("s").set_index("s")
    top = d[~d.locked & d.s.isin(rows.index)].sort_values("score", ascending=False).head(15)
    today["byGap"] = [{**{k: None if pd.isna(v) else v for k, v in rows.loc[r.s].to_dict().items()}, "gapPct": round(float(r.gap), 4), "netPct": round(float(r.gap - r.cost), 4)} for r in top.itertuples()]
    today["gapModel"] = "night model"
    today["exp5"] = float(np.mean([r["netPct"] for r in today["byGap"][:5]]))
    today["call"] = "trade" if today["exp5"] >= today["gatePct"] else "cash"
    today["expectedMarketGap"] = round(float(d.gap.mean()), 4)
    TODAY.write_text(json.dumps(today, allow_nan=False))
    print(f"opening list for after {day:%d %b}: " + ", ".join(r["symbol"] for r in today["byGap"][:8]))


def replay() -> None:
    b5 = pd.read_pickle("data_history/bars5.pkl")
    z0 = dict(np.load("data_history/bench_new.npz"))
    first = int(np.searchsorted(z0["t"], np.datetime64("2026-10-06")))
    keep = np.isin(z0["s"], list(b5))
    z0 = {k: (v if k == "t" else v[keep] if k == "s" else v[first - 330:, keep]) if k != "t" else v[first - 330:] for k, v in z0.items()}
    first, models = 330, train(pd.Timestamp("2026-10-01"), Path("data_history/nights_replay"))
    where, at = {s: j for j, s in enumerate(z0["s"])}, {pd.Timestamp(t): i for i, t in enumerate(z0["t"])}
    spot = {k: np.full(z0["f"].shape, np.nan) for k in ("c", "h", "l", "v", "buy")}
    for s, b in b5.items():
        b = b[~b.index.duplicated()].assign(hm=lambda v: v.index.strftime("%H:%M"), t=lambda v: v.index.normalize())
        e = b[b.hm <= "15:15"].groupby("t")
        r = pd.DataFrame({"c": e.c.last(), "h": e.h.max(), "l": e.l.min(), "v": (b.c * b.v)[b.hm <= "15:15"].groupby(b.t).sum(), "buy": b[b.hm == "15:20"].groupby("t").c.last()})
        r = r[r.index.isin(list(at))]
        for k in spot:
            spot[k][[at[t] for t in r.index], where[s]] = r[k]
    real, out = Market(z0), []
    for i in range(first, len(z0["t"]) - 1):
        c = np.where(np.abs(spot["c"][i] / z0["price"][i] - 1) < .2, spot["c"][i], np.nan)
        z = {k: v[i - 329:i + 1].copy() if k != "s" else v for k, v in z0.items()}
        k = c / z0["price"][i]  # the price at 15:20 against the official close
        z["f"][-1], z["o"][-1], z["price"][-1], z["hi"][-1], z["lo"][-1], z["value"][-1] = z["f"][-1] * k, z["o"][-1] / k, c, spot["h"][i] / c, spot["l"][i] / c, spot["v"][i]
        m = Market(z)
        d = opinions(m, z["hi"], z["lo"], models, int((z0["t"][i + 1] - z0["t"][i]).astype(int)), [329])
        sold = real.price[i, d.j] * real.f[i + 1, d.j] * real.o[i + 1, d.j]
        d["made"], d["t"], d["next"] = (sold / spot["buy"][i, d.j] - 1) * 100, real.t[i], (real.f[i + 1, d.j] - 1) * 100
        out.append(d[np.isfinite(d.made) & (d.made.abs() < 20)])
    d = pd.concat(out)
    d.to_pickle("data_history/nights_replay.pkl")
    day = lambda v: v.assign(net=v.made - v.cost).groupby("t").net.mean()
    top, any_ = d[~d.locked].sort_values(["t", "score"], ascending=[True, False]).groupby("t").head(10), day(d)
    x = day(top)
    half = x.index[len(x) // 2]
    print(f"{len(x)} nights, ten shares, list at 15:20, bought 15:25, sold at the opening: {top.made.mean():+.2f}% before costs, {x.mean():+.2f}% after (t {x.mean() / x.std() * len(x) ** .5:+.1f}), halves {x[x.index < half].mean():+.2f} / {x[x.index >= half].mean():+.2f}, opened higher {(top.made > 0).mean() * 100:.0f}%; every share {any_.mean():+.2f}%, difference t {(x - any_).mean() / (x - any_).std() * len(x) ** .5:+.1f}")
    for g, y in (("open", "made"), ("close", "next")):
        far = d[(d[g] - .5).abs() >= models["sure"][g]]
        print(f"sure of the {g}: {len(far)} calls on {far.t.nunique()} days, right {((far[g] > .5) == (far[y] > 0)).mean() * 100:.0f}%; all calls {((d[g] > .5) == (d[y] > 0)).mean() * 100:.0f}%")


if __name__ == "__main__":
    {"replay": replay, "live": live}.get(sys.argv[-1], evening)()
