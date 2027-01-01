// Local dashboard server. No dependencies. Started by Start_Algoveda.bat.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { runCommand, symbolList, functionList } from "../src/terminal/functions.ts";
import { dataDir } from "../src/terminal/market.ts";
import { liveNews } from "../src/terminal/live_news.ts";
import { readBars } from "../src/data/store.ts";
import { execFile } from "node:child_process";
import { createClient } from "@supabase/supabase-js";
import { promisify } from "node:util";
import { leaders } from "../src/terminal/leaders.ts";
import { overview } from "../src/terminal/overview.ts";
import { marketMap } from "../src/terminal/heat.ts";
import { events } from "../src/terminal/events.ts";
import { answerQuestion, desk, reviewDangers, tagSoon, writeNote } from "../src/terminal/analyst.ts";
import { roomy, signs, stopHit, swings } from "../src/terminal/signs.ts";
import { dropFund, makeFund, plan, readWish, savedFunds } from "../src/terminal/fund.ts";
import { canSync, pushSnapshot } from "../src/sync/snapshot.ts";
import { LESSONS, HOW_TO_READ } from "../src/terminal/lessons.ts";
import { manualView, placeOrder, cancelOrder, resetManual } from "../src/terminal/manual.ts";
import { liveQuotes, marketNow } from "../src/terminal/live.ts";
import { holder } from "../src/jobs/lock.ts";
import { cloudAction, cloudSymbols, cloudView, hasCloudAccount } from "../src/sync/account.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const PORT = Number(process.env.ALGOVEDA_PORT ?? 4177);
process.chdir(root);
const DATA = dataDir();
process.env.ALGOVEDA_DATA = DATA;

const read = (f) => { try { return JSON.parse(fs.readFileSync(path.resolve(root, f), "utf8")); } catch { return null; } };

function dataStatus() {
  if (!fs.existsSync(DATA)) return { dir: DATA, symbols: 0, lastBar: null };
  const files = fs.readdirSync(DATA).filter((f) => f.endsWith(".csv"));
  let last = "";
  for (const f of files.slice(0, 40)) {
    const txt = fs.readFileSync(path.join(DATA, f), "utf8").trimEnd();
    const d = txt.slice(txt.lastIndexOf("\n") + 1).split(",")[0];
    if (d > last) last = d;
  }
  return { dir: DATA, symbols: files.length, lastBar: last || null };
}

function paperSessions() {
  const dir = path.join(root, "state");
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.startsWith("paper_") && f.endsWith(".json")).flatMap((f) => {
    const s = read(`state/${f}`);
    if (!s?.state) return [];
    const curve = s.state.equityCurve;
    return {
      name: s.name, strategy: s.strategy, startedOn: s.startedOn, lastDate: s.state.lastDate, cash: s.state.cash,
      equity: curve.length ? curve[curve.length - 1].equity : null, start: curve.length ? curve[0].equity : null,
      positions: Object.values(s.state.positions), pending: s.state.pending, trades: s.state.trades.length,
      curve: curve.slice(-400).map((p) => ({ t: p.t, v: p.equity })),
    };
  });
}

function summary() {
  const evalData = read("state/ml_eval.json");
  return {
    data: dataStatus(),
    today: read("signals/today.json"),
    eval: evalData,
    gap: { today: read("signals/today_y_gap1.json"), eval: read("state/ml_eval_y_gap1.json"), learning: (read("state/ml_learning_y_gap1.json") ?? []).slice(-14) },
    forecast: { eval: read("state/forecast_eval.json"), today: read("signals/forecast_today.json") },
    learning: (read("state/ml_learning.json") ?? []).slice(-14),
    paper: paperSessions(),
    reports: fs.existsSync(path.join(root, "reports")) ? fs.readdirSync(path.join(root, "reports")).filter((f) => f.endsWith(".html")) : [],
    serverTime: new Date().toISOString(),
  };
}

