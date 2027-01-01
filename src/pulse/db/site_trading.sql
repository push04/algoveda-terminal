-- Practice trading that runs entirely in the database, so it works from a phone with every computer off.
-- The database fetches the price itself (the page cannot name its own price), fills orders, watches
-- stop-losses and targets every minute of the trading day, and keeps the account. No real orders exist here.
create extension if not exists http with schema extensions;
create extension if not exists pg_cron;

create table if not exists paper_account (id int primary key check (id = 1), start numeric not null, cash numeric not null);
insert into paper_account values (1, 100000, 100000) on conflict do nothing;
create table if not exists paper_orders (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  symbol text not null, side text not null check (side in ('buy', 'sell')),
  kind text not null check (kind in ('market', 'limit', 'stop')),
  trigger numeric, qty int not null check (qty between 1 and 1000000),
  stop_pct numeric, target_pct numeric, grp bigint,
  status text not null default 'open' check (status in ('open', 'filled', 'cancelled', 'rejected')),
  filled_at timestamptz, price numeric, charges numeric, note text
);
create table if not exists paper_quotes (symbol text primary key, name text, price numeric not null, prev numeric, high numeric, low numeric, market_at timestamptz, fetched_at timestamptz not null default now());
create table if not exists paper_history (day date primary key, equity numeric not null);
create table if not exists paper_watch (symbol text primary key);
-- US shares are written "US:AAPL" everywhere and are traded from their own dollar account (id 2)
alter table paper_account drop constraint if exists paper_account_id_check;
alter table paper_account add constraint paper_account_id_check check (id in (1, 2));
insert into paper_account values (2, 10000, 10000) on conflict do nothing;
alter table paper_history add column if not exists market text not null default 'in';

-- Each login added with `npm run site-add` practises with its own money. owner is that login's name; the main login and
-- this computer use ''. The name comes from the signed sign-in token, which only the secret key can set.
alter table paper_account add column if not exists owner text not null default '';
alter table paper_orders add column if not exists owner text not null default '';
alter table paper_history add column if not exists owner text not null default '';
alter table paper_watch add column if not exists owner text not null default '';
alter table paper_account drop constraint if exists paper_account_pkey;
alter table paper_account add constraint paper_account_pkey primary key (owner, id);
alter table paper_history drop constraint if exists paper_history_pkey;
alter table paper_history add constraint paper_history_pkey primary key (owner, day, market);
alter table paper_watch drop constraint if exists paper_watch_pkey;
alter table paper_watch add constraint paper_watch_pkey primary key (owner, symbol);
create or replace function paper_owner() returns text language sql stable as $$ select coalesce(auth.jwt() -> 'app_metadata' ->> 'book', '') $$;

create or replace function paper_us(s text) returns boolean language sql immutable as $$ select coalesce(s like 'US:%', false) $$;
create or replace function paper_ok(s text) returns boolean language sql immutable as $$
  select coalesce(s ~ '^([A-Z0-9&-]{1,20}|US:[A-Z0-9.-]{1,10})$', false)
$$;
-- every share NSE lists, main board and SME (filled by site_stocks.sql)
create table if not exists stock_list (symbol text primary key, name text not null, series text, close numeric, prev numeric, volume bigint, turnover_cr numeric, deliv_pct numeric, day date);
-- the name Yahoo knows it by; it files SME shares under SYMBOL-SM
create or replace function paper_yahoo(s text) returns text language sql stable security definer set search_path = public as $$
  select case when s like 'US:%' then replace(substr(s, 4), '.', '-')
    else replace(s, '&', '%26') || case when exists (select 1 from stock_list l where l.symbol = s and l.series in ('SM', 'ST')) then '-SM' else '' end || '.NS' end
$$;

-- what the news reading said would rise or fall, kept so it can be checked against what happened
create table if not exists paper_calls (news_id text, symbol text, dir int not null check (dir in (1, -1)), title text, at timestamptz not null default now(), price numeric, later numeric, primary key (news_id, symbol));

create or replace function paper_viewer() returns void language plpgsql stable as $$
begin
  if not coalesce((auth.jwt() -> 'app_metadata' ->> 'site_viewer')::boolean, false) then raise exception 'Not signed in'; end if;
