-- The automatic day trader. It runs in the database every minute of the trading day, so it works with every
-- computer off. It has its own pretend money, never touches anyone's practice account, and no order reaches a broker.
-- Run after site_trading.sql and site_events.sql.
--
-- Every minute it looks for signals: a gap at the open, a breakout or breakdown on heavy early volume, and the shares
-- furthest from their average price at 10:00, 11:00 and 13:00. Every signal is followed to its end, bought or not, and
-- the learner is taught by how each turned out (a ridge regression over 14 facts known at entry, updated each evening,
-- older days counting for a little less). Money goes only into signals the learner expects to gain after costs.
-- Each trade stops at 0.6 of the share's usual daily range; once it is 0.3 of the range ahead the stop moves to the
-- price paid plus costs. Everything is closed by 15:10.
--
-- Honest figures, from 59 days of 5-minute prices (7 Oct to 31 Dec 2026), each day judged by a learner taught only on
-- earlier days: all signals averaged -0.2% a trade, and the ones it chose -0.12% in days 16-35 and -0.44% (5 a day)
-- afterwards. It has NOT been shown to pick winners. Its use so far is that it trades little.
create table if not exists bot_state (id int primary key check (id = 1), active boolean not null default true,
  start numeric not null default 100000, per_trade numeric not null default 5000, day_loss numeric not null default 500,
  last_run timestamptz, note text, filings_day date);
insert into bot_state (id) values (1) on conflict do nothing;
alter table bot_state alter column day_loss set default 500;
update bot_state set day_loss = 500 where day_loss = 1000;
alter table bot_state add column if not exists learned_day date;
-- the learner: how each fact is scaled, the running sums of what it has seen, and the weights solved from them
create table if not exists bot_model (id int primary key check (id = 1), mu jsonb not null, sd jsonb not null, a jsonb not null, b jsonb not null, w jsonb not null, n int not null, days int not null);
create table if not exists bot_stocks (symbol text primary key, day date not null, atr numeric, prev numeric, v15 numeric, v30 numeric);
create table if not exists bot_day (day date not null, symbol text not null, open numeric, hi15 numeric, lo15 numeric, c15 numeric, rv15 numeric,
  hi30 numeric, lo30 numeric, c30 numeric, rv30 numeric, vw numeric, filed text, price numeric, priced_at timestamptz, primary key (day, symbol));
create table if not exists bot_trades (id bigint generated always as identity primary key, day date not null, symbol text not null, rule text not null,
  side int not null check (side in (1, -1)), qty int not null, entry numeric not null, entry_at timestamptz not null default now(),
  stop numeric not null, trail numeric, best numeric, last numeric, exit numeric, exit_at timestamptz, why text, pnl numeric,
  unique (day, symbol, rule));
alter table bot_stocks add column if not exists ret1 numeric;
alter table bot_day add column if not exists vw_at timestamptz;
alter table bot_trades add column if not exists taken boolean not null default true;
alter table bot_trades add column if not exists feats jsonb;
alter table bot_trades add column if not exists score numeric;
alter table bot_trades add column if not exists atr numeric;
alter table bot_trades drop constraint if exists bot_trades_day_symbol_rule_key;
create unique index if not exists bot_trades_signal on bot_trades (day, symbol, rule, side);
alter table bot_model enable row level security;
revoke all on bot_model from anon, authenticated;
drop function if exists bot_open(text, text, int, numeric, numeric, numeric);
drop function if exists bot_benched(text);
alter table bot_state enable row level security;
alter table bot_stocks enable row level security;
alter table bot_day enable row level security;
alter table bot_trades enable row level security;
revoke all on bot_state, bot_stocks, bot_day, bot_trades from anon, authenticated;

create or replace function bot_chart(s text, span text) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare r extensions.http_response;
begin
  perform http_set_curlopt('CURLOPT_TIMEOUT_MS', '3500');
  r := http(('GET', 'https://query1.finance.yahoo.com/v8/finance/chart/' || paper_yahoo(s) || '?' || span, array[http_header('User-Agent', 'Mozilla/5.0')], null, null)::http_request);
  if r.status <> 200 then return null; end if;
  return r.content::jsonb -> 'chart' -> 'result' -> 0;
exception when others then return null;
end $$;