// ---- jobs asked for from the phone (src/pulse/db/site_jobs.sql) ----
const PHONE_JOBS = ["refresh", "news", "picks", "learn", "forecast", "daily", "pumps", "paper"];
let phoneDb = null, phoneJob = null, phoneBusy = false, phoneSaid = "";
/** Says the computer is on, reports how the phone's job went and starts the next one asked for. */
async function phoneTick() {
  if (phoneBusy || !canSync()) return;
  phoneBusy = true;
  try {
    const first = !phoneDb;
    phoneDb ??= createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
    const ok = async (q) => { const { data, error } = await q; if (error) throw new Error(error.message); return data; };
    const now = () => new Date().toISOString();
    // left "running" by a dashboard that was closed half way
    if (first) await ok(phoneDb.from("pc_jobs").update({ status: "failed", note: "The dashboard was closed before it finished", ended_at: now() }).eq("status", "running"));
    await ok(phoneDb.from("pc_seen").upsert({ id: 1, at: now(), busy: running ? jobs.get(running).label : null }));
    if (phoneJob) {
      const job = jobs.get(phoneJob.job);
      if (job.status === "running") return;
      const note = job.status === "done" ? null : job.log.trim().split("\n").at(-1)?.slice(0, 200) ?? null;
      await ok(phoneDb.from("pc_jobs").update({ status: job.status, note, ended_at: now() }).eq("id", phoneJob.id));
      phoneJob = null;
    }
    // asked for while the computer was off, long enough ago to be forgotten about
    await ok(phoneDb.from("pc_jobs").update({ status: "expired", ended_at: now() }).eq("status", "waiting").lt("asked_at", new Date(Date.now() - 12 * 3600_000).toISOString()));
    if (running) return;
    const [next] = await ok(phoneDb.from("pc_jobs").select("id,name").eq("status", "waiting").order("id").limit(1));
    if (!next || !PHONE_JOBS.includes(next.name)) return;
    const started = startJob(next.name);
    if (started.error) return;
    phoneJob = { id: next.id, job: started.id };
    await ok(phoneDb.from("pc_jobs").update({ status: "running", started_at: now() }).eq("id", next.id));
  } catch (e) {
    // said once, not every fifteen seconds
    if (e.message !== phoneSaid) console.error(`phone requests: ${(phoneSaid = e.message)}`);
  } finally { phoneBusy = false; }
}

// ---- website ----
let sendTimer = null;
let sending = false;
/** Once the program's files have changed, this copy of the code is old and would undo what newer code sent: the new code is run instead. */
async function sendSnapshot() {
  if (sending) return;
  sending = true;
  try {
    if (codeTime() > STARTED_CODE) await run(process.execPath, ["--import", "tsx", "src/sync/snapshot.ts"], { cwd: root, env, windowsHide: true, timeout: 5 * 60_000 });
    else await pushSnapshot();
  } catch (e) { console.error(`website sync: ${e.message}`); } finally { sending = false; }
}
/** Soon after something changes; several changes close together are sent once. */
function sendSoon() {
  if (!canSync()) return;
  clearTimeout(sendTimer);
  sendTimer = setTimeout(sendSnapshot, 5000);
}

