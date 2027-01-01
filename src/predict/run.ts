import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { Forecaster, type Forecast, type GlobalSeries } from "./forecaster.js";
import { sortedCalendar } from "../data/store.js";
import type { Bar, Universe } from "../types.js";

export interface PredictOptions {
  warmup: number; // days of learning before results count
  costPct: number; // round trip cost for a close-to-open or close-to-close hold, in percent
  ks: number[];
  minTurnover: number; // average daily traded value over 20 days, INR
  minPrice: number;
  fundFilter: boolean; // leave out index and commodity funds
  sizeCost: boolean; // charge a cost that grows as the stock gets less liquid
  baseCostPct: number; // fees, taxes and exchange charges for a round trip
  circuitFilter: boolean; // skip stocks that closed locked near a price limit, since a buy cannot fill
  globals?: GlobalSeries[];
  from?: string;
  to?: string;
}

/** Trade only when the expected gain of the top 5, after their own costs, clears this many percent. */
export const GATE_PCT = 0.2;

export const DEFAULT_PREDICT: PredictOptions = { warmup: 500, costPct: 0, ks: [3, 5, 10], minTurnover: 5e7, minPrice: 20, circuitFilter: true, fundFilter: true, sizeCost: false, baseCostPct: 0 };

const FUND_NAME = /(BEES|ETF|IETF|GOLD|SILVER|LIQUID|GILT|SENSEX|NIFTY|MON100|MOM100|MAFANG|HNGSNG|SETF|LOWVOL|QUAL30|CASE$|BOND|GSEC|MIDCAP$|\d{2,3}$)/;
/** Index funds and commodity funds are not companies, and their opening prices are unreliable. */
export const fundLike = (sym: string) => FUND_NAME.test(sym);

/** Round trip cost in percent. Fees are fixed; slippage per side grows as daily turnover shrinks. */
export function tripCost(bars: Bar[], i: number, o: PredictOptions): number {
  if (!o.sizeCost) return o.costPct;
  let tv = 0, n = 0;
  for (let q = Math.max(0, i - 19); q <= i; q++) { tv += bars[q].c * bars[q].v; n++; }
  const advCr = Math.max(0.5, tv / n / 1e7);
  const slip = Math.min(0.3, Math.max(0.03, 0.1 * Math.sqrt(10 / advCr)));
  return o.baseCostPct + 2 * slip;
}

/** Can a retail order realistically fill at tomorrow's open in this stock? */
export function tradable(bars: Bar[], i: number, o: PredictOptions): boolean {
  const b = bars[i];
  if (b.c < o.minPrice) return false;
  let tv = 0, n = 0;
  for (let q = Math.max(0, i - 19); q <= i; q++) { tv += bars[q].c * bars[q].v; n++; }
  if (tv / n < o.minTurnover) return false;
  if (o.circuitFilter && i > 0) {
    const ret = (b.c / bars[i - 1].c - 1) * 100;
    const range = b.h - b.l;
    const nearHigh = range <= 0 || (b.h - b.c) / b.c < 0.003;
    const nearLow = range <= 0 || (b.c - b.l) / b.c < 0.003;
    if ((ret >= 4.4 && nearHigh) || (ret <= -4.4 && nearLow)) return false;
  }
  return true;
}

interface DayRow { t: string; n: number; ic: number; market: number; exp5: number; marketPred: number; picks: Record<string, { gross: number; net: number }> }

function spearman(a: number[], b: number[]): number {
  const rk = (v: number[]) => {
    const idx = v.map((x, i) => [x, i] as const).sort((p, q) => p[0] - q[0]);
    const r = new Array(v.length);
    idx.forEach(([, i], k) => (r[i] = k));
    return r;
  };
  const ra = rk(a), rb = rk(b), n = a.length;
  const m = (n - 1) / 2;
  let sab = 0, saa = 0, sbb = 0;
  for (let i = 0; i < n; i++) { sab += (ra[i] - m) * (rb[i] - m); saa += (ra[i] - m) ** 2; sbb += (rb[i] - m) ** 2; }
  return saa && sbb ? sab / Math.sqrt(saa * sbb) : 0;
}