-- the finished bars of a chart answer, in India time
create or replace function bot_bars(c jsonb) returns table (at timestamp, o numeric, h numeric, l numeric, c numeric, v numeric) language sql immutable as $$
  with q as (select $1 -> 'indicators' -> 'quote' -> 0 as q)
  select to_timestamp(t.v::bigint) at time zone 'Asia/Kolkata', (q.q -> 'open' ->> (t.i - 1)::int)::numeric, (q.q -> 'high' ->> (t.i - 1)::int)::numeric,
    (q.q -> 'low' ->> (t.i - 1)::int)::numeric, (q.q -> 'close' ->> (t.i - 1)::int)::numeric, coalesce((q.q -> 'volume' ->> (t.i - 1)::int)::numeric, 0)
  from q, jsonb_array_elements_text($1 -> 'timestamp') with ordinality t(v, i)
  where q.q -> 'close' ->> (t.i - 1)::int is not null and q.q -> 'open' ->> (t.i - 1)::int is not null
$$;

-- before the open: each busy share's usual daily range and usual early volume, from a month of 15-minute bars
-- shares the computer's model says not to buy
create table if not exists bot_avoid (symbol text primary key, asof date not null);
alter table bot_avoid enable row level security;
revoke all on bot_avoid from anon, authenticated;

create or replace function bot_prep(many int default 40) returns int language plpgsql security definer set search_path = public as $$
declare s record; done int := 0; today date := (now() at time zone 'Asia/Kolkata')::date; x record;
begin
  for s in select l.symbol from (select symbol from stock_list where series = 'EQ' and turnover_cr >= 5 and name <> symbol order by turnover_cr desc limit 400) l
    left join bot_stocks b using (symbol) where b.day is distinct from today limit many loop
    with bars as (select b.at::date as d, b.* from bot_bars(bot_chart(s.symbol, 'range=1mo&interval=15m')) b where b.at::date < today),
    days as (select d, max(h) as h, min(l) as l, (array_agg(c order by at desc))[1] as c,
      sum(v) filter (where at::time < '09:30') as v15, sum(v) filter (where at::time < '09:45') as v30 from bars group by d),
    ranged as (select d, c, (c / nullif(lag(c) over w, 0) - 1) * 100 as ret, v15, v30, greatest(h - l, abs(h - lag(c) over w), abs(l - lag(c) over w)) / nullif(c, 0) * 100 as tr from days window w as (order by d)),
    last14 as (select * from ranged order by d desc limit 14)
    select avg(tr) as atr, (array_agg(c order by d desc))[1] as prev, avg(v15) as v15, avg(v30) as v30, (array_agg(ret order by d desc))[1] as ret1, count(*) as n into x from last14;
    -- a share Yahoo did not answer for is kept without figures and not asked again today
    insert into bot_stocks (symbol, day, atr, prev, v15, v30, ret1) values (s.symbol, today, case when x.n >= 5 then x.atr end, x.prev, x.v15, x.v30, x.ret1)
    on conflict (symbol) do update set day = excluded.day, atr = excluded.atr, prev = excluded.prev, v15 = excluded.v15, v30 = excluded.v30, ret1 = excluded.ret1;
    done := done + 1;
  end loop;
  return done;
end $$;

-- filings made public since the last close, once a morning
create or replace function bot_filings() returns int language plpgsql security definer set search_path = public as $$
declare today date := (now() at time zone 'Asia/Kolkata')::date; since date; x jsonb; n int;
begin
  since := today - case extract(isodow from today) when 1 then 3 else 1 end;
  x := nse_get('corporate-announcements?index=equities&from_date=' || to_char(since, 'DD-MM-YYYY') || '&to_date=' || to_char(today, 'DD-MM-YYYY'));
  insert into bot_day (day, symbol, filed)
  select today, i ->> 'symbol', string_agg(distinct left(i ->> 'desc', 60), '; ') from jsonb_array_elements(x) i
  where (i ->> 'an_dt')::timestamp > since + time '15:30' and (i ->> 'an_dt')::timestamp < today + time '09:15'
    and (coalesce(i ->> 'desc', '') ~* 'financial result|outcome of board|acquisition|amalgamation|merger|scheme of arrangement|buy ?back|bonus|split|credit rating|press release'
      or coalesce(i ->> 'desc', '') || ' ' || coalesce(i ->> 'attchmntText', '') ~* 'bagging|receiving of orders|letter of award|letter of intent|order worth|order valued|new order|usfda|regulatory approval|product launch|commissioning')
    and i ->> 'symbol' is not null
  group by i ->> 'symbol'
  on conflict (day, symbol) do update set filed = excluded.filed;
  get diagnostics n = row_count;
  update bot_state set filings_day = today where id = 1;
  return n;