// ---- background jobs (one at a time) ----
const jobs = new Map();
let running = null;
const py = process.platform === "win32" ? "python" : "python3";
const env = { ...process.env, ALGOVEDA_DATA: DATA, PYTHONPATH: path.join(root, "research_py"), PYTHONIOENCODING: "utf-8" };
// node itself, so that no command shell is needed to start anything
const script = (...a) => ({ cmd: process.execPath, args: ["--import", "tsx", ...a] });
const tsx = (...a) => script("src/cli.ts", ...a);
const quant = (...a) => ({ cmd: py, args: ["-u", "-m", "quant.run", ...a] });
// if this download fails the forecast still runs, on the older overnight figures
const globals = { cmd: py, args: ["-u", "-m", "quant.global_data"], optional: true };
const paperSteps = () => {
  const state = path.join(root, "state");
  const names = (fs.existsSync(state) ? fs.readdirSync(state) : []).flatMap((f) => /^paper_(?!demo)(.+)\.json$/.exec(f)?.[1] ?? []);
  // each test has its own file, so they can run side by side (a list inside the list)
  return names.length ? [names.map((n) => tsx("paper", "run", n))] : [tsx("paper", "init", "practice", "--profile", "shield"), tsx("paper", "run", "practice")];
};
const JOBS = {
  // the US market pages have their own two buttons
  pumps: { label: "Checking shares that have shot up", steps: () => [{ cmd: py, args: ["-u", "-m", "quant.pumps", "now"] }] },
  usNews: { label: "Getting US headlines", steps: () => [script("src/sync/us.ts")] },
  usPrices: { label: "Downloading fresh US prices", steps: () => [script("src/sync/us.ts", "--fresh")] },
  news: { label: "Getting headlines", steps: () => [script("src/terminal/news.ts")] },
  // ten shares for one night, from the prices of this minute: refuses outside 15:00 to 15:29
  nightlist: { label: "Making the overnight list", steps: () => [{ cmd: py, args: ["-u", "-W", "ignore", "-m", "quant.nights", "live"] }] },
  refresh: { label: "Downloading fresh prices", steps: () => [tsx("fetch", "--workers", "4")] },
  learn: { label: "Learning from the latest results", steps: () => [quant("all", "--fast", "--sample-every", "4"), quant("all", "--target", "y_gap1", "--fast", "--sample-every", "4")] },
  picks: { label: "Building tonight's shortlist", steps: () => [quant("today", "--fast"), quant("today", "--target", "y_gap1", "--fast")] },
  forecast: { label: "Forecasting tomorrow's openings", steps: () => [globals, tsx("predict", "--with-costs")] },
  paper: { label: "Updating the practice portfolio", steps: paperSteps },
  // the very job the 7 pm timer runs; a failed step is listed on the overview rather than stopping the bar
  daily: { label: "Evening routine", steps: () => [{ ...script("src/jobs/evening.ts"), optional: true }] },
};

// how long each task took last time, for saying how long one has left
const TIMES = path.join(root, "state", "job_times.json");
const lastTook = (name) => read("state/job_times.json")?.[name] ?? null;
const remember = (job) => { try { fs.writeFileSync(TIMES, JSON.stringify({ ...read("state/job_times.json"), [job.name]: job.ended - job.started })); } catch { /* an estimate is all that is lost */ } };
/** Seconds still to go: from how far it has got, or else from last time. Null when neither says. */
function left(job) {
  const spent = Date.now() - job.started;
  const share = ((job.step ?? 1) - 1 + (job.part ?? 0)) / (job.steps || 1);
  if (share > 0.15) return Math.round((spent * (1 - share)) / share / 1000);
  const before = lastTook(job.name);
  return before && before > spent ? Math.round((before - spent) / 1000) : null;
}
const told = (job) => ({ ...job, left: job.status === "running" ? left(job) : 0 });

function startJob(name, custom) {
  const def = custom ?? JOBS[name];
  if (!def) return { error: "Unknown task" };
  if (running) {
    const j = jobs.get(running), s = left(j);
    const when = s == null ? "How long it has left is not known yet." : `About ${s < 90 ? `${s} seconds` : `${Math.round(s / 60)} minutes`} left.`;
    return { error: `"${j.label}" is still running. ${when}`, running };
  }
  // the timer's evening run writes the same files. Asking for the evening routine itself is fine: it waits for that run
  const evening = holder("state/evening.lock");
  if (evening && name !== "daily") return { error: `The evening routine is running${evening.step ? ` (step ${evening.step} of ${evening.total}: ${evening.name})` : ""}. Try again when it has finished.` };
  const id = `${name}-${Date.now()}`;
  const job = { id, name, label: def.label, status: "running", log: "", started: Date.now() };
  jobs.set(id, job);
  running = id;
  const add = (b) => { job.log = (job.log + b.toString()).slice(-6000); };
  const steps = def.steps();
  const next = (i) => {
    if (i >= steps.length) { job.status = "done"; job.ended = Date.now(); running = null; remember(job); sendSoon(); return; }
    job.step = i + 1;
    job.steps = steps.length;
    together([steps[i]].flat()).then((ok) => (ok ? next(i + 1) : (job.status = "failed", job.ended = Date.now(), running = null)));
  };
  // one program, its output kept in one piece; true unless a needed one failed
  // alone, its output shows as it comes; side by side, each one's is held so that the logs do not mix
  const one = (st, alone, within) => new Promise((done) => {
    st.counted = st.args.includes("src/jobs/evening.ts");
    let out = `\n> ${path.basename(st.cmd, ".exe")} ${st.args.join(" ")}\n`;
    const child = spawn(st.cmd, st.args, { cwd: root, env });
    const take = (b) => {
      const said = b.toString();
      // programs that count their way through, such as "... 725/1566"
      const evening = [...said.matchAll(/Evening step (\d+)\/(\d+)/g)].at(-1);
      if (evening) { st.counted = true; within((+evening[1] - 1) / +evening[2]); }
      if (!st.counted) for (const m of said.matchAll(/\b(\d+)\/(\d+)\b/g)) if (alone && +m[2] > 20 && +m[1] <= +m[2]) within(+m[1] / +m[2]);
      if (alone) add(said); else out += said;
    };
    if (alone) { add(out); out = ""; }
    child.stdout.on("data", take);
    child.stderr.on("data", take);
    child.on("error", (e) => take(`\n${e.message}`));
    child.on("close", (code) => { add(out); done(code === 0 || !!st.optional); });
  });
  // four at a time, so the computer stays usable
  const together = async (list) => {
    let ok = true;
    let at = 0;
    let finished = 0;
    const within = (part) => { job.part = (finished + part) / list.length; };
    job.part = 0;
    const worker = async () => {
      while (at < list.length) {
        ok = (await one(list[at++], list.length === 1, within)) && ok;
        finished++;
        within(0);
      }
    };
    if (list.length > 1) add(`\nRunning ${list.length} at once, four at a time\n`);
    await Promise.all(Array.from({ length: Math.min(4, list.length) }, worker));
    return ok;
  };
  next(0);
  return { id };
}

