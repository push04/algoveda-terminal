"""Kaggle: which breakout will run? Networks that read the 120 days before it, trained afresh at every quarter's start on earlier trades only.

Two kinds (GRU, convolutions), each with the day-by-day path and the summary readings; half the loss is the place within its month, half the
gain itself. Two seeds, a fixed number of passes, so nothing is tuned on a later day. Output: one opinion for each breakout from 2012 on.
"""
import glob
import json
import threading
import time
from queue import Queue

import numpy as np
import pandas as pd
import torch
from torch import nn

GPUS = torch.cuda.device_count()
assert GPUS, "no GPU in this session"
z = np.load(glob.glob("/kaggle/input/**/swing.npz", recursive=True)[0])
L, PASSES, SEEDS, N = 120, 5, 2, int(z["n_tests"])
which, I, J, month, X, own = z["which"], z["i"], z["j"], z["month"], z["X"], int(z["n_own"])
X[:, :own] = np.nan_to_num(X[:, :own] - .5)
A, B = z["A"], z["B"]
tests = [(z[f"now{k}"], z[f"before{k}"], z[f"made{k}"]) for k in range(N)]
DATA = [(torch.from_numpy(A).to(f"cuda:{g}"), torch.from_numpy(B).to(f"cuda:{g}")) for g in range(GPUS)]


class Net(nn.Module):
    def __init__(self, kind, n, flat):
        super().__init__()
        self.kind = kind
        if kind == "gru":
            self.body = nn.GRU(n, 64, 1, batch_first=True)
        else:
            self.body = nn.Sequential(*[x for k in range(5) for x in (nn.Conv1d(n if k == 0 else 48, 48, 3, padding=2**k, dilation=2**k), nn.SiLU(), nn.Dropout(.15))])
        wide = 64 if kind == "gru" else 96
        self.flat = nn.Sequential(nn.Linear(flat, 32), nn.SiLU(), nn.Dropout(.2))
        self.head = nn.Sequential(nn.LayerNorm(wide + 32), nn.Dropout(.3), nn.Linear(wide + 32, 32), nn.SiLU(), nn.Linear(32, 2))

    def forward(self, s, x):
        if self.kind == "gru":
            h = self.body(s)[0][:, -1]
        else:
            h = self.body(s.transpose(1, 2))
            h = torch.cat([h[:, :, -1], h.mean(2)], 1)
        return self.head(torch.cat([h, self.flat(x)], 1))


def one(k, kind, seed, g):
    dev = f"cuda:{g}"
    now, before, made = tests[k]
    torch.manual_seed(seed)
    mu, sd = np.nanmean(X[before], 0), np.nanstd(X[before], 0) + 1e-6
    flat = torch.from_numpy(np.clip(np.nan_to_num((X - mu) / sd), -4, 4).astype("float32")).to(dev)
    place = pd.Series(made).groupby(month[before]).rank(pct=True).to_numpy("float32") - .5
    gain = np.log1p(np.clip(made, -.5, 1.5))
    gain = ((gain - gain.mean()) / gain.std()).astype("float32")
    y = torch.from_numpy(np.c_[place * 3.4, gain]).to(dev)
    back = torch.arange(-L + 1, 1, device=dev)
    w, i, j = (torch.from_numpy(v.astype("int64")).to(dev) for v in (which, I, J))

    def batch(r):
        out = torch.empty(len(r), L, 6, device=dev)
        for v in (0, 1):
            on = w[r] == v
            if on.any():
                q = r[on]
                out[on] = DATA[g][v][i[q][:, None] + back, j[q][:, None]].float()
        return out, flat[r]

    net = Net(kind, 6, X.shape[1]).to(dev)
    steps = PASSES * (len(before) // 512 + 1)
    opt = torch.optim.AdamW(net.parameters(), lr=1e-3, weight_decay=3e-2)
    plan = torch.optim.lr_scheduler.OneCycleLR(opt, 2e-3, total_steps=steps + 1)
    rows = torch.from_numpy(before.astype("int64")).to(dev)
    for _ in range(PASSES):
        for b in torch.randperm(len(rows), device=dev).split(512):
            loss = ((net(*batch(rows[b])) - y[b]) ** 2).mean()
            opt.zero_grad()
            loss.backward()
            nn.utils.clip_grad_norm_(net.parameters(), 1.)
            opt.step()
            plan.step()
    net.eval()
    with torch.no_grad():
        return torch.cat([net(*batch(r)) for r in torch.from_numpy(now.astype("int64")).to(dev).split(4096)]).mean(1).cpu().numpy()


jobs, said, t0 = Queue(), {kind: np.full((SEEDS, len(I)), np.nan, "float32") for kind in ("gru", "conv")}, time.time()
for k in range(N):
    for kind in said:
        for seed in range(SEEDS):
            jobs.put((k, kind, seed))
failed = []


def work(g):
    while not jobs.empty() and not failed:
        try:
            k, kind, seed = jobs.get_nowait()
        except Exception:
            return
        try:
            said[kind][seed, tests[k][0]] = one(k, kind, seed, g)
            if kind == "gru" and seed == 0:
                print(k, "of", N, round(time.time() - t0), "s", flush=True)
        except Exception as e:
            failed.append(repr(e))


threads = [threading.Thread(target=work, args=(g,)) for g in range(GPUS) for _ in range(2)]
[t.start() for t in threads]
[t.join() for t in threads]
if failed:
    raise SystemExit(failed[0])
np.savez_compressed("/kaggle/working/said.npz", **{k: v.mean(0) for k, v in said.items()})
print(json.dumps({"seconds": round(time.time() - t0), "gpus": GPUS}))
