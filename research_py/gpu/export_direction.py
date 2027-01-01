"""The 500 most traded shares on every day from 2009, what was known that evening, and what followed, for gpu/direction. No share names go out.

    PYTHONPATH=research_py python research_py/gpu/export_direction.py
"""
import json
import warnings
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
import pandas as pd

from quant.bench import Market
from quant.nights import moves, own, world_all

OUT, POOL = Path("data_history/kaggle_direction"), 500
HOLD = {"cc1": 1, "cc5": 5, "cc21": 21, "cc63": 63}


def rows(which):
    warnings.filterwarnings("ignore")
    m = Market(which)
    z, n = np.load(f"data_history/bench_{which}.npz"), len(m.t)
    a = np.where(np.arange(n)[:, None] <= m.gone, m.adj, np.nan)
    opens = np.where(m.traded, a * m.o, np.nan)
    mine = own(m, z["hi"], z["lo"])
    after = {"night": opens[1:] / a[:-1] - 1, "day1": np.where(m.traded[1:], a[1:] / opens[1:] - 1, np.nan), **{k: a[h:] / a[:-h] - 1 for k, h in HOLD.items()}}
    move = moves(m.t, world_all())
    early = move.shift(1).to_numpy("float32")  # the US session of the day before: today's ends after the Indian evening
    late = move.to_numpy("float32")
    ahead = np.r_[np.diff(m.t.to_numpy().astype("datetime64[D]").astype(int)), 1]
    X, Y, E, L, I, J = [], [], [], [], [], []
    for i in range(260, n):
        u = m.universe(i, POOL)
        x = np.stack([v[i, u] for v in mine.values()], 1)
        ranks = pd.DataFrame(x).rank(pct=True).to_numpy()
        mid = np.nanmedian(x, 0)
        up = np.nanmean(x[:, :3] > 0, 0)
        x2 = np.c_[ranks, x[:, :8], np.broadcast_to(np.r_[mid, up, ahead[i], m.t[i].weekday(), m.t[i].day, m.t[i].month], (len(u), len(mid) + 7))]
        X.append(np.clip(x2, -6e4, 6e4).astype("float16"))
        Y.append(np.stack([v[i, u] if i < len(v) else np.full(len(u), np.nan) for v in after.values()], 1).astype("float32"))
        E.append(np.broadcast_to(early[i], (len(u), early.shape[1]))), L.append(np.broadcast_to(late[i], (len(u), late.shape[1])))
        I.append(np.full(len(u), i)), J.append(u)
    locked = (z["hi"] < 1.002) & (m.ret > .018)
    I, J = np.concatenate(I), np.concatenate(J)
    return dict(X=np.concatenate(X), Y=np.concatenate(Y), E=np.concatenate(E).astype("float16"), L=np.concatenate(L).astype("float16"), i=I, j=J, t=m.t.to_numpy("datetime64[D]")[I], locked=locked[I, J], n=n), list(after)


if __name__ == "__main__":
    with ProcessPoolExecutor(2) as ex:
        (old, names), (new, _) = ex.map(rows, ("old", "new"))
    new["i"] = new["i"] + old["n"]
    z = {k: np.concatenate([old[k], new[k]]) for k in old if k != "n"}
    OUT.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(OUT / "keep.npz", i=z["i"], j=z["j"], t=z["t"], Y=z["Y"], locked=z["locked"], names=names)
    up = OUT / "upload"
    up.mkdir(exist_ok=True)
    np.savez_compressed(up / "direction.npz", X=z["X"], Y=z["Y"], E=z["E"], L=z["L"], i=z["i"].astype("int32"), t=z["t"], names=names)
    (up / "dataset-metadata.json").write_text(json.dumps({"title": "algoveda-direction", "id": "levitatelabs/algoveda-direction", "licenses": [{"name": "other"}]}))
    print(z["X"].shape, round((up / "direction.npz").stat().st_size / 1e6), "MB")