// ---- the Control page ----
const run = promisify(execFile);
const powershell = async (args) => (await run("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", ...args], { cwd: root, windowsHide: true, timeout: 60_000 })).stdout;
/** When the newest of the program's own files was changed: an older start than that means old code is running. */
const codeTime = () => Math.max(...[path.join(here, "server.mjs"), ...fs.readdirSync(path.join(root, "src"), { recursive: true }).filter((f) => f.endsWith(".ts")).map((f) => path.join(root, "src", f))].map((f) => fs.statSync(f).mtimeMs));
const STARTED_CODE = codeTime();
let machine = null, machineAt = 0;
async function systemView() {
  if (process.platform !== "win32") return { battery: null, tasks: [], steps: [], stale: false, canRestart: false };
  if (!machine || Date.now() - machineAt > 20_000) {
    machineAt = Date.now();
    machine = powershell(["-File", "scripts/system.ps1"]).then((out) => JSON.parse(out));
    machine.catch(() => (machine = null));
  }
  const { battery, tasks } = await machine;
  return { battery, tasks: [tasks].flat(), steps: read("state/evening.json")?.steps ?? [], stale: codeTime() > STARTED_CODE, canRestart: !!process.env.ALGOVEDA_BAT };
}
const TASK_VERBS = { run: "Start-ScheduledTask", enable: "Enable-ScheduledTask", disable: "Disable-ScheduledTask" };
async function systemAction(b) {
  if (b.action === "restart" || b.action === "stop") {
    if (!process.env.ALGOVEDA_BAT) throw new Error("This needs the dashboard to be started with Start_Algoveda.bat.");
    // 75 tells the start file to run it again
    setTimeout(() => process.exit(b.action === "restart" ? 75 : 0), 500);
    return { note: b.action === "restart" ? "Restarting. This page reloads in a few seconds." : "The dashboard has stopped." };
  }
  const verb = TASK_VERBS[b.action];
  // the name reaches a command line, so it must be one that the computer itself listed
  const task = [(await systemView()).tasks].flat().find((t) => t.name === b.name && /^Algoveda [A-Za-z ]+$/.test(t.name));
  if (!verb || !task) throw new Error("Unknown action");
  await powershell(["-Command", `${verb} -TaskName '${task.name}' -ErrorAction Stop | Out-Null`]);
  machine = null;
  return { note: `${task.name}: ${b.action === "run" ? "started" : b.action === "enable" ? "switched on" : "switched off"}.` };
}

// ---- paper testing ----
const profiles = () => Object.entries(read("config/profiles.json") ?? {}).filter(([k]) => !k.startsWith("_")).map(([name, p]) => ({ name, about: p.description, strategy: p.strategy }));
const sessionFile = (name) => path.join(root, "state", `paper_${name}.json`);
const latestDay = () => { try { const t = fs.readFileSync(path.join(DATA, "NIFTY50.csv"), "utf8").trimEnd(); const d = t.slice(t.lastIndexOf("\n") + 1).split(",")[0]; return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null; } catch { return null; } };

