import { makeRng } from "../util/rng.js";
import type { Bar } from "../types.js";

/**
 * Seeded synthetic market for fully-offline demos/tests: a common market factor with
 * bull/bear/sideways regimes, per-stock beta + idiosyncratic drift, volatility clustering
 * (GARCH-like), overnight gaps, and volume that rises with absolute returns.
 * NOT real data - strategies that "work" here prove nothing about real markets.
 */
export function generateMarket(opts: { symbols: string[]; years?: number; seed?: number; startDate?: string }): { stocks: Record<string, Bar[]>; index: Bar[] } {
  const years = opts.years ?? 8;
  const rng = makeRng(opts.seed ?? 42);
  const days: string[] = [];
  const d = new Date((opts.startDate ?? "2016-01-01") + "T00:00:00Z");
  while (days.length < Math.round(years * 252)) {
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) days.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }

  // regime path for the market factor
  const regimes = [
    { mu: 0.16, sigma: 0.12 }, // bull
    { mu: -0.2, sigma: 0.28 }, // bear
    { mu: 0.04, sigma: 0.14 }, // sideways
  ];
  let regime = 0;
  const mkt: number[] = [];
  let mvol = 1;
  for (let i = 0; i < days.length; i++) {
    if (rng.next() < 1 / 120) regime = rng.next() < 0.6 ? 0 : rng.next() < 0.5 ? 1 : 2;
    const r = regimes[regime];
    mvol = Math.sqrt(0.05 + 0.85 * mvol * mvol + 0.1 * (mkt.length ? (mkt[i - 1] / (r.sigma / Math.sqrt(252))) ** 2 : 1));
    mkt.push(r.mu / 252 + (r.sigma / Math.sqrt(252)) * mvol * rng.normal());
  }

  const build = (returns: number[], start: number, baseVol: number): Bar[] => {
    let px = start;
    return returns.map((r, i) => {
      const gap = 0.002 * rng.normal();
      const o = px * (1 + gap);
      const c = px * Math.exp(r);
      const range = Math.abs(r) + 0.004 + 0.006 * rng.next();
      const h = Math.max(o, c) * (1 + range * rng.next());
      const l = Math.min(o, c) * (1 - range * rng.next());
      px = c;
      const v = Math.round(baseVol * (0.6 + 0.8 * rng.next()) * (1 + 25 * Math.abs(r)));
      return { t: days[i], o: +o.toFixed(2), h: +h.toFixed(2), l: +l.toFixed(2), c: +c.toFixed(2), v };
    });
  };

  const index = build(mkt.map((r) => r * 0.9), 8000, 2e8);
  const stocks: Record<string, Bar[]> = {};
  for (const sym of opts.symbols) {
    const beta = 0.6 + rng.next() * 1.0;
    const alpha = (rng.normal() * 0.06) / 252;
    const idio = 0.012 + rng.next() * 0.014;
    let iv = 1;
    const rets = mkt.map((m) => {
      iv = Math.sqrt(0.1 + 0.8 * iv * iv + 0.1 * rng.normal() ** 2);
      return beta * m + alpha + idio * iv * rng.normal();
    });
    stocks[sym] = build(rets, 100 + rng.next() * 2500, 5e5 + rng.next() * 5e6);
  }
  return { stocks, index };
}
