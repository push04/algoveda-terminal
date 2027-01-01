"""The swing simulator must act a day after it decides, charge its costs, and know nothing of later days."""
import numpy as np
import pandas as pd
import pytest

from quant import swing_rules as sr
from test_bench import market

DAYS = 420


def old(change=None):
    def shape(z):
        z["t"] = pd.bdate_range("2008-01-01", periods=DAYS).to_numpy("datetime64[D]")
        if change:
            change(z)
    return market(change=shape)


def test_later_days_change_nothing_before_them():
    cut = 350
    def later(z):
        z["f"][cut + 1:] = 1.03
        z["value"][cut + 1:] *= 50
    a, b = old(), old(later)
    pa, pb = sr.prepare(a), sr.prepare(b)
    for e in sr.ENTRIES:
        x, y = (sr.trade(m, p, e, days=250, trail=1.5)["curve"].iloc[:cut - 260 + 1] for m, p in ((a, pa), (b, pb)))
        assert np.allclose(x, y), e


def test_bought_at_the_next_opening_held_and_charged():
    def flat(z):
        z["f"][:] = 1.0
        z["o"][:] = 1.0
    m = old(flat)
    p = sr.prepare(m)
    r = sr.trade(m, p, "random", days=10, places=10)
    assert r["kept"] == pytest.approx(10)
    assert r["each"] == pytest.approx(-sr.COST)
    assert r["curve"].iloc[0] == pytest.approx(1 + sr.CASH / 250)  # nothing is held on the day of the first choice
    assert 60 < r["inside"] <= 100


def test_shut_shares_are_neither_bought_nor_sold():
    def shut(z):
        z["f"][:] = 1.05
        z["shut"][:] = True
    m = old(shut)
    assert sr.trade(m, sr.prepare(m), "random", days=10)["inside"] == 0
