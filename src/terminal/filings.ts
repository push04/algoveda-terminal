// Company filings that often move a price, straight from NSE, so they show up minutes after they are filed.
// NSE data: for reading on this computer; not to be republished. The AI desk may read them.
export interface Filing { symbol: string; company: string; kind: string; text: string; link: string; at: string }

const URL_ = "https://www.nseindia.in/api/corporate-announcements?index=equities";
const HEADERS = { "User-Agent": "Mozilla/5.0", Accept: "application/json", Referer: "https://www.nseindia.in/" };
const STALE_MS = 2 * 60_000;
// without dates NSE returns only the last few, so ask for yesterday and today (India time)
const day = (back: number) => new Date(Date.now() + 19_800_000 - back * 864e5).toISOString().slice(0, 10).split("-").reverse().join("-");

/** What kind of news a filing is, or null for routine paperwork. */
export function kindOf(desc: string, text: string): string | null {
  const all = `${desc} ${text}`;
  // warnings first: in 2021-26 these two lagged the index over the next 20 days, in both halves of the period
  if (/default|insolvency|\bcirp\b/i.test(all)) return "Warning: default";
  if (/resignation of (the )?(statutory )?auditor|auditor.{0,30}resign|resignation.{0,30}chief financial|cfo.{0,20}resign/i.test(all)) return "Warning: auditor or CFO";
  if (/bagging|receiving of orders|awarded? (of )?(the )?(order|contract)|letter of (award|intent)|order (win|worth|valued)|new order/i.test(all)) return "Order win";
  if (/financial result/i.test(desc) || (/outcome of board meeting/i.test(desc) && /result/i.test(text))) return "Results";
  if (/acquisition|amalgamation|merger|scheme of arrangement/i.test(desc)) return "Deal";
  if (/buy ?back|bonus|split|dividend/i.test(desc)) return "Payout";
  if (/usfda|regulatory approval|product launch|capacity|commissioning/i.test(all)) return "Approval or launch";
  if (/press release/i.test(desc)) return "Press release";
  return null;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** NSE writes "29-Dec-2026 10:25:52" in India time. */
export function filedAt(s: string): string {
  const m = /^(\d\d)-(\w{3})-(\d{4}) (\d\d):(\d\d):(\d\d)/.exec(s ?? "");
  return m ? new Date(Date.UTC(+m[3], MONTHS.indexOf(m[2]), +m[1], +m[4], +m[5], +m[6]) - 19_800_000).toISOString() : "";
}

let cache: Filing[] = [];
let fetched = 0;
let running = false;
let problem = "";

async function refresh() {
  const res = await fetch(`${URL_}&from_date=${day(1)}&to_date=${day(0)}`, { headers: HEADERS, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`NSE answered ${res.status}`);
  const rows = (await res.json()) as { symbol: string; sm_name: string; desc: string; attchmntText: string; attchmntFile: string; an_dt: string }[];
  cache = rows.flatMap((r) => {
    const kind = kindOf(r.desc ?? "", r.attchmntText ?? "");
    const at = filedAt(r.an_dt);
    if (!kind || !at) return [];
    return [{ symbol: r.symbol, company: r.sm_name, kind, text: (r.attchmntText || r.desc).slice(0, 260), link: /^https:\/\//.test(r.attchmntFile ?? "") ? r.attchmntFile : "", at }];
  }).sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 250);
}

/** Asks NSE now and waits for the answer. */
export async function fetchFilings(): Promise<Filing[]> {
  await refresh();
  return cache;
}

/** The newest filings seen; asks NSE again in the background when they are more than 2 minutes old. */
export function liveFilings() {
  if (!running && Date.now() - fetched > STALE_MS) {
    running = true;
    fetched = Date.now();
    refresh().then(() => { problem = ""; }, (e) => { problem = (e as Error).message; }).finally(() => { running = false; });
  }
  return { items: cache, problem, loading: running && !cache.length };
}
