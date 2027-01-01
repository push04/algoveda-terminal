import fs from "node:fs";
import https from "node:https";
import path from "node:path";
import { parseArgs, coerce, type ParsedArgs } from "./util/args.js";
import { loadUniverse, listSymbols, readBars, DATA_DIR } from "./data/store.js";
import { refreshSymbol } from "./data/yahoo.js";
import { runBacktest, type BacktestOptions } from "./runner.js";
import { optimize, type Objective } from "./research/optimize.js";
import { walkForward } from "./research/walkforward.js";
import { tournament } from "./research/tournament.js";
import { fetchDividends, fetchGold, fetchMembers, goldBars, fetchPositions, fetchTotalReturn, membership, totalReturnIndex } from "./research/history.js";
import { testSignals } from "./research/signals.js";
import { fillReport, recordFill } from "./paper_fills.js";
import { monteCarlo } from "./research/montecarlo.js";
import { STRATEGIES, getStrategy, mergeParams } from "./strategies/index.js";
import { scaleCosts, resolveCostModel } from "./costs.js";
import { writeReport } from "./report.js";
import { analyzeResult } from "./analyze.js";
import { Learner, saveLessons, loadLessons } from "./learning.js";
import { initSession, loadSession, runSession, sessionSymbols } from "./paper.js";
import { DEFAULT_ENGINE, type EngineConfig } from "./engine.js";
import { Engine } from "./engine.js";
import { predictBacktest, writePredictOutputs, loadGlobals, staleGlobals, DEFAULT_PREDICT } from "./predict/run.js";
import { sortedCalendar } from "./data/store.js";
import type { Bar, Params, Universe } from "./types.js";
import type { Metrics } from "./metrics.js";

const BENCH = process.env.ALGOVEDA_BENCH ?? "NIFTY50";
const flag = (a: ParsedArgs, k: string): string | undefined => (typeof a.flags[k] === "string" ? (a.flags[k] as string) : undefined);
const numFlag = (a: ParsedArgs, k: string): number | undefined => (flag(a, k) !== undefined ? Number(flag(a, k)) : undefined);

function engineFromArgs(a: ParsedArgs): Partial<EngineConfig> {
  const e: Partial<EngineConfig> = {};
  const set = <K extends keyof EngineConfig>(key: K, v: EngineConfig[K] | undefined) => {
    if (v !== undefined && !(typeof v === "number" && Number.isNaN(v))) e[key] = v;
  };
  set("capital", numFlag(a, "capital"));
  set("maxPositions", numFlag(a, "max-positions"));
  set("maxPositionPct", numFlag(a, "max-position-pct"));
  set("sizing", flag(a, "sizing") as EngineConfig["sizing"] | undefined);
  set("riskPerTrade", numFlag(a, "risk"));
  set("targetVol", numFlag(a, "target-vol"));
  set("cost", flag(a, "cost"));
  set("slippageBps", numFlag(a, "slippage"));
  set("killDrawdown", numFlag(a, "kill"));
  set("regimeSma", numFlag(a, "regime-sma"));
  set("maxParticipation", numFlag(a, "participation"));
  set("minTurnover", numFlag(a, "min-turnover") ?? 1e7);
  // not for paper trading: there a gap in the data is a failed download, not a delisting
  if (a.cmd !== "paper" && a.cmd !== "signals") set("staleExitDays", 30);
  const dd = flag(a, "dd-derisk")?.split(",").map(Number);
  if (dd?.[0]) { e.ddDeriskStart = dd[0]; if (dd[1]) e.ddDeriskFull = dd[1]; if (dd[2]) e.ddDeriskFloor = dd[2]; }
  set("portVolTarget", numFlag(a, "port-vol"));
  set("cashYield", numFlag(a, "cash-yield") !== undefined ? numFlag(a, "cash-yield")! / 100 : 0.06);
  const index = flag(a, "members");
  if (index) e.members = membership(index);
  return e;
}

function paramsFromArgs(a: ParsedArgs): Params {
  const p: Params = {};
  for (const [k, v] of Object.entries(a.params)) p[k] = coerce(v) as never;
  return p;
}

