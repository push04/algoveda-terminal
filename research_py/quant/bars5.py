"""Yahoo's 5-minute bars of the 700 most traded shares, as far back as it gives them (about 60 days), kept in data_history/bars5.pkl.

    PYTHONPATH=research_py python -m quant.bars5
"""
from concurrent.futures import ThreadPoolExecutor

import pandas as pd

from .bench import Market
from .fill_check import bars5

if __name__ == "__main__":
    m = Market("new")
    names = [m.s[j] for j in m.universe(len(m.t) - 1, 700)]
    with ThreadPoolExecutor(8) as ex:
        got = dict(zip(names, ex.map(bars5, [n.replace("M_M", "M&M").replace("J_KBANK", "J&KBANK") for n in names])))
    got = {k: v.astype("float32") for k, v in got.items() if v is not None and len(v)}
    pd.to_pickle(got, "data_history/bars5.pkl")
    print(len(got), "of", len(names), min(v.index[0] for v in got.values()), max(v.index[-1] for v in got.values()))