/** Replays history one day at a time. Each day: score yesterday's forecasts, learn from them, then forecast tomorrow. */
export function predictBacktest(universe: Universe, bench: Bar[] | undefined, o: PredictOptions = DEFAULT_PREDICT) {
  const f = new Forecaster(universe, bench, undefined, o.globals ?? []);
  const cal = sortedCalendar(universe).filter((d) => (!o.from || d >= o.from) && (!o.to || d <= o.to));
  const idx = new Map<string, Map<string, number>>();
  for (const [s, b] of universe) idx.set(s, new Map(b.map((x, i) => [x.t, i])));
  const rows: DayRow[] = [];
  let lastList: Forecast[] = [];
  const trailDay: { t: string; s: string; c: number; pred: number; cc: number; ret1: number; vol: number; turnover: number }[] = [];
  const dump: string[] = ["date,symbol,gap"];
  const trail: { t: string; s: string; c: number; pred: number; gap: number; turnover: number; prevGap: number }[] = [];
  for (let d = 0; d < cal.length; d++) {
    const date = cal[d];
    f.observe(date);
    const counting = d >= o.warmup && d < cal.length - 1;
    const list = f.forecast(date, true);
    lastList = list.filter((x) => {
      const i = idx.get(x.symbol)!.get(date);
      return i !== undefined && (!o.fundFilter || !fundLike(x.symbol)) && tradable(universe.get(x.symbol)!, i, o);
    });
    if (!counting) continue;
    const next = cal[d + 1];
    const real: { f: Forecast; gap: number; cc: number; cost: number }[] = [];
    for (const x of list) {
      const bars = universe.get(x.symbol)!;
      const i = idx.get(x.symbol)!.get(date)!;
      const j = idx.get(x.symbol)!.get(next);
      if (j === undefined || j !== i + 1) continue;
      if ((o.fundFilter && fundLike(x.symbol)) || !tradable(bars, i, o)) continue;
      // NSE price bands cap real one day moves near 20%; anything beyond that is a corporate action the data did not adjust
      const clip = (v: number) => Math.max(-20, Math.min(20, v));
      real.push({ cost: tripCost(bars, i, o), f: x, gap: clip((bars[j].o / bars[i].c - 1) * 100), cc: clip((bars[j].c / bars[i].c - 1) * 100) });
    }
    if (real.length < 30) continue;
    for (const r of real) dump.push(`${date},${r.f.symbol},${r.f.gapPct.toFixed(4)}`);
    const row: DayRow = { t: date, n: real.length, ic: spearman(real.map((r) => r.f.gapPct), real.map((r) => r.gap)), market: real.reduce((a, r) => a + r.gap, 0) / real.length, exp5: 0, marketPred: real.reduce((a, r) => a + r.f.gapPct, 0) / real.length, picks: {} };
    // rank by the expected gain after this stock's own cost, so thin stocks need a bigger edge to be picked
    const byGap = [...real].sort((p, q) => q.f.gapPct - q.cost - (p.f.gapPct - p.cost));
    const byDay = [...real].sort((p, q) => q.f.r1Pct - q.cost - (p.f.r1Pct - p.cost));
    row.exp5 = byGap.slice(0, 5).reduce((a, r) => a + r.f.gapPct - r.cost, 0) / 5;
    for (const k of o.ks) {
      const gs = byGap.slice(0, k), cs = byDay.slice(0, k);
      const g = gs.reduce((a, r) => a + r.gap, 0) / k;
      const c = cs.reduce((a, r) => a + r.cc, 0) / k;
      row.picks[`gap${k}`] = { gross: g, net: gs.reduce((a, r) => a + r.gap - r.cost, 0) / k };
      row.picks[`day${k}`] = { gross: c, net: cs.reduce((a, r) => a + r.cc - r.cost, 0) / k };
    }
    for (const r of byGap.slice(0, 5)) {
      const bars = universe.get(r.f.symbol)!;
      const i = idx.get(r.f.symbol)!.get(date)!;
      let tv = 0, nn = 0;
      for (let q = Math.max(0, i - 19); q <= i; q++) { tv += bars[q].c * bars[q].v; nn++; }
      trail.push({ t: date, s: r.f.symbol, c: r.f.close, pred: r.f.gapPct, gap: r.gap, turnover: tv / nn, prevGap: i > 0 ? (bars[i].o / bars[i - 1].c - 1) * 100 : 0 });
    }
    for (const r of byDay.slice(0, 5)) {
      const bars = universe.get(r.f.symbol)!;
      const i = idx.get(r.f.symbol)!.get(date)!;
      trailDay.push({ t: date, s: r.f.symbol, c: r.f.close, pred: r.f.r1Pct, cc: r.cc, ret1: i > 0 ? (bars[i].c / bars[i - 1].c - 1) * 100 : 0, vol: bars[i].v, turnover: bars[i].c * bars[i].v });
    }
    rows.push(row);
  }
  return { forecaster: f, rows, lastList, calendar: cal, trail, trailDay, dump, universe };
}

