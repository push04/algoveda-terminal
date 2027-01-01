// What is trading right now: the two indices, whether the market is open, and live prices for named shares.
import { getJson } from "../sources/http.js";
import { fyersQuotes } from "../sources/fyers.js";
import { nseSymbol } from "./market.js";

export interface Quote { price: number; prev: number; change: number; at: string; open?: number; high?: number }

const IST = 19_800_000;
/** The date in India, as YYYY-MM-DD. */
export const indiaDay = (ms = Date.now()) => new Date(ms + IST).toISOString().slice(0, 10);

/**
 * The price against the close of the last finished day. Yahoo's own "previous close" can be a day older, and before
 * trading starts it repeats yesterday's close as today's price, so nothing is shown until 9:15.
 */
export function quoteFrom(price: number, at: number, days: { t: number; close: number | null }[], now = Date.now()): Quote | null {
  const opens = Date.parse(`${indiaDay(now)}T09:15:00+05:30`);
  if (now < opens || at < opens) return null;
  const prev = days.filter((d) => indiaDay(d.t) < indiaDay(now) && d.close).at(-1)?.close;
  return prev ? { price, prev, change: (price / prev - 1) * 100, at: new Date(at).toISOString() } : null;
}

async function yahoo(code: string): Promise<Quote | null> {
  const r = await getJson<{ chart: { result: { meta: { regularMarketPrice: number; regularMarketTime: number }; timestamp: number[]; indicators: { quote: { close: (number | null)[] }[] } }[] } }>("yahoo-live", `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(code)}?range=10d&interval=1d`, 10);
  const x = r.chart.result[0];
  return quoteFrom(x.meta.regularMarketPrice, x.meta.regularMarketTime * 1000, x.timestamp.map((t, i) => ({ t: t * 1000, close: x.indicators.quote[0].close[i] })));
}

/** Sensex figures seen today, for its chart: Yahoo often has no intraday series for it. */
const trail: { t: string; v: number }[] = [];
export async function sensexToday() {
  await bseSensex();
  return trail.filter((p) => p.t.startsWith(indiaDay()));
}

let sensexLast: { at: number; value: Awaited<ReturnType<typeof askBse>> } | null = null;
/** BSE refuses a caller who asks often, so its answer is kept for 30 seconds. */
async function bseSensex() {
  if (!sensexLast || Date.now() - sensexLast.at > 30_000) {
    sensexLast = { at: Date.now(), value: await askBse().catch(() => sensexLast?.value ?? null) };
    const x = sensexLast.value, t = x ? `${indiaDay()} ${x.asOf}` : "";
    if (x && x.asOf >= "09:15" && trail.at(-1)?.t !== t) trail.push({ t, v: x.price });
  }
  return sensexLast.value;
}

