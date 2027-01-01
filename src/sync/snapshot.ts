// Sends what the dashboard shows to Supabase, encrypted, so the website can display it.
//   npm run sync        (the running dashboard also does this every 5 minutes)
// Needs SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SITE_USERNAME and SITE_PASSWORD in .env.
import { createCipheriv, createDecipheriv, pbkdf2Sync, randomBytes } from "node:crypto";
import { pathToFileURL } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";
import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
import { createClient } from "@supabase/supabase-js";
import { events } from "../terminal/events.js";
import { readImpacts, type Impact } from "../terminal/impact.js";
import { leaders } from "../terminal/leaders.js";
import { liveNews } from "../terminal/live_news.js";
import { overview } from "../terminal/overview.js";
import { intel } from "../sources/tigzig.js";
import { pushUs } from "./us.js";
import { stockTable } from "../terminal/stock_table.js";
import { holidays } from "../terminal/live.js";
import { HOW_TO_READ, LESSONS } from "../terminal/lessons.js";

const database = () => createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });

export const ROUNDS = 600_000; // the website uses the same number

/** gzip, then AES-256-GCM with a key made from the passphrase. The tag is put after the data, as browsers expect. */
export function seal(value: unknown, password: string) {
  const salt = randomBytes(16), iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", pbkdf2Sync(password, salt, ROUNDS, 32, "sha256"), iv);
  const data = Buffer.concat([cipher.update(gzipSync(JSON.stringify(value))), cipher.final(), cipher.getAuthTag()]);
  return { salt: salt.toString("base64"), iv: iv.toString("base64"), data: data.toString("base64") };
}

/** The reverse of seal, for reading back what was sent. */
export function openRow(row: { salt: string; iv: string; data: string }, password: string): unknown {
  const all = Buffer.from(row.data, "base64");
  const d = createDecipheriv("aes-256-gcm", pbkdf2Sync(password, Buffer.from(row.salt, "base64"), ROUNDS, 32, "sha256"), Buffer.from(row.iv, "base64"));
  d.setAuthTag(all.subarray(all.length - 16));
  return JSON.parse(gunzipSync(Buffer.concat([d.update(all.subarray(0, all.length - 16)), d.final()])).toString());
}

/** The website makes the same string from what is typed, so both must be right to open the data. */
export const siteSecret = (user: string, password: string) => `${user.trim().toLowerCase()}\n${password}`;
/** Supabase signs people in by email address, so the username is given one that can receive nothing. */
export const loginEmail = (user: string) => `${user.trim().toLowerCase()}@algoveda.example.com`;

export const canSync = () => {
  dotenv.config({ path: path.resolve(".env"), quiet: true });
  return !!(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY && process.env.SITE_USERNAME && (process.env.SITE_PASSWORD?.length ?? 0) >= 12);
};

/** The shares that have shot up. NSE's filing text and deal rows stay on this computer, as they are not to be republished. */
function riskyShares() {
  try {
    const x = JSON.parse(fs.readFileSync("state/pumps.json", "utf8")) as { stocks: Record<string, unknown>[] };
    return { ...x, stocks: x.stocks.map(({ filings, deals, ...rest }) => rest) };
  } catch { return null; }
}

const IMPACT_EVERY = 15 * 60_000; // the free Gemini limit is small
let impacts: Impact[] = [], seen: string[] = [], readAt = 0, loaded = false;