end $$;

-- today's bars of one share, boiled down to what the rules look at
create or replace function bot_scan(s text) returns void language plpgsql security definer set search_path = public as $$
declare today date := (now() at time zone 'Asia/Kolkata')::date; clock time := (now() at time zone 'Asia/Kolkata')::time; x record; p bot_stocks;
begin
  select * into p from bot_stocks where symbol = s;
  with bars as (select * from bot_bars(bot_chart(s, 'range=1d&interval=5m')) b where b.at::date = today)
  select (array_agg(o order by at))[1] as o,
    max(h) filter (where at::time < '09:30') as hi15, min(l) filter (where at::time < '09:30') as lo15, (array_agg(c order by at desc) filter (where at::time < '09:30'))[1] as c15, sum(v) filter (where at::time < '09:30') as v15,
    max(h) filter (where at::time < '09:45') as hi30, min(l) filter (where at::time < '09:45') as lo30, (array_agg(c order by at desc) filter (where at::time < '09:45'))[1] as c30, sum(v) filter (where at::time < '09:45') as v30,
    (array_agg(c order by at desc))[1] / nullif(sum((h + l + c) / 3 * v) / nullif(sum(v), 0), 0) * 100 - 100 as vw
  into x from bars;
  insert into bot_day (day, symbol, open) values (today, s, x.o) on conflict (day, symbol) do update set open = excluded.open;
  -- a share with no bars is marked with -1 so that it is not asked for again
  update bot_day set
    hi15 = case when clock >= '09:30' then x.hi15 else hi15 end, lo15 = case when clock >= '09:30' then x.lo15 else lo15 end, c15 = case when clock >= '09:30' then x.c15 else c15 end,
    rv15 = case when clock >= '09:30' then coalesce(x.v15 / nullif(p.v15, 0), -1) else rv15 end,
    hi30 = case when clock >= '09:45' then x.hi30 else hi30 end, lo30 = case when clock >= '09:45' then x.lo30 else lo30 end, c30 = case when clock >= '09:45' then x.c30 else c30 end,
    rv30 = case when clock >= '09:45' then coalesce(x.v30 / nullif(p.v30, 0), -1) else rv30 end,
    vw = case when clock >= '10:00' then coalesce(x.vw, 0) else vw end, vw_at = case when clock >= '10:00' then now() else vw_at end
  where day = today and symbol = s;
end $$;

-- the latest price of many shares, twenty to a request; a price more than ten minutes old is not stored
-- the day's FYERS sign-in, put here by the computer; used for prices Yahoo did not give
create table if not exists fyers_token (id int primary key default 1, app text not null, token text not null, expires timestamptz not null);
alter table fyers_token enable row level security;
revoke all on fyers_token from anon, authenticated;

create or replace function bot_fyers(shares text[]) returns int language plpgsql security definer set search_path = public, extensions as $$
declare k fyers_token; r extensions.http_response; batch text; i int; n int; total int := 0; today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  select * into k from fyers_token where id = 1 and expires > now();
  if not found then return 0; end if;
  perform http_set_curlopt('CURLOPT_TIMEOUT_MS', '3500');
  -- the free plan allows 50 requests a minute, shared with the computer: at most 10 from here
  for i in 0 .. least(9, (coalesce(array_length(shares, 1), 0) - 1) / 50) loop
    begin
      select string_agg('NSE%3A' || replace(s, '&', '%26') || '-EQ', '%2C') into batch from unnest(shares[i * 50 + 1 : i * 50 + 50]) s;
      continue when batch is null;
      r := http(('GET', 'https://api-t1.fyers.in/data/quotes?symbols=' || batch, array[http_header('Authorization', k.app || ':' || k.token)], null, null)::http_request);
      insert into bot_day (day, symbol, price, priced_at)
      select today, regexp_replace(q ->> 'n', '^NSE:|-EQ$', '', 'g'), (q -> 'v' ->> 'lp')::numeric, now() from jsonb_array_elements(r.content::jsonb -> 'd') q
      where q ->> 's' = 'ok' and (q -> 'v' ->> 'lp')::numeric > 0 and to_timestamp((q -> 'v' ->> 'tt')::bigint) > now() - interval '10 minutes'
      on conflict (day, symbol) do update set price = excluded.price, priced_at = now();
      get diagnostics n = row_count; total := total + n;
    exception when others then null;
    end;
  end loop;
  return total;
