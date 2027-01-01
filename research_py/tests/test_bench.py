"""The long-hold test bench must not see the future, buy locked shares, or know a filing before it was public."""
import numpy as np
import pandas as pd
import pytest

from quant import bench, insiders, month_turn

DAYS, SHARES = 420, 60


def market(seed=1, change=None):
    rng = np.random.default_rng(seed)
    f = 1 + rng.normal(0.0005, 0.02, (DAYS, SHARES))
    z = dict(t=pd.bdate_range("2020-01-01", periods=DAYS).to_numpy("datetime64[D]"), s=np.array([f"S{i}" for i in range(SHARES)]),
             f=f, o=1 + rng.normal(0, 0.005, (DAYS, SHARES)), value=rng.uniform(1e7, 1e9, (DAYS, SHARES)), price=np.full((DAYS, SHARES), 100.0), shut=np.zeros((DAYS, SHARES), bool))
    if change:
        change(z)
    return bench.Market(z)


def test_choices_and_brakes_use_only_the_past():
    cut = 350
    def later(z):
        z["f"][cut + 1:] = 1.03
        z["value"][cut + 1:] *= 50
    a, b = market(), market(change=later)
    for name, score in bench.signals(a).items():
        u = a.universe(cut, 50)
        assert list(u) == list(b.universe(cut, 50))
        assert np.allclose(score(cut, u), bench.signals(b)[name](cut, u), equal_nan=True), name
    for name, part in bench.brakes(a).items():
        assert np.allclose(part[:cut + 1], bench.brakes(b)[name][:cut + 1]), name


def test_brake_acts_after_the_evening_it_is_decided():
    m = market()
    r = bench.account(m, lambda i, h: m.universe(i, 20))
    at = np.searchsorted(m.t, r["curve"].index)
    part = np.ones(DAYS)
    k = len(at) // 2
    part[at[k]:] = 0.0  # decided at the close of day k
    got, own = bench.braked(r, m, part)["curve"].pct_change(), r["curve"].pct_change()
    assert got.iloc[k] == pytest.approx(own.iloc[k]) and got.iloc[k + 1] == pytest.approx(own.iloc[k + 1])
    assert got.iloc[k + 4] == pytest.approx(bench.CASH / 250)


def test_a_share_locked_at_its_limit_is_not_bought():
    def locked(z):
        z["shut"][:, 0] = True
        z["f"][:, 0] = 1.05
    m = market(change=locked)
    only = bench.account(m, lambda i, h: np.array([0]))
    assert only["a_year"] < 10  # rising 5% a day, but never for sale


def test_a_filing_counts_from_the_evening_it_was_public(monkeypatch):
    m = market()
    day = m.t[300]
    def filed(hour):
        return pd.DataFrame([dict(symbol="S3", at=day + pd.Timedelta(hours=hour), who="Promoters", mode="Market Purchase", type="Equity Shares", value=1e7, id="1", name="x")])
    for hour, first in ((18, 300), (20, 301)):
        monkeypatch.setattr(insiders, "both", lambda: filed(hour))
        assert np.argmax(insiders.tables(m)["bought"][:, 3] > 0) == first


def test_turn_of_the_month_is_counted_in_sessions():
    t = pd.DatetimeIndex(["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-04", "2027-01-05", "2027-01-06", "2027-01-07"])
    first, left = month_turn.places(t)
    assert list((first <= 3)[2:]) == [True, True, True, True, False]
    assert left[1] == 0 and left[0] == 1
