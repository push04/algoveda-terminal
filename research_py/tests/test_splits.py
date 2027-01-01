"""A split or bonus must never read as a crash, in any list or model made from the exchange's files."""
import numpy as np
import pandas as pd

from quant.short_open import unsplit


def made():
    """Forty quiet days at 1000, a 1:5 split with the previous close left at 1000 as the exchange leaves it, forty more."""
    days = pd.bdate_range("2024-01-01", periods=80)
    c = np.where(np.arange(80) < 40, 1000.0, 200.0)
    prev = np.r_[1000.0, c[:-1]]
    other = pd.DataFrame({"s": "B", "t": days, "o": 50.0, "h": 51.0, "l": 49.0, "c": 50.0, "prev": 50.0, "qty": 100.0})
    other.loc[10, ["o", "h", "l", "c"]] = [40.0, 41.0, 39.0, 40.5]  # a real fall of a fifth stays a fall
    return pd.concat([pd.DataFrame({"s": "A", "t": days, "o": c, "h": c * 1.01, "l": c * 0.99, "c": c, "prev": prev, "qty": np.where(np.arange(80) < 40, 100.0, 500.0)}), other], ignore_index=True)


def test_a_split_is_not_a_fall():
    d = unsplit(made())
    a, b = d[d.s == "A"], d[d.s == "B"]
    assert (a.c / a.prev - 1).abs().max() < 1e-12
    assert np.allclose(a.c / a.split, 1000) and np.allclose(a.qty * a.split, 100)
    assert (b.split == 1).all() and b.prev.iloc[10] == 50


def test_big_move_features_look_through_a_split(monkeypatch, tmp_path):
    import quant.bigmoves as m
    d = made()
    d = d.assign(series="EQ", last=d.c, n=10.0, value=5e7)
    (tmp_path / "data_history").mkdir()
    pd.DataFrame({"symbol": ["A"], "at": ["02-Jan-2024 10:00:00"], "desc": ["x"], "text": [""]}).to_csv(tmp_path / "data_history/announcements.csv.gz", index=False)
    pd.DataFrame({"t": ["2024-01-02"], "symbol": ["A"], "deliv": [50.0]}).to_csv(tmp_path / "data_history/delivery.csv.gz", index=False)
    monkeypatch.chdir(tmp_path)
    monkeypatch.setattr(m, "bhav", lambda: unsplit(d.copy()))
    a = m.frame().query("s == 'A'")
    assert len(a) == 80
    assert a[["r5", "r20", "r60"]].abs().max().max() < 1e-9
    assert a.from_high.min() > -2