function load(a: ParsedArgs): { universe: Universe; bench?: Bar[] } {
  const syms = flag(a, "symbols")?.split(",").map((s) => s.trim()).filter(Boolean);
  const all = syms?.length ? syms : listSymbols().filter((s) => s !== BENCH);
  if (!all.length) throw new Error(`No data in ${DATA_DIR}. Get real prices first: npm run bot -- fetch`);
  const to = flag(a, "to");
  let universe = loadUniverse({ symbols: all, to });
  // tradability screen: median daily turnover (close*volume) over the last 60 bars must clear a floor (default INR 1 crore)
  // Only for commands about today. Backtests apply the same floor day by day inside the engine,
  // because choosing stocks by today's turnover would let them see the future.
  const minTurnover = numFlag(a, "min-turnover") ?? 1e7;
  if (minTurnover > 0 && (a.cmd === "signals" || a.cmd === "paper")) {
    const before = universe.size;
    universe = new Map([...universe].filter(([, bars]) => {
      const t = bars.slice(-60).map((b) => b.c * b.v).sort((x, y) => x - y);
      return t.length >= 20 && t[Math.floor(t.length / 2)] >= minTurnover;
    }));
    if (universe.size < before) console.log(`(liquidity screen: kept ${universe.size}/${before} symbols with median turnover >= INR ${(minTurnover / 1e7).toFixed(2)} cr/day)`);
  }
  if (!universe.size) throw new Error("No usable symbols loaded (need >= 60 bars each).");
  // the gold fund joins only for the strategy that holds it
  const wants = a.cmd === "paper" && a.positional[0] !== "init" ? loadSession(a.positional[1] ?? "default").strategy : flag(a, "strategy");
  if (wants === "shield" || wants === "guarded" || wants === "swing") {
    const gold = goldBars();
    if (!gold) throw new Error("No gold fund prices. Run: npm run bot -- history gold");
    // no further than the share prices, or the last day would hold gold and no shares
    const last = to ?? sortedCalendar(universe).at(-1)!;
    universe.set("GOLDBEES", gold.filter((b) => b.t <= last));
  }
  let bench = readBars(BENCH) ?? undefined;
  if (bench && to) bench = bench.filter((b) => b.t <= to);
  return { universe, bench };
}

const pad = (s: string | number, n: number) => String(s).padStart(n);
const fx = (n: number, d = 2) => (Number.isFinite(n) ? n.toFixed(d) : "—");

function printMetrics(m: Metrics) {
  console.log(
    [
      `Period        ${m.startDate} → ${m.endDate} (${fx(m.years, 1)}y)`,
      `Return        ${fx(m.totalReturnPct)}%   CAGR ${fx(m.cagrPct)}%   Vol ${fx(m.annVolPct)}%`,
      `Risk-adj      Sharpe ${fx(m.sharpe)}  Sortino ${fx(m.sortino)}  Calmar ${fx(m.calmar)}`,
      `Drawdown      ${fx(m.maxDrawdownPct)}%   longest ${m.maxDrawdownDays} days`,
      `Trades        ${m.trades}  win ${fx(m.winRatePct, 1)}%  PF ${fx(m.profitFactor)}  expectancy ${fx(m.expectancyPct)}%  avgR ${m.avgR === null ? "—" : fx(m.avgR)}  hold ${fx(m.avgHoldDays, 1)}d`,
      `Exposure      ${fx(m.exposurePct, 0)}% in market   costs ₹${Math.round(m.totalCosts).toLocaleString("en-IN")} (${fx(m.costDragPct)}% of capital)`,
      m.benchmark ? `vs Benchmark   ${fx(m.benchmark.totalReturnPct)}% (CAGR ${fx(m.benchmark.cagrPct)}%)  alpha ${fx(m.benchmark.alphaPct)}%  beta ${fx(m.benchmark.beta)}  IR ${fx(m.benchmark.infoRatio)}` : "",
    ]
      .filter(Boolean)
      .join("\n"),
  );
}

function btOpts(a: ParsedArgs, universe: Universe, bench?: Bar[]): BacktestOptions {
  const engine = engineFromArgs(a);
  if (flag(a, "strategy") === "buy_hold" && engine.maxPositions === undefined) engine.maxPositions = universe.size;
  return { strategy: flag(a, "strategy") ?? "trend_ensemble", params: paramsFromArgs(a), engine, from: flag(a, "from"), to: flag(a, "to"), benchmark: bench, scoreBenchmark: totalReturnIndex() };
}

