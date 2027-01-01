"""A download that failed must be noticed and asked for again."""
import io
import json

import pandas as pd

import quant.events_deep as deep
import quant.global_data as world


def test_a_day_of_bulk_deals_that_did_not_answer_is_asked_for_again(monkeypatch, tmp_path):
    file = tmp_path / "deals.csv.gz"
    today = pd.Timestamp.today().normalize()
    days = pd.bdate_range(end=today, periods=4)
    pd.DataFrame([(str(d.date()), "AAA", "X", "BUY", 1, 1.0) for d in days[[0, 2]]], columns=["day", "symbol", "client", "side", "qty", "price"]).to_csv(file, index=False)
    asked = []

    def answer(request, timeout):
        asked.append(request.full_url)
        return io.BytesIO(json.dumps({"data": [{"BD_SYMBOL": "BBB", "BD_CLIENT_NAME": "Y", "BD_BUY_SELL": "SELL", "BD_QTY_TRD": 2, "BD_TP_WATP": 3.0}]}).encode())

    monkeypatch.setattr(deep, "DEALS", file)
    monkeypatch.setattr(deep.urllib.request, "urlopen", answer)
    monkeypatch.setattr(deep.time, "sleep", lambda s: None)
    got = deep.deals(update=True)
    assert any(f"{days[1]:%d-%m-%Y}" in u for u in asked), "the day skipped between two good ones"
    assert not any(f"{days[2]:%d-%m-%Y}" in u for u in asked), "a day already held is not asked for twice"
    assert str(days[1].date()) in set(got["day"]) and list(got["day"]) == sorted(got["day"])


def test_world_markets_count_what_failed(monkeypatch, tmp_path):
    monkeypatch.setattr(world, "OUT", tmp_path)
    monkeypatch.setattr(world.yf, "download", lambda *a, **k: pd.DataFrame({"Close": []}))
    assert world.main() == len(world.SERIES)
