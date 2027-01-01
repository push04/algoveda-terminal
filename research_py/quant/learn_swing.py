"""Can a model learn which breakouts will run, and which swing rule to use next? Trained afresh at every quarter's start.

    PYTHONPATH=research_py python -m quant.learn_swing          after quant.reach curves

Share model: every breakout since 2009 among the 800 most traded shares, with what was known that evening, and what the trade made (bought
at the next opening, sold 1.5 usual monthly swings under its best close or when the brake comes on). At each quarter's start it is trained on
earlier trades only; one still open then counts at its price of that evening, or the long winners would be missing. It then orders that
quarter's breakouts. Two kinds (many small trees, a straight-line model), each with the share's own readings only or with the market's too.
Rule model: the same for the 144 swing rules of quant.reach, from each rule's last quarters and the readings at the quarter's start.
A model is worth using only if it beats the plain order in both 2012-18 and 2020-26. Written down before the first run.

    ... -m quant.learn_swing gpu      the networks of gpu/swing, which read the 120 days before each breakout (data_history/kaggle_swing/said.npz)

Two orders, fixed before the networks had answered: the networks alone (both kinds together), and half networks, half plain order.
"""
from __future__ import annotations

import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import lightgbm as lgb
import numpy as np
import pandas as pd
from sklearn.linear_model import Ridge

from . import swing_rules as sr
from .bench import COST, Market, rank
from .quarter_events import quarterly, rules, world
from .reach import ready

Q, TRAIL, CACHE = 63, 1.5, Path("data_history/learn_swing.pkl")
OWN = ["rise250", "rise120", "rise60", "rise20", "rise5", "swing60", "calm", "busy", "turn", "turn_up", "under_high", "q1", "q2", "q3", "q4", "day", "close_in_day", "high", "sales_g", "margin_ch", "react"]
WIDE = ["m_over100", "m_breadth", "m_vol", "m_q", "w_us", "w_rupee", "w_oil", "w_gold", "w_fear"]


def trades(which: str) -> tuple[pd.DataFrame, np.ndarray]:
    """Every breakout while the brake is off: its readings, the days it was bought and sold, and what it made."""
    m, p, b = ready(which)
    a, n = m.adj, len(m.t)
    lr = pd.DataFrame(np.log(np.where(m.traded, m.f, 1)).astype("float64"))
    v20, v60 = lr.rolling(20).std().to_numpy(), p["vol"]
    top = pd.DataFrame(a).rolling(250).max().to_numpy()
    usual = pd.DataFrame(np.where(m.traded, m.value, 0)).rolling(20, min_periods=10).mean().shift(1).to_numpy()
    z = np.load(f"data_history/bench_{which}.npz")
    hi, lo = z["hi"], z["lo"]  # both against the same day's close
    from .bench import middle
    mid = pd.Series(middle(m))
    wide = pd.DataFrame({"m_over100": mid / mid.rolling(100).mean() - 1, "m_vol": mid.pct_change().rolling(60).std(), "m_q": mid.pct_change(Q)})
    w = world().reindex(m.t, method="ffill")
    for k in ("us", "rupee", "oil", "gold"):  # the US day before, which has closed by the Indian evening
        wide[f"w_{k}"] = w[k].shift(1).pct_change(Q).to_numpy()
    wide["w_fear"] = w.fear.shift(1).to_numpy()
    res = None
    if which == "new":
        from .quarters import known
        res = known(m)
    opens, swing = a * m.o, np.nan_to_num(p["swing"], nan=.1)
    rows = []
    for i in range(260 if which == "old" else int(np.searchsorted(m.t, pd.Timestamp("2020-01-01"))), n - 2):
        if b[i] == 0:
            continue
        u = m.universe(i, 800)
        hit = p["either breakout"][i, u]
        if not hit.any():
            continue
        back = lambda x, y=0: a[i - y, u] / a[max(0, i - x), u] - 1
        f = {"rise250": back(250, 20), "rise120": back(120), "rise60": back(60), "rise20": back(20), "rise5": back(5), "swing60": v60[i, u], "calm": v20[i - 1, u] / v60[i - 1, u], "busy": m.value[i, u] / usual[i, u], "turn": m.turn[i, u],
             "turn_up": m.turn[i, u] / m.turn[max(0, i - 120), u], "under_high": a[i, u] / top[i, u], **{f"q{k + 1}": back((k + 1) * Q if (k + 1) * Q < i else i, k * Q) for k in range(4)}, "day": m.ret[i, u]}
        f = {k: rank(np.nan_to_num(v, nan=np.nanmedian(v) if np.isfinite(v).any() else 0, posinf=0, neginf=0)) for k, v in f.items()}
        f["close_in_day"] = (1 - lo[i, u]) / np.where(hi[i, u] > lo[i, u], hi[i, u] - lo[i, u], np.nan)
        f["high"] = p["new year high on volume"][i, u].astype(float)
        for k in ("sales_g", "margin_ch", "react"):
            f[k] = pd.Series(res[k][i, u]).rank(pct=True).to_numpy() if res is not None else np.full(len(u), np.nan)
        above = float((a[i, u[:400]] > p["avg"][200][i, u[:400]]).mean())
        for x in np.flatnonzero(hit):
            j = u[x]
            if not m.traded[i + 1, j] or not np.isfinite(opens[i + 1, j]) or (m.shut[i + 1, j] and m.ret[i + 1, j] > 0):
                continue
            c = a[i + 1:, j]
            best = np.maximum.accumulate(np.maximum(c, opens[i + 1, j]))
            out = np.flatnonzero((c <= best * (1 - TRAIL * swing[i + 1:, j])) | (b[i + 1:] == 0))
            end = i + 1 + (out[0] if len(out) else len(c) - 1)
            at = min(end + 1, n - 1)
            made = (opens[at, j] if m.traded[at, j] and np.isfinite(opens[at, j]) else a[at, j]) / opens[i + 1, j] - 1 - COST / 100
            if end > m.gone[j]:
                made = a[m.gone[j], j] / opens[i + 1, j] * .5 - 1
            rows.append({"i": i, "j": j, "sold": at if len(out) else n, "paid": opens[i + 1, j], "made": made, "m_breadth": above, **{k: v[x] for k, v in f.items()}})
    d = pd.DataFrame(rows)
    for k in wide:
        d[k] = wide[k].to_numpy()[d.i]
    d["t"] = m.t[d.i]
    return d, a