end $$;

create or replace function paper_fetch(s text, max_age interval default '20 seconds') returns paper_quotes
language plpgsql security definer set search_path = public, extensions as $$
declare q paper_quotes; r extensions.http_response; m jsonb;
begin
  if not paper_ok(s) then raise exception 'Unknown stock'; end if;
  select * into q from paper_quotes where symbol = s;
  if found and q.fetched_at > now() - max_age then return q; end if;
  begin
    perform http_set_curlopt('CURLOPT_TIMEOUT_MS', '3500');
    r := http(('GET', 'https://query1.finance.yahoo.com/v8/finance/chart/' || paper_yahoo(s) || '?interval=1d&range=1d', array[http_header('User-Agent', 'Mozilla/5.0')], null, null)::http_request);
    if r.status <> 200 then return q; end if;
    m := r.content::jsonb -> 'chart' -> 'result' -> 0 -> 'meta';
    if m ->> 'regularMarketPrice' is null then return q; end if;
    insert into paper_quotes values (s, m ->> 'longName', (m ->> 'regularMarketPrice')::numeric, (m ->> 'chartPreviousClose')::numeric,
      (m ->> 'regularMarketDayHigh')::numeric, (m ->> 'regularMarketDayLow')::numeric, to_timestamp((m ->> 'regularMarketTime')::bigint), now())
    on conflict (symbol) do update set name = excluded.name, price = excluded.price, prev = excluded.prev, high = excluded.high, low = excluded.low, market_at = excluded.market_at, fetched_at = now()
    returning * into q;
  exception when others then return q; -- no price now: orders simply wait
  end;
  return q;
end $$;

-- trading now: inside market hours and with a price from the last few minutes, which also covers holidays
create or replace function paper_live(q paper_quotes) returns boolean language sql stable as $$
  select coalesce(q.market_at > now() - interval '20 minutes' and case when paper_us(q.symbol)
    then extract(isodow from now() at time zone 'America/New_York') < 6 and (now() at time zone 'America/New_York')::time between '09:30' and '16:00'
    else extract(isodow from now() at time zone 'Asia/Kolkata') < 6 and (now() at time zone 'Asia/Kolkata')::time between '09:15' and '15:30' end, false)
$$;

-- stuck at the day's price limit: nobody sells at the upper one and nobody buys at the lower one, so an order on that
-- side waits. hi and lo are the day's own high and low; a price that has come off the limit trades again
create or replace function paper_stuck(side text, px numeric, prev numeric, hi numeric, lo numeric) returns boolean language sql immutable as $$
  select coalesce(case side when 'buy' then px >= hi else px <= lo end
    and exists (select 1 from unnest(array[2, 5, 10, 20]) k where abs(px - prev * (1 + case side when 'buy' then k else -k end / 100.0)) <= greatest(0.06, px * 0.0012)), false)
$$;

drop function if exists paper_held(text);
create or replace function paper_held(s text, who text) returns bigint language sql stable security definer set search_path = public as $$
  select coalesce(sum(case side when 'buy' then qty else -qty end), 0) from paper_orders where symbol = s and owner = who and status = 'filled'
$$;

-- Splits and bonus issues. site_events.sql fills stock_events from NSE.
create table if not exists stock_events (symbol text not null, day date not null, kind text not null, detail text not null, primary key (symbol, day, kind, detail));
create table if not exists paper_adjusted (owner text not null, symbol text not null, day date not null, ratio numeric not null, at timestamptz not null default now(), primary key (owner, symbol, day));
alter table paper_adjusted enable row level security;
revoke all on paper_adjusted from anon, authenticated;

