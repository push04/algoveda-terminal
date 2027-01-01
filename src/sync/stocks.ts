// Company figures for every listed share: the database keeps the list and prices, this adds what Yahoo knows
// about each company (research_py/quant/facts.py). Held, watched and newsworthy shares first, then the oldest.
//   npm run stocks            whatever is missing or more than a week old, at most 800
//   npm run stocks -- --all   everything that is missing or old (about an hour the first time)
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { canSync } from "./snapshot.js";

if (!canSync()) { console.log("website not set up in .env"); process.exit(0); }
const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });

async function all<T>(table: string, columns: string): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from(table).select(columns).range(from, from + 999);
    if (error) throw new Error(`${table}: ${error.message}`);
    out.push(...(data as T[]));
    if (data.length < 1000) return out;
  }
}

const list = await all<{ symbol: string; series: string; close: number | null; turnover_cr: number | null }>("stock_list", "symbol,series,close,turnover_cr");
// a row saved without the company profile (Yahoo refused it) is asked for again after a day
const have = new Map((await all<{ symbol: string; at: string; about: string | null; cap: string | null }>("stock_facts", "symbol,at,about:body->>about,cap:body->>marketCap"))
  .map((f) => [f.symbol, f.about || f.cap ? Date.parse(f.at) : Date.parse(f.at) - 6 * 864e5]));
const first = new Set([...(await all<{ symbol: string }>("paper_orders", "symbol")), ...(await all<{ symbol: string }>("paper_watch", "symbol")), ...(await all<{ symbol: string }>("stock_news", "symbol"))].map((r) => r.symbol));
const stale = list.filter((s) => s.close != null && (have.get(s.symbol) ?? 0) < Date.now() - 7 * 864e5)
  .sort((a, b) => Number(first.has(b.symbol)) - Number(first.has(a.symbol)) || Number(have.has(a.symbol)) - Number(have.has(b.symbol)) || (b.turnover_cr ?? 0) - (a.turnover_cr ?? 0))
  .slice(0, process.argv.includes("--all") ? undefined : 800);
// and the US shares, under "US:" names
const us = fs.existsSync("state/us.json") ? (JSON.parse(fs.readFileSync("state/us.json", "utf8")) as { ciks: Record<string, number> }).ciks : {};
const usStale = Object.keys(us).filter((s) => (have.get(s) ?? 0) < Date.now() - 7 * 864e5).slice(0, process.argv.includes("--all") ? undefined : 120);
if (!stale.length && !usStale.length) { console.log("every company is up to date"); process.exit(0); }

const work = path.resolve("state");
fs.mkdirSync(work, { recursive: true });
const input = path.join(work, "facts_in.json"), output = path.join(work, "facts_out.jsonl");
fs.writeFileSync(input, JSON.stringify([...stale.map((s) => [s.symbol, `${s.symbol}${s.series === "SM" || s.series === "ST" ? "-SM" : ""}.NS`]), ...usStale.map((s) => [s, s.slice(3).replace(".", "-")])]));
fs.rmSync(output, { force: true });

// sent as they arrive, so that a long run shows up on the website bit by bit and a cut one is not lost
let sent = 0, refused = false;
async function send() {
  if (!fs.existsSync(output)) return;
  const lines = fs.readFileSync(output, "utf8").split("\n").slice(0, -1).slice(sent);
  for (let i = 0; i < lines.length; i += 200) {
    const fresh = lines.slice(i, i + 200).map((l) => JSON.parse(l) as { symbol: string; body: object });
    // what was known before stays unless there is something newer
    const old = await db.from("stock_facts").select("symbol,body").in("symbol", fresh.map((r) => r.symbol));
    if (old.error) { refused = true; console.log(`not sent: ${old.error.message}`); return; }
    const before = new Map((old.data as { symbol: string; body: object }[]).map((r) => [r.symbol, r.body]));
    const rows = fresh.map((r) => ({ symbol: r.symbol, body: { ...before.get(r.symbol), ...r.body }, at: new Date().toISOString() }));
    const { error } = await db.from("stock_facts").upsert(rows);
    if (error) { refused = true; console.log(`not sent: ${error.message}`); return; }
    sent += rows.length;
    refused = false; // an earlier failure was made good
  }
}
let sending = Promise.resolve();
const timer = setInterval(() => void (sending = sending.then(send)), 60_000);
const child = spawn("python", ["-u", "-m", "quant.facts", input, output], { stdio: "inherit", env: { ...process.env, PYTHONPATH: path.resolve("research_py"), PYTHONIOENCODING: "utf-8" } });
const code = await new Promise<number>((done) => child.on("close", (c) => done(c ?? 1)));
clearInterval(timer);
await sending.then(send);
console.log(`company figures sent: ${sent} of ${stale.length + usStale.length}`);
process.exit(code || Number(refused));