// names and amounts reach a command line, so only what matches exactly is accepted
function paperAction(b) {
  if (b.action === "order") placeOrder(b.symbol, b.side, b.qty);
  else if (b.action === "cancel") cancelOrder(b.id);
  else if (b.action === "reset") resetManual(b.amount);
  else if (b.action === "start" || b.action === "remove") {
    const name = String(b.name ?? "").trim().toLowerCase();
    if (!/^[a-z0-9_-]{1,20}$/.test(name) || name === "demo") throw new Error("A name is 1 to 20 small letters, numbers, - or _.");
    if (b.action === "remove") {
      if (!fs.existsSync(sessionFile(name))) throw new Error("No such test.");
      fs.mkdirSync(path.join(root, "state", "removed"), { recursive: true });
      fs.renameSync(sessionFile(name), path.join(root, "state", "removed", `paper_${name}_${Date.now()}.json`));
      return {};
    }
    const profile = profiles().find((p) => p.name === b.profile);
    const capital = Math.round(Number(b.amount));
    if (!profile) throw new Error("Choose a style from the list.");
    if (!(capital >= 10000 && capital <= 100000000)) throw new Error("Choose between Rs 10,000 and Rs 10 crore.");
    if (fs.existsSync(sessionFile(name))) throw new Error("A test with that name already exists.");
    const buyNow = ["nse_momentum", "shield"].includes(profile.strategy) && latestDay() ? [`startOn=${latestDay()}`] : [];
    return startJob("paperStart", { label: `Starting the test "${name}"`, steps: () => [tsx("paper", "init", name, "--profile", profile.name, "--capital", String(capital), ...buyNow)] });
  } else throw new Error("Unknown action");
  return {};
}

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml" };