def fit(x: pd.DataFrame, y: np.ndarray, cols: list[str], kind: str, seeds: int = 1):
    if kind == "line":
        x = x[cols]
        mu, sd = x.mean().fillna(0), x.std().replace(0, 1).fillna(1)
        model = Ridge(alpha=300).fit(((x - mu) / sd).fillna(0), y)
        return lambda v: model.predict(((v[cols] - mu) / sd).fillna(0))
    models = [lgb.train({"objective": "l2", "learning_rate": .03, "num_leaves": 8, "min_data_in_leaf": 200, "feature_fraction": .6, "bagging_fraction": .7, "bagging_freq": 1, "lambda_l2": 20, "verbosity": -1, "num_threads": 2, "seed": s},
                        lgb.Dataset(x[cols].to_numpy("float32"), y), 100) for s in range(seeds)]
    return lambda v: np.mean([g.predict(v[cols].to_numpy("float32")) for g in models], axis=0)


KINDS = {"trees, own readings": (OWN, "trees"), "trees, with the market": (OWN + WIDE, "trees"), "line, own readings": (OWN, "line"), "line, with the market": (OWN + WIDE, "line")}


def learn(job: tuple) -> tuple[pd.Series, pd.Series]:
    """One kind of model's opinion of every breakout, given by a model that had seen only earlier quarters. `then`: the price a share
    had at the start of each quarter, for the trades still open."""
    (cols, kind), old, new, then = job
    said = []
    for which, d in (("old", old), ("new", new)):
        mine, per = pd.Series(np.nan, index=d.index), d.t.dt.to_period("Q")
        for q in per.unique():
            if q < pd.Period("2012Q1"):
                continue
            now = d[per == q]
            cut = now.i.min()
            x = d[d.i < cut - 1]
            y = np.where(x.sold < cut, x.made, then[which, cut][x.j] / x.paid - 1 - COST / 100)
            if which == "new":
                x, y = pd.concat([old, x]), np.r_[old.made, y]
            mine.loc[now.index] = fit(x, np.log1p(np.clip(y, -.5, 1.5)), cols, kind)(now)
        said.append(mine)
    return tuple(said)


