// The terminal's function codes (the online ones are in online.ts). Each returns plain blocks that the browser knows how to draw,
// so a new function needs no front end code.
import fs from "node:fs";
import path from "node:path";
import { listSymbols, loadUniverse, sortedCalendar } from "../data/store.js";
import { Engine } from "../engine.js";
import { runBacktest } from "../runner.js";
import { STRATEGIES, getStrategy, mergeParams } from "../strategies/index.js";
import { coerce } from "../util/args.js";
import type { Params } from "../types.js";
import { BENCH, bars, companyNames, nseSymbol, dataDir, latestDate, readJson, ret, rowFor, sectors, snapshot, type Row } from "./market.js";
import { matching, stories } from "./news.js";
import { col, f, need, p, text, type Block, type Column, type Fn, type Result } from "./kit.js";
import { ONLINE, liveQuote, quoteBlock } from "./online.js";
import { ANALYTICS } from "./analytics.js";
import { READING } from "./reading.js";
import { DEEP } from "./deep.js";
import { LEARN } from "./lessons.js";
import { RISK, changes, sortino, worstFall } from "./risk.js";
import { SIGNS, roomy, swings } from "./signs.js";
import { WORLD_FNS } from "./world.js";
import { healthList, offline } from "../sources/http.js";
import { hasRecords, records, warnings } from "./company.js";
import { googleNews, yahooChart, yahooNews } from "../sources/open.js";
import { levels } from "./levels.js";
import { INDICES, today } from "./intraday_chart.js";
import { compileFilter } from "./screen.js";

const source = () => `local prices (${path.basename(dataDir())})`;
const QUOTE_COLS: Column[] = [col("symbol", "Stock", "sym"), col("close", "Close"), col("chg", "Day", "pct"), col("r1m", "1 month", "pct"), col("r1y", "1 year", "pct"), col("rsi", "RSI"), col("turnover", "Turnover, cr"), col("sector", "Sector", "text")];

function history(symbol: string, n = 0) {
  const b = bars(symbol, n);
  if (!b?.length) throw new Error(`No prices for ${symbol} in ${path.basename(dataDir())}`);
  return b;
}

/** Stocks that traded on the latest day and are liquid enough to be worth ranking. */
function live(minTurnover = 1) {
  const all = snapshot();
  if (!all.length) throw new Error("No prices yet. Run: npm run bot -- fetch");
  const date = latestDate(all);
  return { date, rows: all.filter((r) => r.date === date && r.turnover >= minTurnover) };
}

const LEVELS_NOTE = "Support (green) and resistance (red): up to two prices below and two above the last close where the share turned twice or more in the past year. A side with no line has none. They show the past; they have not been tested here as a buy or sell signal.";

