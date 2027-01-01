// Once a day: builds the data library, adds new headlines to the archive and sends both to the database.
//   npm run library
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { createClient } from "@supabase/supabase-js";
import { parseCsv } from "../sources/tigzig.js";
import { canSync, seal, siteSecret } from "./snapshot.js";

process.env.PYTHONPATH = path.resolve("research_py");
process.env.PYTHONIOENCODING = "utf-8";
const built = spawnSync("python", ["-u", "-m", "quant.library"], { stdio: "inherit", env: process.env });
if (!canSync()) { console.log("website not set up in .env, nothing sent"); process.exit(built.status ?? 1); }
const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });

if (fs.existsSync("state/library.json")) {
  const { error } = await db.from("site_snapshot").upsert({ id: 3, updated_at: new Date().toISOString(), ...seal(JSON.parse(fs.readFileSync("state/library.json", "utf8")), siteSecret(process.env.SITE_USERNAME!, process.env.SITE_PASSWORD!)) });
  console.log(error ? `library not sent: ${error.message}` : "library sent");
  if (error) process.exitCode = 1;
}

// headlines: all of them the first time, afterwards only the new ones
const { data: last } = await db.from("news_archive").select("id").order("id", { ascending: false }).limit(1);
const res = await fetch("https://api.tigzig.com/news/v1/download/news_headlines.csv.gz", { headers: { "User-Agent": "algoveda" }, signal: AbortSignal.timeout(300_000) });
if (!res.ok) throw new Error(`headlines: HTTP ${res.status}`);
const fresh = parseCsv(gunzipSync(Buffer.from(await res.arrayBuffer())).toString("utf8"))
  .filter((r) => !r.duplicate_of && Number(r.id) > Number(last?.[0]?.id ?? 0) && r.title && !Number.isNaN(Date.parse(r.published_utc)))
  .sort((a, b) => Number(a.id) - Number(b.id)) // in order, so a run cut short carries on where it stopped
  .map((r) => ({ id: Number(r.id), at: r.published_utc, publisher: r.publisher, category: r.category, title: r.title.slice(0, 400), url: /^https?:\/\//.test(r.url) ? r.url : null }));
for (let i = 0; i < fresh.length; i += 2000) {
  const { error } = await db.from("news_archive").upsert(fresh.slice(i, i + 2000));
  if (error) throw new Error(`headlines: ${error.message}`);
}
console.log(`headlines added: ${fresh.length}`);
process.exit(built.status || process.exitCode || 0);
