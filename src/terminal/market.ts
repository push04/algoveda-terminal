// Local market data for the terminal: everything is read from the CSV files on this computer.
import fs from "node:fs";
import path from "node:path";
import { adjustGaps, listSymbols } from "../data/store.js";
import { rsi, sma, realisedVol } from "../indicators.js";
import type { Bar } from "../types.js";

export const BENCH = process.env.ALGOVEDA_BENCH ?? "NIFTY50";

/** The price folder in use: ALGOVEDA_DATA if set, else the fullest one that exists. */
export function dataDir(): string {
  if (process.env.ALGOVEDA_DATA) return path.resolve(process.env.ALGOVEDA_DATA);
  const found = ["data500", "realdata", "data"].find((d) => fs.existsSync(path.resolve(d, `${BENCH}.csv`)));
  return path.resolve(found ?? "data");
}

export function readJson<T>(file: string): T | null {
  try { return JSON.parse(fs.readFileSync(path.resolve(file), "utf8")) as T; } catch { return null; }
}

export function sectors(): Map<string, string> {
  const u = readJson<{ symbols: { local: string; sector?: string }[] }>("config/universe.json");
  return new Map((u?.symbols ?? []).filter((s) => s.sector).map((s) => [s.local, s.sector!]));
}

export function companyNames(): Record<string, string> {
  return readJson<Record<string, string>>("state/names.json") ?? {};
}

/** Last `n` bars of a symbol (0 = all). Columns are found by header: the world series only have t,c. */
export function bars(sym: string, n = 0, dir = dataDir()): Bar[] | null {
  const file = path.join(dir, `${sym.replace(/[^A-Za-z0-9_.\-^]/g, "_")}.csv`);
  if (!fs.existsSync(file)) return null;
  const [header, ...lines] = fs.readFileSync(file, "utf8").trim().split(/\r?\n/);
  const cols = header.split(",");
  const [o, h, l, c, v] = ["o", "h", "l", "c", "v"].map((name) => cols.indexOf(name));
  const out: Bar[] = [];
  for (const line of n ? lines.slice(-n) : lines) {
    const p = line.split(",");
    const close = +p[c];
    const b = { t: p[0].slice(0, 10), o: o < 0 ? close : +p[o], h: h < 0 ? close : +p[h], l: l < 0 ? close : +p[l], c: close, v: v < 0 ? 0 : +p[v] || 0 };
    if (b.c > 0) out.push(b);
  }
  // shares only: a split the source missed would read as a crash. World series and the index have no splits
  return o < 0 || sym === BENCH ? out : adjustGaps(out);
}

export interface Row {
  symbol: string;
  sector: string;
  date: string;
  close: number;
  chg: number;
  r1m: number;
  r3m: number;
  r1y: number;
  rsi: number;
  sma50: number;
  sma200: number;
  hi52: number;
  lo52: number;
  fromhigh: number;
  volume: number;
  volratio: number;
  /** median daily traded value over 20 days, in crore rupees */
  turnover: number;
  vol: number;
}

export const ret = (b: Bar[], days: number) => (b.length > days ? (b[b.length - 1].c / b[b.length - 1 - days].c - 1) * 100 : NaN);

export function rowFor(symbol: string, b: Bar[], sector: string): Row {
  const last = b[b.length - 1];
  const c = b.map((x) => x.c);
  const year = b.slice(-252);
  const month = b.slice(-20);
  const hi52 = Math.max(...year.map((x) => x.h));
  const value = month.map((x) => x.c * x.v).sort((x, y) => x - y);
  const avgVol = month.reduce((s, x) => s + x.v, 0) / month.length;
  return {
    symbol,
    sector,
    date: last.t,
    close: last.c,
    chg: ret(b, 1),
    r1m: ret(b, 21),
    r3m: ret(b, 63),
    r1y: ret(b, 252),
    rsi: rsi(c, 14).at(-1) ?? NaN,
    sma50: sma(c, 50).at(-1) ?? NaN,
    sma200: sma(c, 200).at(-1) ?? NaN,
    hi52,
    lo52: Math.min(...year.map((x) => x.l)),
    fromhigh: (last.c / hi52 - 1) * 100,
    volume: last.v,
    volratio: avgVol > 0 ? last.v / avgVol : NaN,
    turnover: value[Math.floor(value.length / 2)] / 1e7,
    vol: (realisedVol(c, 60).at(-1) ?? NaN) * 100,
  };
}

let cache: { key: string; rows: Row[] } | null = null;

/** One row per stock. Rebuilt when the price folder or any file in it changes. */
export function snapshot(): Row[] {
  const dir = dataDir();
  const symbols = listSymbols(dir).filter((s) => s !== BENCH);
  // any file may have changed, for instance half way through a download
  const stamp = symbols.reduce((m, s) => Math.max(m, fs.statSync(path.join(dir, `${s}.csv`), { throwIfNoEntry: false })?.mtimeMs ?? 0), 0);
  const key = `${dir}|${symbols.length}|${stamp}`;
  if (cache?.key === key) return cache.rows;
  const sec = sectors();
  const rows: Row[] = [];
  for (const s of symbols) {
    const b = bars(s, 320, dir);
    if (b && b.length >= 30) rows.push(rowFor(s, b, sec.get(s) ?? ""));
  }
  cache = { key, rows };
  return rows;
}

/** Newest date that any stock has. Stocks behind it are stale and are left out of rankings. */
export const latestDate = (rows: Row[]) => rows.reduce((m, r) => (r.date > m ? r.date : m), "");

/** NSE's own spelling of a price file name: M_M is M&M, BAJAJ_AUTO is BAJAJ-AUTO. */
export const nseSymbol = (s: string): string => readJson<Record<string, string>>("state/nse_symbols.json")?.[s] ?? s.replace(/_/g, "-");
