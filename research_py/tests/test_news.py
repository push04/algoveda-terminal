import json

import numpy as np
import pandas as pd

from quant.kaggle_factors import plain
from quant.news_years import first_open
from quant.old_news import as_written, parse
from quant.swing import expected


def test_sitemap_gives_time_number_and_headline():
    d = parse('<url><loc>https://economictimes.indiatimes.com/markets/stocks/news/acme-wins-big-order/articleshow/55.cms</loc> <lastmod>2016-11-03T15:16:14+05:30</lastmod></url>'
              '<url><loc>https://www.moneycontrol.com/news/business/acme-profit-falls-9-7112111.html</loc><lastmod>2021-06-25T20:37:28+05:30</lastmod></url>'
              '<url><loc>https://www.moneycontrol.com/news/</loc><lastmod>2021-06-25T20:37:28+05:30</lastmod></url>')
    assert d.title.tolist() == ["acme wins big order", "acme profit falls 9"]
    assert d.id.tolist() == [55, 7112111]
    assert str(d["at"].iloc[0]) == "2016-11-03 09:46:14+00:00"


def test_story_changed_long_after_it_was_written_is_left_out():
    at = pd.date_range("2021-06-01", periods=60, freq="10min", tz="UTC").to_series(index=range(60))
    at[30] += pd.Timedelta(days=9)
    d = pd.DataFrame({"at": at, "id": range(60)})
    assert as_written(d).id.tolist() == [i for i in range(60) if i != 30]


def test_story_goes_to_the_first_opening_after_it():
    days = pd.DatetimeIndex(["2026-12-31", "2027-01-04", "2027-01-05"])
    at = pd.Series(["2026-12-31T03:40:00+00:00", "2026-12-31T03:50:00+00:00", "2027-01-02T10:00:00+00:00", "2027-01-04T09:00:00+00:00"])  # 09:10, 09:20, a Saturday, 14:30
    assert first_open(at, days).tolist() == [0, 1, 1, 2]


def test_expected_swing_grows_with_past_swing():
    calm, wild = (expected([np.array([v])] * 3)[0] for v in (.01, .03))
    assert 4 < calm < wild < 20


def test_json_has_no_nan():
    assert json.loads(plain({"a": [1.5, float("nan")], "b": {"c": float("inf")}})) == {"a": [1.5, None], "b": {"c": None}}
