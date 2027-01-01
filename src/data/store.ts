import fs from "node:fs";
import path from "node:path";
import type { Bar, Universe } from "../types.js";

// real exchange prices; there is no made-up fallback
export const DATA_DIR = path.resolve(process.env.ALGOVEDA_DATA ?? "data500");

const safe = (sym: string) => sym.replace(/[^A-Za-z0-9_.\-^]/g, "_");
const fileFor = (sym: string, dir = DATA_DIR) => path.join(dir, `${safe(sym)}.csv`);

export interface CleanReport {
  kept: number;
  dropped: number;
  reasons: string[];
}

/** Sort, de-duplicate and drop physically impossible bars so garbage never reaches the engine. */
export function cleanBars(raw: Bar[]): { bars: Bar[]; report: CleanReport } {
  const reasons: string[] = [];
  const byDate = new Map<string, Bar>();
  let dropped = 0;
  for (const b of raw) {
    const ok = [b.o, b.h, b.l, b.c].every((x) => Number.isFinite(x) && x > 0) && Number.isFinite(b.v) && b.v >= 0 && /^\d{4}-\d{2}-\d{2}$/.test(b.t);
    if (!ok) {
      dropped++;
      if (reasons.length < 5) reasons.push(`invalid ${b.t}`);
      continue;
    }
    // repair tiny OHLC inconsistencies instead of discarding the day
    const h = Math.max(b.h, b.o, b.c, b.l);
    const l = Math.min(b.l, b.o, b.c, b.h);
    byDate.set(b.t, { ...b, h, l });
  }
  const bars = [...byDate.values()].sort((a, b) => (a.t < b.t ? -1 : 1));
  return { bars, report: { kept: bars.length, dropped: dropped + (raw.length - dropped - bars.length), reasons } };
}

// NSE price bands stop a normal stock at 20% a day. An overnight step far beyond that is a split, bonus or
// demerger the source did not adjust, or a bad print, and would otherwise look like a huge win or a stop-out.
const GAP_DOWN = 0.65;
const GAP_UP = 1.55;

/** Rescales the history before each impossible overnight step so the step disappears. The newest bar keeps its real price. */
export function adjustGaps(bars: Bar[]): Bar[] {
  const out = new Array<Bar>(bars.length);
  let k = 1;
  for (let i = bars.length - 1; i >= 0; i--) {
    const b = bars[i];
    out[i] = k === 1 ? b : { t: b.t, o: b.o * k, h: b.h * k, l: b.l * k, c: b.c * k, v: b.v / k };
    if (i > 0) {
      const gap = b.o / bars[i - 1].c;
      if (gap < GAP_DOWN || gap > GAP_UP) k *= gap;
    }
  }
  return out;
}

export function writeBars(sym: string, bars: Bar[], dir = DATA_DIR) {
  fs.mkdirSync(dir, { recursive: true });
  const lines = ["t,o,h,l,c,v", ...bars.map((b) => `${b.t},${b.o},${b.h},${b.l},${b.c},${b.v}`)];
  fs.writeFileSync(fileFor(sym, dir), lines.join("\n") + "\n");
}

export function readBars(sym: string, dir = DATA_DIR): Bar[] | null {
  const f = fileFor(sym, dir);
  if (!fs.existsSync(f)) return null;
  const lines = fs.readFileSync(f, "utf8").trim().split(/\r?\n/);
  const header = lines[0].toLowerCase().split(",");
  const col = (names: string[]) => header.findIndex((h) => names.includes(h));
  const ti = col(["t", "date"]);
  const oi = col(["o", "open"]);
  const hi = col(["h", "high"]);
  const li = col(["l", "low"]);
  const ci = col(["c", "close", "adj close"]);
  const vi = col(["v", "volume"]);
  if ([ti, oi, hi, li, ci].some((x) => x < 0)) throw new Error(`${f}: need columns date/open/high/low/close(/volume)`);
  const raw: Bar[] = [];
  for (const line of lines.slice(1)) {
    const p = line.split(",");
    raw.push({ t: p[ti].slice(0, 10), o: +p[oi], h: +p[hi], l: +p[li], c: +p[ci], v: vi >= 0 ? +p[vi] : 0 });
  }
  const clean = cleanBars(raw).bars;
  // the benchmark is an index: it has no splits, and a market-wide gap in it is real
  return sym === (process.env.ALGOVEDA_BENCH ?? "NIFTY50") ? clean : adjustGaps(clean);
}

export function listSymbols(dir = DATA_DIR): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith(".csv")).map((f) => f.slice(0, -4));
}

export interface LoadOptions {
  symbols?: string[];
  from?: string;
  to?: string;
  minBars?: number;
  dir?: string;
}

/** Load a universe. `to` truncates the data (so a backtest can never see beyond it). */
export function loadUniverse(opts: LoadOptions = {}): Universe {
  const syms = opts.symbols?.length ? opts.symbols : listSymbols(opts.dir);
  const u: Universe = new Map();
  for (const s of syms) {
    let bars = readBars(s, opts.dir);
    if (!bars) continue;
    if (opts.to) bars = bars.filter((b) => b.t <= opts.to!);
    if (bars.length >= (opts.minBars ?? 60)) u.set(s, bars);
  }
  return u;
}

export function sortedCalendar(u: Universe): string[] {
  const s = new Set<string>();
  for (const bars of u.values()) for (const b of bars) s.add(b.t);
  return [...s].sort();
}
