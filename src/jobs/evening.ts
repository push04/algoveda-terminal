// The evening job: fresh prices, headlines, then the model's views for SCORE. Run by hand with `npm run evening`, or on a timer
// after `npm run schedule`. Writes a log in logs/ and a short result in state/evening.json.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { dataDir, bars, BENCH } from "../terminal/market.js";
import { holidays } from "../terminal/live.js";
import { countSteps, lastSession, upTo } from "./checks.js";
import { holder, mark, take } from "./lock.js";
import { keepAwake } from "./awake.js";

process.chdir(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.."));
fs.mkdirSync("logs", { recursive: true });
fs.mkdirSync("state", { recursive: true });

const started = new Date();
const log = path.join("logs", `evening-${new Date(started.getTime() + 19_800_000).toISOString().slice(0, 10)}.log`);
const note = (s: string) => { fs.appendFileSync(log, s); process.stdout.write(s); };
const env = { ...process.env, ALGOVEDA_DATA: dataDir() };

// no time limit on any step: a slow download is finished, not cut off
// a step that fails is tried once more a minute later: most failures are a slow or dropped download
function run(args: string[], cmd = process.execPath, extra: Record<string, string> = {}, again = true): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    let out = "";
    const child = spawn(cmd, cmd === process.execPath ? ["--import", "tsx", ...args] : args, { env: { ...env, ...extra }, windowsHide: true });
    const add = (b: Buffer) => { out += b.toString(); note(b.toString()); };
    child.stdout.on("data", add);
    child.stderr.on("data", add);
    child.on("error", (e) => { out += e.message; });
    child.on("close", (code) => {
      if (code === 0 || !again) return resolve({ code: code ?? 1, out });
      note(`\nThat failed (code ${code}). Trying once more in a minute.\n`);
      setTimeout(() => run(args, cmd, extra, false).then(resolve), 60_000);
    });
  });
}

const LOCK = "state/evening.lock";
if (!take(LOCK)) {
  const other = holder(LOCK);
  note(`An evening run is already going (started ${new Date(other?.since ?? started).toLocaleTimeString("en-IN")}). Waiting for it instead of starting a second one.\n`);
  while (holder(LOCK)) await new Promise((r) => setTimeout(r, 10_000));
  note("That run has finished.\n");
  process.exit(0);
}
process.on("exit", () => fs.rmSync(LOCK, { force: true }));
keepAwake();

// the dashboard button reads these lines to say how far the run has got
let reached = 0;
const TOTAL = countSteps(fs.readFileSync(fileURLToPath(import.meta.url), "utf8"));
let stepFrom = Date.now();
const progress = (name: string) => {
  // so that the log says where the time goes
  if (reached) note(`Step ${reached} took ${((Date.now() - stepFrom) / 60_000).toFixed(1)} minutes\n`);
  stepFrom = Date.now();
  mark(LOCK, ++reached, TOTAL, name);
  note(`\nEvening step ${reached}/${TOTAL}: ${name}\n`);
};

const lastLine = (s: string) => s.trim().split(/\r?\n/).at(-1)?.slice(0, 200) ?? "";

note(`\n=== evening job ${started.toISOString()}, prices in ${env.ALGOVEDA_DATA} ===\n`);

progress("prices");
const prices = await run(["src/cli.ts", "fetch", "--workers", "4"]);
// the download ends with "Fetched ok/total"; a run where many failed is not a success
const got = /Fetched (\d+)\/(\d+) \((\d+) failed\)/.exec(prices.out);
// answered is not enough: an answer can end a day early, and every list after this would then be made from old prices
const shut = await holidays().catch(() => [] as string[]);
// kept, with earlier years, for the portfolio that must know the last session of a month beforehand
if (shut.length) fs.writeFileSync("state/holidays.json", JSON.stringify([...new Set([...(fs.existsSync("state/holidays.json") ? JSON.parse(fs.readFileSync("state/holidays.json", "utf8")) as string[] : []), ...shut])].sort()));
const due = lastSession(Date.now(), shut);
const fresh = upTo(env.ALGOVEDA_DATA, due);
const pricesOk = prices.code === 0 && !!got && Number(got[1]) >= 0.9 * Number(got[2]) && fresh.ok >= 0.8 * fresh.all;
const newest = bars(BENCH, 1)?.[0]?.t ?? "none";