const FNS: Fn[] = [
  {
    code: "DES", usage: "RELIANCE DES", help: "One stock at a glance: price, returns, trend, forecast and headlines", symbol: true,
    run: async ({ symbol }) => {
      const s = need(symbol);
      const name = companyNames()[s];
      // a company with filings but no price file here still has plenty to show
      if (!bars(s, 1)?.length && hasRecords(s)) return { title: `${s}${name ? ` · ${name}` : ""}`, symbol: s, source: "saved filings; no price history on this computer", blocks: [...warnings(s), ...records(s)] };
      const b = history(s, 320);
      const r = rowFor(s, b, sectors().get(s) ?? "");
      const bench = bars(BENCH, 320) ?? [];
      const fc = readJson<{ asOf: string; byGap: { symbol: string; gapPct: number; hitRate: number | null }[] }>("signals/forecast_today.json");
      const mine = fc?.byGap?.find((x) => x.symbol === s);
      const [quote, found] = await Promise.all([liveQuote(s).catch((e: Error) => e), headlines(s)]);
      const news = found.items.slice(0, 8);
      const day = offline() ? null : await today(s).catch(() => null);
      const blocks: Block[] = [
        ...(day?.blocks ?? []),
        ...warnings(s),
        ...(quote instanceof Error ? (offline() ? [] : [text(`No live quote. ${quote.message}`)]) : [quoteBlock(quote)]),
        { type: "stats", items: [
          { label: "Stored close", value: f(r.close), note: `${p(r.chg)} on ${r.date}`, tone: r.chg },
          { label: "1 month", value: p(r.r1m), note: `Nifty ${p(ret(bench, 21))}`, tone: r.r1m },
          { label: "3 months", value: p(r.r3m), note: `Nifty ${p(ret(bench, 63))}`, tone: r.r3m },
          { label: "1 year", value: p(r.r1y), note: `Nifty ${p(ret(bench, 252))}`, tone: r.r1y },
          { label: "52 week range", value: `${f(r.lo52, 0)} to ${f(r.hi52, 0)}`, note: `${p(r.fromhigh, 1)} from the high` },
          { label: "Trend", value: r.close > r.sma200 ? "Above 200 day" : r.close < r.sma200 ? "Below 200 day" : "n/a", note: `50 day ${f(r.sma50)}, 200 day ${f(r.sma200)}` },
          { label: "RSI 14", value: f(r.rsi, 0), note: r.rsi >= 70 ? "stretched upward" : r.rsi <= 30 ? "stretched downward" : "middle of range" },
          { label: "Turnover", value: `${f(r.turnover, 1)} cr`, note: `today's volume ${f(r.volratio, 1)}x the 20 day average` },
          { label: "Volatility", value: p(r.vol, 0).replace("+", ""), note: "annualised, 60 days" },
          ...(swings()?.month[s] ? [{ label: "Usual swing in a month", value: `${f(swings()!.month[s], 1)}%`, note: `a stop with room is about ${roomy(swings()!.month[s])}% below; SWING shows more` }] : []),
          { label: "Worst fall, 1 year", value: p(worstFall(b.slice(-253).map((x) => x.c)), 1), note: "from a high to a later low", tone: -1 },
          { label: "Sortino, 1 year", value: f(sortino(changes(b.slice(-253).map((x) => x.c)))), note: "return against downward swings; over 1 is good" },
          ...(mine ? [{ label: "Opening forecast", value: p(mine.gapPct), note: `made on ${fc!.asOf}, right ${mine.hitRate == null ? "n/a" : Math.round(mine.hitRate * 100) + "%"} so far`, tone: mine.gapPct }] : []),
        ] },
        { type: "line", title: "Last year", points: b.slice(-252).map((x) => ({ t: x.t, v: x.c })), levels: levels(b) },
        { type: "line", title: "Volume", points: b.slice(-252).map((x) => ({ t: x.t, v: x.v })), unit: "shares" },
        text(LEVELS_NOTE),
        news.length ? { type: "news", items: news } : text(found.note ?? "No headline names this company."),
        ...records(s),
      ];
      return { title: `${s}${name ? ` · ${name}` : ""}${r.sector ? ` · ${r.sector}` : ""}`, symbol: s, asOf: r.date, source: quote instanceof Error ? source() : `${source()} and NSE MCP`, refresh: day ? 60 : undefined, blocks };
    },
  },
  {
    code: "GP", aliases: ["CHART"], usage: "TCS GP", help: "Price chart with the 50 day average and volume", symbol: true,
    run: ({ symbol }) => {
      const s = need(symbol);
      const b = history(s);
      let sum = 0;
      const points = b.map((x, i) => {
        sum += x.c - (i >= 50 ? b[i - 50].c : 0);
        return { t: x.t, v: x.c, v2: i >= 49 ? sum / 50 : undefined };
      });
      return { title: `${s} price`, symbol: s, asOf: b.at(-1)!.t, source: source(), blocks: [
        { type: "line", points, legend: ["Close", "50 day average"], range: 252, levels: levels(b) },
        { type: "line", title: "Volume", points: b.map((x) => ({ t: x.t, v: x.v })), unit: "shares", range: 252 },
        text(LEVELS_NOTE),
      ] };
    },
  },
  {
    code: "HP", usage: "TCS HP", help: "Daily price history", symbol: true,
    run: ({ symbol, args }) => {
      const s = need(symbol);
      const n = Math.min(1000, Math.max(5, Number(args[0]) || 60));
      const b = history(s, n + 1);
      const rows = b.map((x, i) => ({ t: x.t, o: x.o, h: x.h, l: x.l, c: x.c, chg: i ? (x.c / b[i - 1].c - 1) * 100 : NaN, v: x.v })).slice(1).reverse();
      return { title: `${s} history`, symbol: s, asOf: b.at(-1)!.t, source: source(), blocks: [
        { type: "table", columns: [col("t", "Date", "text"), col("o", "Open"), col("h", "High"), col("l", "Low"), col("c", "Close"), col("chg", "Day", "pct"), col("v", "Volume", "int")], rows },
      ] };
    },
  },
  {
    code: "CN", aliases: ["TOP", "NEWS"], usage: "CN  or  INFY CN", help: "Headlines, for the market or one company", symbol: true,
    run: async ({ symbol }) => {
      if (symbol) {
        const found = await headlines(symbol);
        return { title: `${symbol} headlines`, symbol, asOf: found.items[0]?.at.slice(0, 10), source: "stored RSS feeds, Google News and Yahoo Finance",
          blocks: found.items.length ? [...(found.note ? [text(found.note)] : []), { type: "news", items: found.items.slice(0, 80) }] : [text(found.note ?? "No headline names this company.")] };
      }
      const all = stories();
      return { title: "Market headlines", asOf: all[0]?.at.slice(0, 10), source: "RSS feeds stored on this computer",
        blocks: all.length ? [{ type: "news", items: all.slice(0, 80) }] : [text("No headlines stored yet. Run the news task (the Get headlines button, or npm run news).")] };
    },
  },
  {
    code: "MOST", usage: "MOST", help: "Biggest risers, fallers and most traded",
    run: () => {
      const { date, rows } = live(5);
      const by = (key: keyof Row, dir: 1 | -1) => [...rows].filter((r) => Number.isFinite(r[key] as number)).sort((a, b) => dir * ((b[key] as number) - (a[key] as number))).slice(0, 15);
      const table = (title: string, list: Row[]): Block => ({ type: "table", title, columns: QUOTE_COLS, rows: list as unknown as Record<string, unknown>[] });
      return { title: "Movers", asOf: date, source: `${source()}, stocks trading 5 crore a day or more`, blocks: [table("Risers", by("chg", 1)), table("Fallers", by("chg", -1)), table("Most traded", by("turnover", 1))] };
    },
  },
  {
    code: "EQS", aliases: ["SCREEN"], usage: "EQS rsi < 35 and close > sma200 and turnover > 5", help: "Screen all stocks with a filter",
    run: ({ args }) => {
      const { date, rows } = live(0);
      const fields = Object.keys(rows[0] ?? {}).map((k) => k.toLowerCase());
      if (!args.length) return { title: "Screener", asOf: date, source: source(), blocks: [text(`Type a filter after EQS. Fields: ${fields.join(", ")}. Operators: and, or, not, < > <= >= = != ~ (contains), + - * /. Example: EQS r3m > 20 and fromhigh > -5 and sector ~ "health"`)] };
      const test = compileFilter(args.join(" "), fields);
      const hits = rows.filter((r) => test(r as unknown as Record<string, unknown>)).sort((a, b) => b.turnover - a.turnover);
      return { title: `Screen: ${args.join(" ")}`, asOf: date, source: source(), blocks: [
        text(`${hits.length} of ${rows.length} stocks match${hits.length > 100 ? ", showing the 100 most traded" : ""}.`),
        { type: "table", columns: QUOTE_COLS, rows: hits.slice(0, 100) as unknown as Record<string, unknown>[] },
      ] };
    },
  },
  {
    code: "SEC", aliases: ["IMAP"], usage: "SEC", help: "How each sector is doing",
    run: () => {
      const { date, rows } = live(1);
      const groups = new Map<string, Row[]>();
      for (const r of rows) if (r.sector) groups.set(r.sector, [...(groups.get(r.sector) ?? []), r]);
      const mean = (list: Row[], key: "chg" | "r1m" | "r3m" | "r1y") => {
        const v = list.map((r) => r[key]).filter(Number.isFinite);
        return v.length ? v.reduce((a, b) => a + b, 0) / v.length : NaN;
      };
      const out = [...groups].map(([sector, list]) => ({ sector, n: list.length, chg: mean(list, "chg"), r1m: mean(list, "r1m"), r3m: mean(list, "r3m"), r1y: mean(list, "r1y"), breadth: (list.filter((r) => r.close > r.sma200).length / list.length) * 100 }))
        .sort((a, b) => b.r1m - a.r1m);
      return { title: "Sectors", asOf: date, source: `${source()}, equal weighted`, blocks: [{ type: "table", columns: [col("sector", "Sector", "text"), col("n", "Stocks", "int"), col("chg", "Day", "pct"), col("r1m", "1 month", "pct"), col("r3m", "3 months", "pct"), col("r1y", "1 year", "pct"), col("breadth", "% above 200 day")], rows: out }] };
    },
  },
  {
    code: "WEI", usage: "WEI", help: "World indices, commodities, currencies and rates",
    run: async () => {
      let reason = "";
      if (!offline()) {
        const got = await Promise.allSettled(WORLD.map(async ([group, ticker, name]) => {
          const c = await yahooChart(ticker, "1y", "1d", 120);
          const back = (n: number) => (c.points.length > n ? (c.price / c.points[c.points.length - 1 - n].close - 1) * 100 : NaN);
          return { group, name, last: c.price, chg: c.changePct, r1m: back(21), r1y: c.points.length > 200 ? (c.price / c.points[0].close - 1) * 100 : NaN, at: new Date(c.time * 1000).toISOString().slice(0, 16).replace("T", " ") };
        }));
        const rows = got.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
        if (rows.length) {
          const cols = [col("name", "Market", "text"), col("last", "Last"), col("chg", "Day", "pct"), col("r1m", "1 month", "pct"), col("r1y", "1 year", "pct"), col("at", "Traded, UTC", "text")];
          return { title: "World markets", source: "Yahoo Finance, unofficial, may be delayed", refresh: 120, blocks: [
            ...(rows.length < WORLD.length ? [text(`${WORLD.length - rows.length} markets did not answer.`)] : []),
            ...[...new Set(rows.map((r) => r.group))].map((g): Block => ({ type: "table", title: g, columns: cols, rows: rows.filter((r) => r.group === g) })),
          ] };
        }
        reason = (got[0] as PromiseRejectedResult).reason.message;
      }
      const dir = path.resolve("data_global");
      const rows = [{ symbol: BENCH, from: dataDir() }, ...listSymbols(dir).map((symbol) => ({ symbol, from: dir }))].flatMap(({ symbol, from }) => {
        const b = bars(symbol, 260, from);
        return b?.length ? [{ name: symbol, date: b.at(-1)!.t, close: b.at(-1)!.c, chg: ret(b, 1), r1m: ret(b, 21), r1y: ret(b, 252) }] : [];
      });
      if (rows.length < 2) throw new Error("No world data. Run: python -m quant.global_data (with PYTHONPATH=research_py)");
      return { title: "World markets (stored)", asOf: rows.reduce((m, r) => (r.date > m ? r.date : m), ""), source: "data_global, each row has its own date", blocks: [...(reason ? [text(`Live prices unavailable, showing stored ones. ${reason}`)] : []), { type: "table", columns: [col("name", "Market", "text"), col("date", "Date", "text"), col("close", "Last"), col("chg", "Day", "pct"), col("r1m", "1 month", "pct"), col("r1y", "1 year", "pct")], rows }] };
    },
  },
  {
    code: "COMP", aliases: ["CORR"], usage: "COMP TCS INFY WIPRO", help: "Compare up to 6 stocks over one year, with correlation", symbol: true,
    run: ({ symbol, args }) => {
      const syms = [...new Set([symbol, ...args.map((a) => a.toUpperCase())].filter((x): x is string => !!x))].slice(0, 6);
      if (syms.length < 1) throw new Error("Name the stocks, for example COMP TCS INFY");
      if (syms.length === 1) syms.push(BENCH);
      const series = syms.map((s) => new Map(history(s, 253).map((b) => [b.t, b.c])));
      const days = [...series[0].keys()].filter((t) => series.every((m) => m.has(t)));
      if (days.length < 30) throw new Error("Not enough shared days to compare");
      const rets = series.map((m) => days.slice(1).map((t, i) => m.get(t)! / m.get(days[i])! - 1));
      const corr = (a: number[], b: number[]) => {
        const ma = a.reduce((x, y) => x + y, 0) / a.length, mb = b.reduce((x, y) => x + y, 0) / b.length;
        let ab = 0, aa = 0, bb = 0;
        a.forEach((v, i) => { ab += (v - ma) * (b[i] - mb); aa += (v - ma) ** 2; bb += (b[i] - mb) ** 2; });
        return ab / Math.sqrt(aa * bb);
      };
      const stats = syms.map((s, k) => {
        const m = series[k];
        let peak = 0, dd = 0;
        for (const t of days) { peak = Math.max(peak, m.get(t)!); dd = Math.min(dd, (m.get(t)! / peak - 1) * 100); }
        const mean = rets[k].reduce((a, b) => a + b, 0) / rets[k].length;
        const vol = Math.sqrt(rets[k].reduce((a, b) => a + (b - mean) ** 2, 0) / (rets[k].length - 1) * 252) * 100;
        return { symbol: s, total: (m.get(days.at(-1)!)! / m.get(days[0])! - 1) * 100, vol, dd, ...Object.fromEntries(syms.map((o, j) => [`c${j}`, corr(rets[k], rets[j])])) };
      });
      return { title: `Compare ${syms.join(", ")}`, asOf: days.at(-1), source: source(), blocks: [
        { type: "table", columns: [col("symbol", "Stock", "sym"), col("total", "Return", "pct"), col("vol", "Volatility %"), col("dd", "Deepest drop", "pct"), ...syms.map((s, j) => col(`c${j}`, `Corr ${s}`))], rows: stats },
        ...syms.map((s, k): Block => ({ type: "line", title: `${s}, starting at 100`, points: days.map((t) => ({ t, v: (series[k].get(t)! / series[k].get(days[0])!) * 100 })) })),
      ] };
    },
  },
  {
    code: "BT", usage: "SBIN BT supertrend", help: "Test a strategy on one stock, with costs, against holding it", symbol: true,
    run: ({ symbol, args }) => {
      const s = need(symbol);
      const strategy = args.find((a) => !a.includes("=")) ?? "supertrend";
      if (!STRATEGIES[strategy] || strategy === "ml_scores" || strategy === "momentum_rotation") throw new Error(`Pick one of: ${Object.keys(STRATEGIES).filter((n) => n !== "ml_scores" && n !== "momentum_rotation").join(", ")}`);
      const params: Params = Object.fromEntries(args.filter((a) => a.includes("=")).map((a) => { const [k, v] = a.split("="); return [k, coerce(v) as never]; }));
      const universe = loadUniverse({ symbols: [s], dir: dataDir() });
      if (!universe.size) throw new Error(`Not enough history for ${s}`);
      const bench = bars(BENCH) ?? undefined;
      const r = runBacktest(universe, { strategy, params, benchmark: bench, engine: { maxPositions: 1, maxPositionPct: 1, sizing: "fixed", maxParticipation: 0, killDrawdown: 0, cashYield: 0.06 } });
      const m = r.metrics;
      const hist = universe.get(s)!;
      const held = new Map(hist.map((b) => [b.t, (b.c / hist[0].c) * r.config.capital]));
      const hold = (hist.at(-1)!.c / hist[0].c - 1) * 100;
      return { title: `${s}: ${strategy}`, symbol: s, asOf: m.endDate, source: `${source()}, delivery costs and 5 bps slippage, idle cash 6%`, blocks: [
        { type: "stats", items: [
          { label: "Strategy, total", value: p(m.totalReturnPct, 1), note: `${p(m.cagrPct, 1)} a year over ${f(m.years, 1)} years`, tone: m.totalReturnPct },
          { label: "Just holding it", value: p(hold, 1), note: "same period, before costs", tone: hold },
          { label: "Deepest drop", value: p(m.maxDrawdownPct, 1), tone: m.maxDrawdownPct },
          { label: "Sharpe", value: f(m.sharpe) },
          { label: "Trades", value: String(m.trades), note: `${f(m.winRatePct, 0)}% winners` },
        ] },
        { type: "line", title: "Value of 10 lakh", points: r.curve.map((c) => ({ t: c.t, v: c.equity, v2: held.get(c.t) })), legend: ["Strategy", "Holding"] },
        text("One stock over one period proves very little. A strategy picked because it looks best here is probably fitted to the past."),
        { type: "table", title: "Latest trades", columns: [col("entryDate", "Bought", "text"), col("exitDate", "Sold", "text"), col("entryPrice", "At"), col("exitPrice", "Out"), col("pnlPct", "Result %"), col("exitReason", "Why", "text")], rows: r.trades.slice(-20).reverse() as unknown as Record<string, unknown>[] },
      ] };
    },
  },
  {
    code: "SIG", usage: "SIG trend_ensemble", help: "What a strategy would do at the next open",
    run: ({ args }) => {
      const def = getStrategy(args[0] ?? "trend_ensemble");
      if (def.name === "ml_scores") throw new Error("ml_scores needs a score file; use the command line");
      const { rows } = live(1);
      const universe = loadUniverse({ symbols: rows.map((r) => r.symbol), dir: dataDir() });
      const bench = bars(BENCH) ?? undefined;
      const last = sortedCalendar(universe).at(-1)!;
      const eng = new Engine({}, universe, bench);
      eng.prime(last);
      const out = def.create(mergeParams(def, {}), universe, bench).onBar(eng.context(last))
        .filter((d) => d.want === "long").sort((a, b) => (b.score ?? 0) - (a.score ?? 0)).slice(0, 40)
        .map((d) => ({ symbol: d.symbol, score: d.score ?? NaN, stop: d.stop ?? NaN, reason: d.reason ?? "" }));
      return { title: `Signals: ${def.name}`, asOf: last, source: `${source()}, stocks trading 1 crore a day or more`, blocks: [
        text("Rule output from the latest closing prices. Not advice, and no order is placed."),
        { type: "table", columns: [col("symbol", "Stock", "sym"), col("score", "Score"), col("stop", "Stop"), col("reason", "Why", "text")], rows: out },
      ] };
    },
  },
  {
    code: "STRAT", usage: "STRAT", help: "List the strategies",
    run: () => ({ title: "Strategies", source: "src/strategies", blocks: [{ type: "table", columns: [col("name", "Name", "text"), col("description", "What it does", "text")], rows: Object.values(STRATEGIES).map((s) => ({ name: s.name, description: s.description })) }] }),
  },
  {
    code: "FCST", usage: "FCST", help: "Stocks the forecaster expects to open higher",
    run: () => {
      const fc = readJson<{ asOf: string; byGap: Record<string, unknown>[] }>("signals/forecast_today.json");
      if (!fc) throw new Error("No forecast yet. Run: npm run bot -- predict");
      return { title: "Opening forecast", asOf: fc.asOf, source: "online forecaster", blocks: [
        text("Estimates that are often wrong. Do not buy these at the open: from 2019 to 2026 the 15 best opened about 0.5% higher, then lost about 0.5% by the close. See TRACK for what they really earned. Made again by the evening job at 7 pm each day, or when you press Replay and forecast."),
        { type: "table", columns: [col("symbol", "Stock", "sym"), col("close", "Close"), col("gapPct", "Expected open", "pct"), col("gapBand", "Range, plus or minus"), col("r5Pct", "5 day view", "pct")], rows: fc.byGap.slice(0, 25) },
      ] };
    },
  },
  {
    code: "TRACK", usage: "TRACK", help: "What the forecasts earned on days not trained on",
    run: () => {
      const ev = readJson<{ from: string; to: string; table: Record<string, Record<string, number> | null>; series: { t: string; gap5: number; market: number }[] }>("state/forecast_eval.json");
      if (!ev) throw new Error("No track record yet. Run: npm run bot -- predict");
      const rows = Object.entries(ev.table).flatMap(([k, v]) => (v ? [{ name: k, ...v }] : []));
      return { title: "Track record", asOf: ev.to, source: `replay from ${ev.from}, before fees, taxes and slippage`, blocks: [
        text("These figures are before costs, which can take a large share of them. The Track record tab explains the other limits."),
        { type: "table", columns: [col("name", "Approach", "text"), col("avgNetPct", "Average day %"), col("winDaysPct", "Winning days %"), col("worstPct", "Worst day %"), col("maxDrawdownPct", "Deepest drop %")], rows },
      ] };
    },
  },
  {
    code: "PORT", usage: "PORT", help: "Practice portfolios and what they hold",
    run: () => {
      const dir = path.resolve("state");
      const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((x) => x.startsWith("paper_") && x.endsWith(".json")) : [];
      const blocks: Block[] = files.flatMap((file): Block[] => {
        const s = readJson<{ name: string; strategy: string; state: { cash: number; positions: Record<string, { symbol: string; qty: number; entryPrice: number; stop?: number }>; equityCurve: { t: string; equity: number }[] } }>(`state/${file}`);
        if (!s) return [];
        const curve = s.state.equityCurve;
        const rows = Object.values(s.state.positions).map((x) => {
          const last = bars(x.symbol, 1)?.[0]?.c ?? NaN;
          return { symbol: x.symbol, qty: x.qty, entry: x.entryPrice, last, pnl: (last / x.entryPrice - 1) * 100, stop: x.stop ?? NaN };
        });
        return [
          text(`${s.name} (${s.strategy}). Worth Rs ${Math.round(curve.at(-1)?.equity ?? s.state.cash).toLocaleString("en-IN")}, cash Rs ${Math.round(s.state.cash).toLocaleString("en-IN")}.`),
          { type: "table", columns: [col("symbol", "Stock", "sym"), col("qty", "Shares", "int"), col("entry", "Bought at"), col("last", "Last"), col("pnl", "Change", "pct"), col("stop", "Stop")], rows },
        ];
      });
      return { title: "Practice portfolio", source: "state folder, pretend money", blocks: blocks.length ? blocks : [text("None yet. Run: npm run bot -- paper init practice --profile balanced")] };
    },
  },
  {
    code: "W", aliases: ["WATCH"], usage: "W TCS INFY SBIN", help: "Watchlist. The list is remembered in your browser", symbol: true,
    run: ({ symbol, args }) => {
      const want = [symbol, ...args.map((a) => a.toUpperCase())].filter(Boolean) as string[];
      const all = snapshot();
      const rows = want.flatMap((s) => all.filter((r) => r.symbol === s));
      return { title: "Watchlist", asOf: latestDate(rows) || undefined, source: source(), blocks: rows.length ? [{ type: "table", columns: QUOTE_COLS, rows: rows as unknown as Record<string, unknown>[] }] : [text("Name the stocks once, for example W TCS INFY SBIN. After that W alone shows them.")] };
    },
  },
  {
    code: "DATA", aliases: ["SRC"], usage: "DATA", help: "Where the data comes from and how old it is",
    run: () => {
      const all = snapshot();
      const date = latestDate(all);
      const age = (d?: string) => (d ? Math.floor((Date.now() - new Date(d.slice(0, 10) + "T00:00:00Z").getTime()) / 864e5) : NaN);
      const row = (name: string, last: string | undefined, count: number, limit: number) => ({ name, last: last?.slice(0, 10) ?? "none", count, age: age(last), status: !last ? "EMPTY" : age(last) > limit ? "STALE" : "OK" });
      const world = listSymbols(path.resolve("data_global"));
      const news = stories();
      const fc = readJson<{ asOf: string; byGap: unknown[] }>("signals/forecast_today.json");
      const ev = readJson<{ to: string; days: number }>("state/forecast_eval.json");
      const behind = all.filter((r) => r.date < date).length;
      return { title: "Data health", asOf: date, source: "files on this computer", blocks: [
        { type: "table", columns: [col("name", "Data", "text"), col("last", "Newest", "text"), col("age", "Days old", "int"), col("count", "Items", "int"), col("status", "Status", "text")], rows: [
          row(`Stock prices (${path.basename(dataDir())})`, date || undefined, all.length, 4),
          row("World markets (data_global)", bars("SP500", 1, path.resolve("data_global"))?.[0]?.t, world.length, 4),
          row("Headlines", news[0]?.at, news.length, 2),
          row("Forecast", fc?.asOf, fc?.byGap?.length ?? 0, 4),
          row("Track record", ev?.to, ev?.days ?? 0, 7),
        ] },
        ...eveningRun(),
        ...(behind ? [text(`${behind} stocks have no bar on ${date} and are left out of rankings.`)] : []),
        ...(healthList().length
          ? [{ type: "table" as const, title: "Online sources used since the server started", columns: [col("name", "Source", "text"), col("state", "Last try", "text"), col("at", "At", "text"), col("detail", "Problem", "text")], rows: healthList().map((h) => ({ name: h.name, state: h.ok ? "OK" : "FAILED", at: new Date(h.at).toLocaleTimeString("en-IN"), detail: h.detail })) }]
          : [text("No online source has been asked yet. SBIN CHK compares stored prices with NSE's own.")]),
      ] };
    },
  },
  ...ONLINE,
  ...ANALYTICS,
  ...DEEP, ...LEARN,
  ...READING,
  ...RISK, ...SIGNS,
  ...WORLD_FNS,
  {
    code: "HELP", aliases: ["?"], usage: "HELP", help: "This list",
    run: () => ({ title: "Functions", source: "terminal", blocks: [
      text("Type a function, or a stock then a function: RELIANCE DES. A stock on its own opens DES. The stock you loaded stays for the next function."),
      { type: "table", columns: [col("code", "Code", "sym"), col("usage", "Example", "text"), col("help", "What it shows", "text")], rows: FNS.map((x) => ({ code: x.code, usage: x.usage, help: x.help })) },
    ] }),
  },
];

