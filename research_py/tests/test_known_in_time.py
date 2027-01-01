"""A list may use only what was public when it was made. Each of these failed before 1 January 2027."""
import numpy as np
import pandas as pd

from quant.bigmoves import list_day
from quant.opening import add_world


def test_the_opening_list_reads_the_us_session_before_not_the_one_still_trading():
    days = pd.to_datetime(["2024-01-03", "2024-01-04"])
    us = pd.DataFrame({"t": pd.to_datetime(["2024-01-01", "2024-01-02", "2024-01-03", "2024-01-04"]), "c": [100.0, 101.0, 50.0, 200.0]})
    got = add_world(pd.DataFrame({"t": days}), "SP500", us).set_index("t")["SP500"]
    assert abs(got["2024-01-03"] - 1) < 1e-9  # the session of the 2nd
    assert abs(got["2024-01-04"] + 50.4950495) < 1e-6  # the crash of the 3rd, known only a day later


def test_a_filing_made_after_the_evening_list_is_not_known_to_it():
    days = pd.to_datetime(["2024-01-04", "2024-01-05", "2024-01-08"]).values  # Thursday, Friday, Monday
    when = pd.Series(pd.to_datetime(["2024-01-04 16:30", "2024-01-04 22:10", "2024-01-06 11:00", "2024-01-08 21:00"]))
    assert list(list_day(when, days, overnight=False)) == [0, 1, 2, 2]
    assert list(list_day(when, days, overnight=True)) == [0, 0, 1, 2]


def test_a_list_written_after_the_next_open_is_not_kept_as_a_forecast():
    from quant.scorecard import in_time
    ist = lambda s: pd.Timestamp(s, tz="Asia/Kolkata")
    assert in_time("2026-12-31", ist("2026-12-31 22:40"))
    assert in_time("2026-12-31", ist("2027-01-01 08:30"))
    assert not in_time("2026-12-31", ist("2027-01-01 11:23"))
    assert in_time("2027-01-01", ist("2027-01-03 20:00"))  # Friday's list, made on Sunday
    assert not in_time("2027-01-01", ist("2027-01-04 09:16"))


def test_a_late_list_is_never_scored():
    from quant.scorecard import score
    late = {"list": "big rise", "asOf": "2026-12-31", "symbols": ["AAA"], "late": "written 1 January"}
    assert score([late], {"2027-01-01": None}) == []