/** BSE's own Sensex figure; null unless it is stamped today. */
async function askBse() {
  const res = await fetch("https://api.bseindia.com/RealTimeBseIndiaAPI/api/GetSensexData/w", { headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36", Referer: "https://www.bseindia.com/", Origin: "https://www.bseindia.com", Accept: "application/json" }, signal: AbortSignal.timeout(8000) });
  const x = ((await res.json()) as { ltp: string; chg: string; perchg: string; dttm: string }[])[0];
  const m = /^(\d\d) (\w{3}) (\d\d) \| (\d\d:\d\d)/.exec(x?.dttm ?? "");
  if (!m || indiaDay(Date.parse(`${m[1]} ${m[2]} 20${m[3]} ${m[4]} GMT+0530`)) !== indiaDay()) return null;
  const n = (s: string) => Number(s.replace(/[,+]/g, ""));
  return { price: n(x.ltp), change: n(x.perchg), points: n(x.chg), asOf: m[4] };
}

export async function holidays(): Promise<string[]> {
  const r = await getJson<{ CM?: { tradingDate: string }[] }>("nse-holidays", "https://www.nseindia.com/api/holiday-master?type=trading", 12 * 3600);
  return (r.CM ?? []).map((x) => indiaDay(Date.parse(`${x.tradingDate.replace(/-/g, " ")} 12:00 GMT+0530`)));
}

export async function marketNow() {
  const [status, shut, sensex, indices] = await Promise.all([
    getJson<{ marketState: { market: string; marketStatus: string; marketStatusMessage: string; tradeDate: string; last: number; variation: number; percentChange: number }[] }>("nse-status", "https://www.nseindia.com/api/marketStatus", 10).catch(() => null),
    holidays().catch(() => [] as string[]),
    bseSensex().catch(() => null),
    getJson<{ data: { index: string; advances?: string | number; declines?: string | number }[]; timestamp?: string }>("nse-indices", "https://www.nseindia.com/api/allIndices", 30).catch(() => null),
  ]);
  const cash = status?.marketState.find((m) => m.market === "Capital Market");
  const day = new Date(Date.now() + IST).getUTCDay();
  return {
    tradingDay: day > 0 && day < 6 && !shut.includes(indiaDay()),
    message: cash?.marketStatusMessage ?? "The exchange did not answer",
    nifty: cash ? { price: Number(cash.last), change: Number(cash.percentChange), points: Number(cash.variation), asOf: cash.tradeDate } : null,
    sensex,
    breadth: breadthOf(indices),
  };
}

/** How many of the 500 largest shares are up and down; null unless the exchange's figure is stamped today. */
export function breadthOf(r: { data: { index: string; advances?: string | number; declines?: string | number }[]; timestamp?: string } | null, now = Date.now()) {
  const x = r?.data.find((i) => i.index === "NIFTY 500");
  if (!x || !r?.timestamp || indiaDay(Date.parse(`${r.timestamp.replace(/-/g, " ")} GMT+0530`)) !== indiaDay(now)) return null;
  const up = Number(x.advances), down = Number(x.declines);
  return up + down > 0 ? { up, down } : null;
}

const NSE_QUOTE = "https://www.nseindia.com/api/NextApi/apiClient/GetQuoteApi?functionName=getSymbolData&marketType=N";
interface NseQuote { equityResponse?: { metaData: { previousClose: number; open?: number; dayHigh?: number }; tradeInfo: { lastPrice: number }; lastUpdateTime: string }[] }

/** NSE's own quote. Before 9:15 it is the pre-open price; null unless stamped today. */
export function fromNse(r: NseQuote, now = Date.now()): Quote | null {
  const x = r.equityResponse?.[0];
  const m = /^(\d\d)-(\w{3})-(\d{4}) (\d\d:\d\d:\d\d)/.exec(x?.lastUpdateTime ?? "");
  if (!x || !m) return null;
  const at = Date.parse(`${m[1]} ${m[2]} ${m[3]} ${m[4]} GMT+0530`);
  const price = Number(x.tradeInfo.lastPrice), prev = Number(x.metaData.previousClose);
  // before 9:15 the "open" is only the pre-open estimate
  const open = at >= Date.parse(`${indiaDay(now)}T09:15:00+05:30`) && Number(x.metaData.open) > 0 ? Number(x.metaData.open) : undefined;
  return indiaDay(at) === indiaDay(now) && price > 0 && prev > 0 ? { price, prev, change: (price / prev - 1) * 100, at: new Date(at).toISOString(), ...(open ? { open, high: Number(x.metaData.dayHigh) || open } : {}) } : null;
}

async function nse(symbol: string): Promise<Quote | null> {
  // most shares trade in the EQ series; those under watch trade in BE
  for (const series of ["EQ", "BE"]) {
    const q = fromNse(await getJson<NseQuote>("nse-quote", `${NSE_QUOTE}&series=${series}&symbol=${encodeURIComponent(symbol)}`, 10));
    if (q) return q;
  }
  return null;
}

/** NSE first; FYERS when NSE does not answer; Yahoo, which runs late, last. */
export async function liveQuotes(symbols: string[]): Promise<Record<string, Quote>> {
  const list = [...new Set(symbols)].slice(0, 120);
  const got: (Quote | null)[] = [];
  // a few at a time, so as not to look like a flood
  for (let i = 0; i < list.length; i += 8) {
    const few = list.slice(i, i + 8);
    const own = await Promise.all(few.map((s) => nse(nseSymbol(s)).catch(() => undefined)));
    const spare = await fyersQuotes(few.filter((_, j) => own[j] === undefined).map(nseSymbol));
    got.push(...(await Promise.all(few.map((s, j) => (own[j] !== undefined ? own[j]! : spare[nseSymbol(s)] ?? yahoo(`${nseSymbol(s)}.NS`).catch(() => null))))));
  }
  return Object.fromEntries(list.flatMap((s, i) => (got[i] ? [[s, got[i]!]] : [])));
}
