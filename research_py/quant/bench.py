"""One test bench for holding shares for weeks: years of NSE files as tables of days by shares, and an account valued every day.

    PYTHONPATH=research_py python -m quant.bench build old|new      data_history/bench_old.npz (2008-2018) and bench_new.npz (2019 on)
    PYTHONPATH=research_py python -m quant.bench run old|new        the rules in RULES, each with its yearly results and worst fall

Every rule sees prices to the close of day t only and buys at the open of day t+1. Not bought: a share opening locked at a limit.
A share that stops trading for good is written down by half. Costs are 0.4% for a share bought and later sold.
"""
from __future__ import annotations

import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
import pandas as pd

from .short_open import unsplit

COST = 0.40
CASH = 0.05  # a year, on money not invested
OLD = {"SYMBOL": "s", "SERIES": "series", "OPEN": "o", "HIGH": "h", "LOW": "l", "CLOSE": "c", "PREVCLOSE": "prev", "TOTTRDVAL": "value"}
NEW = {"TckrSymb": "s", "SctySrs": "series", "OpnPric": "o", "HghPric": "h", "LwPric": "l", "ClsPric": "c", "PrvsClsgPric": "prev", "TtlTrfVal": "value"}
FUND = r"BEES|ETF|GOLD\d|^GOLD|SILVER|LIQUID|NIFTY|SENSEX|^SETF|IETF|^N100$|^M50$|^M100$|GILT|JUNIOR|SHARIAH|CPSE"


def read(f: Path) -> pd.DataFrame:
    d = pd.read_csv(f, skipinitialspace=True)
    cols = NEW if "TckrSymb" in d.columns else OLD
    fund = d["ISIN"].astype(str).str.startswith("INF") if "ISIN" in d.columns else False
    d = d.assign(fund=fund)[[*cols, "fund"]].rename(columns=cols)
    d = d[d.series.isin(["EQ", "BE", "BZ"])]
    d["t"] = pd.to_datetime(f.stem[2:10] if f.stem[2:].isdigit() else f.stem[2:11], format="%Y%m%d" if f.stem[2:].isdigit() else "%d%b%Y")
    return d


def tables(d: pd.DataFrame) -> dict:
    """Days by shares, from the rows of the daily files."""
    d["s"] = d.s.astype(str).str.strip().str.replace(r"[^A-Za-z0-9]", "_", regex=True)
    funds = set(d.loc[d.fund, "s"]) | set(d.loc[d.s.str.contains(FUND), "s"])
    d = d[~d.s.isin(funds) & (d.c > 0) & (d.o > 0)]
    d = unsplit(d.sort_values(["s", "t"]).drop_duplicates(["s", "t"]).reset_index(drop=True))
    d["f"] = (d.c / d.prev.where(d.prev > 0)).clip(0.3, 2.0).fillna(1.0)
    d["shut"] = (d.h <= d.l * 1.0005)  # one price all day: locked
    wide = lambda col: d.pivot(index="t", columns="s", values=col)
    f, o = wide("f"), wide("o") / wide("c")
    return dict(t=f.index.to_numpy("datetime64[D]"), s=f.columns.to_numpy(str), f=f.to_numpy("float32"), o=o.to_numpy("float32"),
                value=wide("value").to_numpy("float32"), price=wide("c").to_numpy("float32"), shut=wide("shut").fillna(False).to_numpy(bool),
                hi=(wide("h") / wide("c")).to_numpy("float32"), lo=(wide("l") / wide("c")).to_numpy("float32"))


def build(which: str) -> None:
    folder = Path("data_history/bhav_old" if which == "old" else "bhav")
    with ProcessPoolExecutor(4) as ex:
        z = tables(pd.concat(list(ex.map(read, sorted(folder.glob("cm*.csv")), chunksize=40)), ignore_index=True))
    np.savez_compressed(f"data_history/bench_{which}.npz", **z)
    print(which, z["f"].shape, z["t"][0], z["t"][-1])


class Market:
    def __init__(self, which: str | dict):
        z = np.load(f"data_history/bench_{which}.npz") if isinstance(which, str) else which
        self.t, self.s = pd.DatetimeIndex(z["t"]), z["s"]
        self.f, self.o, self.value, self.price, self.shut = (z[k] for k in ("f", "o", "value", "price", "shut"))
        self.traded = np.isfinite(self.f)
        self.ret = np.where(self.traded, self.f - 1, 0).astype("float32")
        self.adj = np.cumprod(np.where(self.traded, self.f, 1).astype("float64"), axis=0)
        self.age = np.cumsum(self.traded, axis=0)
        self.turn = pd.DataFrame(np.where(self.traded, self.value, 0)).rolling(20, min_periods=10).mean().to_numpy()
        last = len(self.t) - 1 - np.argmax(self.traded[::-1], axis=0)
        self.gone = np.where(last < len(self.t) - 30, last, 10 ** 9)  # the last day of a share that never traded again

    def universe(self, i: int, size: int = 400, age: int = 250) -> np.ndarray:
        """The most traded shares that evening, listed for a year, and priced at Rs 10 or more."""
        ok = self.traded[i] & (self.age[i] >= age) & (self.price[i] >= 10) & (self.turn[i] > 0)
        idx = np.flatnonzero(ok)
        return idx[np.argsort(-self.turn[i, idx])[:size]]