-- how many shares one share becomes, from NSE's wording; 1 when it is not of a kind that is understood
create or replace function paper_ratio(detail text, what text) returns numeric language plpgsql immutable as $$
declare a numeric; b numeric;
begin
  if what = 'split' and detail ~* '(split|sub-?division)' then
    a := (regexp_match(detail, 'from\s+r[se]\.?\s*([0-9]+(?:\.[0-9]+)?)', 'i'))[1];
    b := (regexp_match(detail, '\mto\s+r[se]\.?\s*([0-9]+(?:\.[0-9]+)?)', 'i'))[1];
    if a > b and b > 0 then return a / b; end if;
  elsif what = 'bonus' and detail ~* 'bonus' and detail !~* '(debenture|preference|ncrps|dvr)' then
    a := (regexp_match(detail, 'bonus[^0-9]*([0-9]+)\s*:\s*[0-9]+', 'i'))[1];
    b := (regexp_match(detail, 'bonus[^0-9]*[0-9]+\s*:\s*([0-9]+)', 'i'))[1];
    if a > 0 and b > 0 then return 1 + a / b; end if;
  end if;
  return 1;
end $$;

-- Once per login, share and ex date, as soon as a price from that day exists and before any order is judged against it:
-- the extra shares are entered as bought for nothing, so what was paid stays the same and the average falls, and the
-- prices and numbers of waiting orders move by the same ratio. Fractions of a share are dropped.
create or replace function paper_adjust(s text) returns void language plpgsql security definer set search_path = public as $$
declare e record; h record; q paper_quotes; began timestamptz; have bigint; extra bigint; m numeric; today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  for e in select day, max(paper_ratio(detail, 'split')) as split, max(paper_ratio(detail, 'bonus')) as bonus from stock_events
    where symbol = s and kind in ('split', 'bonus') and day between today - 7 and today group by day order by day loop
    m := e.split * e.bonus;
    continue when m <= 1;
    select * into q from paper_quotes where symbol = s;
    continue when not found or coalesce((q.market_at at time zone 'Asia/Kolkata')::date < e.day, true);
    began := e.day::timestamp at time zone 'Asia/Kolkata';
    for h in select distinct owner from paper_orders where symbol = s order by owner loop
      perform 1 from paper_account where owner = h.owner and id = 1 for update;
      insert into paper_adjusted (owner, symbol, day, ratio) values (h.owner, s, e.day, m) on conflict do nothing;
      continue when not found;
      select least(paper_held(s, h.owner), coalesce(sum(case side when 'buy' then qty else -qty end), 0)) into have
        from paper_orders where owner = h.owner and symbol = s and status = 'filled' and filled_at < began;
      extra := floor(greatest(have, 0) * m) - greatest(have, 0);
      if extra > 0 then
        insert into paper_orders (owner, symbol, side, kind, qty, status, filled_at, price, charges, note)
        values (h.owner, s, 'buy', 'market', least(extra, 1000000), 'filled', now(), 0, 0,
          case when e.split > 1 and e.bonus > 1 then 'Split and bonus' when e.split > 1 then 'Split' else 'Bonus shares' end);
      end if;
      -- stop-losses and targets were worked out from the old price however lately; other orders only if placed before the day
      update paper_orders set qty = least(1000000, greatest(1, floor(qty * m))), trigger = round(trigger / m, 2)
        where owner = h.owner and symbol = s and status = 'open' and (created_at < began or (side = 'sell' and note in ('Stop-loss', 'Target')));
    end loop;
  end loop;
end $$;

-- a share with a split or bonus due has its price read first, then its holdings adjusted
create or replace function paper_due(s text) returns void language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from stock_events where symbol = s and kind in ('split', 'bonus') and day between (now() at time zone 'Asia/Kolkata')::date - 7 and (now() at time zone 'Asia/Kolkata')::date) then
    perform paper_fetch(s, '45 seconds');
    perform paper_adjust(s);
  end if;
end $$;

