// Swing trading, only buying: shares that close at a new high, kept for weeks until they fall back by 1.5 usual monthly swings.
// Chosen on 2009-18 and checked on 2020-26 in research_py/quant/swing_rules.py and swing_plan.py (docs/notes/2027-01-01.md).
import type { Bar, Decision, Params, StrategyDef, Universe } from "../types.js";
import { num } from "./common.js";
import { FUND, brakeOn, places, readBrake } from "./guarded.js";
import { GOLD } from "./shield.js";

export type Entry = "calm" | "high" | "either";
interface Figures { c: number[]; sd5: Float64Array; sd20: Float64Array; sd60: Float64Array; turn: Float64Array }

/** Standard deviation of the last n daily log moves, for every day. */
function deviation(c: number[], n: number): Float64Array {
  const r = c.map((x, i) => (i ? Math.log(x / c[i - 1]) : 0)), out = new Float64Array(c.length).fill(NaN);
  for (let i = n; i < c.length; i++) {
    let sum = 0, sq = 0;
    for (let j = i - n + 1; j <= i; j++) sum += r[j];
    for (let j = i - n + 1; j <= i; j++) sq += (r[j] - sum / n) ** 2;
    out[i] = Math.sqrt(sq / (n - 1));
  }
  return out;
}

export function figures(bars: Bar[]): Figures {
  const c = bars.map((b) => b.c), turn = new Float64Array(c.length).fill(NaN);
  let sum = 0;
  bars.forEach((b, i) => {
    sum += b.c * b.v - (i >= 20 ? bars[i - 20].c * bars[i - 20].v : 0);
    if (i >= 19) turn[i] = sum / 20;
  });
  return { c, sd5: deviation(c, 5), sd20: deviation(c, 20), sd60: deviation(c, 60), turn };
}

/** The size of a usual month's move as a part of the price: the same formula and numbers as quant.swing. */
export function monthSwing(f: Figures, i: number): number {
  const l = (x: number) => Math.log(Math.max(x, 1e-4));
  return Math.exp(0.047 * l(f.sd5[i]) + 0.129 * l(f.sd20[i]) + 0.448 * l(f.sd60[i]) - 1.454) * Math.sqrt(21);
}

const highest = (c: number[], i: number, n: number) => { let m = -Infinity; for (let j = Math.max(0, i - n + 1); j <= i; j++) m = Math.max(m, c[j]); return m; };
/** A new 50-day high after a stretch calmer than usual, in a share that has risen over 120 days. */
export const calmBreak = (f: Figures, i: number) => f.sd20[i - 1] / f.sd60[i - 1] < 0.8 && f.c[i] > f.c[i - 120] && f.c[i] >= highest(f.c, i, 50);
/** A new high of 250 days on half as much trading again as usual. */
export const yearHigh = (f: Figures, i: number, traded: number) => f.c[i] >= highest(f.c, i, 250) && traded >= 1.5 * f.turn[i - 1];

export interface Breakout { symbol: string; close: number; swing: number; score: number; kind: "calm" | "high" }
/** That evening's breakouts among the most traded shares, best first. */
export function breakouts(rows: { symbol: string; i: number; f: Figures; traded: number }[], entry: Entry, pool: number): Breakout[] {
  const top = rows.filter(({ i, f }) => i >= 250 && f.c[i] >= 10 && f.turn[i] > 0 && f.sd60[i] > 0).sort((a, b) => b.f.turn[b.i] - a.f.turn[a.i]).slice(0, pool);
  const up = places(top.map(({ f, i }) => f.c[i - 20] / f.c[i - 250])), calm = places(top.map(({ f, i }) => -f.sd60[i]));
  return top.flatMap(({ symbol, i, f, traded }, k): Breakout[] => {
    const kind = entry !== "high" && calmBreak(f, i) ? "calm" : entry !== "calm" && yearHigh(f, i, traded) ? "high" : null;
    return kind ? [{ symbol, close: f.c[i], swing: monthSwing(f, i), score: up[k] + calm[k] / 2, kind }] : [];
  }).sort((a, b) => b.score - a.score);
}

export const swing: StrategyDef = {
  name: "swing",
  description: "Ten shares bought as they break out to a new high (70%), sold when they fall back 1.5 usual monthly swings from their best close, a gold fund (30%), and no shares while the market brake is on.",
  defaults: { stockShare: 0.7, goldShare: 0.3, topN: 10, pool: 400, trail: 1.5, entry: "calm", startOn: "", brakeFile: "state/brake_record.csv" },
  validate: (p) => num(p, "stockShare") + num(p, "goldShare") <= 1 && num(p, "trail") > 0 && ["calm", "high", "either"].includes(String(p.entry)),
  create(p: Params, universe: Universe) {
    const figs = new Map([...universe].filter(([s]) => s !== GOLD && !FUND.test(s)).map(([s, bars]) => [s, figures(bars)]));
    const record = readBrake(String(p.brakeFile)), startOn = String(p.startOn ?? "");
    return {
      warmup: 250,
      onBar(ctx) {
        if (startOn && ctx.date < startOn) return [];
        const out: Decision[] = [];
        const gold = ctx.position(GOLD), bar = ctx.bar(GOLD), share = num(p, "goldShare");
        if (share > 0 && bar && !gold) out.push({ symbol: GOLD, want: "long", score: 1e9, weight: share, fixedWeight: true, reason: "gold_share" });
        else if (gold && bar && Math.abs((gold.qty * bar.c) / ctx.equity - share) > share / 4) out.push({ symbol: GOLD, want: "flat", reason: "rebalance" });

        const shares = ctx.symbols.filter((s) => figs.has(s)), brake = brakeOn(ctx.date, record);
        if (brake === true) return [...out, ...shares.map((symbol) => ({ symbol, want: "flat" as const, reason: "market_brake" }))];
        for (const symbol of shares) {
          const pos = ctx.position(symbol), i = ctx.idx(symbol);
          if (!pos || i < 0) continue;
          const f = figs.get(symbol)!, bars = ctx.series(symbol);
          let best = pos.entryPrice;
          for (let j = i; j >= 0 && bars[j].t >= pos.entryDate; j--) best = Math.max(best, bars[j].c);
          if (f.c[i] <= best * (1 - num(p, "trail") * monthSwing(f, i))) out.push({ symbol, want: "flat", reason: "fell_back" });
        }
        if (brake === undefined) return out;
        const rows = shares.flatMap((symbol) => { const i = ctx.idx(symbol), b = ctx.bar(symbol); return b ? [{ symbol, i, f: figs.get(symbol)!, traded: b.c * b.v }] : []; });
        const weight = num(p, "stockShare") / num(p, "topN");
        for (const r of breakouts(rows, p.entry as Entry, num(p, "pool"))) if (!ctx.position(r.symbol)) out.push({ symbol: r.symbol, want: "long", score: r.score, weight, fixedWeight: true, reason: r.kind === "calm" ? "calm_breakout" : "year_high" });
        return out;
      },
    };
  },
};
