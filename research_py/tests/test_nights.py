import json

import numpy as np
import pandas as pd

from quant import nights
from quant.bench import Market


def table(n: int = 300, shares: int = 60, seed: int = 0) -> dict:
    rng = np.random.default_rng(seed)
    f, o = 1 + rng.normal(0, .02, (n, shares)), 1 + rng.normal(0, .01, (n, shares))
    price = 100 * np.cumprod(f, axis=0)
    return dict(t=pd.bdate_range("2025-01-01", periods=n).to_numpy("datetime64[D]"), s=np.array([f"S{k}" for k in range(shares)]), f=f.astype("float32"), o=o.astype("float32"), price=price.astype("float32"),
                value=rng.uniform(1e8, 9e8, (n, shares)).astype("float32"), shut=np.zeros((n, shares), bool), hi=np.maximum(1, o).astype("float32") + .004, lo=np.minimum(1, o).astype("float32") - .004)


def test_readings_of_an_evening_do_not_change_when_later_days_do():
    a, b = table(), table()
    for k in ("f", "o", "value", "hi", "lo"):
        b[k][281:] *= 1.1
    x, y = nights.own(Market(a), a["hi"], a["lo"]), nights.own(Market(b), b["hi"], b["lo"])
    for k in x:
        assert np.allclose(x[k][:281], y[k][:281], equal_nan=True), k


def test_the_us_session_still_running_is_left_out():
    t = pd.bdate_range("2025-01-01", periods=40)
    w = pd.DataFrame({k: np.linspace(10, 20, 40) for k in nights.WORLD}, index=t)
    other = w.copy()
    other.iloc[-1] *= 2
    a, b = (nights.moves(t, v).shift(1).iloc[-1] for v in (w, other))
    assert np.allclose(a, b)


def test_only_sure_calls_are_made():
    d = pd.DataFrame({"s": list("abcd"), "open": [.9, .55, .45, .2], "close": [.5, .5, .5, .61]})
    got = nights.sides(d, {"open": .25, "close": .1})
    assert [x["s"] for x in got["open_up"]] == ["a"] and got["open_down"] == [{"s": "d", "chance": 80.0}]
    assert [x["s"] for x in got["close_up"]] == ["d"] and got["close_down"] == []


def test_a_kept_list_is_scored_from_its_own_price():
    close, after = pd.DataFrame({"c": [110.0], "gap": [0.0], "value": [1e9]}, index=["A"]), pd.DataFrame({"c": [1.0], "gap": [1.0], "value": [1e9]}, index=["A"])
    day = {"x": close, "y": after}
    rows = [{"asOf": "2026-01-01", "picks": [{"s": "A", "price": 100.0, "cost": .3}]}]
    got = nights.score(rows, {"2026-01-01": "x", "2026-01-02": "y"}, day.get)[0]
    assert abs(got["made"] - (1.01 * 110 - 100 - .3)) < 1e-6 and got["up"] == 1
    assert "made" not in nights.score([{"asOf": "2026-01-02", "picks": rows[0]["picks"]}], {"2026-01-01": "x", "2026-01-02": "y"}, day.get)[0]


def test_no_live_list_when_it_could_not_be_bought(tmp_path, monkeypatch, capsys):
    monkeypatch.setattr(nights, "LIVE", tmp_path / "l.json")
    monkeypatch.setattr(nights, "recent", table)
    assert nights.live(pd.Timestamp("2026-03-02 15:31")) is None
    stale = lambda s: pd.DataFrame({"o": 100.0, "h": 101.0, "l": 99.0, "c": 100.0, "v": 1000.0}, index=pd.date_range("2026-03-02 09:15", periods=3, freq="5min"))
    assert nights.live(pd.Timestamp("2026-03-02 15:16"), fetch=stale) is None
    assert not (tmp_path / "l.json").exists() and "No overnight list" in capsys.readouterr().out


def test_live_list(tmp_path, monkeypatch):
    z = table(shares=400)
    monkeypatch.setattr(nights, "LIVE", tmp_path / "l.json"), monkeypatch.setattr(nights, "RECORD", tmp_path / "r.jsonl")
    monkeypatch.setattr(nights, "recent", lambda: z), monkeypatch.setattr(nights, "train", lambda q: {"sure": {}})
    def said(m, hi, lo, models, ahead, days):
        u = np.arange(len(m.s))
        assert m.traded[days[0]].all() and len(m.t) == 301
        return pd.DataFrame({"j": u, "s": m.s, "score": m.ret[days[0]], "gap": .5, "cost": .3, "open": .7, "locked": False})
    monkeypatch.setattr(nights, "opinions", said)
    def bars(s):
        last = float(z["price"][-1, int(s[1:])])
        return pd.DataFrame({"o": last, "h": last * 1.2, "l": last, "c": last * (1 + int(s[1:]) / 4000), "v": 10.0}, index=pd.date_range("2026-03-02 09:15", "2026-03-02 15:10", freq="5min"))
    got = nights.live(pd.Timestamp("2026-03-02 15:16"), fetch=bars)
    assert [p["s"] for p in got["picks"]][:2] == ["S399", "S398"] and len(got["picks"]) == 10
    nights.live(pd.Timestamp("2026-03-02 15:20"), fetch=bars)
    assert len((tmp_path / "r.jsonl").read_text().splitlines()) == 1 and json.loads((tmp_path / "l.json").read_text())["at"] == "15:20"