def account(m: Market, choose, hold: int = 21, offsets: int = 3, start: str | None = None, size_by=None, stop: float | None = None) -> dict:
    """choose(i, held) gives the shares to hold after evening i; size_by(i) the part of the money invested (0 to 1)."""
    first = max(260, int(np.searchsorted(m.t, pd.Timestamp(start))) if start else 0)
    curves, turned = [], []
    for off in range(0, hold, max(1, hold // offsets)):
        equity, held, line = 1.0, np.array([], int), np.ones(len(m.t))
        for i in range(first + off, len(m.t) - 1, hold):
            end = min(i + hold, len(m.t) - 1)
            want = np.asarray(choose(i, held), int)
            opens = m.adj[i + 1] * np.where(np.isfinite(m.o[i + 1]), m.o[i + 1], np.nan)
            stay = np.isin(want, held)
            want = want[stay | (np.isfinite(opens[want]) & ~(m.shut[i + 1, want] & m.traded[i + 1, want]))]
            part = 1.0 if size_by is None else float(size_by(i))
            n = len(want)
            fresh = 1 - np.isin(want, held).mean() if n else 1.0
            days = np.arange(i + 1, end + 1)
            cash = equity * (1 + CASH / 250) ** (days - i)
            if n and part > 0:
                # kept shares run on from the last close, new ones from the open
                base = np.where(np.isin(want, held), m.adj[i, want], opens[want])
                path = m.adj[i + 1:end + 1][:, want] / base
                dead = m.gone[want]
                path = np.where(days[:, None] > dead[None, :], path * 0.5, path)
                if stop:
                    low = path <= 1 - stop
                    hit = np.where(low.any(0), low.argmax(0), 10 ** 6)
                    for k in np.flatnonzero(hit < len(days) - 1):  # seen at the close, sold at the next open
                        j = hit[k] + 1
                        x = m.o[days[j], want[k]]
                        path[j:, k] = path[j, k] * (x if np.isfinite(x) else 1.0)
                value = equity * part * path.mean(1) * (1 - COST / 100 * fresh) + cash * (1 - part)
            else:
                value = cash
            line[i + 1:end + 1] = value
            equity, held = value[-1], want if part > 0 else np.array([], int)
            turned.append(fresh * part)
        line[:first + off + 1] = 1.0
        curves.append(line)
    curve = np.mean(curves, axis=0)[first + hold:]
    worst = min(float((x / np.maximum.accumulate(x)).min() - 1) * 100 for x in curves)
    return summary(pd.Series(curve, index=m.t[first + hold:]), float(np.mean(turned) * 100), worst)


def rank(x: np.ndarray) -> np.ndarray:
    r = np.empty(len(x)); r[np.argsort(np.where(np.isfinite(x), x, -1e9))] = np.arange(len(x)); return r / max(1, len(x) - 1)


def signals(m: Market) -> dict:
    """Each: evening i and the shares to rank -> a figure, higher is better. All written down before the old years were opened."""
    lr = np.log(np.where(m.traded, m.f, 1)).astype("float64")
    vol = pd.DataFrame(lr).rolling(60).std().to_numpy()
    top = pd.DataFrame(m.adj).rolling(250).max().to_numpy()
    back = lambda i, u, a, b: m.adj[i - b, u] / m.adj[i - a, u] - 1
    wild = pd.DataFrame(np.abs(lr)).rolling(20).max().to_numpy()
    mom = lambda i, u: rank(back(i, u, 250, 20)) + rank(-vol[i, u]) * .5
    return {
        "momentum": mom,
        "momentum per risk": lambda i, u: back(i, u, 250, 20) / (vol[i, u] + 1e-9),
        "near year high": lambda i, u: m.adj[i, u] / top[i, u],
        "low swing": lambda i, u: -vol[i, u],
        "momentum, calm lately": lambda i, u: mom(i, u) + rank(-wild[i, u]) * .5,
        "6 and 12 months": lambda i, u: rank(back(i, u, 120, 5)) + rank(back(i, u, 250, 20)) + rank(-vol[i, u]),
        "pullback in a rise": lambda i, u: rank(back(i, u, 250, 20)) - rank(back(i, u, 5, 0)) * .5 + rank(-vol[i, u]) * .5,
        "five-day losers": lambda i, u: -back(i, u, 5, 0),
    }


def middle(m: Market) -> np.ndarray:
    """The equally weighted market of the 400 most traded shares, chosen the evening before."""
    eq = np.ones(len(m.t))
    for i in range(1, len(m.t)):
        u = m.universe(i - 1, 400, 60) if i > 80 else np.flatnonzero(m.traded[i - 1])
        eq[i] = eq[i - 1] * (1 + (np.mean(np.clip(m.ret[i, u], -.25, .25)) if len(u) else 0))
    return eq


def gates(m: Market) -> dict:
    """How much of the money is in shares, looked at only on the days the list is made."""
    s = pd.Series(middle(m))
    avg, sd = s.rolling(200).mean().to_numpy(), s.pct_change().rolling(40).std().to_numpy() * 250 ** .5
    eq = s.to_numpy()
    return {"always in": None, "above 200 days": lambda i: float(eq[i] > avg[i]), "steady risk": lambda i: float(np.clip(.15 / max(sd[i], .01), 0, 1)),
            "both": lambda i: float(np.clip(.15 / max(sd[i], .01), 0, 1)) * (1.0 if eq[i] > avg[i] else .3)}


def brakes(m: Market) -> dict:
    """The same, looked at every evening: the part of the money in shares after each evening."""
    s = pd.Series(middle(m))
    sd = (s.pct_change().rolling(20).std() * 250 ** .5).clip(lower=.01)
    def trend(n):
        avg, on, out = s.rolling(n).mean().to_numpy(), 1.0, []
        for x, a in zip(s.to_numpy(), avg):
            on = 0.0 if x < a * .98 else 1.0 if x > a * 1.02 else on
            out.append(on)
        return np.array(out)
    steady = (.15 / sd).clip(upper=1).fillna(1).to_numpy()
    return {"daily trend 200": trend(200), "daily trend 100": trend(100), "daily steady risk": steady, "daily both": steady * (.3 + .7 * trend(200))}


def braked(r: dict, m: Market, part: np.ndarray, step: float = .15) -> dict:
    """The account r with its money in shares cut to `part`. Decided at a close, acted on during the next day, so it counts from
    the day after; changes smaller than `step` are left alone. 0.2% on what is bought or sold."""
    c = r["curve"]
    at = np.searchsorted(m.t, c.index)
    own = c.pct_change().fillna(0).to_numpy()
    now, value, out, moved = 1.0, 1.0, [], 0.0
    for k, i in enumerate(at):
        want, cost = part[max(0, i - 2)], 0.0
        if abs(want - now) >= step or (want in (0.0, 1.0) and want != now):
            cost, now = abs(want - now) * COST / 200, want
            moved += cost
        value *= 1 + now * own[k] + (1 - now) * CASH / 250 - cost
        out.append(value)
    return summary(pd.Series(out, index=c.index), r["turned"])


def summary(c: pd.Series, turned: float, worst: float | None = None) -> dict:
    d, last = c.pct_change().dropna(), c.groupby(c.index.year).last()
    years = last / last.shift(1).fillna(c.iloc[0]) - 1
    return dict(a_year=((c.iloc[-1] / c.iloc[0]) ** (365.25 / (c.index[-1] - c.index[0]).days) - 1) * 100, worst=float((c / c.cummax()).min() - 1) * 100 if worst is None else worst,
                sharpe=(d.mean() * 250 - CASH) / (d.std() * 250 ** .5), turned=turned, years={int(y): round(v * 100) for y, v in years.items()}, curve=c)


def best(m: Market, score, size: int = 20, keep: int = 40, pool: int = 400):
    def choose(i, held):
        u = m.universe(i, pool)
        u = u[np.argsort(-score(i, u))]
        stay = [x for x in u[:keep] if x in set(held)][:size]
        return np.array(stay + [x for x in u if x not in set(stay)][:size - len(stay)], int)
    return choose


def line(name: str, r: dict) -> str:
    return f"{name:44s} {r['a_year']:+6.1f}% a year, worst fall {r['worst']:5.0f}%, sharpe {r['sharpe']:+.2f}, turned {r['turned']:3.0f}% | " + " ".join(f"{str(y)[2:]}:{v:+d}" for y, v in r["years"].items())


NAMES = ["momentum", "momentum per risk", "near year high", "low swing", "momentum, calm lately", "6 and 12 months", "pullback in a rise", "five-day losers"]
RULES = [("every share", "always in", None), ("every share", "above 200 days", None), *[(n, "always in", None) for n in NAMES],
         *[("momentum", g, None) for g in ("above 200 days", "steady risk", "both")], ("momentum", "always in", .15), ("momentum", "both", .15)]


def run(which: str) -> None:
    m = Market(which)
    score, gate, brake = signals(m), gates(m), brakes(m)
    for sig, g, stop in RULES:
        choose = (lambda i, held: m.universe(i)) if sig == "every share" else best(m, score[sig])
        r = account(m, choose, size_by=gate[g], stop=stop)
        print(line(f"{sig} | {g}{f' | stop {stop:.0%}' if stop else ''}", r), flush=True)
        if g == "always in" and sig in ("every share", "momentum", "momentum per risk", "6 and 12 months", "low swing"):
            for name, part in brake.items():
                print(line(f"{sig}{f' | stop {stop:.0%}' if stop else ''} | {name}", braked(r, m, part)), flush=True)


if __name__ == "__main__":
    {"build": build, "run": run}[sys.argv[1]](sys.argv[2])
