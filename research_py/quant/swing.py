"""How far does a share usually swing in a month? Used for warnings and stop distances, never to pick shares.

    PYTHONPATH=research_py python -m quant.swing        fits on 2019-22, checks on 2023-26 (after quant.bench build new)

The size of moves can be forecast where their direction cannot. `quant.brake` writes tonight's figures to state/swing.json.
"""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pandas as pd

from .bench import Market

OUT = Path("state/swing.json")
DAYS = 21
# log of the daily swing to come, from the logs of the last 5, 20 and 60 sessions' and a constant; fitted on 2019-22 by main()
WEIGHTS = (0.047, 0.129, 0.448, -1.454)
# a stop this many expected swings below the price was reached within 21 sessions this often, 2023-26 (main() prints it)
HITS = {0.25: 0.80, 0.5: 0.61, 0.75: 0.44, 1.0: 0.30, 1.5: 0.11, 2.0: 0.04, 2.5: 0.01, 3.0: 0.0}


def past(m: Market) -> list[np.ndarray]:
    lr = pd.DataFrame(np.log(np.where(m.traded, m.f, 1)))
    return [lr.rolling(n).std().to_numpy() for n in (5, 20, 60)]


def expected(swings: list[np.ndarray], weights=WEIGHTS) -> np.ndarray:
    """Percent a share is likely to swing in a month, up or down."""
    logs = [np.log(np.maximum(x, 1e-4)) for x in swings]
    return np.exp(sum(w * x for w, x in zip(weights, logs)) + weights[-1]) * DAYS ** .5 * 100


def tonight(m: Market) -> dict:
    i = len(m.t) - 1
    u = np.flatnonzero(m.traded[i] & (m.age[i] >= 60) & (m.turn[i] > 1e6))
    x = expected([v[i, u] for v in past(m)])
    return {"asOf": str(m.t[i].date()), "days": DAYS, "hits": {str(k): v for k, v in HITS.items()},
            "month": {str(s): round(float(v), 1) for s, v in zip(m.s[u], x) if np.isfinite(v)}}


def write(m: Market) -> int:
    got = tonight(m)
    OUT.write_text(json.dumps(got))
    return len(got["month"])


def main() -> None:
    z = np.load("data_history/bench_new.npz")
    m = Market("new")
    low, lr = m.adj * z["lo"], np.log(np.where(m.traded, m.f, 1))
    v, rows = past(m), []
    for i in range(300, len(m.t) - DAYS - 1, 10):
        u = m.universe(i, 800)
        ahead = slice(i + 1, i + 1 + DAYS)
        worst = np.nanmin(np.where(m.traded[ahead][:, u], low[ahead][:, u], np.nan), axis=0) / m.adj[i, u] - 1
        rows.append(pd.DataFrame({"y": m.t[i].year, "came": lr[ahead][:, u].std(axis=0, ddof=1), "worst": worst, **{f"v{k}": x[i, u] for k, x in enumerate(v)}}))
    d = pd.concat(rows).replace([np.inf, -np.inf], np.nan).dropna()
    d = d[(d.came > .002) & (d.v2 > .002) & (d.v0 > 1e-4)]
    early = d.y <= 2022
    x = np.c_[np.log(d[["v0", "v1", "v2"]]), np.ones(len(d))]
    w = np.linalg.lstsq(x[early], np.log(d.came[early]), rcond=None)[0]
    print("weights", w.round(3))
    t = d[~early]
    p = expected([t.v0.to_numpy(), t.v1.to_numpy(), t.v2.to_numpy()], tuple(w))
    print(f"2023-26: link with the swing that came {np.corrcoef(np.log(p), np.log(t.came))[0, 1]:.2f}, usual miss {np.median(np.abs(p / (t.came * DAYS ** .5 * 100) - 1)) * 100:.0f}%")
    print("reached", {k: round(float((-t.worst * 100 / p >= k).mean()), 2) for k in HITS})


if __name__ == "__main__":
    main()