end $$;
revoke all on function bot_fyers(text[]) from public, anon, authenticated;

create or replace function bot_prices(shares text[]) returns void language plpgsql security definer set search_path = public, extensions as $$
declare r extensions.http_response; batch text; i int; today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  perform http_set_curlopt('CURLOPT_TIMEOUT_MS', '3500');
  for i in 0 .. (coalesce(array_length(shares, 1), 0) - 1) / 20 loop
    begin
      select string_agg(replace(s, '&', '%26') || '.NS', ',') into batch from unnest(shares[i * 20 + 1 : i * 20 + 20]) s;
      continue when batch is null;
      r := http(('GET', 'https://query1.finance.yahoo.com/v8/finance/spark?symbols=' || batch || '&range=1d&interval=5m', array[http_header('User-Agent', 'Mozilla/5.0')], null, null)::http_request);
      insert into bot_day (day, symbol, price, priced_at)
      select today, left(key, -3), (value ->> 'fulldayPrice')::numeric, now() from jsonb_each(r.content::jsonb)
      where value ->> 'fulldayPrice' is not null and to_timestamp((value -> 'timestamp' ->> -1)::bigint) > now() - interval '10 minutes'
      on conflict (day, symbol) do update set price = excluded.price, priced_at = now();
    exception when others then null;
    end;
  end loop;
  perform bot_fyers(array(select s from unnest(shares) s where not exists
    (select 1 from bot_day d where d.day = today and d.symbol = s and d.priced_at > now() - interval '1 minute')));
end $$;

create or replace function bot_close(tid bigint, px numeric, reason text) returns void language sql security definer set search_path = public as $$
  update bot_trades set exit = round(px * (1 - side * 0.0005), 2), exit_at = now(), why = reason, last = px,
    pnl = round(qty * side * (px * (1 - side * 0.0005) - entry) - qty * entry * 0.00106, 2)
  where id = tid and exit is null
$$;

-- solves (a + 300, except on the constant) w = b
create or replace function bot_solve(a jsonb, b jsonb) returns jsonb language plpgsql immutable as $$
declare n int := jsonb_array_length(b); m float8[]; i int; j int; k int; f float8; w float8[];
begin
  m := array_fill(0::float8, array[n, n + 1]);
  for i in 1 .. n loop
    for j in 1 .. n loop m[i][j] := (a -> (i - 1) ->> (j - 1))::float8; end loop;
    if i > 1 then m[i][i] := m[i][i] + 300; end if;
    m[i][n + 1] := (b ->> (i - 1))::float8;
  end loop;
  for k in 1 .. n loop
    for i in k + 1 .. n loop
      f := m[i][k] / m[k][k];
      for j in k .. n + 1 loop m[i][j] := m[i][j] - f * m[k][j]; end loop;
    end loop;
  end loop;
  w := array_fill(0::float8, array[n]);
  for i in reverse n .. 1 loop
    f := m[i][n + 1];
    for j in i + 1 .. n loop f := f - m[i][j] * w[j]; end loop;
    w[i] := f / m[i][i];
  end loop;
  return to_jsonb(w);
end $$;