function eveningRun(): Block[] {
  const run = readJson<{ finishedAt: string; steps: { name: string; ok: boolean; detail: string }[] }>("state/evening.json");
  if (!run) return [text("The evening job has not run yet. Set it up with: npm run schedule")];
  return [{ type: "table", title: `Evening job, last run ${new Date(run.finishedAt).toLocaleString("en-IN")}`, columns: [col("name", "Step", "text"), col("state", "Result", "text"), col("detail", "Detail", "text")], rows: run.steps.map((s) => ({ name: s.name, state: s.ok ? "OK" : "FAILED", detail: s.detail })) }];
}

const WORLD: [string, string, string][] = [
  ["Shares", "^NSEI", "Nifty 50"], ["Shares", "^BSESN", "Sensex"], ["Shares", "^GSPC", "S&P 500"], ["Shares", "^IXIC", "Nasdaq"], ["Shares", "^DJI", "Dow Jones"],
  ["Shares", "^FTSE", "FTSE 100"], ["Shares", "^GDAXI", "DAX"], ["Shares", "^N225", "Nikkei 225"], ["Shares", "^HSI", "Hang Seng"], ["Shares", "000001.SS", "Shanghai"],
  ["Commodities", "BZ=F", "Brent crude"], ["Commodities", "CL=F", "WTI crude"], ["Commodities", "NG=F", "Natural gas"], ["Commodities", "GC=F", "Gold"], ["Commodities", "SI=F", "Silver"], ["Commodities", "HG=F", "Copper"],
  ["Currencies and rates", "INR=X", "Rupees per US dollar"], ["Currencies and rates", "EURUSD=X", "Euro in US dollars"], ["Currencies and rates", "DX-Y.NYB", "Dollar index"], ["Currencies and rates", "^TNX", "US 10 year yield"], ["Currencies and rates", "^VIX", "US VIX"],
];