/** Reads new headlines for the stocks they could move, and records each call to be checked later. */
export async function updateImpacts(db: ReturnType<typeof database>, known: Set<string>) {
  if (!loaded) {
    // carry on from what the website already has, sent by this computer or by the cloud
    const { data } = await db.from("site_snapshot").select("*").in("id", [1, 2]).order("updated_at", { ascending: false });
    for (const row of data ?? []) {
      try {
        const old = openRow(row, siteSecret(process.env.SITE_USERNAME!, process.env.SITE_PASSWORD!)) as { impacts?: Impact[]; seen?: string[] };
        if (old.impacts) { impacts = old.impacts; seen = old.seen ?? []; readAt = Date.parse(row.updated_at); break; }
      } catch { /* sent with an older password */ }
    }
    loaded = true;
  }
  if (process.env.GEMINI_API_KEY && Date.now() - readAt >= IMPACT_EVERY) {
    readAt = Date.now();
    try {
      ({ impacts, seen } = await readImpacts(impacts, seen, known));
      const calls = impacts.flatMap((i) => [...i.up.map((e) => ({ ...e, dir: 1 })), ...i.down.map((e) => ({ ...e, dir: -1 }))].map((e) => ({ news_id: i.id, symbol: e.symbol, dir: e.dir, title: i.title.slice(0, 200) })));
      if (calls.length) await db.from("paper_calls").upsert(calls, { onConflict: "news_id,symbol", ignoreDuplicates: true });
    } catch (e) { console.log(`news reading not renewed: ${(e as Error).message.slice(0, 160)}`); }
  }
  return { impacts, seen };
}

/** The model lists, for the phone app: symbols only, with the day of the prices they were made from. */
function modelPicks() {
  const read = (file: string) => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; } };
  const symbols = (list?: { symbol: string }[]) => (list ?? []).slice(0, 10).map((x) => x.symbol);
  const movers = read("signals/movers.json"), forecast = read("signals/forecast_today.json"), crash = read("state/crash.json");
  const older = (x?: { asOf?: string }) => !!movers?.asOf && (x?.asOf ?? "") < movers.asOf;
  return { asOf: movers?.asOf ?? forecast?.asOf, rise: (movers?.picks ?? []).slice(0, 20).map((x: { symbol: string }) => x.symbol),
    // a list whose own job failed is left out, not shown under the date of the newer one
    opening: older(forecast) ? [] : symbols(forecast?.byGap), fall: older(crash) ? [] : (crash?.next ?? []).slice(0, 10) };
}

/** A warning made from prices more than five days old says nothing about tomorrow. */
const recent = (asOf?: string) => !!asOf && Date.now() - Date.parse(asOf) < 5 * 86400_000;

/** The models' warnings, as the dashboard tags them: symbols only. */
export function modelWarnings() {
  const text = (file: string) => { try { return fs.readFileSync(file, "utf8"); } catch { return ""; } };
  let crash: { asOf?: string; third?: string[]; tenth?: string[]; avoid?: string[]; next?: string[] } = {};
  try { crash = JSON.parse(text("state/crash.json")); } catch { /* not worked out yet */ }
  if (!recent(crash.asOf)) crash = {};
  // this morning's list of shares expected to fall, kept by the morning job: one row a share, day first
  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  const weak = [...new Set(text("state/morning_record.csv").split(/\r?\n/).map((l) => l.split(",")).filter((r) => r[0] === today).map((r) => r[3]!))];
  // shares the big-move model says to leave alone
  let moves: { asOf?: string; down?: { symbol: string }[] } = {};
  try { moves = JSON.parse(text("signals/bigmoves.json")); } catch { /* not worked out yet */ }
  const fall = recent(moves.asOf) ? (moves.down ?? []).map((r) => r.symbol) : [];
  return { fall, fallAsOf: moves.asOf, asOf: crash.asOf, third: crash.third ?? [], tenth: crash.tenth ?? [], avoid: crash.avoid ?? [], next: crash.next ?? [], weak, weakDay: today };
}

/** The automatic trader runs in the database, so the shares it must not buy are put there. */
export async function sendAvoid(db: ReturnType<typeof database>, w: ReturnType<typeof modelWarnings>) {
  if (w.fall.length) {
    const { error } = await db.from("bot_avoid").upsert(w.fall.map((symbol) => ({ symbol, asof: w.fallAsOf })));
    if (error) throw new Error(error.message);
  }
  const old = await db.from("bot_avoid").delete().lt("asof", w.fall.length ? w.fallAsOf! : "9999-01-01");
  if (old.error) throw new Error(old.error.message);
}