-- each evening: what every finished signal of the day did is added to what the learner knows
create or replace function bot_learn() returns int language plpgsql security definer set search_path = public as $$
declare m bot_model; t record; na float8[]; nb float8[]; z float8[]; n int; i int; j int; y float8; seen int := 0; today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  select * into m from bot_model where id = 1 for update;
  if not found then return 0; end if;
  n := jsonb_array_length(m.b);
  na := array_fill(0::float8, array[n, n]); nb := array_fill(0::float8, array[n]); z := array_fill(0::float8, array[n]);
  for i in 1 .. n loop
    for j in 1 .. n loop na[i][j] := (m.a -> (i - 1) ->> (j - 1))::float8 * 0.98; end loop;
    nb[i] := (m.b ->> (i - 1))::float8 * 0.98;
  end loop;
  for t in select feats, greatest(-4, least(4, pnl / (qty * entry) * 100)) as y from bot_trades where day = today and exit is not null and feats is not null loop
    for i in 1 .. n loop z[i] := ((t.feats ->> (i - 1))::float8 - (m.mu ->> (i - 1))::float8) / (m.sd ->> (i - 1))::float8; end loop;
    for i in 1 .. n loop
      for j in 1 .. n loop na[i][j] := na[i][j] + z[i] * z[j]; end loop;
      nb[i] := nb[i] + z[i] * t.y;
    end loop;
    seen := seen + 1;
  end loop;
  if seen > 0 then
    update bot_model set a = to_jsonb(na), b = to_jsonb(nb), w = bot_solve(to_jsonb(na), to_jsonb(nb)), n = bot_model.n + seen, days = bot_model.days + 1 where id = 1;
  end if;
  update bot_state set learned_day = today where id = 1;
  return seen;
end $$;

-- A signal: work out what is known about it now, let the learner score it, and follow it. Money goes in only if the
-- learner expects a gain and the limits allow: 10 open at once, 15 a day, nothing after the day's loss limit.
create or replace function bot_signal(s text, r text, dir int, px numeric, rv numeric) returns boolean language plpgsql security definer set search_path = public as $$
declare st bot_state; m bot_model; p bot_stocks; d bot_day; today date := (now() at time zone 'Asia/Kolkata')::date; clock time := (now() at time zone 'Asia/Kolkata')::time;
  o numeric; vwap numeric; hi numeric; lo numeric; move numeric; mkt numeric; x float8[]; score float8 := 0; i int; fill numeric; qty int; take boolean;
begin
  if px is null or px <= 0 or exists (select 1 from bot_trades where day = today and symbol = s and rule = r and side = dir) then return false; end if;
  select * into st from bot_state where id = 1;
  select * into m from bot_model where id = 1;
  select * into p from bot_stocks where symbol = s;
  select * into d from bot_day where day = today and symbol = s;
  if p.atr is null or p.prev is null then return false; end if;
  select (array_agg(b.o order by b.at))[1], sum((b.h + b.l + b.c) / 3 * b.v) / nullif(sum(b.v), 0), max(b.h), min(b.l) into o, vwap, hi, lo
    from bot_bars(bot_chart(s, 'range=1d&interval=5m')) b where b.at::date = today and b.at <= (now() at time zone 'Asia/Kolkata') - interval '5 minutes';
  if o is null or vwap is null then return false; end if;
  -- locked at a price limit: with the move nobody is on the other side to trade with, and against it the trade could be
  -- opened but not closed again. Either way it could not happen as written down, and would teach something untrue
  move := (px / p.prev - 1) * 100;
  if ((px <= lo * 1.001 and move < 0) or (px >= hi * 0.999 and move > 0))
     and (abs(abs(move) - 5) < 0.25 or abs(abs(move) - 10) < 0.25 or abs(abs(move) - 20) < 0.25) then return false; end if;
  select percentile_cont(0.5) within group (order by y.price / nullif(k.prev, 0) - 1) * 100 into mkt
    from bot_day y join bot_stocks k using (symbol) where y.day = today and y.priced_at > now() - interval '5 minutes';
  -- the same facts, in the same order and with the same limits, as the learner was first taught on
  x := array[1, dir, (r = 'gap')::int, (r like 'break%')::int, (r like 'vwap%')::int, ln(greatest(0.2, least(20, coalesce(rv, 1))))::float8,
    greatest(-8, least(8, (o / p.prev - 1) * 100)) * dir, greatest(-10, least(10, (px / o - 1) * 100)) * dir, greatest(-8, least(8, (px / vwap - 1) * 100)) * dir,
    greatest(-10, least(10, coalesce(p.ret1, 0))) * dir, p.atr, (d.filed is not null)::int, greatest(-4, least(4, coalesce(mkt, 0))) * dir,
    extract(epoch from clock - time '09:15') / 60 / 375];
  if m.id is not null then
    for i in 1 .. jsonb_array_length(m.w) loop score := score + (m.w ->> (i - 1))::float8 * (x[i] - (m.mu ->> (i - 1))::float8) / (m.sd ->> (i - 1))::float8; end loop;
  end if;
  fill := round(px * (1 + dir * 0.0005), 2);
  qty := floor(st.per_trade / fill);
  take := st.active and m.id is not null and score > 0 and qty >= 1
    -- not chased: buying a share already 6% up lost 0.4 to 0.8% a trade in tests, surge or no surge
    and not (dir = 1 and move >= 6)
    -- not bought: on the newest list of shares likely to fall hard (sent by the computer each evening)
    -- a rule that has lost on the money already put on it (30 trades over 10 days or more, in the last 60) gets no more;
    -- its signals are still followed and learned from
    and not exists (select 1 from bot_trades h where h.rule = r and h.side = dir and h.taken and h.exit is not null and h.day >= today - 60
      having count(*) >= 30 and count(distinct h.day) >= 10 and avg(h.pnl / nullif(h.qty * h.entry, 0)) <= 0)
    and not (dir = 1 and exists (select 1 from bot_avoid a where a.symbol = s and a.asof >= today - 5))
    and (select count(*) from bot_trades where taken and exit is null) < 10
    and (select count(*) from bot_trades where taken and day = today) < 15
    and (select coalesce(sum(coalesce(pnl, bot_trades.qty * side * (last - entry))), 0) from bot_trades where taken and day = today) > -st.day_loss
    and not exists (select 1 from bot_trades where taken and day = today and symbol = s and exit is null);
  insert into bot_trades (day, symbol, rule, side, qty, entry, stop, best, last, taken, feats, score, atr)
  values (today, s, r, dir, greatest(1, qty), fill, round(fill * (1 - dir * p.atr * 0.6 / 100), 2), px, px, take, to_jsonb(x), round(score::numeric, 3), p.atr);
  return take;
