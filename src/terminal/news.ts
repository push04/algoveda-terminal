// Pulls headlines from the RSS feeds into state/news.json. Needs no database or key.
//   npm run news
import fs from "node:fs";
import https from "node:https";
import path from "node:path";
import { pathToFileURL } from "node:url";
import Parser from "rss-parser";
import { companyNames, readJson } from "./market.js";
import { keepHeadlines } from "./archive.js";

/** `about` is the feed's summary, or a round-up's whole text: the companies it names are often only there. */
export interface Story { source: string; title: string; link: string; at: string; about?: string }

/** Names the news uses that the exchange's list does not: [symbol, name, what must not follow it]. */
const ALIASES = JSON.parse(fs.readFileSync(new URL("./aliases.json", import.meta.url), "utf8")) as [string, string, string?][];
const ROUNDUP = /stocks? (to watch|in (the )?(news|focus)|that will)|buzzing stocks/i;

const KEEP_DAYS = 30;
const NAMES_URL = "https://nsearchives.nseindia.com/content/equities/EQUITY_L.csv";

export const stories = (): Story[] => (readJson<Story[]>("state/news.json") ?? []).map((s) => ({ ...s, title: decode(s.title) }));

/** Some feeds escape their titles twice. The browser escapes again when drawing, so plain text is wanted here. */
export function decode(t: string): string {
  const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
  return t.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (all, e: string) => {
    if (e[0] !== "#") return named[e.toLowerCase()] ?? all;
    const code = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });
}

/** Headlines that name the company or write its symbol in capitals. Misses nicknames, by design. */
export function matching(all: Story[], symbol: string, name?: string): Story[] {
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const tests: RegExp[] = [];
  if (symbol.length >= 3) tests.push(new RegExp(`\\b${esc(symbol)}\\b`));
  const core = (name ?? "").replace(/\b(limited|ltd\.?)\s*$/i, "").replace(/^the\s+/i, "").trim();
  // a one word name is often an ordinary word too (TAKE Limited, "take"), so it counts only as the company writes it
  if (core.length >= 4) tests.push(new RegExp(`\\b${esc(core)}\\b`, core.includes(" ") ? "i" : ""));
  // as written, capitals and all, so that the dye indigo is not the airline
  for (const [to, alias, not] of ALIASES) if (to === symbol) tests.push(new RegExp(`\\b${esc(alias)}(?![A-Za-z0-9&])${not ? `(?!${not})` : ""}`));
  return all.filter((s) => tests.some((t) => t.test(s.title) || (!!s.about && t.test(s.about))));
}

function getText(url: string): Promise<string> {
  // NSE's archive needs IPv4 and a browser-like User-Agent.
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { "User-Agent": "Mozilla/5.0 (compatible; Algoveda)" }, timeout: 20_000, family: 4 }, (res) => {
      if (res.statusCode !== 200) { res.resume(); reject(new Error(`HTTP ${res.statusCode}`)); return; }
      let data = "";
      res.on("data", (c) => (data += c));
      res.on("end", () => resolve(data));
    });
    req.on("timeout", () => req.destroy(new Error("request timed out")));
    req.on("error", reject);
  });
}

async function refreshNames() {
  const file = path.resolve("state/names.json");
  const spelled = path.resolve("state/nse_symbols.json");
  if (fs.existsSync(file) && fs.existsSync(spelled) && Date.now() - fs.statSync(file).mtimeMs < 7 * 864e5) return;
  const lines = (await getText(NAMES_URL)).trim().split(/\r?\n/);
  const names: Record<string, string> = {};
  const odd: Record<string, string> = {};
  for (const line of lines.slice(1)) {
    const [symbol, name] = line.split(",");
    if (!symbol || !name) continue;
    const key = symbol.trim().replace(/[^A-Za-z0-9]/g, "_");
    names[key] = name.trim();
    if (key !== symbol.trim()) odd[key] = symbol.trim();
  }
  if (!Object.keys(names).length) return;
  fs.writeFileSync(file, JSON.stringify(names));
  fs.writeFileSync(spelled, JSON.stringify(odd));
}

// some sites refuse a visitor who asks every minute
const SLOW = /moneycontrol/i;
const notBefore = new Map<string, number>();

