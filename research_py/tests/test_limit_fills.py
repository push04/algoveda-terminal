"""The practice account must not sell a share locked at its lower limit, or buy one locked at its upper limit.

Runs the SQL of the repository inside a transaction on the real database that is always rolled back, on a made-up
owner and a made-up share. Only when asked for:  ALGOVEDA_DB_TEST=1 python -m pytest research_py/tests/test_limit_fills.py"""
import os
import re
from pathlib import Path

import pytest

pytestmark = pytest.mark.skipif(os.environ.get("ALGOVEDA_DB_TEST") != "1", reason="needs the database; set ALGOVEDA_DB_TEST=1")
SQL = Path(__file__).resolve().parents[2] / "src/pulse/db"


def function(file, name):
    text = (SQL / file).read_text(encoding="utf-8")
    return re.search(rf"create or replace function {name}\(.*?\n(?:end )?\$\$;", text, re.S)[0]


@pytest.fixture
def db():
    import psycopg
    env = dict(re.findall(r"^([A-Z_0-9]+)=(.*?)\s*$", (SQL.parents[2] / ".env").read_text(encoding="utf-8"), re.M))
    ref = re.search(r"//([a-z]+)\.", env["SUPABASE_URL"])[1]
    c = psycopg.connect(host=f"db.{ref}.supabase.co", user="postgres", password=env["SUPABASE_DB_PASSWORD"].strip("\"'"), dbname="postgres", sslmode="require", connect_timeout=10)
    try:
        c.execute("set local lock_timeout = '3s'")
        yield c
    finally:
        c.rollback()
        c.close()


def fill(c, side, price, prev, high, low, kind="market", trigger=None):
    c.execute("delete from paper_orders where owner = 'zz-test'")
    c.execute("delete from paper_account where owner = 'zz-test'")
    c.execute("insert into paper_account (owner, id, cash, start) values ('zz-test', 1, 100000, 100000)")
    c.execute("insert into paper_quotes values ('ZZTEST', 'Made up', %s, %s, %s, %s, now(), now()) on conflict (symbol) do update set price = excluded.price, prev = excluded.prev, high = excluded.high, low = excluded.low, market_at = now(), fetched_at = now()", (price, prev, high, low))
    if side == "sell":
        c.execute("insert into paper_orders (owner, symbol, side, kind, qty, status, price, charges, filled_at) values ('zz-test', 'ZZTEST', 'buy', 'market', 10, 'filled', 100, 1, now() - interval '1 day')")
    oid = c.execute("insert into paper_orders (owner, symbol, side, kind, trigger, qty) values ('zz-test', 'ZZTEST', %s, %s, %s, 10) returning id", (side, kind, trigger)).fetchone()[0]
    c.execute("select paper_fill(%s)", (oid,))
    return c.execute("select status from paper_orders where id = %s", (oid,)).fetchone()[0]


def test_an_order_stuck_at_the_limit_waits(db):
    db.execute("create or replace function paper_live(q paper_quotes) returns boolean language sql stable as 'select true'")
    locked = dict(price=14.13, prev=15.70, high=14.31, low=14.13, kind="stop", trigger=15.0)  # 1 January 2027, a real case
    if os.environ.get("ALGOVEDA_DB_TEST_OLD") != "1":
        db.execute(function("site_trading.sql", "paper_stuck"))
        db.execute(function("site_trading.sql", "paper_fill"))
    assert fill(db, "sell", **locked) == "open"
    assert fill(db, "sell", **{**locked, "price": 14.20}) == "filled", "off the limit it trades"
    assert fill(db, "buy", 105, 100, 105, 99) == "open", "locked at the upper limit"
    assert fill(db, "sell", 105, 100, 105, 99) == "filled", "selling there is easy"
    assert fill(db, "buy", 95, 100, 101, 95) == "filled", "buying at the lower limit is easy"
    assert fill(db, "sell", 93, 100, 101, 93) == "filled", "a fall that is not a limit"


def signal(c, side, price, prev, high, low):
    c.execute("delete from bot_trades where symbol = 'ZZTEST'")
    c.execute("insert into bot_stocks (symbol, day, atr, prev, ret1) values ('ZZTEST', (now() at time zone 'Asia/Kolkata')::date, 3, %s, 0) on conflict (symbol) do update set prev = excluded.prev", (prev,))
    c.execute("create or replace function bot_chart(s text, span text) returns jsonb language sql as $$ select '{}'::jsonb $$")
    c.execute(f"""create or replace function bot_bars(c jsonb) returns table (at timestamp, o numeric, h numeric, l numeric, c numeric, v numeric) language sql as $$
      select (now() at time zone 'Asia/Kolkata') - interval '10 minutes', {prev}::numeric, {high}::numeric, {low}::numeric, {price}::numeric, 1000::numeric $$""")
    c.execute("select bot_signal('ZZTEST', 'vwap11', %s, %s, 1)", (side, price))
    return c.execute("select count(*) from bot_trades where symbol = 'ZZTEST'").fetchone()[0]


def test_the_trader_takes_no_signal_on_a_locked_share(db):
    if os.environ.get("ALGOVEDA_DB_TEST_OLD") != "1":
        db.execute(function("site_bot.sql", "bot_signal"))
    for side in (1, -1):
        assert signal(db, side, 80, 100, 99, 80) == 0, f"at the lower limit, side {side}"
        assert signal(db, side, 105, 100, 105, 99) == 0, f"at the upper limit, side {side}"
        assert signal(db, side, 97, 100, 101, 96) == 1, "a share that trades is followed"


def test_the_traders_functions_still_compile(db):
    db.execute(function("site_trading.sql", "paper_stuck"))
    db.execute(function("site_bot.sql", "bot_run"))
    db.execute("select bot_run()")