end $$;

create or replace function bot_run() returns void language plpgsql security definer set search_path = public as $$
declare
  now_ist timestamp := now() at time zone 'Asia/Kolkata'; today date := now_ist::date; clock time := now_ist::time;
  st bot_state; t record; s record; wanted text[]; said text := ''; fresh constant interval := '3 minutes'; w record; since timestamptz; scanned int := 0;
begin
  if not pg_try_advisory_xact_lock(hashtext('bot_run')) then return; end if;
  select * into st from bot_state where id = 1;
  if extract(isodow from today) > 5 or clock < '08:30' or clock > '15:59' then return; end if;
  update bot_state set last_run = now() where id = 1;

  if clock < '09:15' then
    said := format('Preparing: %s shares read this minute.', bot_prep(45));
    if st.filings_day is distinct from today and clock >= '09:00' then
      begin perform bot_filings(); exception when others then said := said || ' Filings did not answer.'; end;
    end if;
    update bot_state set note = said where id = 1;
    return;
  end if;

  -- every share's price: for the open signals, and for how the market as a whole is doing
  select array_agg(symbol) into wanted from (select symbol from bot_stocks where day = today and atr is not null
    union select symbol from bot_trades where exit is null) u;
  perform bot_prices(wanted);

  -- what is open comes first: stops, breaking even, and the close of the day
  for t in select b.*, d.price, d.priced_at, k.prev from bot_trades b left join bot_day d on d.day = today and d.symbol = b.symbol left join bot_stocks k on k.symbol = b.symbol where b.exit is null loop
    if t.day < today then perform bot_close(t.id, coalesce(t.price, t.last), 'Closed late: no price at the close');
    elsif t.price is null or t.priced_at < now() - fresh then
      if clock >= '15:35' then perform bot_close(t.id, t.last, 'Closed at the last price seen'); end if;
    -- at the price limit there is nobody to trade with: it is tried again each minute, and counted at the limit after the close
    elsif clock < '15:35' and paper_stuck(case t.side when 1 then 'sell' else 'buy' end, t.price, t.prev, t.price, t.price) then
      update bot_trades set last = t.price where id = t.id;
    elsif (t.side = 1 and t.price <= t.stop) or (t.side = -1 and t.price >= t.stop) then perform bot_close(t.id, t.price, 'Stop reached');
    elsif clock >= '15:10' then perform bot_close(t.id, t.price, 'End of day');
    else
      update bot_trades set last = t.price,
        -- far enough ahead: from here it can no longer lose, costs included
        stop = case when atr is null or side * (t.price / entry - 1) * 100 < atr * 0.3 then stop
          when side = 1 then greatest(stop, round(entry * 1.0021, 2)) else least(stop, round(entry * 0.9979, 2)) end
      where id = t.id;
    end if;
  end loop;

  if clock >= '15:20' and st.learned_day is distinct from today and not exists (select 1 from bot_trades where exit is null) then
    scanned := bot_learn(); -- not inside the update: it changes the same row itself
    update bot_state set note = format('Learned from %s signals of today.', scanned) where id = 1;
    return;
  end if;
  if clock >= '15:10' then
    if st.learned_day is distinct from today then update bot_state set note = 'Closing the day.' where id = 1; end if;
    return;
  end if;

  -- preparing late, when it could not be done before the open
  if (select count(*) from bot_stocks where day = today) < 300 and clock < '13:00' then
    update bot_state set note = format('Preparing: %s more shares read.', bot_prep(45)) where id = 1;
    return;
  end if;
  if st.filings_day is distinct from today then
    begin perform bot_filings(); exception when others then said := 'Filings did not answer. '; end;
  end if;

  -- opening gaps
  if clock >= '09:20' and clock < '09:30' then
    for s in select p.symbol from bot_stocks p join bot_day d on d.day = today and d.symbol = p.symbol
      where p.day = today and p.atr is not null and d.open is null and abs(d.price / nullif(p.prev, 0) - 1) between 0.012 and 0.065
      order by abs(d.price / p.prev - 1) desc limit 60 loop
      perform bot_scan(s.symbol);
      exit when clock_timestamp() > now() + interval '20 seconds';
    end loop;
    for s in select p.symbol, d.price, d.open / nullif(p.prev, 0) - 1 as gap from bot_stocks p join bot_day d on d.day = today and d.symbol = p.symbol
      where p.day = today and d.priced_at > now() - fresh and abs(d.open / nullif(p.prev, 0) - 1) between 0.015 and 0.06 loop
      -- a fall is bought, a jump is sold short
      perform bot_signal(s.symbol, 'gap', case when s.gap < 0 then 1 else -1 end, s.price, 1);
      exit when clock_timestamp() > now() + interval '45 seconds';
    end loop;
    update bot_state set note = said || 'Looking at shares that opened far from yesterday''s close.' where id = 1;
    return;
  end if;
  if clock < '09:31' then
    update bot_state set note = said || 'Waiting for the first 15 minutes to finish.' where id = 1;
    return;
  end if;

  since := today + case when clock >= '13:00' then time '13:00' when clock >= '11:00' then time '11:00' when clock >= '10:00' then time '10:00' end;
  since := since::timestamp at time zone 'Asia/Kolkata';
  -- read today's bars, a part of the list each minute; again at 10:00, 11:00 and 13:00 for the day's average price
  for s in select p.symbol from bot_stocks p left join bot_day d on d.day = today and d.symbol = p.symbol
    where p.day = today and p.atr is not null and (d.rv15 is null
      or (clock >= '09:46' and d.rv30 is null)
      or (since is not null and now() < since + interval '15 minutes' and (d.vw_at is null or d.vw_at < since)))
    limit 130 loop
    perform bot_scan(s.symbol);
    exit when clock_timestamp() > now() + interval '25 seconds';
  end loop;

  -- breakouts and breakdowns of the early range, until 14:00: the 40 with the most unusual volume
  if clock < '14:00' then
    for s in select * from (select 'break15' as r, symbol, price, priced_at, hi15 as hi, lo15 as lo, c15 as c, open, rv15 as rv from bot_day where day = today and rv15 >= 1.5 order by rv15 desc limit 40) x
      union all select * from (select 'break30', symbol, price, priced_at, hi30, lo30, c30, open, rv30 from bot_day where day = today and rv30 >= 1.5 order by rv30 desc limit 40) y loop
      continue when s.priced_at is null or s.priced_at < now() - fresh;
      -- not chased: more than half a percent past the level is too late
      if s.c > s.open and s.price >= s.hi and s.price <= s.hi * 1.005 then perform bot_signal(s.symbol, s.r, 1, s.price, s.rv);
      elsif s.c <= s.open and s.price <= s.lo and s.price >= s.lo * 0.995 then perform bot_signal(s.symbol, s.r, -1, s.price, s.rv); end if;
      exit when clock_timestamp() > now() + interval '45 seconds';
    end loop;
  end if;

  -- furthest above and below the day's average price, both ways, at 10:00, 11:00 and 13:00
  if since is not null and now() between since + interval '4 minutes' and since + interval '20 minutes'
     and (select count(*) from bot_day where day = today and vw_at >= since) >= 250 then
    w := row(case when clock >= '13:00' then 'vwap13' when clock >= '11:00' then 'vwap11' else 'vwap10' end);
    if not exists (select 1 from bot_trades where day = today and rule = w.f1) then
      for s in select y.symbol, y.price, y.rv30, y.priced_at, d.dir from ((select * from bot_day where day = today and vw_at >= since order by vw limit 10)
        union all (select * from bot_day where day = today and vw_at >= since order by vw desc limit 10)) y cross join (values (1), (-1)) d(dir) loop
        if s.priced_at > now() - fresh then perform bot_signal(s.symbol, w.f1, s.dir, s.price, greatest(s.rv30, 0.2)); end if;
        exit when clock_timestamp() > now() + interval '50 seconds';
      end loop;
    end if;
  end if;

  update bot_state set note = said || format('Watching %s shares, %s with unusual volume. %s signals today, %s bought or sold.',
    (select count(*) from bot_day where day = today and rv15 is not null), (select count(*) from bot_day where day = today and rv15 >= 1.5),
    (select count(*) from bot_trades where day = today), (select count(*) from bot_trades where day = today and taken)) where id = 1;