def account(job: tuple) -> list[dict]:
    """The ten-place rule with the model's order, or the plain one, 3 times with a quarter of the shares left out by chance."""
    which, orders = job
    m, p, b = ready(which)
    out = []
    for name, d in orders.items():
        order = only = None
        if d is not None:
            order = np.full(m.adj.shape, np.nan, "float32")
            order[d.i, d.j] = d.said
            if name.endswith("best half"):  # above the middle of what the model has said so far
                line = d.said.expanding(200).median().shift(1)
                good = d[d.said >= line]
                only = np.zeros(m.adj.shape, bool)
                only[good.i, good.j] = True
        for seed in range(3):
            sr.COST = .6
            r = sr.trade(m, p, "either breakout", days=10 ** 6, trail=TRAIL, brake=b, pool=800, order=order, only=only, seed=seed, missed=.25 if seed else 0)
            c = r["curve"]
            c = c[c.index >= ("2012-01-01" if which == "old" else "2020-01-01")]
            v = c.pct_change().dropna()
            out.append({"which": which, "name": name, "a year": ((c.iloc[-1] / c.iloc[0]) ** (365.25 / (c.index[-1] - c.index[0]).days) - 1) * 100, "worst": ((c / c.cummax()).min() - 1) * 100, "a day": v.mean() * 100, "trades": r["trades"], "won": r["won"],
                        "years": (c.groupby(c.index.year).last() / c.groupby(c.index.year).last().shift(1).fillna(c.iloc[0]) - 1) * 100})
    return out


def rule_model() -> None:
    d, q = rules()
    known, _ = quarterly()
    names = list(q.columns)
    traits = pd.get_dummies(pd.DataFrame(names, columns=["entry", "places", "trail", "pool", "add"]), columns=["entry"]).astype(float)
    z, per = known.reindex(q.index), d.index.to_period("Q")
    rows = []
    for k in range(8, len(q)):
        over = q.iloc[:k].sub(q.iloc[:k].mean(axis=1), axis=0)
        rows.append(traits.assign(k=k, l1=over.iloc[-1].to_numpy(), l4=over.iloc[-4:].mean().to_numpy(), l8=over.iloc[-8:].mean().to_numpy(), all=over.mean().to_numpy(), **{c: z[c].iloc[k] for c in z}, y=(q.iloc[k] - q.iloc[k].mean()).to_numpy()))
    x = pd.concat(rows, ignore_index=True)
    for c in z:  # what suits a rule may depend on the market, which a straight line sees only in products
        x[f"trail x {c}"], x[f"few x {c}"] = x.trail * x[c], (x.places == 5) * x[c]
    cols = [c for c in x if c not in ("y", "k")]
    print("\nrule picked each quarter by a model, over the average of all rules")
    for kind in ("line", "trees"):
        for share in (1, 5):
            daily = {}
            for k in range(20, len(q)):
                s = fit(x[x.k < k].reset_index(drop=True), x.y[x.k < k].to_numpy(), cols, kind)(x[x.k == k])
                who = [names[w] for w in np.argsort(-s)[:share]]
                r = d.loc[per == q.index[k], who].mean(axis=1).copy()
                r.iloc[0] -= COST / 100
                daily[k] = r
            r = pd.concat(daily.values())
            dq = np.log1p(r).groupby(r.index.to_period("Q")).sum() - q.mean(axis=1).reindex(r.index.to_period("Q").unique())
            said = []
            for lo_, hi_ in (("2009", "2019"), ("2020", "2028")):
                v = r[(r.index >= lo_) & (r.index < hi_)]
                c, base = (1 + v).cumprod(), (1 + d.loc[v.index].mean(axis=1)).cumprod()
                said.append(f"{(c.iloc[-1] ** (249 / len(v)) - 1) * 100:+.1f}%/{(c / c.cummax()).min() * 100 - 100:.0f}% (all rules {(base.iloc[-1] ** (249 / len(v)) - 1) * 100:+.1f}%/{(base / base.cummax()).min() * 100 - 100:.0f}%)")
            print(f"  {kind:6s} {share} rule(s): {q.index[20]}-2018 {said[0]}; 2020-26 {said[1]}; t {dq.mean() / (dq.std() / len(dq) ** .5):+.1f}")


