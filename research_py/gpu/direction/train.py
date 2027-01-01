"""Kaggle: will a share be higher, and will it do better than the others, after one night, one day, 5, 21 and 63 days?

Boosted trees trained afresh at every quarter's start on days whose outcome was already known then. Each question is asked with all earlier
years and with the last three only (does older data hurt?). "late" also knows the US session that ends before the next Indian opening.
"""
import glob
import threading
import time
from queue import Empty, Queue

import numpy as np
import torch
import xgboost as xgb

GPUS = torch.cuda.device_count()
assert GPUS, "no GPU in this session"
z = np.load(glob.glob("/kaggle/input/**/direction.npz", recursive=True)[0])
X, Y, I, names = z["X"], z["Y"], z["i"], [str(x) for x in z["names"]]
early, late = np.c_[X, z["E"]].astype("float32"), np.c_[X, z["E"], z["L"]].astype("float32")
q = z["t"].astype("datetime64[M]").astype(int) // 3
days = {"night": 1, "day1": 1, "cc1": 1, "cc5": 5, "cc21": 21, "cc63": 63}
JOBS = [(y, "up", w, "early") for y in days for w in ("all", "3y")] + [(y, "up", "all", "late") for y in ("night", "day1", "cc1")]
JOBS += [(y, "better", w, "early") for y in ("night", "day1", "cc5", "cc21", "cc63") for w in ("all", "3y")]
_, at = np.unique(I, return_inverse=True)
begin = np.r_[0, np.flatnonzero(np.diff(at)) + 1]


def place(y):
    """Each share's place among the day's shares, 0 to 1."""
    out = np.full(len(y), np.nan, "float32")
    for a, b in zip(begin, np.r_[begin[1:], len(y)]):
        v = y[a:b]
        k = np.isfinite(v)
        if k.sum() > 20:
            r = np.empty(k.sum(), "float32")
            r[np.argsort(v[k])] = np.linspace(0, 1, k.sum())
            out[a:b][k] = r
    return out


PLACE = {y: place(Y[:, names.index(y)]) for y in days}
said = {"_".join(j): np.full(len(I), np.nan, "float32") for j in JOBS}
quarters = [k for k in np.unique(q) if k >= (2012 - 1970) * 4]
todo, t0, failed = Queue(), time.time(), []
for job in JOBS:
    for k in quarters:
        todo.put((job, k))


def work(g):
    while not failed:
        try:
            job, k = todo.get_nowait()
        except Empty:
            return
        try:
            name, kind, window, info = job
            F, y = (early, late)[info == "late"], Y[:, names.index(name)]
            now = np.flatnonzero(q == k)
            cut = I[now[0]]
            rows = (I + days[name] < cut) & np.isfinite(y) & ((I % 2 == 0) if window == "all" else (I >= cut - 750))
            goal = (y[rows] > 0).astype("float32") if kind == "up" else PLACE[name][rows]
            shape = dict(device=f"cuda:{g}", tree_method="hist", max_depth=5, learning_rate=.05, subsample=.5, colsample_bytree=.4, min_child_weight=300, reg_lambda=20, max_bin=64, seed=1, objective="binary:logistic" if kind == "up" else "reg:squarederror")
            b = xgb.train(shape, xgb.QuantileDMatrix(F[rows], goal, max_bin=64), 150)
            said["_".join(job)][now] = b.predict(xgb.DMatrix(F[now]))
            if k == quarters[-1]:
                print("_".join(job), round(time.time() - t0), "s", flush=True)
        except Exception as e:
            failed.append(repr(e))


threads = [threading.Thread(target=work, args=(g,)) for g in range(GPUS)]
[t.start() for t in threads]
[t.join() for t in threads]
if failed:
    raise SystemExit(failed[0])
np.savez_compressed("/kaggle/working/said.npz", **{k: v.astype("float16") for k, v in said.items()})
