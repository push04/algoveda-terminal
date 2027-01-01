// Index charts through the day and a price for every Nifty 100 share, for the live panel.
// The website gets the same shape from the database function in src/pulse/db/site_map.sql.

import { fyersQuotes } from "../sources/fyers.js";

export interface IndexLine { key: string; name: string; last: number; pct: number; t: number[]; c: number[] }
export interface MarketMap { at: string; indices: IndexLine[]; sectors: IndexLine[]; world: IndexLine[]; stocks: Record<string, [number, number]> }

export const INDICES: [string, string][] = [["^NSEI", "Nifty 50"], ["^BSESN", "Sensex"], ["^NSEBANK", "Bank Nifty"], ["NIFTY_MIDCAP_100.NS", "Midcap 100"], ["^CNXSC", "Smallcap 100"], ["^INDIAVIX", "India VIX"]];
export const SECTORS: [string, string][] = [["^CNXIT", "IT"], ["^CNXAUTO", "Auto"], ["^CNXPHARMA", "Pharma"], ["^CNXMETAL", "Metals"], ["^CNXFMCG", "FMCG"], ["^CNXENERGY", "Energy"], ["^CNXREALTY", "Realty"], ["^CNXPSUBANK", "PSU banks"]];
export const WORLD: [string, string][] = [["INR=X", "Dollar in rupees"], ["BZ=F", "Brent oil"], ["GC=F", "Gold, US"], ["ES=F", "S&P 500 future"], ["NQ=F", "Nasdaq future"], ["^TNX", "US 10 year yield"], ["^GDAXI", "Germany DAX"], ["^N225", "Japan Nikkei"], ["^HSI", "Hong Kong"]];

export interface Spark { timestamp?: number[]; close?: (number | null)[]; fulldayPrice?: number; fulldayChangePercent?: number }
type Fetch = (symbols: string[], interval: string) => Promise<Record<string, Spark>>;

const round = (v: number) => Math.round(v * 100) / 100;

const yahoo: Fetch = async (symbols, interval) => {
  const url = `https://query1.finance.yahoo.com/v8/finance/spark?symbols=${symbols.map(encodeURIComponent).join(",")}&range=1d&interval=${interval}`;
  const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(12_000) });
  if (!res.ok) throw new Error(`Yahoo answered ${res.status}`);
  return (await res.json()) as Record<string, Spark>;
};

/** One index or share as the page wants it; null when Yahoo sent no price. */
export function line(x: Spark | undefined): { last: number; pct: number; t: number[]; c: number[] } | null {
  if (!x || x.fulldayPrice == null || x.fulldayChangePercent == null) return null;
  const kept = (x.timestamp ?? []).map((t, i) => [t, x.close?.[i]] as const).filter((p): p is readonly [number, number] => p[1] != null);
  return { last: x.fulldayPrice, pct: round(x.fulldayChangePercent), t: kept.map((p) => p[0]), c: kept.map((p) => round(p[1])) };
}

let cache: { at: number; body: MarketMap } | null = null;
/** Asked of Yahoo at most once a minute however often the page asks; a failed request keeps the last answer. */
export async function marketMap(shares: string[], get: Fetch = yahoo, now = Date.now()): Promise<MarketMap> {
  if (cache && now - cache.at < 60_000) return cache.body;
  const chunks = Array.from({ length: Math.ceil(shares.length / 20) }, (_, i) => shares.slice(i * 20, i * 20 + 20));
  const none = () => ({}) as Record<string, Spark>;
  const [index, other, ...parts] = await Promise.all([
    get(INDICES.map((x) => x[0]), "5m").catch(none),
    // sectors and the world together: twenty names is the most one request takes
    get([...SECTORS, ...WORLD].map((x) => x[0]), "15m").catch(none),
    ...chunks.map((c) => get(c.map((s) => `${s}.NS`), "15m").catch(() => ({}) as Record<string, Spark>)),
  ]);
  const named = (list: [string, string][], from: Record<string, Spark>) => list.flatMap(([key, name]) => { const l = line(from[key]); return l ? [{ key, name, ...l }] : []; });
  const indices = named(INDICES, index), sectors = named(SECTORS, other), world = named(WORLD, other);
  const got = Object.assign({}, ...parts) as Record<string, Spark>;
  const stocks = Object.fromEntries(shares.flatMap((s) => { const l = line(got[`${s}.NS`]); return l ? [[s, [l.last, l.pct] as [number, number]]] : []; }));
  // a share Yahoo left out is asked of FYERS, if signed in there
  if (get === yahoo) for (const [s, q] of Object.entries(await fyersQuotes(shares.filter((s) => !stocks[s])))) stocks[s] = [q.price, round(q.change)];
  if (!indices.length && !Object.keys(stocks).length) {
    if (cache) return cache.body;
    throw new Error("Live prices are not answering just now.");
  }
  const newest = Math.max(0, ...indices.flatMap((i) => i.t.slice(-1)));
  const body = { at: new Date(newest ? newest * 1000 : now).toISOString(), indices, sectors, world, stocks };
  cache = { at: now, body };
  return body;
}