function handle(req, res) {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const send = (code, body, type = "application/json; charset=utf-8") => { res.writeHead(code, { "Content-Type": type, "Cache-Control": "no-store" }); res.end(body); };
  // Only this computer's own pages may talk to the server.
  if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host ?? "")) return send(403, "Forbidden", "text/plain");
  if (req.method === "POST" && req.headers.origin && req.headers.origin !== `http://${req.headers.host}`) return send(403, "Forbidden", "text/plain");
  // another website must not be able to make this computer run functions, even without reading the answer
  if (url.pathname.startsWith("/api/") && req.headers["sec-fetch-site"] === "cross-site") return send(403, "Forbidden", "text/plain");
  // so that the website's pages, opened from this dashboard, need no typing. Only this dashboard's own page may
  // ask: other sites and other local pages are refused (the Host check above stops renamed addresses)
  if (url.pathname === "/api/weblogin") {
    if (req.headers["sec-fetch-site"] !== "same-origin" || !hasCloudAccount()) return send(403, "Forbidden", "text/plain");
    return send(200, JSON.stringify({ user: process.env.SITE_USERNAME.trim().toLowerCase(), password: process.env.SITE_PASSWORD }));
  }
  // the Zerodha Publisher key: not a secret (it travels in the order form), but kept on this computer
  if (url.pathname === "/api/kite" && req.method === "POST") {
    let body = "";
    req.on("data", (c) => (body = (body + c).slice(0, 500)));
    req.on("end", () => {
      let key = "";
      try { key = String(JSON.parse(body).key ?? "").trim(); } catch { /* refused below */ }
      if (!/^[a-z0-9]{8,40}$/i.test(key)) return send(400, JSON.stringify({ error: "That does not look like an API key." }));
      fs.mkdirSync(path.join(root, "state"), { recursive: true });
      fs.writeFileSync(path.join(root, "state", "kite.json"), JSON.stringify({ key }));
      send(200, JSON.stringify({ key }));
    });
    return;
  }
  if (url.pathname === "/api/kite") return send(200, JSON.stringify(read("state/kite.json") ?? {}));
  if (url.pathname === "/api/lessons") return send(200, JSON.stringify({ lessons: LESSONS, note: HOW_TO_READ }));
  if (url.pathname === "/api/list") return send(200, JSON.stringify({ symbols: symbolList(), functions: functionList() }));
  if (url.pathname === "/api/fn") {
    runCommand(url.searchParams.get("q") ?? "", url.searchParams.get("sym") || undefined)
      .then((r) => send(200, JSON.stringify(r)), (e) => send(200, JSON.stringify({ error: e.message })));
    return;
  }
  if (url.pathname === "/api/signs") {
    try { return send(200, JSON.stringify(signs())); } catch (e) { return send(200, JSON.stringify({ error: e.message })); }
  }
  // the Gemini desk: reading it may start a new note; a question or a fresh review is asked for with a button
  if (url.pathname === "/api/desk" && req.method === "POST") {
    let body = "";
    req.on("data", (c) => (body = (body + c).slice(0, 8000)));
    req.on("end", async () => {
      try {
        const b = JSON.parse(body || "{}");
        if (b.action === "ask") return send(200, JSON.stringify(await answerQuestion(String(b.question ?? ""), Array.isArray(b.earlier) ? b.earlier.map((x) => ({ question: String(x?.question ?? ""), answer: String(x?.answer ?? "") })) : [])));
        if (b.action === "note") await writeNote();
        else if (b.action === "dangers") await reviewDangers();
        else throw new Error("Unknown request.");
        send(200, JSON.stringify(desk(false)));
      } catch (e) { send(200, JSON.stringify({ error: e.message })); }
    });
    return;
  }
  if (url.pathname === "/api/desk") {
    try { tagSoon(); return send(200, JSON.stringify(desk())); } catch (e) { return send(200, JSON.stringify({ error: e.message })); }
  }
  // the fund builder: a plan follows the form, a fund is made with a button. It places no orders
  if (url.pathname === "/api/fund" && req.method === "POST") {
    let body = "";
    req.on("data", (c) => (body = (body + c).slice(0, 4000)));
    req.on("end", async () => {
      try {
        const b = JSON.parse(body || "{}");
        if (b.action === "plan") return send(200, JSON.stringify(plan(readWish(b))));
        if (b.action === "make") await makeFund(readWish(b));
        else if (b.action === "drop") dropFund(String(b.id ?? ""));
        else throw new Error("Unknown request.");
        send(200, JSON.stringify({ funds: savedFunds() }));
      } catch (e) { send(200, JSON.stringify({ error: e.message })); }
    });
    return;
  }
  if (url.pathname === "/api/fund") {
    try { return send(200, JSON.stringify({ funds: savedFunds() })); } catch (e) { return send(200, JSON.stringify({ error: e.message })); }
  }
  if (url.pathname === "/api/news") {
    tagSoon();
    try { return send(200, JSON.stringify(liveNews())); } catch (e) { return send(200, JSON.stringify({ error: e.message })); }
  }
  if (url.pathname === "/api/market-map") {
    marketMap(nifty100()).then((m) => send(200, JSON.stringify(m)), (e) => send(200, JSON.stringify({ error: e.message })));
    return;
  }
  if (url.pathname === "/api/overview") {
    // the account is the one the website trades, so what was bought on a phone shows here
    (hasCloudAccount() ? cloudView().catch(() => null) : Promise.resolve(null))
      .then((mine) => send(200, JSON.stringify({ ...overview(), signs: signs(), note: desk(false).note, mine })), (e) => send(200, JSON.stringify({ error: e.message })));
    return;
  }
  if (url.pathname === "/api/paper" && req.method === "POST") {
    let body = "";
    req.on("data", (c) => (body = (body + c).slice(0, 2000)));
    req.on("end", async () => {
      try {
        const b = JSON.parse(body || "{}");
        // orders go to the website's account when there is one; starting and removing tests stays on this computer
        const answer = hasCloudAccount() && ["order", "cancel", "reset", "exits"].includes(b.action) ? { note: await cloudAction(b) } : paperAction(b);
        if (b.action === "order" && b.side === "buy" && weakToday().includes(String(b.symbol ?? "").toUpperCase())) answer.note = `${answer.note ?? ""} Note: this morning's model expects ${String(b.symbol).toUpperCase()} to fall today.`.trim();
        if (b.action === "order" && b.side === "buy") {
          const s = String(b.symbol ?? "").toUpperCase(), c = read("state/crash.json");
          const why = [c?.third?.includes(s) ? "in the riskiest third for a 15% fall within five days" : "", c?.avoid?.includes(s) ? "tagged avoid for now" : ""].filter(Boolean);
          if (why.length) answer.note = `${answer.note ?? ""} Warning: ${s} is ${why.join(" and ")}.`.trim();
          const w = swings(), month = w?.month[s];
          if (month) answer.note = `${answer.note ?? ""} ${s} usually swings about ${month}% in a month${Number(b.stop) > 0 ? `: a stop-loss ${Number(b.stop)}% down is reached by ordinary movement in about ${Math.round(stopHit(Number(b.stop), month, w.hits))} months of 100` : ""}. A stop with room would be about ${roomy(month)}% down.`.trim();
        }
        send(200, JSON.stringify(answer));
        sendSoon();
      } catch (e) { send(200, JSON.stringify({ error: e.message })); }
    });
    return;
  }
  if (url.pathname === "/api/paper") {
    Promise.resolve().then(async () => ({ manual: hasCloudAccount() ? await cloudView((s) => readBars(s, DATA)) : manualView(), shared: hasCloudAccount(), profiles: profiles(), symbols: [...new Set([...symbolList(), ...(hasCloudAccount() ? await cloudSymbols() : [])])].sort() }))
      .then((r) => send(200, JSON.stringify(r)), (e) => send(200, JSON.stringify({ error: e.message })));
    return;
  }
  if (url.pathname === "/api/events") {
    try { return send(200, JSON.stringify(events())); } catch (e) { return send(200, JSON.stringify({ error: e.message })); }
  }
  if (url.pathname === "/api/live") {
    liveNow().then((r) => send(200, JSON.stringify(r)), (e) => send(200, JSON.stringify({ error: e.message })));
    return;
  }
  if (url.pathname === "/api/commodities") return send(200, JSON.stringify(read("state/commodities.json") ?? {}));
  if (url.pathname === "/api/pumps") return send(200, JSON.stringify(read("state/pumps.json") ?? {}));
  if (url.pathname === "/api/leaders") {
    try { return send(200, JSON.stringify(leaders())); } catch (e) { return send(200, JSON.stringify({ error: e.message })); }
  }
  if (url.pathname === "/api/system" && req.method === "POST") {
    let body = "";
    req.on("data", (c) => (body = (body + c).slice(0, 500)));
    req.on("end", async () => {
      try { send(200, JSON.stringify(await systemAction(JSON.parse(body || "{}")))); } catch (e) { send(200, JSON.stringify({ error: e.message })); }
    });
    return;
  }
  if (url.pathname === "/api/system") {
    systemView().then((r) => send(200, JSON.stringify(r)), (e) => send(200, JSON.stringify({ error: e.message, tasks: [], steps: [] })));
    return;
  }
  if (url.pathname === "/api/summary") return send(200, JSON.stringify(summary()));
  if (url.pathname === "/api/job" && req.method === "POST") {
    let body = "";
    req.on("data", (c) => (body = (body + c).slice(0, 2000)));
    req.on("end", () => { try { send(200, JSON.stringify(startJob(JSON.parse(body || "{}").name))); } catch { send(400, JSON.stringify({ error: "Bad request" })); } });
    return;
  }
  if (url.pathname === "/api/job") {
    // with no id: whatever is running now, so a reloaded page can pick its bar up again
    const id = url.searchParams.get("id");
    if (!id) return send(200, JSON.stringify(running ? told(jobs.get(running)) : {}));
    const j = jobs.get(id);
    return j ? send(200, JSON.stringify(told(j))) : send(404, JSON.stringify({ error: "No such task" }));
  }
  if (url.pathname === "/web") { res.writeHead(302, { Location: "/web/" }); return res.end(); }
  if (url.pathname.startsWith("/web/")) {
    const f = path.join(root, "site", path.basename(url.pathname.slice(5)) || "index.html");
    return fs.existsSync(f) ? send(200, fs.readFileSync(f), TYPES[path.extname(f)] ?? "application/octet-stream") : send(404, "Not found", "text/plain");
  }
  if (url.pathname.startsWith("/reports/")) {
    const f = path.join(root, "reports", path.basename(url.pathname));
    return fs.existsSync(f) ? send(200, fs.readFileSync(f), "text/html; charset=utf-8") : send(404, "Not found", "text/plain");
  }
  const rel = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
  const file = path.join(here, "public", path.normalize(rel).replace(/^(\.\.[/\\])+/, ""));
  if (!file.startsWith(path.join(here, "public")) || !fs.existsSync(file)) return send(404, "Not found", "text/plain");
  send(200, fs.readFileSync(file), TYPES[path.extname(file)] ?? "application/octet-stream");
}