// the computer is offline, not the feeds broken
const NO_NETWORK = /ENOTFOUND|EAI_AGAIN|ENETUNREACH|ENETDOWN/;
let offline = false;

export async function refreshNews() {
  fs.mkdirSync(path.resolve("state"), { recursive: true });
  try { await refreshNames(); } catch (e) { console.warn(`company names not updated: ${e instanceof Error ? e.message : e}`); }
  // Indian market feeds, then world news, so events abroad are seen too
  const world = (readJson<{ world?: { source: string; url: string }[] }>("config/feeds_world.json")?.world) ?? [];
  const feeds = [...JSON.parse(fs.readFileSync(path.resolve("src/pulse/config/rss_feeds.json"), "utf8")) as { source: string; url: string }[], ...world];
  const parser = new Parser({ timeout: 15000 });
  const byLink = new Map(stories().map((s) => [s.link, s]));
  const before = byLink.size;
  let failed = 0;
  // all at once: one slow feed must not hold back the rest
  const due = feeds.filter((f) => (notBefore.get(f.source) ?? 0) <= Date.now());
  const answers = await Promise.allSettled(due.map((f) => parser.parseURL(f.url)));
  if (due.length && answers.every((a) => a.status === "rejected" && NO_NETWORK.test(String(a.reason)))) {
    // said once, and no feed is put aside, so headlines return as soon as the connection does
    if (!offline) console.warn("No internet connection: headlines will update when it is back.");
    offline = true;
    return;
  }
  if (offline) console.log("Internet is back.");
  offline = false;
  for (const [n, feed] of due.entries()) {
    if (SLOW.test(feed.source)) notBefore.set(feed.source, Date.now() + 5 * 60_000);
    try {
      const got = answers[n];
      if (got.status === "rejected") throw got.reason;
      for (const item of got.value.items ?? []) {
        const link = item.link?.trim();
        let title = decode(item.title?.trim() ?? "");
        // Google News ends each headline with the publisher's name
        if (link?.startsWith("https://news.google.com/")) title = title.replace(/ - [^-]+$/, "");
        if (!link || !title || !/^https?:\/\//i.test(link)) continue;
        const at = item.isoDate ?? byLink.get(link)?.at ?? new Date().toISOString();
        const about = byLink.get(link)?.about ?? decode((item.contentSnippet ?? "").trim()).slice(0, 500);
        byLink.set(link, { source: feed.source, title, link, at, ...(about && about !== title ? { about } : {}) });
      }
    } catch (e) {
      failed++;
      notBefore.set(feed.source, Date.now() + 10 * 60_000); // leave a failing feed alone for a while
      console.warn(`${feed.source} failed: ${e instanceof Error ? e.message : e}`);
    }
  }
  // a few round-ups at a time: the page carries the article's text, which names every company in it
  const fresh = [...byLink.values()].filter((s) => ROUNDUP.test(s.title) && (s.about?.length ?? 0) < 600 && !s.link.startsWith("https://news.google.com/") && Date.parse(s.at) > Date.now() - 36 * 3600e3).slice(0, 6);
  await Promise.all(fresh.map(async (s) => {
    try {
      const body = /"articleBody"\s*:\s*("(?:[^"\\]|\\.)*")/.exec(await getText(s.link))?.[1];
      if (body) byLink.set(s.link, { ...s, about: decode(JSON.parse(body) as string).slice(0, 6000) });
    } catch { /* the headline and summary still count */ }
  }));
  const cutoff = new Date(Date.now() - KEEP_DAYS * 864e5).toISOString();
  const kept = [...byLink.values()].filter((s) => s.at >= cutoff).sort((a, b) => (a.at < b.at ? 1 : -1));
  // write then rename: the dashboard and a scheduled run may both be reading it
  fs.writeFileSync(path.resolve(`state/news.json.${process.pid}`), JSON.stringify(kept));
  fs.renameSync(path.resolve(`state/news.json.${process.pid}`), path.resolve("state/news.json"));
  // a full disk must not stop the headlines themselves
  try { keepHeadlines(kept); } catch (e) { console.warn(`headlines not added to the archive: ${e instanceof Error ? e.message : e}`); }
  console.log(`news: ${kept.length} stored (${byLink.size - before} new), ${failed} of ${due.length} feeds failed. Company names known: ${Object.keys(companyNames()).length}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  refreshNews().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
}