export function summariseRows(rows: DayRow[], key: string) {
  const r = rows.filter((x) => x.picks[key]).map((x) => x.picks[key].net);
  if (!r.length) return null;
  const mean = r.reduce((a, b) => a + b, 0) / r.length;
  const sd = Math.sqrt(r.reduce((a, b) => a + (b - mean) ** 2, 0) / r.length);
  let eq = 1, peak = 1, dd = 0;
  for (const x of r) { eq *= 1 + x / 100; peak = Math.max(peak, eq); dd = Math.min(dd, eq / peak - 1); }
  return {
    days: r.length, avgNetPct: mean, avgGrossPct: rows.filter((x) => x.picks[key]).reduce((a, x) => a + x.picks[key].gross, 0) / r.length,
    winDaysPct: (r.filter((x) => x > 0).length / r.length) * 100, daysOver1Pct: (r.filter((x) => x >= 1).length / r.length) * 100, daysOver2Pct: (r.filter((x) => x >= 2).length / r.length) * 100,
    worstPct: Math.min(...r), bestPct: Math.max(...r), sharpe: sd > 0 ? (mean / sd) * Math.sqrt(252) : 0, maxDrawdownPct: dd * 100, finalEquity: eq,
  };
}

export function writePredictOutputs(res: ReturnType<typeof predictBacktest>, o: PredictOptions) {
  fs.mkdirSync("state", { recursive: true });
  fs.mkdirSync("signals", { recursive: true });
  const keys = o.ks.flatMap((k) => [`gap${k}`, `day${k}`]);
  const table = Object.fromEntries(keys.map((k) => [k, summariseRows(res.rows, k)]));
  const ic = res.rows.map((r) => r.ic);
  const meanIc = ic.reduce((a, b) => a + b, 0) / (ic.length || 1);
  const icSd = Math.sqrt(ic.reduce((a, b) => a + (b - meanIc) ** 2, 0) / (ic.length || 1));
  const market = res.rows.reduce((a, r) => a + r.market, 0) / (res.rows.length || 1);
  const sm = res.forecaster.summary(250);
  // only trade on days when the expected gain after costs clears a bar; otherwise stay in cash
  const gate = [-9, 0, 0.1, 0.2, 0.3, 0.4].map((th) => {
    const r = res.rows.filter((x) => x.picks.gap5);
    const on = r.filter((x) => x.exp5 >= th);
    const net = on.map((x) => x.picks.gap5.net);
    const mean = net.reduce((a, b) => a + b, 0) / (net.length || 1);
    const all = r.map((x) => (x.exp5 >= th ? x.picks.gap5.net : 0));
    let eq = 1, peak = 1, dd = 0;
    for (const v of all) { eq *= 1 + v / 100; peak = Math.max(peak, eq); dd = Math.min(dd, eq / peak - 1); }
    return { threshold: th, tradedPct: (on.length / (r.length || 1)) * 100, avgPerTradedDay: mean, avgPerDay: all.reduce((a, b) => a + b, 0) / (all.length || 1), winPct: (net.filter((v) => v > 0).length / (net.length || 1)) * 100, maxDrawdownPct: dd * 100 };
  });
  const mp = res.rows.map((x) => x.marketPred), mr = res.rows.map((x) => x.market);
  const mpm = mp.reduce((a, b) => a + b, 0) / (mp.length || 1), mrm = mr.reduce((a, b) => a + b, 0) / (mr.length || 1);
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < mp.length; i++) { sxy += (mp[i] - mpm) * (mr[i] - mrm); sxx += (mp[i] - mpm) ** 2; syy += (mr[i] - mrm) ** 2; }
  const marketCorr = sxx && syy ? sxy / Math.sqrt(sxx * syy) : 0;
  const evalOut = {
    gate, marketCorr,
    options: { ...o, globals: (o.globals ?? []).map((g) => g.name) }, from: res.rows[0]?.t, to: res.rows[res.rows.length - 1]?.t, days: res.rows.length,
    rankIc: meanIc, rankIcTStat: icSd > 0 ? (meanIc / icSd) * Math.sqrt(ic.length) : 0, marketAvgGapPct: market, table, summary: sm,
    series: res.rows.slice(-1000).map((r) => ({ t: r.t, gap5: r.picks.gap5?.net ?? 0, day5: r.picks.day5?.net ?? 0, market: r.market, ic: r.ic, exp5: r.exp5 })),
    errorSeries: res.forecaster.daily.slice(-700).filter((d) => d.n > 0).map((d) => ({ t: d.t, mae: d.maeGap, base: d.maeGapBase })),
    weightSeries: res.forecaster.weightHist.slice(-700),
    misses: res.forecaster.misses.slice(-12).reverse(),
  };
  fs.writeFileSync(path.resolve("state/forecast_eval.json"), JSON.stringify(evalOut));
  // the reasons for the big misses, from filings, headlines, deals and dividends rather than price alone
  spawnSync(process.platform === "win32" ? "python" : "python3", ["-u", "-m", "quant.why_misses"], { stdio: "inherit", env: { ...process.env, PYTHONPATH: path.resolve("research_py"), PYTHONIOENCODING: "utf-8" } });
  fs.writeFileSync(path.resolve("state/forecaster.json"), JSON.stringify(res.forecaster.save()));
  const costOf = (sym: string) => { const b = res.universe.get(sym)!; return tripCost(b, b.length - 1, o); };
  const withCost = (l: typeof res.lastList) => l.map((x) => ({ ...x, costPct: costOf(x.symbol), netPct: x.gapPct - costOf(x.symbol) }));
  const top = withCost(res.lastList).sort((a, b) => b.netPct - a.netPct).slice(0, 15);
  const topDay = [...res.lastList].sort((a, b) => b.r1Pct - a.r1Pct).slice(0, 15);
  const asOf = res.calendar[res.calendar.length - 1];
  // past figures train the second model that picks the opening list; the latest day's go in forecast_all.json
  fs.writeFileSync(path.resolve("signals/rls_gap.csv"), res.dump.join("\n"));
  fs.writeFileSync(path.resolve("signals/forecast_all.json"), JSON.stringify({ asOf, list: withCost(res.lastList) }));
  const exp5 = top.slice(0, 5).reduce((a, x) => a + x.netPct, 0) / Math.max(1, Math.min(5, top.length));
  const call = exp5 >= GATE_PCT ? "trade" : "cash";
  fs.writeFileSync(path.resolve("signals/forecast_today.json"), JSON.stringify({ asOf, byGap: top, byDay: topDay, exp5, call, gatePct: GATE_PCT, expectedMarketGap: res.lastList.length ? res.lastList.reduce((a, x) => a + x.gapPct, 0) / res.lastList.length : 0 }));
  spawnSync(process.platform === "win32" ? "python" : "python3", ["-u", "-W", "ignore", "-m", "quant.opening"], { stdio: "inherit", env: { ...process.env, PYTHONPATH: path.resolve("research_py"), PYTHONIOENCODING: "utf-8" } });
  return evalOut;
}