progress("headlines");
const news = await run(["src/terminal/news.ts"]);
const feeds = /(\d+) of (\d+) feeds failed/.exec(news.out);
const newsOk = news.code === 0 && !!feeds && Number(feeds[1]) < Number(feeds[2]);

const steps = [
  { name: "Prices", ok: pricesOk, detail: got ? `${got[1]} of ${got[2]} updated, ${fresh.ok} reach ${due}, ${BENCH} now ends ${newest}` : lastLine(prices.out) },
  { name: "Headlines", ok: newsOk, detail: lastLine(news.out).replace(/^news: /, "") },
];
// overnight world markets, then the opening forecasts that read them
progress("world markets");
const world = await run(["-u", "-m", "quant.global_data"], process.platform === "win32" ? "python" : "python3", { PYTHONPATH: path.resolve("research_py"), PYTHONIOENCODING: "utf-8" });
const series = world.out.split("\n").filter((l) => / rows, /.test(l)).length;
steps.push({ name: "World markets", ok: world.code === 0, detail: series ? `${series} series updated${/ FAILED /.test(world.out) ? `, ${world.out.match(/ FAILED /g)!.length} not` : ""}` : lastLine(world.out) });
progress("forecasts");
const forecast = await run(["src/cli.ts", "predict", "--with-costs"]);
steps.push({ name: "Forecasts", ok: forecast.code === 0, detail: /Scored .*/.exec(forecast.out)?.[0] ?? lastLine(forecast.out) });
progress("likely movers");
// stocks likely to jump tomorrow, from the freshest prices
const jump = await run(["-u", "-m", "quant.movers", "--today"], process.platform === "win32" ? "python" : "python3", { PYTHONPATH: path.resolve("research_py"), PYTHONIOENCODING: "utf-8" });
steps.push({ name: "Likely movers", ok: jump.code === 0, detail: lastLine(jump.out) });
progress("tonight's shortlists");
for (const [name, extra] of [["Shortlist", []], ["Opening shortlist", ["--target", "y_gap1"]]] as const) {
  const list = await run(["-u", "-m", "quant.run", "today", ...extra, "--fast"], process.platform === "win32" ? "python" : "python3", { PYTHONPATH: path.resolve("research_py"), PYTHONIOENCODING: "utf-8" });
  steps.push({ name, ok: list.code === 0, detail: lastLine(list.out) });
}
progress("gold fund");
// foreign fund positions, headline tone, and the paper portfolios
const goldRun = await run(["src/cli.ts", "history", "gold"]);
steps.push({ name: "Gold fund", ok: goldRun.code === 0, detail: lastLine(goldRun.out) });
progress("gaps and fund positions");
// Yahoo sometimes skips a day NSE traded; NSE's own daily file fills it before anything reads the prices for trading
const gaps = await run(["-u", "-m", "quant.fill_gaps"], process.platform === "win32" ? "python" : "python3", { PYTHONPATH: path.resolve("research_py"), PYTHONIOENCODING: "utf-8" });
steps.push({ name: "NSE gap fill", ok: gaps.code === 0, detail: lastLine(gaps.out) });
const held = await run(["src/cli.ts", "history", "positions"]);
steps.push({ name: "Fund positions", ok: held.code === 0, detail: lastLine(held.out) });
try {
  const { logNews } = await import("../research/signals.js");
  steps.push({ name: "Headline record", ok: true, detail: `${logNews(JSON.parse(fs.readFileSync("state/news.json", "utf8")))} days written` });
} catch (err) {
  steps.push({ name: "Headline record", ok: false, detail: (err as Error).message.slice(0, 200) });
}
progress("risk ratings");
// today's exchange files and the risk ratings made from them, before the tests decide tomorrow's orders
const rated = await run(["-u", "-W", "ignore", "-m", "quant.morning", "refresh"], process.platform === "win32" ? "python" : "python3", { PYTHONPATH: path.resolve("research_py"), PYTHONIOENCODING: "utf-8" });
const written = /crash risk written for [^:]+/.exec(rated.out)?.[0];
const missed = rated.out.split(/\r?\n/).filter((l) => l.includes(": not updated")).map((l) => l.slice(0, 80)).join("; ");
steps.push({ name: "Risk ratings", ok: rated.code === 0 && !!written, detail: (rated.code === 0 && written) || missed || lastLine(rated.out) });
progress("big-move lists");
const moves = await run(["-u", "-W", "ignore", "-m", "quant.bigmoves", "--today"], process.platform === "win32" ? "python" : "python3", { PYTHONPATH: path.resolve("research_py"), PYTHONIOENCODING: "utf-8" });
steps.push({ name: "Big-move lists", ok: moves.code === 0, detail: /big-move lists .*/.exec(moves.out)?.[0].slice(0, 120) ?? lastLine(moves.out) });
// results figures and the two lists held for a month
const month = await run(["-u", "-W", "ignore", "-m", "quant.kaggle_factors", "lists"], process.platform === "win32" ? "python" : "python3", { PYTHONPATH: path.resolve("research_py"), PYTHONIOENCODING: "utf-8" });
steps.push({ name: "Monthly lists", ok: month.code === 0, detail: /monthly lists .*/.exec(month.out)?.[0].slice(0, 120) ?? lastLine(month.out) });
// the newest quarterly figures of every company, for the fund builder
const basket = await run(["-u", "-W", "ignore", "-m", "quant.fund"], process.platform === "win32" ? "python" : "python3", { PYTHONPATH: path.resolve("research_py"), PYTHONIOENCODING: "utf-8" });
steps.push({ name: "Fund figures", ok: basket.code === 0, detail: /fund figures: .*/.exec(basket.out)?.[0] ?? lastLine(basket.out) });
// whether the market itself is falling: shown and recorded only, nothing is bought or sold on it
const brake = await run(["-u", "-W", "ignore", "-m", "quant.brake"], process.platform === "win32" ? "python" : "python3", { PYTHONPATH: path.resolve("research_py"), PYTHONIOENCODING: "utf-8" });
steps.push({ name: "Market brake", ok: brake.code === 0, detail: /market brake .*/.exec(brake.out)?.[0] ?? lastLine(brake.out) });
// shares that broke out today, for holding for weeks
const swings = await run(["src/terminal/swinglist.ts"]);
steps.push({ name: "Swing list", ok: swings.code === 0, detail: /swing list .*/.exec(swings.out)?.[0] ?? lastLine(swings.out) });
progress("opening list");
const opening = await run(["-u", "-W", "ignore", "-m", "quant.opening"], process.platform === "win32" ? "python" : "python3", { PYTHONPATH: path.resolve("research_py"), PYTHONIOENCODING: "utf-8" });
steps.push({ name: "Opening list", ok: opening.code === 0, detail: lastLine(opening.out) });
// says up or down only when it is sure, and puts the tested night model's shares in the opening list
const nights = await run(["-u", "-W", "ignore", "-m", "quant.nights"], process.platform === "win32" ? "python" : "python3", { PYTHONPATH: path.resolve("research_py"), PYTHONIOENCODING: "utf-8" });
steps.push({ name: "Up or down calls", ok: nights.code === 0, detail: /up or down .*/.exec(nights.out)?.[0] ?? lastLine(nights.out) });
progress("scorecard");
const card = await run(["-u", "-W", "ignore", "-m", "quant.scorecard"], process.platform === "win32" ? "python" : "python3", { PYTHONPATH: path.resolve("research_py"), PYTHONIOENCODING: "utf-8" });
steps.push({ name: "Scorecard", ok: card.code === 0, detail: /scorecard: .*/.exec(card.out)?.[0] ?? lastLine(card.out) });
progress("practice portfolios");
// each test has its own file, so four run side by side
const sessions = fs.readdirSync("state").flatMap((f) => /^paper_(?!demo)(.+)\.json$/.exec(f)?.[1] ?? []);
for (let i = 0; i < sessions.length; i += 4) {
  const done = await Promise.all(sessions.slice(i, i + 4).map(async (session) => {
    const ran = await run(["src/cli.ts", "paper", "run", session]);
    return { name: `Paper ${session}`, ok: ran.code === 0, detail: /Processed .*/.exec(ran.out)?.[0] ?? lastLine(ran.out) };
  }));
  steps.push(...done);
}
progress("model views");
// only if a key is present; the record it builds is what SCORE measures
if (fs.existsSync(".env") && /^GEMINI_API_KEY=./m.test(fs.readFileSync(".env", "utf8"))) {
  process.env.ALGOVEDA_DATA = env.ALGOVEDA_DATA;
  // the model service is sometimes busy for a few minutes, so a failed call is tried again
  for (let attempt = 1; ; attempt++) {
    try {
      const { recordEvening } = await import("../terminal/reading.js");
      steps.push({ name: "Model views", ok: true, detail: await recordEvening() });
      break;
    } catch (err) {
      if (attempt < 4) { await new Promise((r) => setTimeout(r, 5 * 60_000)); continue; }
      steps.push({ name: "Model views", ok: false, detail: (err as Error).message.slice(0, 200) });
      break;
    }
  }
}
// the newest two months of the papers' own archives, so that the years of timed headlines go on growing
progress("headline archive");
const old = await run(["-u", "-m", "quant.old_news"], process.platform === "win32" ? "python" : "python3", { PYTHONPATH: path.resolve("research_py"), PYTHONIOENCODING: "utf-8" });
steps.push({ name: "Headline archive", ok: old.code === 0, detail: lastLine(old.out) });
progress("Gemini note");
if (process.env.GEMINI_API_KEY || (fs.existsSync(".env") && /^GEMINI_API_KEY=./m.test(fs.readFileSync(".env", "utf8")))) {
  try {
    const { evening } = await import("../terminal/analyst.js");
    steps.push({ name: "Gemini note", ok: true, detail: await evening() });
  } catch (err) { steps.push({ name: "Gemini note", ok: false, detail: (err as Error).message.slice(0, 200) }); }
}
// the weekly model run, if Kaggle finished it after the Saturday script stopped waiting
if (fs.existsSync("state/weekly_pending.json")) {
  const collected = await run(["-u", "-m", "quant.weekly_picks", "collect"], process.platform === "win32" ? "python" : "python3", { PYTHONPATH: path.resolve("research_py"), PYTHONIOENCODING: "utf-8", ALGOVEDA_DATA: "data_bhav" });
  steps.push({ name: "Weekly model", ok: collected.code === 0, detail: lastLine(collected.out) });
}
const save = () => fs.writeFileSync("state/evening.json", JSON.stringify({ startedAt: started.toISOString(), finishedAt: new Date().toISOString(), steps }, null, 1));
save();
progress("company figures");
// company figures for the website's stock pages, a slice a night so all are renewed each week
const facts = await run(["src/sync/stocks.ts"]);
steps.push({ name: "Company figures", ok: facts.code === 0, detail: lastLine(facts.out) });
progress("data library");
// every dataset, fund prices and the headline archive
const library = await run(["src/sync/library.ts"]);
steps.push({ name: "Data library", ok: library.code === 0, detail: lastLine(library.out) });
progress("website");
// the website too, so it is current even when the dashboard is closed
const site = await run(["src/sync/snapshot.ts"]);
steps.push({ name: "Website", ok: site.code === 0, detail: lastLine(site.out) });
note(`Step ${reached} took ${((Date.now() - stepFrom) / 60_000).toFixed(1)} minutes\n`);
save();
for (const s of steps) note(`${s.ok ? "OK    " : "FAILED"} ${s.name}: ${s.detail}\n`);
process.exit(steps.every((s) => s.ok) ? 0 : 1);
