import type { Bar } from "../types.js";
import { cleanBars, writeBars, readBars } from "./store.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface YahooResp {
  chart?: {
    result?: Array<{
      timestamp?: number[];
      indicators?: {
        quote?: Array<{ open?: (number | null)[]; high?: (number | null)[]; low?: (number | null)[]; close?: (number | null)[]; volume?: (number | null)[] }>;
        adjclose?: Array<{ adjclose?: (number | null)[] }>;
      };
    }>;
    error?: { description?: string };
  };
}

/** A day is only a closing price once the session is over: 15:45 Indian time, with a margin. */
export function finishedBars(bars: Bar[], now = Date.now()): Bar[] {
  const ist = new Date(now + 19_800_000).toISOString();
  const today = ist.slice(0, 10);
  return ist.slice(11, 16) >= "15:45" ? bars : bars.filter((b) => b.t < today);
}

/** Optional online refresh - the ONLY network code in the bot. Prices are split/dividend adjusted. */
export async function fetchYahoo(yahooSymbol: string, range = "10y"): Promise<Bar[]> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSymbol)}?range=${range}&interval=1d&events=div,splits`;
  let lastErr: unknown;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (compatible; Algoveda/0.2)" }, signal: AbortSignal.timeout(20_000) });
      if (res.status === 429) {
        await sleep(attempt * 3000);
        continue;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const j = (await res.json()) as YahooResp;
      const r = j.chart?.result?.[0];
      if (!r || j.chart?.error) throw new Error(j.chart?.error?.description ?? "empty result");
      const q = r.indicators?.quote?.[0] ?? {};
      const adj = r.indicators?.adjclose?.[0]?.adjclose;
      const bars: Bar[] = [];
      (r.timestamp ?? []).forEach((ts, i) => {
        const o = q.open?.[i];
        const h = q.high?.[i];
        const l = q.low?.[i];
        const c = q.close?.[i];
        const v = q.volume?.[i];
        if (o == null || h == null || l == null || c == null) return;
        const f = adj?.[i] != null && c > 0 ? (adj[i] as number) / c : 1; // adjust whole OHLC by the same factor
        // timestamps are exchange-local midnight-ish; shift +5.5h (IST) before taking the date
        const t = new Date((ts + 19_800) * 1000).toISOString().slice(0, 10);
        bars.push({ t, o: o * f, h: h * f, l: l * f, c: c * f, v: v ?? 0 });
      });
      return finishedBars(cleanBars(bars).bars);
    } catch (e) {
      lastErr = e;
      await sleep(attempt * 1500);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

export async function refreshSymbol(localName: string, yahooSymbol: string, range = "10y") {
  const bars = await fetchYahoo(yahooSymbol, range);
  const before = readBars(localName)?.length ?? 0;
  // an empty or cut short answer must not wipe out history that is already here
  if (!bars.length || (range === "10y" && bars.length < before * 0.9)) throw new Error(`only ${bars.length} days returned, keeping the ${before} stored`);
  // full re-download each time: adjusted history changes retroactively after splits/dividends
  writeBars(localName, bars);
  return { symbol: localName, bars: bars.length, last: bars[bars.length - 1]?.t, hadBefore: before };
}