create or replace function paper_fill(oid bigint) returns void language plpgsql security definer set search_path = public as $$
declare o paper_orders; q paper_quotes; a paper_account; px numeric; fee numeric;
begin
  select * into o from paper_orders where id = oid and status = 'open';
  if not found then return; end if;
  perform paper_due(o.symbol);
  select * into a from paper_account where owner = o.owner and id = case when paper_us(o.symbol) then 2 else 1 end for update; -- one fill at a time
  select * into o from paper_orders where id = oid and status = 'open';
  if not found then return; end if;
  q := paper_fetch(o.symbol);
  if not paper_live(q) then return; end if;
  if not paper_us(o.symbol) and paper_stuck(o.side, q.price, q.prev, q.high, q.low) then return; end if;
  if o.kind = 'limit' and not (case o.side when 'buy' then q.price <= o.trigger else q.price >= o.trigger end) then return; end if;
  if o.kind = 'stop' and not (case o.side when 'buy' then q.price >= o.trigger else q.price <= o.trigger end) then return; end if;
  -- a little worse than the quoted price, and about what delivery charges and taxes come to
  px := round(q.price * case when o.kind = 'limit' then 1 when o.side = 'buy' then 1.0005 else 0.9995 end, 2);
  fee := round(px * o.qty * case when paper_us(o.symbol) then 0.0005 else 0.0012 end, 2);
  if o.side = 'buy' and a.cash < px * o.qty + fee then
    update paper_orders set status = 'rejected', note = 'Not enough cash' where id = oid; return;
  end if;
  if o.side = 'sell' and o.qty > paper_held(o.symbol, o.owner) then
    update paper_orders set status = 'rejected', note = 'You do not hold that many' where id = oid; return;
  end if;
  update paper_account set cash = cash + case o.side when 'buy' then -(px * o.qty + fee) else px * o.qty - fee end where owner = a.owner and id = a.id;
  update paper_orders set status = 'filled', filled_at = now(), price = px, charges = fee where id = oid;
  if o.side = 'buy' then
    if o.stop_pct is not null then
      insert into paper_orders (owner, symbol, side, kind, trigger, qty, grp, note) values (o.owner, o.symbol, 'sell', 'stop', round(px * (1 - o.stop_pct / 100), 2), o.qty, o.id, 'Stop-loss');
    end if;
    if o.target_pct is not null then
      insert into paper_orders (owner, symbol, side, kind, trigger, qty, grp, note) values (o.owner, o.symbol, 'sell', 'limit', round(px * (1 + o.target_pct / 100), 2), o.qty, o.id, 'Target');
    end if;
  else
    -- the other exit of the same purchase, and any exit for shares no longer held
    update paper_orders set status = 'cancelled' where status = 'open' and owner = o.owner and symbol = o.symbol and grp is not null and (grp = o.grp or qty > paper_held(o.symbol, o.owner));
  end if;
end $$;

create or replace function paper_run(many int default 12) returns void language plpgsql security definer set search_path = public as $$
declare r record; q paper_quotes; worth numeric; c paper_calls;
begin
  -- shares held through a split or bonus, whether or not an order is waiting on them
  for r in select distinct e.symbol from stock_events e where e.kind in ('split', 'bonus') and e.day between (now() at time zone 'Asia/Kolkata')::date - 7 and (now() at time zone 'Asia/Kolkata')::date
    and exists (select 1 from paper_orders o where o.symbol = e.symbol) loop perform paper_due(r.symbol); end loop;
  -- the longest unchecked price first, so with more open orders than `many` none is left waiting for ever
  for r in select o.id from paper_orders o left join paper_quotes p using (symbol) where o.status = 'open' order by p.fetched_at nulls first, o.id limit many loop perform paper_fill(r.id); end loop;
  for r in select w.symbol from (
      select symbol from paper_orders group by owner, symbol having sum(case when status = 'filled' then case side when 'buy' then qty else -qty end else 0 end) > 0 or bool_or(status = 'open')
      union select symbol from paper_watch) w
    left join paper_quotes p using (symbol) order by p.fetched_at nulls first limit many
  loop perform paper_fetch(r.symbol, '45 seconds'); end loop;
  for r in select owner, id, cash, case id when 2 then 'us' else 'in' end as market from paper_account loop
    select r.cash + coalesce((select sum(h.n * p.price) from (select symbol, sum(case side when 'buy' then qty else -qty end) n from paper_orders where owner = r.owner and status = 'filled' and paper_us(symbol) = (r.id = 2) group by symbol) h join paper_quotes p using (symbol) where h.n > 0), 0) into worth;
    insert into paper_history (owner, day, equity, market) values (r.owner, (now() at time zone case r.id when 2 then 'America/New_York' else 'Asia/Kolkata' end)::date, round(worth, 2), r.market)
    on conflict (owner, day, market) do update set equity = excluded.equity;
  end loop;
  -- the price when a call was made, then the close of a later day
  for c in select * from paper_calls where price is null and at > now() - interval '1 day' order by at desc limit 10 loop
    q := paper_fetch(c.symbol, '2 minutes');
    update paper_calls set price = q.price where news_id = c.news_id and symbol = c.symbol;
  end loop;
  for c in select * from paper_calls where price is not null and later is null and at < now() - interval '18 hours' order by at limit 8 loop
    q := paper_fetch(c.symbol, '10 minutes');
    -- in brackets, or the block would end at the first "then" inside the case
    if ((q.market_at at time zone case when paper_us(c.symbol) then 'America/New_York' else 'Asia/Kolkata' end)::date > (c.at at time zone case when paper_us(c.symbol) then 'America/New_York' else 'Asia/Kolkata' end)::date
       and (q.market_at at time zone case when paper_us(c.symbol) then 'America/New_York' else 'Asia/Kolkata' end)::time >= case when paper_us(c.symbol) then time '15:55' else time '15:25' end) then
      update paper_calls set later = q.price where news_id = c.news_id and symbol = c.symbol;
    end if;
  end loop;