end $$;

-- what the app and the dashboard show
create or replace function bot_report() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare st bot_state; today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  select * into st from bot_state where id = 1;
  return jsonb_build_object('active', st.active, 'start', st.start, 'perTrade', st.per_trade, 'dayLoss', st.day_loss, 'lastRun', st.last_run, 'note', st.note,
    'balance', st.start + coalesce((select sum(pnl) from bot_trades where taken), 0),
    'today', coalesce((select sum(coalesce(pnl, qty * side * (last - entry) - qty * entry * 0.00106)) from bot_trades where taken and day = today), 0),
    'learner', jsonb_build_object('signals', coalesce((select n from bot_model where id = 1), 0), 'days', coalesce((select days from bot_model where id = 1), 0),
      'today', (select count(*) from bot_trades where day = today), 'passed', (select count(*) from bot_trades where day = today and not taken),
      'passedAvg', (select round(avg(coalesce(pnl, qty * side * (last - entry) - qty * entry * 0.00106) / (qty * entry) * 100), 2) from bot_trades where day = today and not taken)),
    'trades', coalesce((select jsonb_agg(to_jsonb(x) order by x.open desc, x.at desc) from (select symbol, rule, side, qty, entry, stop, last, exit, why, exit is null as open,
        coalesce(pnl, round(qty * side * (last - entry) - qty * entry * 0.00106, 2)) as pnl, coalesce(exit_at, entry_at) as at, entry_at
      from bot_trades where taken and (day = today or exit is null)) x), '[]'),
    'rules', coalesce((select jsonb_agg(to_jsonb(x) order by x.rule, x.side) from (select rule, side, count(*) as n, count(*) filter (where pnl > 0) as won, sum(pnl) as pnl
      from bot_trades where taken and exit is not null group by rule, side) x), '[]'),
    'days', coalesce((select jsonb_agg(to_jsonb(x) order by x.day desc) from (select day, count(*) as n, sum(pnl) as pnl from bot_trades where taken and exit is not null group by day order by day desc limit 20) x), '[]'));
end $$;
create or replace function bot_status() returns jsonb language plpgsql stable security definer set search_path = public as $$
begin perform paper_viewer(); return bot_report(); end $$;
create or replace function bot_switch(p_on boolean) returns void language plpgsql security definer set search_path = public as $$
begin perform paper_viewer(); update bot_state set active = coalesce(p_on, active) where id = 1; end $$;

do $$
declare f regprocedure;
begin
  for f in select oid from pg_proc where pronamespace = 'public'::regnamespace and proname like 'bot\_%' loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
  end loop;
end $$;
grant execute on function bot_status(), bot_switch(boolean) to authenticated;
grant execute on function bot_report() to service_role;

-- every minute from 8:30 to 15:59 India time (3:00 to 10:29 UTC)
select cron.schedule('algoveda-bot', '* 3-10 * * 1-5', 'set statement_timeout = ''58s''; select public.bot_run()');
NOTIFY pgrst, 'reload schema';
