"""Breakouts and the days before them, for the GPU run gpu/swing. No share names go out.

    PYTHONPATH=research_py python research_py/gpu/export_swing.py        after quant.learn_swing
"""
import json
from pathlib import Path

import numpy as np
import pandas as pd

from quant.bench import COST, Market, middle
from quant.learn_swing import CACHE, OWN, WIDE

OUT = Path("data_history/kaggle_swing")


def days(which):
    m = Market(which)
    z = np.load(f"data_history/bench_{which}.npz")
    lr = np.log(np.where(m.traded, m.f, 1)).astype("float32")
    mk = np.log(middle(m))
    mk = np.r_[0, np.diff(mk)].astype("float32")[:, None]
    usual = pd.DataFrame(np.where(m.traded, m.value, np.nan)).rolling(60, min_periods=20).mean().shift(1).to_numpy("float32")
    wide = z["hi"] - z["lo"]
    with np.errstate(all="ignore"):
        ch = [lr / .03, (lr - mk) / .03, np.log(m.value / usual), (1 - z["lo"]) / wide - .5, wide / .04 - 1, np.broadcast_to(mk / .01, lr.shape)]
    return np.stack([np.nan_to_num(np.clip(c, -5, 5), nan=0, posinf=0, neginf=0).astype("float16") for c in ch], -1)


if __name__ == "__main__":
    old, new, then = pd.read_pickle(CACHE)
    A, B = days("old"), days("new")
    d = pd.concat([old.assign(which=0), new.assign(which=1)], ignore_index=True)
    q = d.t.dt.to_period("Q")
    tests = []
    for p in q.unique():
        if p < pd.Period("2012Q1"):
            continue
        now = np.flatnonzero(q == p)
        w, cut = int(d.which[now[0]]), int(d.i[now].min())
        before = np.flatnonzero(((d.which == w) & (d.i < cut - 1)) | (d.which < w))
        price = then[("old", "new")[w], cut]
        same = (d.which[before] == w).to_numpy()
        made = d.made[before].to_numpy().copy()
        still = same & (d.sold[before].to_numpy() >= cut)
        made[still] = price[d.j[before[still]]] / d.paid[before[still]].to_numpy() - 1 - COST / 100
        tests.append((now, before, made))
    OUT.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(OUT / "swing.npz", A=A, B=B, which=d.which.to_numpy("int8"), i=d.i.to_numpy("int32"), j=d.j.to_numpy("int32"), month=d.t.dt.year.to_numpy() * 12 + d.t.dt.month.to_numpy(), X=d[OWN + WIDE].to_numpy("float32"), n_own=len(OWN), n_tests=len(tests),
                        **{f"now{k}": t[0].astype("int32") for k, t in enumerate(tests)}, **{f"before{k}": t[1].astype("int32") for k, t in enumerate(tests)}, **{f"made{k}": t[2].astype("float32") for k, t in enumerate(tests)})
    (OUT / "dataset-metadata.json").write_text(json.dumps({"title": "algoveda-swing", "id": "levitatelabs/algoveda-swing", "licenses": [{"name": "other"}]}))
    print(len(d), "breakouts", len(tests), "quarters", round((OUT / "swing.npz").stat().st_size / 1e6), "MB")