end $$;

-- what the website may call
create or replace function paper_refresh() returns void language plpgsql security definer set search_path = public as $$
begin perform paper_viewer(); perform paper_run(12); end $$;

create or replace function paper_quote(s text) returns jsonb language plpgsql security definer set search_path = public as $$
declare q paper_quotes;
begin
  perform paper_viewer();
  q := paper_fetch(upper(s));
  if q.symbol is null then raise exception 'No price found for that stock'; end if;
  return to_jsonb(q) || jsonb_build_object('live', paper_live(q));
end $$;

create or replace function paper_chart(s text) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare r extensions.http_response; res jsonb;
begin
  perform paper_viewer();
  if not paper_ok(upper(s)) then raise exception 'Unknown stock'; end if;
  perform http_set_curlopt('CURLOPT_TIMEOUT_MS', '5000');
  r := http(('GET', 'https://query1.finance.yahoo.com/v8/finance/chart/' || paper_yahoo(upper(s)) || '?interval=1d&range=6mo', array[http_header('User-Agent', 'Mozilla/5.0')], null, null)::http_request);
  if r.status <> 200 then return '[]'; end if;
  res := r.content::jsonb -> 'chart' -> 'result' -> 0;
  return coalesce((select jsonb_agg(jsonb_build_array(to_char(to_timestamp(t.v::bigint) at time zone 'Asia/Kolkata', 'YYYY-MM-DD'), round(c.v::numeric, 2)) order by t.i)
    from jsonb_array_elements_text(res -> 'timestamp') with ordinality t(v, i)
    join jsonb_array_elements_text(res -> 'indicators' -> 'quote' -> 0 -> 'close') with ordinality c(v, i) using (i) where c.v is not null), '[]');
end $$;

-- five years of closes and volumes for the stock page
create or replace function paper_bars(s text) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare r extensions.http_response; res jsonb;
begin
  perform paper_viewer();
  if not paper_ok(upper(s)) then raise exception 'Unknown stock'; end if;
  perform http_set_curlopt('CURLOPT_TIMEOUT_MS', '6000');
  r := http(('GET', 'https://query1.finance.yahoo.com/v8/finance/chart/' || paper_yahoo(upper(s)) || '?interval=1d&range=5y', array[http_header('User-Agent', 'Mozilla/5.0')], null, null)::http_request);
  if r.status <> 200 then return '[]'; end if;
  res := r.content::jsonb -> 'chart' -> 'result' -> 0;
  return coalesce((select jsonb_agg(jsonb_build_array(to_char(to_timestamp(t.v::bigint) at time zone 'Asia/Kolkata', 'YYYY-MM-DD'), round(c.v::numeric, 2), coalesce(v.v::numeric, 0)) order by t.i)
    from jsonb_array_elements_text(res -> 'timestamp') with ordinality t(v, i)
    join jsonb_array_elements_text(res -> 'indicators' -> 'quote' -> 0 -> 'close') with ordinality c(v, i) using (i)
    join jsonb_array_elements_text(res -> 'indicators' -> 'quote' -> 0 -> 'volume') with ordinality v(v, i) using (i) where c.v is not null), '[]');