/** Stored headlines naming the company, plus a fresh search. Says so when the search fails. */
// Google News refuses now and then; what it gave last time is shown meanwhile
const lastFound = new Map<string, ReturnType<typeof stories>>();

async function headlines(symbol: string): Promise<{ items: ReturnType<typeof stories>; note?: string }> {
  const name = companyNames()[symbol];
  const mine = matching(stories(), symbol, name);
  if (offline()) return { items: mine };
  const query = name ? `"${name.replace(/\b(limited|ltd\.?)\s*$/i, "").trim()}"` : `"${symbol}" NSE`;
  try {
    const seen = new Set(mine.map((x) => x.title.toLowerCase()));
    const [google, yahoo] = await Promise.allSettled([googleNews(query), yahooNews(`${nseSymbol(symbol)}.NS`)]);
    if (google.status === "rejected" && yahoo.status === "rejected") throw google.reason;
    // the same story often comes from both, so each title is kept once
    // both searches also return stories that merely sit near the company; only those naming it are shown
    const fresh = matching([google, yahoo].flatMap((r) => (r.status === "fulfilled" ? r.value : [])), symbol, name).filter((x) => !seen.has(x.title.toLowerCase()) && !!seen.add(x.title.toLowerCase()));
    const kept = google.status === "rejected" ? (lastFound.get(symbol) ?? []).filter((x) => !seen.has(x.title.toLowerCase())) : [];
    if (google.status === "fulfilled") lastFound.set(symbol, fresh);
    return { items: [...mine, ...fresh, ...kept].sort((a, b) => (a.at < b.at ? 1 : -1)) };
  } catch (e) {
    return { items: mine, note: `Stored headlines only. ${(e as Error).message}` };
  }
}