/** How the likely-risers list has done on the days it could be checked, beside every share that traded much. */
export function listRecord() {
  try {
    const rows = (JSON.parse(fs.readFileSync("signals/scorecard.json", "utf8")) as { rows: { list: string; openToClose: number; market: { openToClose: number } }[] }).rows.filter((r) => r.list === "rise");
    const mean = (f: (r: (typeof rows)[number]) => number) => rows.reduce((s, r) => s + f(r), 0) / rows.length;
    return rows.length ? { days: rows.length, list: mean((r) => r.openToClose), market: mean((r) => r.market.openToClose) } : null;
  } catch { return null; }
}

/** Each list read as "these will rise": after costs, against every busy share on the same days. */
export function scoreboard() {
  try {
    const x = JSON.parse(fs.readFileSync("signals/scorecard.json", "utf8")) as { summary: { list: string; days: number; net?: number; edge?: number }[] };
    return x.summary.filter((r) => r.edge !== undefined && !r.list.endsWith("(old)")).map(({ list, days, net, edge }) => ({ list, days, net: net!, edge: edge! }));
  } catch { return []; }
}

export async function pushSnapshot() {
  if (!canSync()) throw new Error("Set SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SITE_USERNAME and SITE_PASSWORD (12 characters or more) in .env.");
  const news = liveNews();
  const snapshot = {
    overview: overview(), leaders: leaders(), events: events(),
    filings: news.filings.slice(0, 60),
    picks: modelPicks(),
    stocks: stockTable(),
    intel: await intel(),
    risky: riskyShares(),
    warnings: modelWarnings(),
    listRecord: listRecord(),
    scoreboard: scoreboard(),
    // the Learn page: sent with the rest, so that our own findings are only readable after signing in
    learn: { lessons: LESSONS, note: HOW_TO_READ },
    holidays: await holidays().catch(() => []),
  };
  const db = database();
  const listed = ((await db.rpc("stocks_all")).data ?? []) as string[][];
  const { impacts, seen } = await updateImpacts(db, new Set([...snapshot.stocks, ...listed].map((r) => String(r[0]))));
  Object.assign(snapshot, { impacts, seen });
  const { error } = await db.from("site_snapshot").upsert({ id: 1, updated_at: new Date().toISOString(), ...seal(snapshot, siteSecret(process.env.SITE_USERNAME!, process.env.SITE_PASSWORD!)) });
  if (error) throw new Error(error.message);
  await sendAvoid(db, snapshot.warnings).catch((e) => console.log(`Avoid list not sent: ${(e as Error).message.slice(0, 160)}`));
  // the US figures and news, at most every half hour
  if (Date.now() - usSent > 30 * 60_000) {
    usSent = Date.now();
    await pushUs(db).catch((e) => console.log(`US data not sent: ${(e as Error).message.slice(0, 160)}`));
  }
}
let usSent = 0;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // headlines, filings and the briefing load in the background, so ask once and give them time
  // the scheduled task leaves it to the dashboard when that is running
  if (process.argv.includes("--unless-dashboard")) {
    const up = await fetch(`http://localhost:${process.env.ALGOVEDA_PORT ?? 4177}/api/list`, { signal: AbortSignal.timeout(5000) }).then((r) => r.ok, () => false);
    if (up) process.exit(0);
  }
  process.env.ALGOVEDA_DATA ??= "data500";
  if (!canSync()) { console.log("website not set up in .env, nothing sent"); process.exit(0); }
  liveNews();
  events();
  setTimeout(() => pushSnapshot().then(() => { console.log("website data sent"); process.exit(0); }, (e) => { console.error(e.message); process.exit(1); }), 45_000);
}