def judge(ex: ProcessPoolExecutor, got: dict, halves: bool = True) -> pd.DataFrame:
    """got: a name -> the breakouts of 2009-18 and of 2020-26, each with `said`. Links, then the ten-place account against the plain order."""
    print("\nlink between what the model said and what each breakout made, within each month; and the best and worst fifth it named")
    for name, both in got.items():
        line = []
        for d in both:
            d = d.dropna(subset=["said"])
            g = d.groupby(d.t.dt.to_period("M"))
            ic = g.apply(lambda v: v.said.corr(v.made, method="spearman") if len(v) >= 10 else np.nan).dropna()
            pos = g.said.rank(pct=True)
            line.append(f"{ic.mean():+.3f} (t {ic.mean() / (ic.std() / len(ic) ** .5):+.1f}), best {d.made[pos > .8].mean() * 100:+.1f}%, worst {d.made[pos <= .2].mean() * 100:+.1f}%")
        print(f"  {name:24s} 2012-18 {line[0]};  2020-26 {line[1]}")
    sys.stdout.flush()
    jobs = []
    for k, which in enumerate(("old", "new")):
        orders: dict = {"plain order": None}
        for name, both in got.items():
            orders[name] = both[k].dropna(subset=["said"])
            if halves:
                orders[f"{name}, best half"] = orders[name]
        names = list(orders)
        jobs += [(which, {n: orders[n] for n in names[h::2]}) for h in (0, 1)]
    runs = pd.DataFrame([r for x in ex.map(account, jobs) for r in x])
    print("\nten places, middle of 3 runs")
    print(runs.groupby(["name", "which"])[["a year", "worst", "a day", "trades", "won"]].median().unstack("which").round(2).to_string())
    for which in ("old", "new"):
        y = runs[runs.which == which].groupby("name").years.apply(lambda v: pd.concat(list(v), axis=1).median(axis=1)).unstack()
        print(f"\nby year\n{y.round(0).to_string()}")
    return runs


def gpu() -> None:
    old, new, _ = pd.read_pickle(CACHE)
    z = np.load("data_history/kaggle_swing/said.npz")
    d = pd.concat([old, new], ignore_index=True)
    d["plain"] = d.rise250 - .5 * d.swing60
    even = lambda v: (v - v.expanding(200).mean().shift(1)) / v.expanding(200).std().shift(1)  # by what was said before, never after
    nets = even(pd.Series(z["gru"])) + even(pd.Series(z["conv"]))
    orders = {"plain order, its link": d.plain, "networks": nets, "half networks, half plain": even(nets) + even(d.plain)}
    print(f"the two kinds agree {pd.Series(z['gru']).corr(pd.Series(z['conv']), method='spearman'):.2f}")
    got = {k: tuple(d.assign(said=v.where(d.t >= "2012"))[lo:hi] for lo, hi in ((0, len(old)), (len(old), len(d)))) for k, v in orders.items()}
    with ProcessPoolExecutor(4) as ex:
        judge(ex, got, halves=False).to_pickle("data_history/learn_gpu_runs.pkl")


def main() -> None:
    with ProcessPoolExecutor(4) as ex:
        if not CACHE.exists() or "fresh" in sys.argv:
            (old, a), (new, b) = ex.map(trades, ("old", "new"))
            then = {(w, i): x[i - 1].astype("float32") for w, d, x in (("old", old, a), ("new", new, b)) for i in d.groupby(d.t.dt.to_period("Q")).i.min()}
            pd.to_pickle((old, new, then), CACHE)
        old, new, then = pd.read_pickle(CACHE)
        print(f"breakouts: {len(old)} in 2009-18 (average {old.made.mean() * 100:+.2f}%, middle {old.made.median() * 100:+.2f}%), {len(new)} in 2020-26 ({new.made.mean() * 100:+.2f}%, {new.made.median() * 100:+.2f}%)", flush=True)
        got = {k: (old.assign(said=a), new.assign(said=b)) for k, (a, b) in zip(KINDS, ex.map(learn, [(v, old, new, then) for v in KINDS.values()]))}
        judge(ex, got).to_pickle("data_history/learn_runs.pkl")
    rule_model()


if __name__ == "__main__":
    sys.exit({"rules": rule_model, "gpu": gpu}.get(sys.argv[-1], main)())