end $$;

create or replace function paper_place(p_symbol text, p_side text, p_qty int, p_kind text default 'market', p_trigger numeric default null, p_stop numeric default null, p_target numeric default null)
returns text language plpgsql security definer set search_path = public as $$
declare q paper_quotes; oid bigint; o paper_orders;
begin
  perform paper_viewer();
  p_symbol := upper(trim(p_symbol));
  if p_qty is null or p_qty < 1 or p_qty > 1000000 then raise exception 'Enter a number of shares'; end if;
  if p_kind <> 'market' and not coalesce(p_trigger > 0, false) then raise exception 'Enter the price for this kind of order'; end if;
  if (p_stop is not null and not (p_stop > 0 and p_stop < 90)) or (p_target is not null and not (p_target > 0 and p_target < 500)) then raise exception 'Stop-loss is 0 to 90%%, target 0 to 500%%'; end if;
  if (select count(*) from paper_orders where status = 'open' and owner = paper_owner()) >= 60 then raise exception 'Too many orders are waiting. Cancel some'; end if;
  q := paper_fetch(p_symbol);
  if q.symbol is null then raise exception 'No price found for %', p_symbol; end if;
  insert into paper_orders (owner, symbol, side, kind, trigger, qty, stop_pct, target_pct)
  values (paper_owner(), p_symbol, p_side, p_kind, case when p_kind = 'market' then null else p_trigger end, p_qty, case when p_side = 'buy' then p_stop end, case when p_side = 'buy' then p_target end) returning id into oid;
  perform paper_fill(oid);
  select * into o from paper_orders where id = oid;
  if o.status = 'filled' then return format('Done: %s %s %s at %s', case o.side when 'buy' then 'bought' else 'sold' end, o.qty, o.symbol, o.price); end if;
  if o.status = 'rejected' then return 'Not done: ' || o.note; end if;
  if o.kind = 'market' then return 'Waiting: the market is closed, so this fills soon after it next opens'; end if;
  return 'Waiting: fills when the price is reached';
end $$;

-- "Sell when it is so many per cent up (or down)", for shares already held and for buys still waiting. The percentage is
-- counted from the average price paid. It replaces any earlier such order for that share; leaving both empty removes them.
create or replace function paper_exits(p_symbol text, p_target numeric default null, p_stop numeric default null)
returns text language plpgsql security definer set search_path = public as $$
declare who text; held bigint := 0; cost numeric := 0; waiting int; r record; first_id bigint; second_id bigint; said text := '';
begin
  perform paper_viewer();
  who := paper_owner();
  p_symbol := upper(trim(p_symbol));
  if (p_stop is not null and not (p_stop > 0 and p_stop < 90)) or (p_target is not null and not (p_target > 0 and p_target < 500)) then raise exception 'Stop-loss is 0 to 90%%, target 0 to 500%%'; end if;
  perform paper_due(p_symbol);
  -- not while a fill is changing what is held
  perform 1 from paper_account where owner = who and id = case when paper_us(p_symbol) then 2 else 1 end for update;
  for r in select side, qty, price, charges from paper_orders where owner = who and symbol = p_symbol and status = 'filled' order by filled_at, id loop
    if r.side = 'buy' then held := held + r.qty; cost := cost + r.qty * r.price + coalesce(r.charges, 0);
    elsif held > 0 then cost := cost - cost / held * r.qty; held := held - r.qty;
    end if;
  end loop;
  update paper_orders set target_pct = p_target, stop_pct = p_stop where owner = who and symbol = p_symbol and side = 'buy' and status = 'open';
  get diagnostics waiting = row_count;
  if held <= 0 and waiting = 0 then raise exception 'You neither hold nor are buying %', p_symbol; end if;
  update paper_orders set status = 'cancelled' where owner = who and symbol = p_symbol and side = 'sell' and status = 'open' and grp is not null;
  if p_target is null and p_stop is null then return format('%s: automatic selling removed', p_symbol); end if;
  if held > 0 then
    if p_target is not null then
      insert into paper_orders (owner, symbol, side, kind, trigger, qty, note) values (who, p_symbol, 'sell', 'limit', round(cost / held * (1 + p_target / 100), 2), held, 'Target') returning id into first_id;
      update paper_orders set grp = first_id where id = first_id;
      said := format(' sells %s at %s or higher.', held, round(cost / held * (1 + p_target / 100), 2));
    end if;
    if p_stop is not null then
      insert into paper_orders (owner, symbol, side, kind, trigger, qty, note) values (who, p_symbol, 'sell', 'stop', round(cost / held * (1 - p_stop / 100), 2), held, 'Stop-loss') returning id into second_id;
      update paper_orders set grp = coalesce(first_id, second_id) where id = second_id;
      said := said || format(' Stop-loss at %s.', round(cost / held * (1 - p_stop / 100), 2));
    end if;
    -- a price already past either mark sells at once
    if first_id is not null then perform paper_fill(first_id); end if;
    if second_id is not null then perform paper_fill(second_id); end if;
  end if;
  if waiting > 0 then said := said || ' The waiting buy gets the same when it fills.'; end if;
  return p_symbol || ':' || said;