async function main() {
  const a = parseArgs(process.argv.slice(2));
  const profileName = flag(a, "profile");
  if (profileName) {
    const all = JSON.parse(fs.readFileSync(path.resolve("config/profiles.json"), "utf8"));
    const prof = all[profileName];
    if (!prof) throw new Error(`Unknown profile "${profileName}". Have: ${Object.keys(all).filter((k) => !k.startsWith("_")).join(", ")}`);
    if (a.flags.strategy === undefined) a.flags.strategy = prof.strategy;
    for (const [k, v] of Object.entries(prof.flags ?? {})) if (a.flags[k] === undefined) a.flags[k] = v as string;
    for (const [k, v] of Object.entries(prof.params ?? {})) if (a.params[k] === undefined) a.params[k] = v as string;
    console.log(`[profile ${profileName}] ${prof.description}`);
  }
  switch (a.cmd) {
    case "strategies": {
      for (const s of Object.values(STRATEGIES)) console.log(`\n${s.name}\n  ${s.description}\n  defaults: ${JSON.stringify(s.defaults)}${s.grid ? `\n  grid:     ${JSON.stringify(s.grid)}` : ""}`);
      break;
    }
    case "universe": {
      // Rebuild config/universe.json from NSE's published constituent lists (union, de-duplicated).
      // NSE's broadest official index (Total Market) is ~750 names; "all" adds every EQ-series listing (~2,000+, mostly illiquid).
      const FILES: Record<string, string> = {
        nifty100: "ind_nifty100list.csv", nifty200: "ind_nifty200list.csv", nifty500: "ind_nifty500list.csv",
        midcap150: "ind_niftymidcap150list.csv", smallcap250: "ind_niftysmallcap250list.csv", microcap250: "ind_niftymicrocap250_list.csv",
        totalmarket: "ind_niftytotalmarket_list.csv",
      };
      const wanted = (flag(a, "index") ?? "nifty500,microcap250,smallcap250,midcap150,totalmarket").split(",");
      const get = (url: string) => new Promise<string>((resolve, reject) => {
        // NSE's archive hangs Node's fetch (broken IPv6 route) and rejects non-browser UAs: force IPv4 + browser UA.
        const req = https.get(url, { headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36" }, timeout: 20_000, family: 4 }, (res) => {
          if (res.statusCode !== 200) { res.resume(); reject(new Error(`HTTP ${res.statusCode}`)); return; }
          let data = "";
          res.on("data", (c) => (data += c));
          res.on("end", () => resolve(data));
        });
        req.on("timeout", () => req.destroy(new Error("request timed out")));
        req.on("error", reject);
      });
      const merged = new Map<string, { local: string; yahoo: string; sector?: string }>();
      for (const name of wanted) {
        const isAll = name === "all";
        const url = isAll ? "https://nsearchives.nseindia.com/content/equities/EQUITY_L.csv" : `https://nsearchives.nseindia.com/content/indices/${FILES[name] ?? `ind_${name}list.csv`}`;
        try {
          const lines = (await get(url)).trim().split(/\r?\n/);
          const hdr = lines[0].split(",").map((h) => h.trim());
          const si = hdr.indexOf("Symbol");
          const ii = hdr.indexOf("Industry");
          const ser = hdr.indexOf("SERIES");
          let added = 0;
          for (const l of lines.slice(1)) {
            const p = l.split(",");
            if (!p[si] || (isAll && ser >= 0 && p[ser].trim() !== "EQ")) continue;
            const sym = p[si].trim();
            if (!merged.has(sym)) { merged.set(sym, { local: sym.replace(/[^A-Za-z0-9]/g, "_"), yahoo: `${sym}.NS`, sector: ii >= 0 ? p[ii] : undefined }); added++; }
          }
          console.log(`  ${name.padEnd(12)} +${added} new (total ${merged.size})`);
        } catch (e) {
          console.warn(`  ${name.padEnd(12)} skipped: ${e instanceof Error ? e.message : e}`);
        }
      }
      const symbols = [...merged.values()];
      const file = path.resolve(flag(a, "universe") ?? "config/universe.json");
      fs.writeFileSync(file, JSON.stringify({ benchmark: { local: "NIFTY50", yahoo: "^NSEI" }, symbols }, null, 1));
      console.log(`Wrote ${symbols.length} unique symbols to ${file}. Next: fetch --missing`);
      break;
    }
    case "fetch": {
      const cfg = JSON.parse(fs.readFileSync(path.resolve(flag(a, "universe") ?? "config/universe.json"), "utf8"));
      const only = flag(a, "symbols")?.split(",");
      const have = new Set(listSymbols());
      const missingOnly = a.flags.missing === true;
      const list = [{ local: cfg.benchmark.local, yahoo: cfg.benchmark.yahoo }, ...cfg.symbols].filter((s: { local: string }) => (!only || only.includes(s.local) || s.local === cfg.benchmark.local) && !(missingOnly && have.has(s.local)));
      const workers = numFlag(a, "workers") ?? 4;
      let ok = 0;
      let failed = 0;
      let next = 0;
      const worker = async () => {
        while (next < list.length) {
          const s = list[next++];
          try {
            await refreshSymbol(s.local, s.yahoo, flag(a, "range") ?? "10y");
            ok++;
          } catch (e) {
            failed++;
            console.warn(`  x ${s.local.padEnd(14)} ${e instanceof Error ? e.message : e}`);
          }
          if ((ok + failed) % 25 === 0) console.log(`  ... ${ok + failed}/${list.length} (ok ${ok}, failed ${failed})`);
          await new Promise((r) => setTimeout(r, 250));
        }
      };
      await Promise.all(Array.from({ length: workers }, worker));
      console.log(`Fetched ${ok}/${list.length} (${failed} failed). Everything else in the bot works offline from ${DATA_DIR}.`);
      if (failed > ok) process.exitCode = 1;
      break;
    }
    case "info": {
      const syms = listSymbols();
      console.log(`${syms.length} files in ${DATA_DIR}`);
      for (const s of syms.slice(0, 80)) {
        const b = readBars(s)!;
        console.log(`  ${s.padEnd(12)} ${pad(b.length, 5)} bars  ${b[0]?.t} → ${b[b.length - 1]?.t}`);
      }
      break;
    }
    case "backtest": {
      const { universe, bench } = load(a);
      const r = runBacktest(universe, btOpts(a, universe, bench));
      console.log(`\n${r.strategy}  ${JSON.stringify(r.params)}  universe=${universe.size} symbols\n`);
      printMetrics(r.metrics);
      const out = flag(a, "report");
      if (out !== undefined) console.log("\nReport:", writeReport(r, typeof a.flags.report === "string" ? out : `reports/${r.strategy}.html`));
      break;
    }
    case "analyze": {
      const { universe, bench } = load(a);
      const r = runBacktest(universe, btOpts(a, universe, bench));
      console.log(`${r.strategy} ${JSON.stringify(r.params)}\n`);
      printMetrics(r.metrics);
      console.log("\n" + analyzeResult(r));
      break;
    }
    case "learn": {
      // Study the base strategy's own closed trades up to --to and save what it learned.
      const { universe, bench } = load(a);
      const o0 = btOpts(a, universe, bench);
      // observe-only wrapper: tags every entry but never vetoes/resizes, so the studied trades are the base strategy's own
      const o = { ...o0, strategy: "adaptive", params: { ...o0.params, base: o0.strategy, minSamples: 1e9, symbolLosses: 1e9, streakBelow: -1e9 } };
      const r = runBacktest(universe, o);
      const l = new Learner();
      l.sync(r.trades);
      const out = flag(a, "out") ?? "state/lessons.json";
      saveLessons(out, l);
      console.log(`Studied ${r.trades.length} closed trades of ${o0.strategy} (${r.metrics.startDate} -> ${r.metrics.endDate}).\n`);
      console.log(l.report());
      console.log(`\nSaved to ${out}. Use it ONLY on data AFTER ${r.metrics.endDate}:  --strategy adaptive base=${o0.strategy} lessons=${out} --from <later date>`);
      break;
    }
    case "lessons": {
      const l = new Learner(undefined, loadLessons(flag(a, "file") ?? "state/lessons.json"));
      console.log(l.report());
      break;
    }
    case "compare": {
      const { universe, bench } = load(a);
      const rows = Object.keys(STRATEGIES).flatMap((name) => {
        if (name === "ml_scores") return []; // needs an external score file; run it explicitly

        const o = btOpts({ ...a, flags: { ...a.flags, strategy: name }, params: {} }, universe, bench);
        const r = runBacktest(universe, o);
        return [{ name, m: r.metrics }];
      });
      rows.sort((x, y) => y.m.sharpe - x.m.sharpe);
      console.log(`${"strategy".padEnd(22)}${pad("CAGR%", 8)}${pad("Sharpe", 8)}${pad("MaxDD%", 9)}${pad("Calmar", 8)}${pad("Trades", 8)}${pad("Win%", 7)}${pad("PF", 6)}${pad("Expo%", 7)}`);
      for (const { name, m } of rows) console.log(`${name.padEnd(22)}${pad(fx(m.cagrPct), 8)}${pad(fx(m.sharpe), 8)}${pad(fx(m.maxDrawdownPct), 9)}${pad(fx(m.calmar), 8)}${pad(m.trades, 8)}${pad(fx(m.winRatePct, 0), 7)}${pad(fx(m.profitFactor), 6)}${pad(fx(m.exposurePct, 0), 7)}`);
      break;
    }
    case "tournament": {
      const { universe, bench } = load(a);
      const split = flag(a, "split") ?? "2023-01-01";
      const rows = tournament(universe, bench, engineFromArgs(a), split, undefined, (n) => process.stderr.write(`  ${n}\n`), totalReturnIndex());
      const cols = (m: Metrics) => `${pad(fx(m.cagrPct, 1), 7)}${pad(fx(m.sharpe), 7)}${pad(fx(m.maxDrawdownPct, 1), 7)}`;
      console.log(`Universe ${universe.size} symbols. Design years up to ${split}, held out from ${split}. Ranked on design years only.\n`);
      console.log(`${"".padEnd(26)}${"---- design ----".padStart(21)}   ${"--- held out ---".padStart(21)}`);
      console.log(`${"entry".padEnd(26)}${pad("CAGR%", 7)}${pad("Sharpe", 7)}${pad("MaxDD%", 7)}   ${pad("CAGR%", 7)}${pad("Sharpe", 7)}${pad("MaxDD%", 7)}${pad("Trades", 8)}`);
      for (const r of rows) console.log(`${r.name.padEnd(26)}${cols(r.design)}   ${cols(r.holdout)}${pad(r.holdout.trades, 8)}`);
      const b = rows[0];
      if (b.design.benchmark && b.holdout.benchmark) console.log(`${`${BENCH}${totalReturnIndex() ? " with dividends" : " (price only)"}`.padEnd(26)}${pad(fx(b.design.benchmark.cagrPct, 1), 7)}${" ".repeat(14)}   ${pad(fx(b.holdout.benchmark.cagrPct, 1), 7)}`);
      break;
    }
    case "history": {
      // records for honest backtests: history [members|dividends|positions|index|all]
      const what = a.positional[0] ?? "all";
      const jobs = { members: fetchMembers, dividends: fetchDividends, positions: fetchPositions, index: fetchTotalReturn, gold: fetchGold };
      for (const [name, job] of Object.entries(jobs)) if (what === "all" || what === name) await job();
      break;
    }
    case "signals-test": {
      const index = readBars(BENCH);
      if (!index) throw new Error(`No ${BENCH} prices in ${DATA_DIR}.`);
      const { tests, newsDays } = testSignals(index, flag(a, "split"));
      console.log(`Rank correlation with the ${BENCH} move from the next open. |t| under 2 is indistinguishable from chance.\n`);
      console.log(`${"signal".padEnd(30)}${pad("days ahead", 12)}  ${"period".padEnd(18)}${pad("days", 6)}${pad("corr", 8)}${pad("t", 7)}`);
      for (const r of tests) console.log(`${r.label.padEnd(30)}${pad(r.ahead, 12)}  ${r.period.padEnd(18)}${pad(r.days, 6)}${pad(fx(r.ic, 3), 8)}${pad(fx(r.t, 1), 7)}`);
      if (newsDays < 60) console.log(`\nHeadline tone: ${newsDays} trading days recorded so far, 60 are needed before testing it.`);
      break;
    }
    case "optimize": {
      const { universe, bench } = load(a);
      const o = btOpts(a, universe, bench);
      const grid: Record<string, number[]> = {};
      for (const [k, v] of Object.entries(a.params)) grid[k] = v.split(",").map(Number);
      const { params: _unusedP, ...oRest } = o;
      const { rows, tested } = optimize(universe, { ...oRest, grid: Object.keys(grid).length ? grid : undefined, objective: (flag(a, "objective") as Objective) ?? "sharpe", top: numFlag(a, "top") ?? 10 });
      console.log(`Tested ${tested} parameter sets (objective: ${flag(a, "objective") ?? "sharpe"}). Prefer high STABILITY - isolated peaks are usually overfit.\n`);
      for (const r of rows) console.log(`score ${pad(fx(r.score), 6)}  stability ${pad(fx(r.stability), 6)}  CAGR ${pad(fx(r.metrics.cagrPct), 6)}%  DD ${pad(fx(r.metrics.maxDrawdownPct), 7)}%  trades ${pad(r.metrics.trades, 4)}  ${JSON.stringify(r.params)}`);
      break;
    }
    case "walkforward": {
      const { universe, bench } = load(a);
      const o = btOpts(a, universe, bench);
      const { params: _unusedW, ...oW } = o;
      const w = walkForward(universe, { ...oW, objective: (flag(a, "objective") as Objective) ?? "sharpe", trainDays: numFlag(a, "train") ?? 504, testDays: numFlag(a, "test") ?? 126 });
      for (const x of w.windows) console.log(`${x.testFrom} → ${x.testTo}  IS ${pad(fx(x.inSample), 5)}  OOS ${pad(fx(x.outOfSample), 5)}  ret ${pad(fx(x.oosReturnPct), 7)}%  trades ${pad(x.oosTrades, 3)}  ${JSON.stringify(x.params)}`);
      console.log(`\nOut-of-sample only (stitched):`);
      printMetrics(w.oosMetrics);
      console.log(`\nWalk-forward efficiency ${fx(w.efficiency)} (OOS/IS score; <0.5 suggests overfitting)   profitable windows ${fx(w.profitableWindowsPct, 0)}%`);
      break;
    }
    case "montecarlo": {
      const { universe, bench } = load(a);
      const r = runBacktest(universe, btOpts(a, universe, bench));
      const mc = monteCarlo(r.curve, { paths: numFlag(a, "paths") ?? 2000, seed: numFlag(a, "seed") });
      console.log(`${mc.paths} bootstrap paths of ${mc.horizonDays} days from ${r.strategy}'s own returns:\n`);
      console.log(`Final return   5%: ${fx(mc.finalReturnPct.p5)}%   25%: ${fx(mc.finalReturnPct.p25)}%   median: ${fx(mc.finalReturnPct.p50)}%   75%: ${fx(mc.finalReturnPct.p75)}%   95%: ${fx(mc.finalReturnPct.p95)}%`);
      console.log(`Max drawdown   median: ${fx(mc.maxDrawdownPct.p50)}%   bad-luck (95th): ${fx(mc.maxDrawdownPct.p95)}%   worst: ${fx(mc.maxDrawdownPct.worst)}%`);
      console.log(`P(loss) ${fx(mc.probLossPct, 1)}%   P(DD>20%) ${fx(mc.probDrawdownOver20Pct, 1)}%   P(DD>30%) ${fx(mc.probDrawdownOver30Pct, 1)}%`);
      break;
    }
    case "stress": {
      const { universe, bench } = load(a);
      const o = btOpts(a, universe, bench);
      const base = resolveCostModel(o.engine?.cost as string | undefined);
      console.log("Cost/slippage stress - an edge that dies at 2x costs is not an edge:\n");
      for (const [label, k, slip] of [["1x costs", 1, 5], ["2x costs", 2, 10], ["3x costs", 3, 20], ["5x costs", 5, 30]] as const) {
        const r = runBacktest(universe, { ...o, engine: { ...o.engine, cost: scaleCosts(base, k), slippageBps: slip } });
        console.log(`${label.padEnd(9)} slip ${pad(slip, 2)}bps  CAGR ${pad(fx(r.metrics.cagrPct), 7)}%  Sharpe ${pad(fx(r.metrics.sharpe), 6)}  DD ${pad(fx(r.metrics.maxDrawdownPct), 7)}%`);
      }
      break;
    }
    case "signals": {
      // What would the strategy do at the next open, based on the latest bar in data/?
      const { universe, bench } = load(a);
      const o = btOpts(a, universe, bench);
      const def = getStrategy(o.strategy);
      const params = mergeParams(def, o.params);
      const last = sortedCalendar(universe).slice(-1)[0];
      const eng = new Engine(o.engine ?? {}, universe, bench);
      eng.prime(last);
      const decisions = def.create(params, universe, bench).onBar(eng.context(last));
      console.log(`${def.name} ${JSON.stringify(params)} - signals as of ${last} close:\n`);
      if (!decisions.length) console.log("  (no new entries/exits)");
      for (const d of decisions.sort((x, y) => (y.score ?? 0) - (x.score ?? 0))) console.log(`  ${d.want.toUpperCase().padEnd(5)} ${d.symbol.padEnd(12)} score ${pad(fx(d.score ?? 0), 7)}  stop ${d.stop ? fx(d.stop) : "—"}  ${d.reason ?? ""}`);
      break;
    }
    case "predict": {
      // predict [--warmup 500] [--cost-pct 0.25] [--from D] [--to D]: replay history day by day, forecast, grade, learn
      const { universe, bench } = load(a);
      const o = { ...DEFAULT_PREDICT, warmup: numFlag(a, "warmup") ?? DEFAULT_PREDICT.warmup, costPct: numFlag(a, "cost-pct") ?? (a.flags["with-costs"] !== undefined ? 0.25 : DEFAULT_PREDICT.costPct), minTurnover: numFlag(a, "min-turnover") ?? DEFAULT_PREDICT.minTurnover, minPrice: numFlag(a, "min-price") ?? DEFAULT_PREDICT.minPrice, circuitFilter: a.flags["no-circuit-filter"] === undefined, globals: a.flags["no-globals"] === undefined ? loadGlobals(flag(a, "globals-dir") ?? "data_global", flag(a, "globals")?.split(",")) : [], sizeCost: a.flags["with-costs"] !== undefined && a.flags["flat-cost"] === undefined, baseCostPct: a.flags["with-costs"] !== undefined ? numFlag(a, "base-cost") ?? 0.2 : 0, from: flag(a, "from"), to: flag(a, "to") };
      if (o.globals?.length) console.log(`Using ${o.globals.length} overnight global series: ${o.globals.map((g) => g.name).join(", ")}`);
      const old = o.globals?.length ? staleGlobals(sortedCalendar(universe).at(-1)!, flag(a, "globals-dir") ?? "data_global") : [];
      if (old.length) console.warn(`Warning: overnight data is out of date for ${old.join(", ")}. Run: python -m quant.global_data`);
      const t0 = Date.now();
      const res = predictBacktest(universe, bench, o);
      const out = writePredictOutputs(res, o);
      console.log(`Replayed ${res.calendar.length} days over ${universe.size} stocks in ${((Date.now() - t0) / 1000).toFixed(0)}s. Scored ${out.days} days (${out.from} to ${out.to}).`);
      console.log(`Overnight gap ranking: rank IC ${out.rankIc.toFixed(4)} (t ${out.rankIcTStat.toFixed(1)}). Average stock gap: ${out.marketAvgGapPct.toFixed(3)}% a day.`);
      console.log(`Forecast error on the gap: ${out.summary.gapMae.toFixed(3)}% vs ${out.summary.gapMaeBaseline.toFixed(3)}% for guessing zero.`);
      console.log(`Five day direction hit rate: ${(out.summary.weekHitRate * 100).toFixed(1)}% over ${out.summary.weekSamples} calls.`);
      for (const [k, v] of Object.entries(out.table)) if (v) console.log(`  ${k.padEnd(6)} net ${v.avgNetPct >= 0 ? "+" : ""}${v.avgNetPct.toFixed(3)}%/day (gross ${v.avgGrossPct.toFixed(3)})  win ${v.winDaysPct.toFixed(0)}%  >=1% ${v.daysOver1Pct.toFixed(0)}%  >=2% ${v.daysOver2Pct.toFixed(0)}%  sharpe ${v.sharpe.toFixed(2)}  maxDD ${v.maxDrawdownPct.toFixed(0)}%`);
      const g5 = out.table.gap5;
      if (g5 && !o.sizeCost && !o.costPct) console.log(`These figures have no costs taken out. After a 0.25% round trip, gap5 would be ${(g5.avgGrossPct - 0.25).toFixed(3)}% a day. Add --with-costs for a full charge.`);
      fs.writeFileSync("state/forecast_trail.json", JSON.stringify(res.trail));
      fs.writeFileSync("state/forecast_trail_day.json", JSON.stringify(res.trailDay));
      console.log("Biggest recent misses:");
      for (const m of out.misses.slice(0, 5)) console.log(`  ${m.date} ${m.symbol} ${m.kind}: said ${m.predicted.toFixed(2)}%, got ${m.actual.toFixed(2)}%. ${m.reason}`);
      console.log("Written: state/forecast_eval.json, state/forecaster.json, signals/forecast_today.json");
      break;
    }
    case "paper": {
      const [sub, name = "default"] = a.positional;
      const { universe, bench } = load(a);
      // a held stock that has since turned illiquid must stay loaded, or its stop and exit never run
      if (sub === "run") for (const [s, b] of loadUniverse({ symbols: sessionSymbols(name), minBars: 1 })) universe.set(s, b);
      if (sub === "init") {
        const o = btOpts(a, universe, bench);
        const s = initSession(name, universe, bench, { strategy: o.strategy, params: o.params, engine: o.engine });
        console.log(`Paper session "${name}" started on ${s.startedOn} with ${s.strategy}. Queued orders for next open:`);
        for (const p of s.state.pending) console.log(`  ${p.side.toUpperCase()} ${p.symbol} x${p.qty}  ${p.reason ?? ""}`);
      } else if (sub === "run") {
        const r = runSession(name, universe, bench);
        console.log(`Processed ${r.newDays} new trading day(s). Equity ₹${Math.round(r.equity).toLocaleString("en-IN")}`);
        r.fills.forEach((f) => console.log("  " + f));
        console.log("Orders queued for next open:");
        r.pendingOrders.forEach((p) => console.log(`  ${p.side.toUpperCase()} ${p.symbol}${p.side === "buy" ? " x" + p.qty : ""}  ${p.reason ?? ""}`));
      } else if (sub === "status") {
        const s = loadSession(name);
        const last = s.state.equityCurve[s.state.equityCurve.length - 1];
        console.log(`Session ${name} (${s.strategy}) since ${s.startedOn}; last processed ${s.state.lastDate}; equity ₹${Math.round(last?.equity ?? 0).toLocaleString("en-IN")}; cash ₹${Math.round(s.state.cash).toLocaleString("en-IN")}`);
        for (const p of Object.values(s.state.positions)) console.log(`  HOLD ${p.symbol.padEnd(12)} x${p.qty} @ ${fx(p.entryPrice)}  stop ${p.stop ? fx(p.stop) : "—"}`);
        console.log(`Closed trades: ${s.state.trades.length}`);
      } else if (sub === "fill") {
        // paper fill <name> <SYMBOL> <buy|sell> <price> <YYYY-MM-DD>
        const [, , symbol, side, price, date] = a.positional;
        if (!symbol || (side !== "buy" && side !== "sell") || !(Number(price) > 0) || !date) throw new Error("usage: paper fill <name> <SYMBOL> <buy|sell> <price> <YYYY-MM-DD>");
        recordFill(name, { symbol: symbol.toUpperCase(), side, price: Number(price), date });
        console.log("Recorded.");
      } else if (sub === "fills") {
        const rows = fillReport(name, new Map([...universe, ...loadUniverse({ symbols: loadSession(name).symbols, minBars: 1 })]));
        if (!rows.length) console.log("No fills in this session yet.");
        const mean = (v: (number | null)[]) => { const x = v.filter((n): n is number => n !== null); return x.length ? `${fx(x.reduce((s, n) => s + n, 0) / x.length, 0)} over ${x.length}` : "none yet"; };
        for (const r of rows) console.log(`${r.date} ${r.side.toUpperCase().padEnd(4)} ${r.symbol.padEnd(12)} assumed ${pad(fx(r.assumed), 9)}  day average ${pad(r.typicalBps === null ? "—" : fx(r.typicalBps, 0), 5)} bps  your price ${r.actual === null ? "—" : `${fx(r.actual)} (${fx(r.actualBps!, 0)} bps)`}`);
        if (rows.length) console.log(`\nWorse than assumed, average basis points: day average ${mean(rows.map((r) => r.typicalBps))}; your prices ${mean(rows.map((r) => r.actualBps))}. The backtests assume 5.`);
      } else throw new Error("usage: paper <init|run|status|fill|fills> [name] [--strategy ...]");
      break;
    }
    default:
      console.log(`algoveda - offline algorithmic trading research & paper-trading engine (Indian equities)

DATA      universe [--index nifty500,microcap250,...|all]  rebuild config/universe.json from NSE (union)
          fetch [--missing --workers 4 --symbols A,B]  download adjusted daily bars from Yahoo (only online step)
          info                                        list local data
RESEARCH  strategies                                  list strategies and parameters
          backtest  --strategy S [--report [file]] [k=v ...]
          compare                                     run every strategy side by side
          tournament [--split 2023-01-01]             all strategies and overlays, design years vs held-out years
          learn --strategy S --to DATE [--out f]      post-mortem its closed trades, save lessons
          lessons [--file f]                          show what it has learned
          (adaptive) --strategy adaptive base=S [lessons=f]  strategy that vetoes/sizes entries from lessons
          optimize  --strategy S [k=1,2,3 ...] [--objective sharpe|calmar|cagr|sortino]
          walkforward --strategy S [--train 504 --test 126]
          montecarlo --strategy S [--paths 2000]
          stress    --strategy S                      re-run at 1x/2x/3x/5x costs & slippage
FORECAST  predict [--warmup 500 --with-costs]    daily forecaster: estimate next open gap and profit, grade, learn from misses
LIVE-SIM  signals   --strategy S                      what to do at the next open
          paper init|run|status [name] --strategy S   persistent paper-trading session (run daily after fetch)
          paper fill|fills [name]                      record real prices paid; compare them with the assumed ones
HONESTY   history [members|dividends|positions|index]  index lists by date, dividends, futures positions, index with dividends
          signals-test                                 do fund positions or headline tone predict the index?
          --members nifty100|nifty500                  backtest only the index's members of each date

COMMON    --profile balanced|defensive|aggressive  (see config/profiles.json)
          --symbols A,B  --from YYYY-MM-DD  --to YYYY-MM-DD  --capital 1000000  --max-positions 10
          --sizing risk|fixed|volTarget  --risk 0.01  --cost delivery|intraday|none  --slippage 5
          --min-turnover 1e7 (INR/day liquidity floor)  --dd-derisk 0.08,0.20,0.4 (shrink new positions as drawdown deepens)  --port-vol 0.12
          --kill 0.25 (drawdown circuit-breaker)  --regime-sma 200 (no entries while Nifty < its 200d SMA)
`);
  }
}

main().catch((e) => {
  console.error("Error:", e instanceof Error ? e.message : e);
  process.exit(1);
});
void DEFAULT_ENGINE;