// the account is asked for at most twice a minute; the prices beside it are fresher than that
/** The shares on the live panel, from the list the pages themselves load. */
function nifty100() {
  return JSON.parse(/window\.NIFTY100 = (\[.*\]);/.exec(fs.readFileSync(path.join(root, "site", "nifty100.js"), "utf8"))[1]).map((r) => r[0]);
}

/** Shares this morning's record expects to fall. Empty once the record is from an earlier day. */
function weakToday() {
  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  try {
    const rows = fs.readFileSync("state/morning_record.csv", "utf8").split(/\r?\n/).map((l) => l.split(","));
    return [...new Set(rows.filter((r) => r[0] === today).map((r) => r[3]))];
  } catch { return []; }
}

let account = null, accountAt = 0, bot = null;
async function liveNow() {
  if (Date.now() - accountAt > 30_000) {
    accountAt = Date.now();
    account = hasCloudAccount() ? await cloudView().catch(() => account) : manualView();
    if (canSync()) { // the automatic trader lives in the online database; this only shows it
      phoneDb ??= createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
      const { data, error } = await phoneDb.rpc("bot_report");
      if (!error) bot = data;
    }
  }
  const groups = [
    ...(account ? [{ name: "your account", note: "A waiting order here fills at the live price while the market is open.", holdings: account.holdings.map((h) => ({ symbol: h.symbol, qty: h.qty, paid: h.paid })), waiting: account.open.map((o) => ({ symbol: o.symbol, qty: o.qty, side: o.side })) }] : []),
    ...overview().sessions.map((s) => ({ name: `practice test "${s.name}"`, note: "The bot's own test, pretend money. Orders decided before today are shown as filled at this morning's opening price; the 7 pm run books them, with costs and any shortage of cash.", holdings: s.positions.map((x) => ({ symbol: x.symbol, qty: x.qty, paid: x.bought })), waiting: s.pending.map((o) => ({ symbol: o.symbol, qty: o.qty, side: o.side, decidedOn: o.decidedOn })) })),
  ];
  const daytrade = read(process.env.ALGOVEDA_DAYTRADE ?? "state/daytrade.json");
  // the day-trading test's shares first: only so many prices are asked for
  const quotes = await liveQuotes([...(daytrade?.orders ?? []), ...groups.flatMap((g) => [...g.holdings, ...g.waiting])].map((x) => x.symbol));
  const crash = read("state/crash.json");
  const fresh = crash && Date.now() - Date.parse(crash.asOf) < 6 * 86400_000;
  return { ...(await marketNow()), groups, quotes, daytrade, bot, weak: weakToday(), crash: fresh ? { third: crash.third, tenth: crash.tenth, next: crash.next ?? [], avoid: crash.avoid ?? [] } : null };
}

http.createServer((req, res) => {
  try { handle(req, res); }
  catch (e) {
    console.error(e);
    if (!res.headersSent) res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ error: e.message }));
  }
}).listen(PORT, "127.0.0.1", () => {
  // the website gets a fresh encrypted copy every 5 minutes, if .env is set up for it
  if (canSync()) {
    setTimeout(sendSnapshot, 60_000);
    setInterval(sendSnapshot, 5 * 60_000);
    setInterval(phoneTick, 15_000);
  }
  // headlines are gathered every minute while the dashboard runs, whichever page is open
  setInterval(() => { try { liveNews(); } catch (e) { console.error(`news: ${e.message}`); } }, 60_000);
  console.log(`Algoveda is running at http://localhost:${PORT}  (close this window to stop it)`);
  console.log(`Price data folder: ${DATA}`);
}).on("error", (e) => {
  console.error(e.code === "EADDRINUSE" ? `Port ${PORT} is already in use. Algoveda may already be open at http://localhost:${PORT}` : e.message);
  process.exit(1);
});
