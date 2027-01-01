"""Which shares will do better than the rest over the next 5 and 21 trading days? Runs on a Kaggle GPU.

Each year from 2022 is scored by models that saw only earlier days, with the holding period left out in between.
Two families: boosted trees (XGBoost, several shapes) and small neural networks, each averaged over seeds.
"""
import glob
import time

import numpy as np
import torch
from xgboost import XGBRegressor

assert torch.cuda.is_available(), "no GPU in this session"
z = np.load(glob.glob("/kaggle/input/**/factors.npz", recursive=True)[0])
X, ranked, t = z["X"], z["ranked"], z["t"]
targets = {5: z["y5"], 21: z["y21"]}
years = t.astype("datetime64[D]").astype("datetime64[Y]").astype(int) + 1970
days = np.unique(t)
dayno = np.searchsorted(days, t)
start = time.time()
print("GPUs:", torch.cuda.device_count(), "| rows", X.shape, flush=True)


def network(train, y, test, seed):
    torch.manual_seed(seed)
    dev = torch.device("cuda")
    a = torch.from_numpy(ranked[train]).to(dev)
    b = torch.from_numpy(y[train]).to(dev)
    m = torch.nn.Sequential(torch.nn.Linear(a.shape[1], 128), torch.nn.GELU(), torch.nn.Dropout(0.3),
                            torch.nn.Linear(128, 64), torch.nn.GELU(), torch.nn.Dropout(0.3), torch.nn.Linear(64, 1)).to(dev)
    opt = torch.optim.AdamW(m.parameters(), lr=8e-4, weight_decay=0.05)
    for epoch in range(12):
        order = torch.randperm(len(a), device=dev)
        for i in range(0, len(a), 4096):
            k = order[i:i + 4096]
            loss = torch.nn.functional.huber_loss(m(a[k]).squeeze(1), b[k], delta=0.5)
            opt.zero_grad()
            loss.backward()
            opt.step()
    m.eval()
    with torch.no_grad():
        return m(torch.from_numpy(ranked[test]).to(dev)).squeeze(1).cpu().numpy()


out = {}
for horizon, raw in targets.items():
    trees, nets = np.full(len(t), np.nan, "float32"), np.full(len(t), np.nan, "float32")
    for year in range(2022, int(years.max()) + 1):
        first = np.searchsorted(days, days[(days.astype("datetime64[D]").astype("datetime64[Y]").astype(int) + 1970) == year][0])
        train = np.flatnonzero(np.isfinite(raw) & (dayno < first - horizon - 1) & (dayno % 2 == 0))
        test = np.flatnonzero(years == year)
        tree = []
        for depth, rate, child in ((3, 0.02, 500), (5, 0.01, 300), (6, 0.01, 1000)):
            for seed in (1, 2, 3):
                m = XGBRegressor(n_estimators=600, max_depth=depth, learning_rate=rate, min_child_weight=child, subsample=0.7,
                                 colsample_bytree=0.6, reg_lambda=10, tree_method="hist", device="cuda", random_state=seed)
                m.fit(X[train], raw[train])
                tree.append(m.predict(X[test]))
        trees[test] = np.mean(tree, axis=0)
        nets[test] = np.mean([network(train, raw, test, s) for s in range(5)], axis=0)
        ok = np.isfinite(raw[test])
        ic = lambda p: np.mean([np.corrcoef(p[ok][dayno[test][ok] == d], raw[test][ok][dayno[test][ok] == d])[0, 1]
                                for d in np.unique(dayno[test][ok])[::5]])
        print(f"{horizon:2d} days, {year}: rank agreement trees {ic(trees[test]):+.4f}, networks {ic(nets[test]):+.4f}  ({(time.time() - start) / 60:.0f} min)", flush=True)
    out[f"trees{horizon}"], out[f"nets{horizon}"] = trees, nets
np.savez_compressed("/kaggle/working/scores.npz", **out)
print("done", flush=True)
