// The mix tested in research_py/quant/bench.py on 2009-2018 and 2020-2026 (docs/notes/2027-01-01.md): 70% in 20 steady
// risers of the 400 most traded shares, 30% in a gold fund, and out of the shares while the market brake is on.
import fs from "node:fs";
import type { Decision, Params, StrategyDef, Universe } from "../types.js";
import { closes } from "../indicators.js";
import { num, perSymbol, rebalanceDays } from "./common.js";
import { GOLD } from "./shield.js";

export const FUND = /BEES|ETF|GOLD\d|^GOLD|SILVER|LIQUID|NIFTY|SENSEX|^N100$|^M50$|^M100$|GILT|JUNIOR|SHARIAH|CPSE/;

/** The brake as quant.brake recorded it on that evening, or on one of the few days before; undefined when there is no record. */
export function brakeOn(date: string, rows: [string, boolean][]): boolean | undefined {
  const last = rows.filter(([t]) => t <= date).at(-1);
  return last && Date.parse(date) - Date.parse(last[0]) <= 5 * 864e5 ? last[1] : undefined;
}

export function readBrake(file: string): [string, boolean][] {
  if (!fs.existsSync(file)) return [];
  const [head, ...rows] = fs.readFileSync(file, "utf8").trim().split(/\r?\n/).map((l) => l.split(","));
  const t = head.indexOf("asOf"), on = head.indexOf("brake");
  return rows.map((r): [string, boolean] => [r[t], r[on] === "True"]).sort((a, b) => a[0].localeCompare(b[0]));
}

const DAY = 864e5;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const open = (ms: number, shut: Set<string>) => ![0, 6].includes(new Date(ms).getUTCDay()) && !shut.has(iso(ms));

/** The next day the market opens, from the exchange's list of holidays. */
export function nextSession(date: string, shut: Set<string>): string {
  let ms = Date.parse(date) + DAY;
  while (!open(ms, shut)) ms += DAY;
  return iso(ms);
}

/** Is this session the last of its month, or one of the first four? Shares have risen mostly on those days (quant.month_turn). */
export function atTurn(date: string, shut: Set<string>): boolean {
  const days: string[] = [];
  for (let ms = Date.parse(`${date.slice(0, 7)}-01`); iso(ms).slice(0, 7) === date.slice(0, 7); ms += DAY) if (open(ms, shut)) days.push(iso(ms));
  const at = days.indexOf(date);
  return at >= 0 && (at <= 3 || at === days.length - 1);
}

/** Place among the rest, 0 to 1, higher value higher place. */
export function places(values: number[]): number[] {
  const order = values.map((_, i) => i).sort((a, b) => values[a] - values[b]);
  const out = new Array<number>(values.length);
  order.forEach((i, k) => { out[i] = k / Math.max(1, values.length - 1); });
  return out;
}

export const guarded: StrategyDef = {
  name: "guarded",
  description: "20 steady risers (70%), a gold fund (30%), and no shares while the whole market is 2% under its 100 day average.",
  defaults: { stockShare: 0.7, goldShare: 0.3, topN: 20, holdRank: 40, pool: 400, rebalance: "monthly", startOn: "", brakeFile: "state/brake_record.csv", turn: false, holidayFile: "state/holidays.json" },
  validate: (p) => num(p, "stockShare") + num(p, "goldShare") <= 1 && num(p, "holdRank") >= num(p, "topN"),
  create(p: Params, universe: Universe) {
    const ind = perSymbol(universe, (b) => closes(b));
    const isRebalance = rebalanceDays(universe, p.rebalance);
    const record = readBrake(String(p.brakeFile));
    const startOn = String(p.startOn ?? "");
    // turn: shares are also held at the turn of the month while the brake is on
    const turn = p.turn === true || p.turn === "true";
    const shut = new Set<string>(turn && fs.existsSync(String(p.holidayFile)) ? JSON.parse(fs.readFileSync(String(p.holidayFile), "utf8")) as string[] : []);

    return {
      warmup: 250,
      onBar(ctx) {
        // nothing before the start day: a test begun in the evening must not buy at an open that has already passed
        if (startOn && ctx.date < startOn) return [];
        const out: Decision[] = [];
        const gold = ctx.position(GOLD), bar = ctx.bar(GOLD), share = num(p, "goldShare");
        if (share > 0 && bar && !gold) out.push({ symbol: GOLD, want: "long", score: 1e9, weight: share, fixedWeight: true, reason: "gold_share" });
        else if (gold && bar && Math.abs((gold.qty * bar.c) / ctx.equity - share) > share / 4) out.push({ symbol: GOLD, want: "flat", reason: "rebalance" });

        const shares = ctx.symbols.filter((s) => s !== GOLD && !FUND.test(s));
        const held = shares.filter((s) => ctx.position(s));
        const brake = brakeOn(ctx.date, record);
        // "flat" also takes back a buy that is still waiting
        if (brake === true && !(turn && atTurn(nextSession(ctx.date, shut), shut))) return [...out, ...shares.map((symbol) => ({ symbol, want: "flat" as const, reason: "market_brake" }))];
        // no record for today: buy no shares, and leave what is held alone
        if (brake === undefined) return out;
        // made afresh once a month, and whenever it may hold shares and holds none
        if (!isRebalance(ctx.date) && ctx.date !== startOn && held.length) return out;

        const rows: { sym: string; turn: number; rise: number; swing: number }[] = [];
        for (const sym of shares) {
          const i = ctx.idx(sym), c = ind.get(sym)!;
          if (i < 250 || c[i] < 10) continue;
          const bars = ctx.series(sym);
          let turn = 0;
          for (let j = i - 19; j <= i; j++) turn += bars[j].c * bars[j].v;
          const r = Array.from({ length: 60 }, (_, k) => Math.log(c[i - k] / c[i - k - 1]));
          const mean = r.reduce((a, b) => a + b, 0) / 60;
          const rise = c[i - 20] / c[i - 250] - 1, swing = Math.sqrt(r.reduce((a, b) => a + (b - mean) ** 2, 0) / 59);
          if (Number.isFinite(rise) && Number.isFinite(swing)) rows.push({ sym, turn, rise, swing });
        }
        const pool = rows.sort((a, b) => b.turn - a.turn).slice(0, num(p, "pool"));
        if (pool.length < num(p, "holdRank")) return out;
        const up = places(pool.map((r) => r.rise)), calm = places(pool.map((r) => -r.swing));
        const ranked = pool.map((r, k) => ({ sym: r.sym, score: up[k] + calm[k] / 2 })).sort((a, b) => b.score - a.score);
        const near = new Set(ranked.slice(0, num(p, "holdRank")).map((r) => r.sym));
        const keep = new Set(held.filter((s) => near.has(s)));
        for (const r of ranked) {
          if (keep.size >= num(p, "topN")) break;
          keep.add(r.sym);
        }
        for (const symbol of held) if (!keep.has(symbol)) out.push({ symbol, want: "flat", reason: "rank_dropped" });
        const weight = num(p, "stockShare") / num(p, "topN");
        for (const r of ranked) if (keep.has(r.sym)) out.push({ symbol: r.sym, want: "long", score: r.score, weight, fixedWeight: true, reason: "steady_riser" });
        return out;
      },
    };
  },
};