const GROUPS: Record<string, string[]> = {
  US_STOCKS: ["SP500", "NASDAQ", "NDX", "DOW", "RUSSELL"],
  EUROPE: ["DAX", "FTSE", "CAC", "STOXX50"],
  ASIA: ["NIKKEI", "HANGSENG", "SHANGHAI", "KOSPI", "ASX", "TAIWAN", "STI"],
  OIL: ["CRUDE", "BRENT"],
  METALS: ["GOLD", "SILVER"],
};

// Only these have finished by India's close (15:30 IST). Every other series, and any added later, counts as still
// trading: on day D only its earlier sessions are known.
const DONE_BY_CLOSE = new Set([...GROUPS.ASIA, "INDIAVIX", "BANKNIFTY"]);

/** For each calendar day, the move of the latest session dated before it (carried over holidays, at most a week). */
function lagged(ret: Map<string, number>): Map<string, number> {
  const days = [...ret.keys()].sort();
  const out = new Map<string, number>();
  days.forEach((t, k) => {
    const next = days[k + 1];
    for (let n = 1; n <= 7; n++) {
      const d = new Date(Date.parse(`${t}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
      out.set(d, ret.get(t)!);
      if (next && d >= next) break;
    }
  });
  return out;
}

/** Reads data_global/*.csv (see quant.global_data). Each value is the percent change versus the previous row. */
/** Series whose newest value is more than a few days behind the prices: the model would read them as "no move". */
export function staleGlobals(lastPriceDay: string, dir = "data_global"): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith(".csv")).filter((f) => {
    const last = fs.readFileSync(path.join(dir, f), "utf8").trim().split(/\r?\n/).at(-1)!.split(",")[0];
    return !(Date.parse(lastPriceDay) - Date.parse(last) <= 5 * 86_400_000);
  }).map((f) => f.slice(0, -4));
}

export function loadGlobals(dir = "data_global", only?: string[]): GlobalSeries[] {
  if (!fs.existsSync(dir)) return [];
  const out: GlobalSeries[] = [];
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".csv"))) {
    const name = f.replace(/\.csv$/, "");
    if (only && !only.includes(name)) continue;
    const lines = fs.readFileSync(path.join(dir, f), "utf8").trim().split(/\r?\n/).slice(1);
    const ret = new Map<string, number>();
    let prev = NaN;
    for (const ln of lines) {
      const [t, c] = ln.split(",");
      const v = Number(c);
      if (Number.isFinite(v) && Number.isFinite(prev) && prev > 0) ret.set(t, (v / prev - 1) * 100);
      if (Number.isFinite(v)) prev = v;
    }
    out.push({ name, ret: DONE_BY_CLOSE.has(name) ? ret : lagged(ret) });
  }
  // blend related markets into one block each so the model sees a handful of clear signals, not 25 near copies
  const byName = new Map(out.map((g) => [g.name, g]));
  const used = new Set<string>();
  const blended: GlobalSeries[] = [];
  for (const [gname, members] of Object.entries(GROUPS)) {
    const have = members.map((m) => byName.get(m)).filter((x): x is GlobalSeries => !!x);
    if (!have.length) continue;
    have.forEach((h) => used.add(h.name));
    const dates = new Set(have.flatMap((h) => [...h.ret.keys()]));
    const ret = new Map<string, number>();
    for (const d of dates) {
      const vals = have.map((h) => h.ret.get(d)).filter((v): v is number => v !== undefined);
      if (vals.length) ret.set(d, vals.reduce((a, b) => a + b, 0) / vals.length);
    }
    blended.push({ name: gname, ret });
  }
  return [...blended, ...out.filter((g) => !used.has(g.name))];
}