const BY_CODE = new Map(FNS.flatMap((fn) => [fn.code, ...(fn.aliases ?? [])].map((c) => [c, fn] as const)));

/** "RELIANCE DES", "DES RELIANCE", "RELIANCE", "EQS rsi<30". `loaded` is the stock already on screen. */
export function parseCommand(input: string, isSymbol: (s: string) => boolean): { code: string; symbol?: string; args: string[] } {
  const words = input.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return { code: "HELP", args: [] };
  const [a, b] = [words[0].toUpperCase(), words[1]?.toUpperCase()];
  // "TCS GP": stock then function. Checked first so that a stock whose name is also a code still works.
  if (b && BY_CODE.has(b) && isSymbol(a)) return { code: BY_CODE.get(b)!.code, symbol: a, args: words.slice(2) };
  // "NIFTY OMON": indices have options but no price file of that name
  if (b && BY_CODE.get(b)?.code === "OMON") return { code: "OMON", args: [a, ...words.slice(2)] };
  const fn = BY_CODE.get(a);
  if (fn) {
    if (fn.symbol && b && isSymbol(b)) return { code: fn.code, symbol: b, args: words.slice(2) };
    return { code: fn.code, args: words.slice(1) };
  }
  if (isSymbol(a) && !b) return { code: "DES", symbol: a, args: [] };
  throw new Error(`"${words.join(" ")}" is not a function or a stock in ${path.basename(dataDir())}. Type HELP.`);
}

export async function runCommand(input: string, loaded?: string): Promise<Result> {
  const known = new Set(listSymbols(dataDir()));
  const parsed = parseCommand(input, (s) => known.has(s) || hasRecords(s) || s in INDICES);
  const fn = BY_CODE.get(parsed.code)!;
  // Carry the loaded stock into functions that need one. CN, COMP and W mean the whole list without it.
  const carry = fn.symbol && !["CN", "COMP", "W", "ANN", "DLV", "DEALS", "SHP", "NA", "FUT", "LEARN"].includes(fn.code);
  const symbol = parsed.symbol ?? (carry && loaded && (known.has(loaded) || hasRecords(loaded) || loaded in INDICES) ? loaded : undefined);
  return { code: fn.code, ...(await fn.run({ symbol, args: parsed.args })) };
}

export const symbolList = () => listSymbols(dataDir()).sort();
export const functionList = () => FNS.map(({ code, aliases = [], usage, help }) => ({ code, aliases, usage, help }));