end $$;

create or replace function paper_cancel(p_id bigint) returns void language plpgsql security definer set search_path = public as $$
begin perform paper_viewer(); update paper_orders set status = 'cancelled' where id = p_id and owner = paper_owner() and status = 'open'; end $$;

drop function if exists paper_reset(numeric);
create or replace function paper_reset(p_amount numeric, p_market text default 'in') returns void language plpgsql security definer set search_path = public as $$
declare us boolean := p_market = 'us';
begin
  perform paper_viewer();
  if not coalesce(p_amount between 100 and 100000000, false) then raise exception 'Choose between 100 and 10 crore'; end if;
  delete from paper_orders where owner = paper_owner() and paper_us(symbol) = us;
  delete from paper_history where owner = paper_owner() and market = case when us then 'us' else 'in' end;
  update paper_account set start = round(p_amount), cash = round(p_amount) where owner = paper_owner() and id = case when us then 2 else 1 end;
end $$;

create or replace function paper_star(p_symbol text, p_on boolean) returns void language plpgsql security definer set search_path = public as $$
begin
  perform paper_viewer();
  if not p_on then delete from paper_watch where owner = paper_owner() and symbol = upper(p_symbol);
  elsif paper_ok(upper(p_symbol)) and (select count(*) from paper_watch where owner = paper_owner()) < 120 then insert into paper_watch (owner, symbol) values (paper_owner(), upper(p_symbol)) on conflict do nothing;
  end if;
end $$;

do $$
declare t text; f regprocedure;
begin
  foreach t in array array['paper_account', 'paper_orders', 'paper_quotes', 'paper_history', 'paper_watch', 'paper_calls'] loop
    execute format('alter table %I enable row level security', t);
    execute format('revoke all on %I from anon, authenticated', t);
    execute format('grant select on %I to authenticated', t);
    execute format('drop policy if exists %I on %I', t || '_read', t);
    -- prices and news calls are the same for everyone; the rest each login sees only its own of
    execute format('create policy %I on %I for select to authenticated using (coalesce((auth.jwt() -> ''app_metadata'' ->> ''site_viewer'')::boolean, false)%s)', t || '_read', t,
      case when t in ('paper_quotes', 'paper_calls') then '' else ' and owner = paper_owner()' end);
  end loop;
  for f in select oid from pg_proc where pronamespace = 'public'::regnamespace and proname like 'paper\_%' loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
  end loop;
end $$;
grant execute on function paper_refresh(), paper_quote(text), paper_chart(text), paper_bars(text), paper_place(text, text, int, text, numeric, numeric, numeric), paper_exits(text, numeric, numeric), paper_cancel(bigint), paper_reset(numeric, text), paper_star(text, boolean), paper_owner() to authenticated;

-- every minute of the Indian and the US trading day (times here are UTC; US hours cover summer and winter time)
select cron.schedule('algoveda-paper', '* 3-10 * * 1-5', 'select public.paper_run(40)');
select cron.schedule('algoveda-paper-us', '* 13-21 * * 1-5', 'select public.paper_run(40)');
NOTIFY pgrst, 'reload schema';
