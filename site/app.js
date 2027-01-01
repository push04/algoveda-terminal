"use strict";
// The website. Research data arrives encrypted from your computer or the cloud; the practice account
// lives in the database, which fetches prices and fills orders itself. Nothing here places real orders.
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
// which market is shown. US shares are written "US:AAPL" throughout, so the two never mix
let mkt = new URLSearchParams(location.search).get("m") || localStorage.getItem("market") || "in";
if (mkt !== "us") mkt = "in";
const isUS = () => mkt === "us";
const tick = (s) => String(s ?? "").replace(/^US:/, "");
const ours = (s) => String(s).startsWith("US:") === isUS();
const FEE = () => (isUS() ? 0.0005 : 0.0012);
const num = (n, d = 2) => (n == null || !isFinite(n) ? "n/a" : Number(n).toLocaleString("en-IN", { minimumFractionDigits: d, maximumFractionDigits: d }));
const pct = (n, d = 2) => (n == null || !isFinite(n) ? "n/a" : (n > 0 ? "+" : "") + Number(n).toFixed(d) + "%");
const rs = (v) => (v == null || !isFinite(v) ? "n/a" : (v < 0 ? "-" : "") + (isUS() ? "$" : "Rs ") + Math.abs(Math.round(v)).toLocaleString(isUS() ? "en-US" : "en-IN"));
const cls = (n) => (n > 0 ? "pos" : n < 0 ? "neg" : "mute");
const ago = (at) => { const m = Math.max(0, Math.round((Date.now() - Date.parse(at)) / 60000)); return m < 1 ? "just now" : m < 60 ? m + " min ago" : m < 1440 ? Math.round(m / 60) + " h ago" : Math.round(m / 1440) + " d ago"; };
const safe = (url) => /^https?:\/\//i.test(url ?? "");
const link = (url, text) => (safe(url) ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(text)}</a>` : esc(text));
const table = (heads, rows, empty = "Nothing here yet.") => (rows.length ? `<div class="tscroll"><table><tr>${heads.map((h) => `<th>${h}</th>`).join("")}</tr>${rows.join("")}</table></div>` : `<p class="mute">${esc(empty)}</p>`);
const stat = (label, value, note = "") => `<div class="card stat"><div class="label">${esc(label)}</div><div class="num">${value}</div><div class="note">${note}</div></div>`;
const flagsOf = (s) => data.intel?.risk[s] ?? [];
const badge = (s) => { const f = flagsOf(s); return f.length ? ` <span class="risk ${f[0][0]}" title="${esc(f.map((x) => x[1]).join(". "))}">&#9888;</span>` : ""; };
const symLink = (s) => `<a href="#stock/${encodeURIComponent(s)}">${esc(tick(s))}</a>${badge(s)}`;
const riskList = (s) => flagsOf(s).map(([level, text]) => `<li class="${level}">&#9888; ${esc(text)}</li>`).join("");

// kept only in this page's memory: closing or reloading the page signs you out
let data = null, sets = {}, sentAt = null, newsAt = null, version = "", login = null, token = "", dataKey = "", busy = false, toast = "";
let acct = { account: null, orders: [], quotes: {}, history: [], watch: [], calls: [] };
const charts = {};
const WRONG = "Wrong username or password.";

/* ---------- the sign-in screen ---------- */
const gated = () => document.body.classList.contains("gate");
/** What the sign-in is doing, or why it stopped. */
function progress(text, bad = false) {
  if (!gated()) return;
  const box = $("#message"), working = !bad && text !== "";
  box.textContent = text;
  box.className = `status${bad ? " bad" : working ? " busy" : ""}`;
  for (const id of ["#username", "#password", "#go", "#reveal"]) $(id).disabled = working;
}
/** A request that gives up: one that hangs would leave the screen on "signing in" for good. */
async function ask(url, options, seconds) {
  try {
    return await fetch(url, { ...options, signal: AbortSignal.timeout(seconds * 1000) });
  } catch (e) {
    throw new Error(e.name === "TimeoutError" ? "The server took too long to answer. Try again." : "Could not reach the server. Check the internet connection.");
  }
}
function dayClock() {
  if (!gated()) return;
  const t = new Date(Date.now() + 19800000), mins = t.getUTCHours() * 60 + t.getUTCMinutes();
  $("#clock").textContent = t.toISOString().slice(11, 16);
  $("#clockday").textContent = `${["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][t.getUTCDay()]} in Mumbai`;
  // 390 minutes from 9:00 to 15:30, one unit each
  const x = Math.min(390, Math.max(0, mins - 540));
  $("#nowmark").setAttribute("x1", x);
  $("#nowmark").setAttribute("x2", x);
}
dayClock();
setInterval(dayClock, 20000);

/* ---------- database ---------- */
const bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
async function unlock(row, secret = dataKey) {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), "PBKDF2", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey({ name: "PBKDF2", salt: bytes(row.salt), iterations: 600000, hash: "SHA-256" }, base, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
  const zipped = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes(row.iv) }, key, bytes(row.data));
  return new Response(new Blob([zipped]).stream().pipeThrough(new DecompressionStream("gzip"))).json();
}

async function signIn() {
  const { url, key } = window.ALGOVEDA;
  progress("Checking your login");
  const res = await ask(`${url}/auth/v1/token?grant_type=password`, { method: "POST", headers: { apikey: key, "Content-Type": "application/json" }, body: JSON.stringify({ email: `${login.user}@algoveda.example.com`, password: login.password }) }, 20);
  if (res.status === 429) throw new Error("Too many tries. Wait a minute.");
  if (res.status === 400 || res.status === 401) throw new Error(WRONG);
  if (!res.ok) throw new Error(`Sign in answered ${res.status}.`);
  const answer = await res.json();
  token = answer.access_token;
  // an added account carries the data's key, sealed with its own login (src/sync/add_login.ts)
  const own = `${login.user}\n${login.password}`, sealed = answer.user?.app_metadata?.key;
  progress("Unlocking your data. This takes a few seconds");
  try { dataKey = sealed ? await unlock(sealed, own) : own; } catch { throw new Error(WRONG); }
}

/** One request to the database, signing in again when the hour is up. */
async function api(path, body) {
  const { url, key } = window.ALGOVEDA;
  if (!token) await signIn();
  const send = () => ask(`${url}/rest/v1/${path}`, { method: body ? "POST" : "GET", cache: "no-store", headers: { apikey: key, Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined }, 60);
  let res = await send();
  if (res.status === 401) { await signIn(); res = await send(); }
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).message || `The database answered ${res.status}.`);
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}
const rpc = (fn, args = {}) => api(`rpc/${fn}`, args);

/** The last trading day the computer's own figures can be from. */
const row_day = (r) => new Date(Date.parse(r.updated_at) - 24 * 3600000).toISOString().slice(0, 10);
async function loadSnapshot() {
  const head = await api("site_snapshot?select=id,updated_at&order=id");
  // the database's own news moves every 15 minutes
  const stamp = head.map((r) => r.updated_at).join(" ") + " " + Math.floor(Date.now() / 900000);
  if (data && stamp === version) return false;
  progress("Fetching the research");
  const rows = await api("site_snapshot?select=*&id=in.(1,2,4)&order=id");
  const row = rows.find((r) => r.id === 1), cloud = rows.find((r) => r.id === 2);
  if (!row) throw new Error("Nothing has been sent yet. Start the dashboard on your computer once.");
  let next;
  try { next = await unlock(row); } catch { throw new Error(WRONG); }
  newsAt = null;
  // news the cloud sent after your computer last did replaces the computer's
  if (cloud && Date.parse(cloud.updated_at) > Date.parse(row.updated_at)) {
    try {
      const fresh = await unlock(cloud);
      next.events = { themes: fresh.events.themes, brief: fresh.events.brief ?? next.events.brief };
      if (fresh.filings.length) next.filings = fresh.filings;
      if (fresh.impacts?.length) next.impacts = fresh.impacts;
      next.overview.mood = fresh.mood;
      newsAt = cloud.updated_at;
    } catch { /* sent with an older password: keep what the computer sent */ }
  }
  next.impacts ??= [];
  next.stocks ??= [];
  next.by = new Map(next.stocks.map((r) => [r[0], r]));
  sets = { in: next, us: null };
  const usRow = rows.find((r) => r.id === 4);
  if (usRow) {
    try {
      const u = await unlock(usRow);
      sets.us = {
        us: u, stocks: u.stocks, by: new Map(u.stocks.map((r) => [r[0], r])), impacts: u.impacts ?? [], leaders: u.leaders, events: { themes: [], brief: null }, filings: [], intel: null,
        overview: { market: u.market, mood: { tone: 0, count: u.news?.length ?? 0 }, sessions: [], scorecard: null },
      };
    } catch { /* sent with an older password */ }
  }
  // every listed share, from the exchange's own files, with what is known about each company
  const listed = await rpc("stocks_all").catch(() => []);
  next.listedOnly = new Set();
  for (const [sym, name, close, day, m1, m6, y1, high, mcap, pe, sector, deliv, turnover, on, industry] of listed) {
    const have = next.by.get(sym), extra = [mcap, pe, sector, deliv, turnover, on, industry];
    if (!have) { const made = [sym, name, close, day, m1, m6, y1, high, ...extra]; next.stocks.push(made); next.by.set(sym, made); next.listedOnly.add(sym); continue; }
    if (close != null && on > row_day(row)) { have[2] = close; have[3] = day; }
    [m1, m6, y1, high].forEach((v, i) => { have[4 + i] ??= v; });
    have.splice(8, extra.length, ...extra);
  }
  // what the database collected, used only while the computer is off: otherwise its own news stands as it is
  const off = Date.now() - Date.parse(row.updated_at) > 40 * 60000;
  const feed = off ? await rpc("live_feed").catch(() => null) : null;
  if (feed) {
    const listed = (i) => ({ ...i, up: i.up.filter((e) => next.by.has(e.symbol)), down: i.down.filter((e) => next.by.has(e.symbol)) });
    const all = new Map([...feed.impacts.map(listed).filter((i) => i.up.length || i.down.length), ...next.impacts].map((i) => [i.id, i]));
    next.impacts = [...all.values()].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 60);
    if (Date.parse(feed.at) > Date.parse(row.updated_at) && feed.filings.length) {
      const plainName = (n) => n.replace(/\s+(Limited|Ltd\.?)$/i, "").toUpperCase();
      const bySymbol = new Map(next.stocks.map((r) => [plainName(r[1]), r[0]]));
      next.filings = feed.filings.map((f) => ({ at: f.at, symbol: bySymbol.get(plainName(f.company)) ?? f.company, kind: "Filing", text: f.text, link: f.link })).slice(0, 60);
    }
    newsAt = feed.at;
  }
  data = sets[mkt] ?? next;
  if (!sets[mkt]) mkt = "in";
  sentAt = row.updated_at;
  version = stamp;
  return true;
}

async function loadAccount(refreshPrices) {
  if (refreshPrices) await rpc("paper_refresh").catch(() => {});
  const [account, orders, quotes, history, watch, calls] = await Promise.all([
    api(`paper_account?select=*&id=eq.${isUS() ? 2 : 1}`), api("paper_orders?select=*&order=id.desc&limit=1000"), api("paper_quotes?select=*"),
    api(`paper_history?select=*&order=day&market=eq.${mkt}`), api("paper_watch?select=symbol"), api("paper_calls?select=*&order=at.desc&limit=600"),
  ]);
  acct = { account: account[0], orders: orders.filter((o) => ours(o.symbol)), quotes: Object.fromEntries(quotes.map((q) => [q.symbol, q])), history, watch: watch.map((w) => w.symbol).filter(ours), calls: calls.filter((c) => ours(c.symbol)) };
}

/* ---------- the library and lookups ---------- */
let library = null, libraryWait = null;
function needLibrary() {
  if (library || libraryWait) return;
  libraryWait = api("site_snapshot?select=*&id=eq.3").then(async (rows) => { library = rows[0] ? await unlock(rows[0]) : { datasets: [], companies: {}, funds: { rows: [], holdings: {} }, cricket: [] }; render(true); })
    .catch((e) => { toast = `The data library did not load: ${e.message}`; render(); })
    .finally(() => { libraryWait = null; });
}
const waiting = '<p class="mute">Loading the library…</p>';

let fundText = "", fundHits = null, fundSeq = 0;
const fundCharts = {}, pastNews = {};
let pastText = "", pastRows = null, pastSeq = 0;
/** The archive holds every headline; the database does the searching. */
const archive = (word, n = 60) => api(`news_archive?select=at,publisher,title,url&title=ilike.${encodeURIComponent("*" + word.replace(/[*%_(),"\\]/g, " ").trim() + "*")}&order=at.desc&limit=${n}`);
const archiveList = (rows) => (rows.length ? `<ul class="story">${rows.map((r) => `<li><span class="mute when">${esc(r.at.slice(0, 10))}</span><span>${link(r.url, r.title)} <span class="mute small">${esc(r.publisher)}</span></span></li>`).join("")}</ul>` : '<p class="mute">No headline found.</p>');
const shortName = (s) => {
  const name = row(s)?.[1] || tick(s);
  return isUS() ? name.replace(/[,.]?\s+(Inc|Corporation|Corp|Company|Co|plc|Ltd|Holdings|Group)\b.*$/i, "").replace(/\s*\(.*$/, "") : name.split(" ").slice(0, 2).join(" ");
};

function loadFund(code) {
  if (fundCharts[code]) return;
  fundCharts[code] = "wait";
  rpc("fund_nav", { code: Number(code) }).then((rows) => { fundCharts[code] = rows.map((r) => [r.date, r.nav]); render(true); }, (e) => { delete fundCharts[code]; toast = e.message; render(); });
}

/** A table from a list of columns and rows of text, with numbers set to the right. */
const plain = (heads, rows) => table(heads.map(esc), rows.map((r) => `<tr>${r.map((v) => `<td class="${v.length > 24 ? "why" : ""}">${/^https?:/.test(v) ? link(v, "open") : esc(v)}</td>`).join("")}</tr>`));
function records(s) {
  if (!library) return waiting;
  const c = library.companies[s];
  if (!c) return '<p class="mute">No filings found for this company.</p>';
  const part = (title, heads, rows) => (rows?.length ? `<h3 class="sub-h">${title}</h3>${plain(heads, rows)}` : "");
  return [part("Insider trades", ["Reported", "Who", "As", "Trade", "Shares", "Value (Rs)", "Holds after %"], c.insider),
    part("Takeover rule filings", ["Reported", "Acquirer", "Type", "Bought %", "Sold %", "Holds after %"], c.takeover),
    part("Promoter pledges and releases", ["Date", "Promoter", "Event", "Kind", "Share %", "Tied up after %", "Lender"], c.pledge),
    c.related ? part(`Related party dealings, period to ${esc(c.related.period)} (Rs ${num(c.related.crore, 1)} crore in all)`, ["With", "Kind", "Rs crore"], c.related.top.map((r) => r.map(String))) : "",
    part("Sustainability report", ["Item", "As filed"], c.esg),
    c.news?.length ? `<h3 class="sub-h">Company announcements</h3>${c.news.map((r) => `<p class="src">${r.map((v) => (/^https?:/.test(v) ? link(v, "open") : esc(v))).filter(Boolean).join(" · ")}</p>`).join("")}` : ""].join("") || '<p class="mute">No filings found for this company.</p>';
}
function heldBy(s) {
  if (!library) return "";
  const funds = Object.entries(library.funds.holdings).flatMap(([name, list]) => list.filter((h) => h[0] === s).map((h) => [name, h[2]])).sort((a, b) => b[1] - a[1]);
  return funds.length ? `<h3 class="sub-h">Funds that hold it most (of those tracked, month to ${esc(library.funds.month)})</h3>${plain(["Fund", "% of the fund"], funds.slice(0, 12).map((r) => [r[0], String(r[1])]))}` : "";
}

/* ---------- working things out ---------- */
const row = (s) => data.by.get(s);
const priceOf = (s) => Number(acct.quotes[s]?.price ?? row(s)?.[2] ?? NaN);
const nameOf = (s) => row(s)?.[1] || acct.quotes[s]?.name || "";
const dayMove = (s) => { const q = acct.quotes[s]; return q?.prev > 0 ? (q.price / q.prev - 1) * 100 : row(s)?.[3]; };

/** What a holding made in the latest session. Shares bought during it count from their price paid, not from the close before. */
function todayOn(h) {
  const at = acct.quotes[h.symbol]?.market_at;
  const dayOf = (t) => new Date(t).toLocaleDateString("en-CA", { timeZone: h.symbol.startsWith("US:") ? "America/New_York" : "Asia/Kolkata" });
  const fresh = at ? acct.orders.filter((o) => o.status === "filled" && o.side === "buy" && o.symbol === h.symbol && dayOf(o.filled_at) >= dayOf(at)) : [];
  const bought = fresh.reduce((n, o) => n + Number(o.qty), 0), qty = Math.min(h.qty, bought);
  const paid = bought ? (fresh.reduce((n, o) => n + o.qty * o.price + Number(o.charges), 0) / bought) * qty : 0;
  const older = isFinite(h.day) ? (h.qty - qty) * (h.price - h.price / (1 + h.day / 100)) : 0;
  return older + qty * h.price - paid;
}

/** Holdings and closed sales, from the filled orders, at average cost including charges. */
function book() {
  const held = new Map(), sales = [];
  for (const o of acct.orders.filter((o) => o.status === "filled").sort((a, b) => a.filled_at.localeCompare(b.filled_at) || a.id - b.id)) {
    const h = held.get(o.symbol) ?? { qty: 0, cost: 0 };
    const value = o.qty * o.price, fee = Number(o.charges);
    if (o.side === "buy") { h.qty += o.qty; h.cost += value + fee; }
    else {
      const paid = (h.cost / h.qty) * o.qty;
      sales.push({ symbol: o.symbol, at: o.filled_at, gain: value - fee - paid, pct: ((value - fee) / paid - 1) * 100 });
      h.cost -= paid; h.qty -= o.qty;
    }
    if (h.qty > 0) held.set(o.symbol, h); else held.delete(o.symbol);
  }
  const holdings = [...held].map(([symbol, h]) => {
    const price = priceOf(symbol) || h.cost / h.qty, value = price * h.qty;
    return { symbol, qty: h.qty, paid: h.cost / h.qty, price, value, gain: value - h.cost, gainPct: (value / h.cost - 1) * 100, day: dayMove(symbol) };
  }).sort((a, b) => b.value - a.value);
  const invested = holdings.reduce((s, h) => s + h.value, 0);
  const cash = Number(acct.account?.cash ?? 0), start = Number(acct.account?.start ?? 0);
  const today = holdings.reduce((s, h) => s + todayOn(h), 0);
  return { holdings, sales, invested, cash, start, worth: cash + invested, today, realised: sales.reduce((s, x) => s + x.gain, 0), wins: sales.filter((x) => x.gain > 0).length };
}

/* sell by itself at so many per cent: what is typed is kept while the page refreshes */
const exits = { symbol: "all", target: "2", stop: "" };
const exitable = () => [...new Set([...book().holdings.map((h) => h.symbol), ...acct.orders.filter((o) => o.status === "open" && o.side === "buy").map((o) => o.symbol)])];
const exitsForm = () => `<form id="exits" class="card form">
  <label>Share<select data-x="symbol">${option("all", `All held and waiting to buy (${exitable().length})`, exits.symbol)}${exitable().map((s) => option(esc(s), esc(tick(s)), exits.symbol)).join("")}</select></label>
  <label>Sell when up %<input data-x="target" type="number" step="0.1" min="0.1" max="499" inputmode="decimal" value="${esc(exits.target)}"></label>
  <label>Stop-loss when down %<input data-x="stop" type="number" step="0.1" min="0.1" max="89" inputmode="decimal" placeholder="none" value="${esc(exits.stop)}"></label>
  <button class="buy">Set</button><button name="remove">Remove</button>
  <p class="hint">Counted from your average buying price, charges included. Checked about once a minute in market hours, so a very short spike can be missed. A price already past the mark sells at once.</p></form>`;

/** The holdings a new percentage would sell straight away, named before anything is set. */
function atOnce(list, target, stop) {
  const now = book().holdings.filter((h) => list.includes(h.symbol)).map((h) => ({ symbol: h.symbol, up: (h.price / h.paid - 1) * 100 })).filter((h) => (target && h.up >= target) || (stop && h.up <= -stop));
  return now.length ? `\n\nALREADY PAST THE MARK, so ${now.length === 1 ? "this sells" : `these ${now.length} sell`} at once (or when the market next opens):\n${now.map((h) => `${tick(h.symbol)} ${pct(h.up)}`).join(", ")}` : "";
}

/** Profit taken and still open on each share, beside how far the share moved that day. */
function profitByStock() {
  const seen = new Map();
  for (const o of acct.orders.filter((o) => o.status === "filled").sort((a, b) => a.filled_at.localeCompare(b.filled_at) || a.id - b.id)) {
    const x = seen.get(o.symbol) ?? { symbol: o.symbol, bought: 0, paid: 0, sold: 0, got: 0, held: 0, cost: 0, booked: 0, sale: null };
    const value = o.qty * o.price, fee = Number(o.charges);
    if (o.side === "buy") { x.bought += o.qty; x.paid += value + fee; x.held += o.qty; x.cost += value + fee; }
    else if (x.held > 0) { const was = (x.cost / x.held) * o.qty; x.sold += o.qty; x.got += value; x.booked += value - fee - was; x.cost -= was; x.held -= o.qty; x.sale = o; }
    seen.set(o.symbol, x);
  }
  const india = (t) => new Date(t).toLocaleDateString("en-CA", { timeZone: isUS() ? "America/New_York" : "Asia/Kolkata" });
  const rows = [...seen.values()].map((x) => {
    const q = acct.quotes[x.symbol], open = x.held ? x.held * (priceOf(x.symbol) || x.cost / x.held) - x.cost : 0;
    // the live quote only speaks for its own day
    const day = q?.prev > 0 && q.market_at && (!x.sale || india(x.sale.filled_at) === india(q.market_at)) ? { high: (q.high / q.prev - 1) * 100, close: (q.price / q.prev - 1) * 100, sold: x.sale ? (x.sale.price / q.prev - 1) * 100 : null } : null;
    return { ...x, open, total: x.booked + open, day };
  }).sort((a, b) => b.total - a.total);
  const money = (v) => `<span class="${cls(v)}">${rs(v)}</span>`, move = (v) => (v == null || !isFinite(v) ? "-" : `<span class="${cls(v)}">${pct(v)}</span>`);
  return table(["Stock", "Bought", "Sold", "Held", "Taken", "Open", "Total", "Day high", "Day", "Sold at"], rows.map((r) => `<tr><td class="sym">${symLink(r.symbol)}</td><td>${r.bought} at ${num(r.paid / r.bought)}</td><td>${r.sold ? `${r.sold} at ${num(r.got / r.sold)}` : "-"}</td><td>${r.held || "-"}</td><td>${r.sold ? money(r.booked) : "-"}</td><td>${r.held ? money(r.open) : "-"}</td><td>${money(r.total)}<br><small>${move((r.total / r.paid) * 100)}</small></td><td>${move(r.day?.high)}</td><td>${move(r.day?.close)}</td><td>${move(r.day?.sold)}</td></tr>`), "Nothing has been bought yet.");
}

/** How often earlier news calls were right, once a later day's close is known. */
function record() {
  const done = acct.calls.filter((c) => c.later != null && Number(c.price) > 0 && Number(c.later) !== Number(c.price));
  const right = done.filter((c) => Math.sign(c.later - c.price) === c.dir).length;
  return { done: done.length, right };
}
const recordLine = () => { const r = record(); return r.done ? `Earlier calls checked against the next close: <b>${r.right} of ${r.done} right (${Math.round((r.right / r.done) * 100)}%)</b>. A coin gets 50%.` : "No call is old enough to check yet. The result will show here after a trading day."; };

/** A line chart with a value under the pointer. points: [[label, value]]. */
function chart(id, points, fmt = (v) => num(v), change = true) {
  if (!points || points.length < 2) return '<p class="mute">The chart appears once there are two days of figures.</p>';
  charts[id] = { points, fmt };
  const v = points.map((p) => Number(p[1])), lo = Math.min(...v), hi = Math.max(...v), span = hi - lo || 1;
  const x = (i) => (i / (v.length - 1)) * 600, y = (n) => 150 - ((n - lo) / span) * 140;
  const line = v.map((n, i) => `${x(i).toFixed(1)},${y(n).toFixed(1)}`).join(" ");
  const first = points[0], last = points[points.length - 1];
  return `<div class="chart" data-chart="${esc(id)}"><div class="ctip-line">${esc(last[0])}: <b>${fmt(Number(last[1]))}</b> ${change ? `<span class="${cls(v[v.length - 1] - v[0])}">${pct((v[v.length - 1] / v[0] - 1) * 100)}</span> since ${esc(first[0])}` : `· from ${esc(first[0])}`}</div>
    <div class="plot"><svg viewBox="0 0 600 160" preserveAspectRatio="none"><polygon points="0,160 ${line} 600,160" class="area"/><polyline points="${line}" class="line"/></svg><i class="cross" hidden></i></div>
    <div class="ends"><span>low ${fmt(lo)}</span><span>high ${fmt(hi)}</span></div></div>`;
}
document.addEventListener("pointermove", (e) => {
  const box = e.target.closest?.(".chart");
  if (!box) return;
  const c = charts[box.dataset.chart], plot = box.querySelector(".plot").getBoundingClientRect();
  const i = Math.max(0, Math.min(c.points.length - 1, Math.round(((e.clientX - plot.left) / plot.width) * (c.points.length - 1))));
  const [label, value] = c.points[i];
  box.querySelector(".ctip-line").innerHTML = `${esc(label)}: <b>${c.fmt(Number(value))}</b>`;
  const cross = box.querySelector(".cross");
  cross.hidden = false; cross.style.left = `${(i / (c.points.length - 1)) * 100}%`;
});

/* ---------- pieces ---------- */
const buttons = (s) => `<span class="acts"><button type="button" class="buy" data-buy="${esc(s)}">Buy</button>${book().holdings.some((h) => h.symbol === s) ? `<button type="button" class="sell" data-sell="${esc(s)}">Sell</button>` : ""}<button type="button" data-star="${esc(s)}" title="Watchlist">${acct.watch.includes(s) ? "Watching" : "Watch"}</button></span>`;
const chips = (i) => `<div class="chips">${i.up.map((e) => `<span class="chip up">&#9650; ${esc(tick(e.symbol))}</span>`).join("")}${i.down.map((e) => `<span class="chip down">&#9660; ${esc(tick(e.symbol))}</span>`).join("")}</div>`;
const newsCard = (i) => `<a class="card news" href="#news/${esc(i.id)}"><div class="mute small">${ago(i.at)} · ${esc(i.strength)} · ${esc(i.horizon)}</div><b>${esc(i.title)}</b>${chips(i)}</a>`;
const headline = (s) => `<li><span class="mute when">${ago(s.at)}</span><a href="#news/u:${encodeURIComponent(s.link)}">${esc(s.title)}</a></li>`;
const holdingsTable = (b) => table(["Stock", "Shares", "Avg cost", "Price", "Today", "Value", "Gain", ""], b.holdings.map((h) => `<tr><td class="sym">${symLink(h.symbol)}</td><td>${h.qty}</td><td>${num(h.paid)}</td><td>${num(h.price)}</td><td class="${cls(h.day)}">${pct(h.day)}</td><td>${rs(h.value)}</td><td class="${cls(h.gain)}">${rs(h.gain)}<br><small>${pct(h.gainPct)}</small></td><td><button type="button" class="sell" data-sell="${esc(h.symbol)}">Sell</button></td></tr>`), "You hold nothing. Pick a stock under Stocks or News and press Buy.");
const summary = (b) => `<div class="grid g4">${stat("Account value", rs(b.worth), `<span class="${cls(b.worth - b.start)}">${rs(b.worth - b.start)} (${pct((b.worth / b.start - 1) * 100)})</span> since ${rs(b.start)}`)}${stat("Today on holdings", `<span class="${cls(b.today)}">${rs(b.today)}</span>`, `${b.holdings.length} stock${b.holdings.length === 1 ? "" : "s"} held`)}${stat("Cash", rs(b.cash), `${rs(b.invested)} invested`)}${stat("Closed trades", b.sales.length ? `${Math.round((b.wins / b.sales.length) * 100)}% won` : "none", b.sales.length ? `${b.wins} of ${b.sales.length}, <span class="${cls(b.realised)}">${rs(b.realised)}</span>` : "nothing sold yet")}</div>`;

const BOTS = { stocks: ["Momentum stock picker", "Holds the steadiest strong risers, changes them monthly."], mix: ["Stocks, gold and cash mix", "Part momentum stocks, part gold, the rest cash."], lowloss: ["Low-loss mix", "Mostly cash and gold, to keep drops small."], guarded: ["Risers, gold and market brake", "20 steady risers and a gold fund. Leaves shares while the whole market is weak."], "guarded-turn": ["Risers, gold, brake and month-turn", "The same, but in a weak market it still holds shares for the last session of a month and the first four."], swing: ["Swing breakouts, gold and brake", "Buys calm shares that break above their old range and sells when they fall back. Part gold; no new shares while the whole market is weak."], highwin: ["Small-gain seller", "Sells at +5%. Wins often, but the losses are bigger."] };
BOTS.split = ["Four-day split picker", "The momentum picker in four equal parts, each trading on a different week, so one lucky or unlucky day matters less."];
BOTS.model = ["Weekly GPU model", "20 stocks the model expects to beat the typical stock over a month. A new list every weekend, scored after it was recorded."];
const VERDICT = { pass: ["Passed", "g"], fail: ["Failed", "r"], testing: ["Testing", "a"] };
/** News calls are judged by day, since calls made on one day tend to be right or wrong together. */
function newsScore() {
  const days = new Map();
  for (const c of acct.calls) {
    if (c.later == null || !(Number(c.price) > 0) || Number(c.later) === Number(c.price)) continue;
    const d = days.get(c.at.slice(0, 10)) ?? [0, 0];
    d[0] += Math.sign(c.later - c.price) === c.dir ? 1 : 0; d[1]++;
    days.set(c.at.slice(0, 10), d);
  }
  const rates = [...days.values()].map(([r, n]) => r / n), calls = [...days.values()].reduce((s, d) => s + d[1], 0);
  const mean = rates.reduce((a, b) => a + b, 0) / (rates.length || 1);
  const se = rates.length > 1 ? Math.sqrt(rates.reduce((a, r) => a + (r - mean) ** 2, 0) / (rates.length - 1) / rates.length) : 1;
  const enough = calls >= 300 && rates.length >= 30;
  return { calls, days: rates.length, mean: mean * 100, verdict: !enough ? "testing" : mean - 2 * se > 0.5 ? "pass" : "fail" };
}
function scoreboard(sessions) {
  const pill = (v) => `<span class="pill ${VERDICT[v][1]}">${VERDICT[v][0]}</span>`;
  const n = newsScore();
  return `<h2>Pass or fail</h2><p class="hint">Before real money, a strategy needs 6 months of practice trading, to be ahead of the Nifty after charges, and never more than 15% below its best.</p>
    <div class="card">${table(["Strategy", "Return", "Nifty", "Worst drop", "So far", "Verdict"], sessions.filter((s) => s.score).map((s) => `<tr><td>${esc(botName(s.name))}</td><td class="${cls(s.ret)}">${pct(s.ret)}</td><td>${pct(s.nifty)}</td><td>${num(s.worst, 1)}%</td><td class="why">${esc(s.score.why)}</td><td>${pill(s.score.verdict)}</td></tr>`).concat(
      `<tr><td>News calls</td><td>${n.calls ? Math.round(n.mean) + "% right" : "n/a"}</td><td>coin: 50%</td><td></td><td class="why">${n.calls} of 300 calls, ${n.days} of 30 days</td><td>${pill(n.verdict)}</td></tr>`))}</div>`;
}
const botName = (n) => BOTS[n]?.[0] ?? `Strategy test: ${n}`;

/* ---------- trading ---------- */
const ticket = { symbol: "", side: "buy", kind: "market", by: "shares", qty: "", trigger: "", stop: "", target: "" };
const ticketPrice = () => (ticket.kind === "market" ? priceOf(ticket.symbol) : Number(ticket.trigger) || priceOf(ticket.symbol));
const ticketQty = () => (ticket.by === "shares" ? Math.floor(Number(ticket.qty)) : Math.floor(Number(ticket.qty) / (ticketPrice() * (1 + FEE() + 0.0005))));
function quoteHtml() {
  const s = ticket.symbol, p = priceOf(s);
  if (!s) return '<p class="hint">Type a symbol or company name.</p>';
  if (!isFinite(p)) return `<p class="hint">${data.by.has(s) ? "Getting the price…" : "No stock with that symbol yet. Pick one from the list."}</p>`;
  const q = acct.quotes[s], h = book().holdings.find((x) => x.symbol === s), n = ticketQty(), value = n * ticketPrice(), loss = Number(ticket.stop), gain = Number(ticket.target);
  return `<div class="quote"><div><b>${esc(tick(s))}</b> <span class="mute">${esc(nameOf(s))}</span></div><div class="big">${num(p)} <span class="${cls(dayMove(s))}">${pct(dayMove(s))}</span></div>
    <div class="mute small">${q ? `${q.low ? `Day ${num(q.low)} to ${num(q.high)} · ` : ""}price from ${ago(q.market_at)}` : "last close"}${h ? ` · you hold ${h.qty}` : ""}</div>${flagsOf(s).length ? `<ul class="risks">${riskList(s)}</ul>` : ""}</div>
    ${n > 0 ? `<div class="est">${n} shares, about <b>${rs(value)}</b>, charges about ${rs(value * FEE())}${ticket.side === "buy" && loss > 0 ? `<br>Stop-loss near ${num(ticketPrice() * (1 - loss / 100))}: most likely loss <span class="neg">${rs(-value * loss / 100)}</span>` : ""}${ticket.side === "buy" && gain > 0 ? `<br>Target near ${num(ticketPrice() * (1 + gain / 100))}: gain <span class="pos">${rs(value * gain / 100)}</span>` : ""}</div>` : ""}`;
}
function setSymbol(s) {
  ticket.symbol = s.trim().toUpperCase();
  if (isUS() && ticket.symbol && !ticket.symbol.startsWith("US:")) ticket.symbol = "US:" + ticket.symbol;
  if (data.by.has(ticket.symbol)) rpc("paper_quote", { s: ticket.symbol }).then((q) => { acct.quotes[q.symbol] = q; if ($("#quote")) $("#quote").innerHTML = quoteHtml(); }, () => {});
}
const option = (value, text, chosen) => `<option value="${value}" ${value === chosen ? "selected" : ""}>${text}</option>`;
const seg = (name, pairs) => `<div class="seg">${pairs.map(([v, t]) => `<button type="button" class="${ticket[name] === v ? "on " + v : ""}" data-set="${name}" data-value="${v}">${t}</button>`).join("")}</div>`;
const ticketForm = () => `<form id="order" class="card form">
  ${seg("side", [["buy", "Buy"], ["sell", "Sell"]])}
  <input data-t="symbol" list="symbols" placeholder="Symbol, e.g. ${isUS() ? "AAPL" : "RELIANCE"}" value="${esc(tick(ticket.symbol))}" autocapitalize="characters" autocomplete="off" required>
  <datalist id="symbols">${data.stocks.map((r) => `<option value="${esc(tick(r[0]))}">${esc(r[1])}</option>`).join("")}</datalist>
  <div id="quote">${quoteHtml()}</div>
  <label>Order type<select data-t="kind">${option("market", "Now, at market price", ticket.kind)}${option("limit", "Limit: only at my price or better", ticket.kind)}${option("stop", "Stop: once the price reaches", ticket.kind)}</select></label>
  ${ticket.kind === "market" ? "" : `<label>Price<input data-t="trigger" type="number" step="0.05" min="0" inputmode="decimal" value="${esc(ticket.trigger)}" required></label>`}
  ${seg("by", [["shares", "Number of shares"], ["rupees", isUS() ? "Amount in dollars" : "Amount in rupees"]])}
  <input data-t="qty" type="number" min="1" step="1" inputmode="numeric" placeholder="${ticket.by === "shares" ? "How many shares" : isUS() ? "How many dollars" : "How many rupees"}" value="${esc(ticket.qty)}" required>
  ${ticket.side === "buy" ? `<div class="row two"><label>Stop-loss % (optional)<input data-t="stop" type="number" step="0.5" min="0.5" max="89" inputmode="decimal" value="${esc(ticket.stop)}" placeholder="e.g. 8"></label><label>Target % (optional)<input data-t="target" type="number" step="0.5" min="0.5" max="499" inputmode="decimal" value="${esc(ticket.target)}" placeholder="e.g. 15"></label></div>` : ""}
  <button class="primary ${ticket.side}">${ticket.side === "buy" ? "Buy" : "Sell"} (practice)</button></form>`;

async function act(fn, args, done) {
  try { toast = String((await rpc(fn, args)) || done || "").replace(/US:/g, ""); await loadAccount(false); }
  catch (e) { toast = e.message; }
  render(true);
}

/* ---------- one company in detail ---------- */
const bars = {}, facts = {}, mentions = {}, finn = {};
let span = "6M";
const SPANS = { "1M": 21, "6M": 126, "1Y": 252, "5Y": 1300 };
function loadDetail(s) {
  if (!data.by.has(s)) return;
  const q = encodeURIComponent(s);
  const fetch_ = (store, ask) => { if (s in store) return; store[s] = null; ask().then((x) => { store[s] = x; render(); }, () => { delete store[s]; }); };
  fetch_(bars, () => rpc("paper_bars", { s }));
  fetch_(facts, () => api(`stock_facts?symbol=eq.${q}&select=at,body`).then((r) => r[0] ?? false));
  fetch_(mentions, () => api(`stock_news?symbol=eq.${q}&select=at,kind,title,url,source&order=at.desc&limit=30`));
  if (isUS()) fetch_(finn, () => rpc("us_finnhub", { s: tick(s), named: (row(s)?.[1] ?? "").split(/[\s,.]+/)[0] }).catch(() => false));
}
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
/** Price chart with volume under it, and the measures worked out from the same daily figures. */
function priceBlock(s) {
  const all = bars[s];
  const tabs = `<div class="tabs">${Object.keys(SPANS).map((k) => `<button type="button" class="${span === k ? "on" : ""}" data-span="${k}">${k}</button>`).join("")}</div>`;
  if (!all) return `<h2>Price</h2><div class="card">${tabs}<p class="mute">Loading the chart…</p></div>`;
  if (all.length < 2) return `<h2>Price</h2><div class="card"><p class="mute">No price history for this share.</p></div>`;
  const part = all.slice(-SPANS[span]), step = Math.ceil(part.length / 120);
  const volumes = Array.from({ length: Math.ceil(part.length / step) }, (_, i) => mean(part.slice(i * step, (i + 1) * step).map((b) => b[2])));
  const top = Math.max(...volumes, 1), w = 600 / volumes.length;
  const close = all.map((b) => b[1]), last = close.at(-1);
  const since = (n) => (close.length > n ? (last / close.at(-1 - n) - 1) * 100 : null);
  const avg = (n) => (close.length >= n ? mean(close.slice(-n)) : null);
  const moves = close.slice(-15).map((v, i, a) => (i ? v - a[i - 1] : 0)).slice(1);
  const up = mean(moves.map((m) => Math.max(m, 0))), down = mean(moves.map((m) => Math.max(-m, 0))), rsi = up + down ? (up / (up + down)) * 100 : 50;
  const daily = close.slice(-253).map((v, i, a) => (i ? v / a[i - 1] - 1 : 0)).slice(1);
  const swing = Math.sqrt(mean(daily.map((d) => (d - mean(daily)) ** 2)) * 252) * 100;
  const year = close.slice(-252), lo = Math.min(...year), hi = Math.max(...year);
  const usual = mean(all.slice(-21, -1).map((b) => b[2])), today = all.at(-1)[2];
  const against = (n) => { const a = avg(n); return a == null ? stat(`${n} day average`, "n/a", "not enough history") : stat(`${n} day average`, num(a), `price is <span class="${cls(last - a)}">${pct((last / a - 1) * 100, 1)}</span> from it`); };
  return `<h2>Price</h2><div class="card">${tabs}${chart("s:" + s + span, part.map((b) => [b[0], b[1]]))}
      <div class="small mute">Shares traded</div><svg class="vol" viewBox="0 0 600 40" preserveAspectRatio="none">${volumes.map((v, i) => `<rect x="${(i * w).toFixed(1)}" width="${(w * 0.8).toFixed(1)}" y="${(40 - (v / top) * 40).toFixed(1)}" height="${((v / top) * 40).toFixed(1)}"/>`).join("")}</svg></div>
    <h2>How it has moved</h2><div class="card">${table(["1 week", "1 month", "3 months", "6 months", "1 year", "3 years", "5 years"], [`<tr>${[5, 21, 63, 126, 252, 756, 1250].map((n) => { const v = since(n); return `<td class="${cls(v)}">${pct(v, 1)}</td>`; }).join("")}</tr>`])}</div>
    <h2>Trend measures</h2><div class="grid g4">${against(50)}${against(200)}
      ${stat("Strength (RSI, 14 days)", num(rsi, 0), rsi > 70 ? "has risen fast lately" : rsi < 30 ? "has fallen fast lately" : "neither stretched up nor down")}
      ${stat("Yearly swing", num(swing, 0) + "%", swing > 45 ? "very jumpy" : swing > 30 ? "jumpy" : "steadier than most")}
      ${stat("52 week range", `${num(lo, 0)} to ${num(hi, 0)}`, `now ${num(((last - lo) / (hi - lo || 1)) * 100, 0)}% of the way up`)}
      ${stat("Volume, last day", num(today, 0), usual ? `${num(today / usual, 1)} times the usual` : "")}
      ${row(s)[11] != null ? stat("Taken for delivery", num(row(s)[11], 0) + "%", "of shares traded on the last day") : ""}
      ${row(s)[12] != null ? stat("Traded, last day", "Rs " + num(row(s)[12], 1) + " cr", row(s)[12] < 1 ? "thin: hard to buy or sell" : "") : ""}</div>
    <p class="hint">These describe what the price has done. None of them has been shown to say what it will do.</p>`;
}
/** A US company's latest stories, what analysts say, what insiders did and when it next reports. */
function finnBlock(s) {
  const f = finn[s];
  if (!f) return "";
  const v = f.views, r = f.results, shares = (n) => `<span class="${cls(n)}">${n > 0 ? "+" : ""}${num(n, 0)}</span>`;
  return `${r ? `<div class="note-box">Next results expected ${esc(r.date)}${r.epsEstimate == null ? "" : `; analysts expect $${num(r.epsEstimate)} a share`}.</div>` : ""}
    ${v ? `<h2>What analysts say, ${esc(v.period.slice(0, 7))}</h2><div class="grid g4">${[["Strong buy", v.strongBuy], ["Buy", v.buy], ["Hold", v.hold], ["Sell or strong sell", v.sell + v.strongSell]].map(([k, n]) => stat(k, n)).join("")}</div>` : ""}
    ${f.news.length ? `<h2>Latest company news</h2><div class="card scroll"><ul class="story">${f.news.map((n) => `<li><span class="mute when">${ago(n.at)}</span><span>${link(n.url, n.title)} <span class="mute small">${esc(n.source)}</span></span></li>`).join("")}</ul></div>` : ""}
    ${f.insiders.length ? `<h2>Insider share changes</h2><div class="card">${table(["Date", "Who", "Shares", "Price $"], f.insiders.map((i) => `<tr><td>${esc(i.transactionDate)}</td><td>${esc(i.name)}</td><td>${shares(i.change)}</td><td>${i.transactionPrice ? num(i.transactionPrice) : ""}</td></tr>`))}<p class="mute small">Includes awards and option exercises, not only buying and selling.</p></div>` : ""}`;
}
/** Size, valuation, profits and quarterly results. */
function companyBlock(s) {
  const f = facts[s];
  if (f === null || f === undefined) return "";
  if (f === false) return '<h2>The company</h2><div class="card"><p class="mute">Company figures for this share have not been collected yet.</p></div>';
  const b = f.body, us = isUS();
  const money = (v) => (v == null ? null : us ? big(v) : `Rs ${num(v / 1e7, 0)} cr`);
  const share = (v) => (v == null ? null : pct(v * 100, 1));
  const items = [["Market value", money(b.marketCap)], ["Price to earnings", b.trailingPE && num(b.trailingPE, 1)], ["Expected price to earnings", b.forwardPE && num(b.forwardPE, 1)], ["Price to book", b.priceToBook && num(b.priceToBook, 2)],
    ["Profit per share", b.trailingEps != null && num(b.trailingEps)], ["Dividend a year", b.dividendYield != null && num(b.dividendYield, 2) + "%"], ["Return on owners' money", share(b.returnOnEquity)], ["Profit on sales", share(b.profitMargins)],
    ["Sales growth", share(b.revenueGrowth)], ["Profit growth", share(b.earningsGrowth)], ["Debt to owners' money", b.debtToEquity != null && num(b.debtToEquity, 0) + "%"], ["Cash", money(b.totalCash)], ["Debt", money(b.totalDebt)],
    ["Held by insiders", share(b.heldPercentInsiders)], ["Held by institutions", share(b.heldPercentInstitutions)], ["Analysts' average target", b.targetMeanPrice && `${num(b.targetMeanPrice)} (${b.numberOfAnalystOpinions ?? "?"} analysts)`]].filter(([, v]) => v);
  const peers = data.stocks.filter((r) => r[0] !== s && (us ? data.us.sectorOf[r[0]] === data.us.sectorOf[s] && data.us.sectorOf[s] : b.industry && r[14] === b.industry)).sort((x, y) => (y[8] ?? 0) - (x[8] ?? 0)).slice(0, 8);
  return `<h2>The company</h2><div class="card">${b.about ? `<p>${esc(b.about)}${b.about.length >= 700 ? "…" : ""}</p>` : ""}<p class="mute small">${[b.sector, b.industry, b.fullTimeEmployees && `${num(b.fullTimeEmployees, 0)} staff`].filter(Boolean).map(esc).join(" · ")} ${b.website ? "· " + link(b.website, "website") : ""}</p></div>
    <div class="grid g4">${items.map(([k, v]) => stat(k, esc(v))).join("")}</div>
    ${b.results?.length ? `<h2>Quarterly results</h2><div class="card">${table(["Quarter to", ...b.quarters.map(esc)], b.results.map(([label, v]) => `<tr><td>${esc(label)}</td>${v.map((x) => `<td>${x == null ? "" : label === "Profit per share" ? num(x) : money(x)}</td>`).join("")}</tr>`))}</div>` : ""}
    ${peers.length ? `<h2>Others in the same ${us ? "sector" : "business"}</h2><div class="card">${table(["Stock", "Price", "Day", "Year"], peers.map((r) => `<tr><td class="sym">${symLink(r[0])}<br><small class="mute">${esc(r[1].slice(0, 28))}</small></td><td>${num(priceOf(r[0]))}</td><td class="${cls(r[3])}">${pct(r[3], 1)}</td><td class="${cls(r[6])}">${pct(r[6], 1)}</td></tr>`))}</div>` : ""}
    <p class="hint">Company figures from Yahoo Finance, collected ${ago(f.at)}. Check the company's own filings before relying on one.</p>`;
}
const namedBlock = (s) => (mentions[s]?.length ? `<h2>Headlines and filings that name it</h2><div class="card scroll"><ul class="story">${mentions[s].map((m) => `<li><span class="mute when">${ago(m.at)}</span><span>${m.kind === "filing" ? "<b>Filing:</b> " : ""}${link(m.url, m.title)} <span class="mute small">${esc(m.source)}</span></span></li>`).join("")}</ul></div>` : "");

/* ---------- pages ---------- */
let screen = { text: "", sort: "day" };
const SORTS = { day: ["Today's risers", 3, -1], fall: ["Today's fallers", 3, 1], month: ["1 month", 4, -1], half: ["6 months", 5, -1], year: ["1 year", 6, -1], high: ["Near 52 week high", 7, -1] };
function screenRows() {
  const t = screen.text.trim().toUpperCase();
  const [, col, dir] = SORTS[screen.sort] ?? SORTS.day;
  let list = data.stocks;
  if (t) list = list.filter((r) => tick(r[0]).includes(t) || r[1].toUpperCase().includes(t));
  // the ranked lists stay with the shares the computer researches; search, the watchlist and warnings cover every listed share
  else if (screen.sort !== "watch" && screen.sort !== "flag") list = list.filter((r) => !data.listedOnly?.has(r[0]));
  if (screen.sort === "watch") list = list.filter((r) => acct.watch.includes(r[0]));
  if (screen.sort === "flag") list = list.filter((r) => flagsOf(r[0])[0]?.[0] === "high");
  return [...list].sort((a, b) => ((a[col] ?? 1e9 * dir) - (b[col] ?? 1e9 * dir)) * dir).slice(0, 40);
}
const screenTable = () => table(["Stock", "Price", "Day", "Month", "6 months", "Year", "From high", ""], screenRows().map((r) => `<tr><td class="sym">${symLink(r[0])}<br><small class="mute">${esc(r[1].slice(0, 28))}</small></td><td>${num(priceOf(r[0]))}</td>${[3, 4, 5, 6, 7].map((i) => `<td class="${cls(r[i])}">${pct(r[i], 1)}</td>`).join("")}<td>${buttons(r[0])}</td></tr>`), screen.sort === "watch" ? "Press Watch on a stock to add it here." : "No stock matches.");

const usSearch = () => `<div class="card form"><input id="past-search" placeholder="Search past headlines: a company, a country, a topic" value="${esc(pastText)}" autocomplete="off"></div>
  <div class="card scroll" id="past-rows"${pastRows ? "" : " hidden"}>${pastRows ? archiveList(pastRows) : ""}</div>`;
function usNews() {
  const news = data.us.news ?? [];
  return `${usSearch()}<p class="hint">Press a story to see which US shares it could lift or hurt, and why. ${recordLine()}</p>
    <div class="grid g3">${data.impacts.map(newsCard).join("") || '<p class="mute">No story has been read yet.</p>'}</div>
    <h2>Latest US headlines</h2><div class="card scroll"><ul class="story">${news.map((n) => `<li><span class="mute when">${ago(n.at)}</span><span>${link(n.link, n.title)} <span class="mute small">${esc(n.source)}</span>${n.about ? `<br><span class="mute small">${esc(n.about)}</span>` : ""}</span></li>`).join("")}</ul></div>`;
}
const moveCells = (values) => values.map((v) => `<td class="${cls(v)}">${pct(v, 1)}</td>`).join("");
function usMarket() {
  const u = data.us;
  return `<div class="grid g4">${u.indices.map((i) => stat(i.name, num(i.last), `<span class="${cls(i.day)}">${pct(i.day)}</span> today · <span class="${cls(i.year)}">${pct(i.year, 0)}</span> in a year`)).join("")}</div>
    <h2>Sectors</h2><div class="card">${table(["Sector", "Day", "Month", "6 months", "Year"], [...u.sectors].sort((a, b) => b[2] - a[2]).map((r) => `<tr><td>${esc(r[0])}</td>${moveCells(r.slice(1))}</tr>`))}</div>
    <div class="grid g2">${u.indices.map((i) => `<div><h2>${esc(i.name)}, a year</h2><div class="card">${chart("u:" + i.name, i.series, (v) => num(v))}</div></div>`).join("")}</div>
    <p class="hint">US prices to ${esc(u.asOf)}, from Yahoo Finance.</p>`;
}
const usFunds = () => `<h2>Popular US funds (ETFs)</h2><p class="hint">They trade like shares: open one to see its chart, or buy it for practice. 3 and 5 years are per year.</p>
  <div class="card">${table(["Fund", "What it holds", "Price", "Month", "6 months", "Year", "3 years", "5 years", ""], data.us.etfs.map((e) => `<tr><td class="sym">${symLink(e[0])}</td><td class="why">${esc(e[1])}</td><td>${num(priceOf(e[0]))}</td>${moveCells(e.slice(3))}<td>${buttons(e[0])}</td></tr>`))}</div>`;
function usBots() {
  const t = data.us.backtest, lead = data.leaders.rows;
  const n = newsScore();
  return `<h2>Are the news calls right?</h2><div class="card">${table(["Calls checked", "Right", "A coin", "Verdict"], [`<tr><td>${n.calls} of 300 needed, over ${n.days} of 30 days</td><td>${n.calls ? Math.round(n.mean) + "%" : "n/a"}</td><td>50%</td><td><span class="pill ${VERDICT[n.verdict][1]}">${VERDICT[n.verdict][0]}</span></td></tr>`])}</div>
    <h2>Momentum rule, tested on past prices</h2><div class="note-box">Read this first: the test uses today's S&P 500 members, and many are members <b>because</b> they rose. That makes the momentum figure far too good. No money has been traded on it.</div>
    <div class="card">${table(["Since " + esc(t.from), "A year", "Worst drop"], t.rows.map((r) => `<tr><td>${esc(r[0])}</td><td class="${cls(r[1])}">${pct(r[1], 1)}</td><td class="neg">${pct(r[2], 1)}</td></tr>`))}</div>
    <div class="card">${table(["Year", "Momentum", "All on the list", "S&P 500"], t.years.map((r) => `<tr><td>${r[0]}</td>${moveCells(r.slice(1))}</tr>`))}</div>
    <h2>$10,000 in the momentum rule, on past prices</h2><div class="card">${chart("us:bt", t.curve, rs)}</div>
    <h2>What it would hold now</h2><div class="card">${table(["Stock", "Close", "6 months", "12 months", "Swing", ""], lead.map((r, i) => `<tr><td class="sym">${i + 1}. ${symLink(r.symbol)}</td><td>${num(r.close)}</td><td>${pct(r.ret6, 0)}</td><td>${pct(r.ret12, 0)}</td><td>${num(r.swing, 0)}%</td><td>${buttons(r.symbol)}</td></tr>`))}
      <form class="copy form" data-bot="us_mom"><div class="row two"><input name="amount" type="number" min="100" inputmode="numeric" placeholder="Dollars to put in" required><button class="primary">Copy into my account</button></div></form></div>
    <p class="hint">The Indian weekly model and saved strategy sessions have no US version yet.</p>`;
}

/* company filings and figures, from the SEC through the database */
const sec = {};
const FIGURES = [["Sales", ["RevenueFromContractWithCustomerExcludingAssessedTax", "Revenues"]], ["Profit", ["NetIncomeLoss"]], ["Profit per share", ["EarningsPerShareDiluted"]], ["Cash from business", ["NetCashProvidedByUsedInOperatingActivities"]], ["Assets", ["Assets"]], ["Debts and dues", ["Liabilities"]]];
function loadSec(s) {
  const cik = data.us?.ciks[s];
  if (!cik || sec[s]) return;
  const out = (sec[s] = { figures: null, filings: null });
  rpc("us_filings", { cik }).then((f) => { out.filings = f; render(); }, (e) => { out.error = e.message; render(); });
  (async () => {
    const figures = [];
    for (const [label, names] of FIGURES) {
      const tries = await Promise.all(names.map((concept) => rpc("us_figure", { cik, concept }).catch(() => [])));
      // companies changed which name they file sales under: use whichever is newer
      const best = tries.filter((x) => x?.length).sort((a, b) => (a.at(-1)[0] < b.at(-1)[0] ? 1 : -1))[0];
      if (best) figures.push([label, best]);
    }
    out.figures = figures;
    render();
  })();
}
const big = (v) => (Math.abs(v) >= 1e9 ? `${v < 0 ? "-" : ""}$${num(Math.abs(v) / 1e9, 1)} bn` : Math.abs(v) >= 1e6 ? `${v < 0 ? "-" : ""}$${num(Math.abs(v) / 1e6, 0)} m` : num(v));
function secBlock(s) {
  if (!data.us.ciks[s]) return '<div class="card"><p class="mute">A fund: it files no company reports.</p></div>';
  const x = sec[s];
  if (!x) return "";
  const years = [...new Set((x.figures ?? []).flatMap(([, v]) => v.map((p) => p[0].slice(0, 4))))].sort().slice(-5);
  const filing = (list, heads, cells) => table(heads, list.map((r) => `<tr>${cells(r)}</tr>`), "None found.");
  return `<h2>Figures from annual reports</h2><div class="card">${x.figures ? table(["", ...years], x.figures.map(([label, v]) => `<tr><td>${label}</td>${years.map((y) => { const p = v.filter((q) => q[0].startsWith(y)).at(-1); return `<td>${p ? (label === "Profit per share" ? "$" + num(p[1]) : big(p[1])) : ""}</td>`; }).join("")}</tr>`), "The company files these under other names.") : '<p class="mute">Asking the SEC…</p>'}</div>
    <h2>Reports and announcements filed with the SEC</h2><div class="card">${x.filings ? filing(x.filings.reports, ["Filed", "Form", "What"], (r) => `<td>${esc(r[0])}</td><td>${esc(r[1])}</td><td class="why">${link(r[3], r[2])}${r[4] ? ` <span class="mute small">items ${esc(r[4])}</span>` : ""}</td>`) : `<p class="mute">${esc(x.error ?? "Asking the SEC…")}</p>`}</div>
    <h2>Trades by directors and officers</h2><p class="hint">Form 4 reports a trade already made, form 144 a plan to sell. Open one for the details.</p><div class="card">${x.filings ? filing(x.filings.insiders, ["Filed", "Form", "Document"], (r) => `<td>${esc(r[0])}</td><td>${esc(r[1])}</td><td>${link(r[2], "open")}</td>`) : '<p class="mute">Asking the SEC…</p>'}</div>`;
}
function usStockPage(s) {
  const r = row(s), l = data.leaders.rows.findIndex((x) => x.symbol === s);
  const about = data.impacts.flatMap((i) => [...i.up.map((e) => ({ i, e, up: true })), ...i.down.map((e) => ({ i, e, up: false }))]).filter((x) => x.e.symbol === s);
  return `<div class="card"><div class="row between"><div><h3>${esc(tick(s))}</h3><div class="mute">${esc(r[1])}${data.us.sectorOf[s] ? ` · ${esc(data.us.sectorOf[s])}` : ""}</div></div><div class="big">$${num(priceOf(s))} <span class="${cls(dayMove(s))}">${pct(dayMove(s))}</span></div></div>${buttons(s)}</div>
    <div class="grid g4">${[["1 month", r[4]], ["6 months", r[5]], ["1 year", r[6]], ["From 52 week high", r[7]]].map(([k, v]) => stat(k, `<span class="${cls(v)}">${pct(v, 1)}</span>`)).join("")}</div>
    ${priceBlock(s)}
    ${l >= 0 ? `<div class="note-box">Number ${l + 1} of ${data.leaders.ranked} on the momentum ranking.</div>` : ""}
    <h2>News that could move it</h2><div class="card">${about.length ? `<ul class="story">${about.map((x) => `<li><span class="${x.up ? "pos" : "neg"} when">${x.up ? "&#9650; up" : "&#9660; down"}</span><span><a href="#news/${x.i.id}">${esc(x.i.title)}</a><br><span class="mute">${esc(x.e.why)}</span></span></li>`).join("")}</ul>` : '<p class="mute">Nothing in the last day.</p>'}</div>
    ${finnBlock(s)}
    ${companyBlock(s)}
    ${secBlock(s)}
    <h2>Past headlines</h2><div class="card">${pastNews[s] ? archiveList(pastNews[s]) : '<p class="mute">Searching…</p>'}</div>`;
}

function newsDetail(id) {
  if (id.startsWith("u:")) {
    const url = decodeURIComponent(id.slice(2));
    const all = data.events.themes.flatMap((t) => [...t.experts, ...t.latest].map((s) => ({ ...s, theme: t })));
    const s = all.find((x) => x.link === url);
    if (!s) return '<p class="mute">That headline is no longer in the list.</p>';
    const words = ` ${s.title.toUpperCase().replace(/[^A-Z0-9&]+/g, " ")} `;
    const named = data.stocks.filter((r) => words.includes(` ${r[0]} `) || (r[1] && words.includes(` ${r[1].split(" ").slice(0, 2).join(" ").toUpperCase()} `))).slice(0, 8);
    return `<div class="card"><div class="mute small">${ago(s.at)}</div><h3>${esc(s.title)}</h3><p>${link(s.link, "Read the story")}</p><p><b>This kind of news:</b> ${esc(s.theme.effect)}</p></div>
      <h2>Companies named</h2><div class="card">${table(["Stock", "Price", "Today", ""], named.map((r) => `<tr><td class="sym">${symLink(r[0])}<br><small class="mute">${esc(r[1])}</small></td><td>${num(priceOf(r[0]))}</td><td class="${cls(dayMove(r[0]))}">${pct(dayMove(r[0]))}</td><td>${buttons(r[0])}</td></tr>`), "No listed company is named, and this headline was not picked as a market mover.")}</div>`;
  }
  const i = data.impacts.find((x) => x.id === id);
  if (!i) return '<p class="mute">That story is no longer in the list.</p>';
  const side = (list, dir) => table(["Stock", `<span class="whyh">Why</span>`, "Price", "Since the call", ""], list.map((e) => {
    const c = acct.calls.find((x) => x.news_id === i.id && x.symbol === e.symbol);
    const moved = c?.price > 0 ? (priceOf(e.symbol) / c.price - 1) * 100 : null;
    return `<tr><td class="sym">${symLink(e.symbol)}<br><small class="mute">${esc(nameOf(e.symbol))}</small></td><td class="why">${esc(e.why)}</td><td>${num(priceOf(e.symbol))}<br><small class="${cls(dayMove(e.symbol))}">${pct(dayMove(e.symbol))} today</small></td><td class="${cls(moved)}">${pct(moved)}</td><td>${buttons(e.symbol)}</td></tr>`;
  }), dir > 0 ? "No company expected to gain." : "No company expected to lose.");
  return `<div class="card"><div class="mute small">${ago(i.at)} · could be ${esc(i.strength)} · over ${esc(i.horizon)}</div><h3>${esc(i.title)}</h3><p>${esc(i.summary)}</p><p>${link(i.link, "Read the story")}</p></div>
    <h2 class="pos">&#9650; Could rise</h2><div class="card">${side(i.up, 1)}</div>
    <h2 class="neg">&#9660; Could fall</h2><div class="card">${side(i.down, -1)}</div>
    <p class="hint">${recordLine()}</p>`;
}

function stockPage(s) {
  if (!data.by.has(s)) return '<p class="mute">That stock is not in the list.</p>';
  if (isUS()) return usStockPage(s);
  const r = row(s), l = data.leaders.rows.findIndex((x) => x.symbol === s);
  const about = data.impacts.flatMap((i) => [...i.up.map((e) => ({ i, e, up: true })), ...i.down.map((e) => ({ i, e, up: false }))]).filter((x) => x.e.symbol === s);
  const filings = data.filings.filter((f) => f.symbol === s);
  return `<div class="card"><div class="row between"><div><h3>${esc(s)}</h3><div class="mute">${esc(r[1])}</div></div><div class="big">${num(priceOf(s))} <span class="${cls(dayMove(s))}">${pct(dayMove(s))}</span></div></div>${buttons(s)}</div>
    <h2>Risk checks</h2><div class="card">${flagsOf(s).length ? `<ul class="risks">${riskList(s)}</ul>` : `<p class="mute">${data.intel ? "No surveillance, pledge, rating or serious filing flag found. That is not a guarantee it is safe." : "Risk data has not arrived yet."}</p>`}</div>
    ${data.intel?.funds.stocks[s] ? `<h2>Mutual funds</h2><div class="card">${((f) => `${f[0]} of ${data.intel.funds.funds} share funds tracked held it on ${esc(data.intel.funds.month)}${f[1] == null ? "" : `; shares held ${f[1] > 0 ? "up" : f[1] < 0 ? "down" : "unchanged"}${f[1] ? ` ${Math.abs(f[1])}%` : ""} from the month before`}${f[2] ? `, about <span class="${cls(f[2])}">Rs ${num(Math.abs(f[2]), 0)} crore ${f[2] > 0 ? "bought" : "sold"}</span>` : ""}.`)(data.intel.funds.stocks[s])}</div>` : ""}
    <div class="grid g4">${[["1 month", r[4]], ["6 months", r[5]], ["1 year", r[6]], ["From 52 week high", r[7]]].map(([k, v]) => stat(k, `<span class="${cls(v)}">${pct(v, 1)}</span>`)).join("")}</div>
    ${priceBlock(s)}
    ${l >= 0 ? `<div class="note-box">Number ${l + 1} of ${data.leaders.ranked} on the momentum ranking the stock picker buys from.</div>` : ""}
    ${companyBlock(s)}
    ${namedBlock(s)}
    <h2>News that could move it</h2><div class="card">${about.length ? `<ul class="story">${about.map((x) => `<li><span class="${x.up ? "pos" : "neg"} when">${x.up ? "&#9650; up" : "&#9660; down"}</span><span><a href="#news/${x.i.id}">${esc(x.i.title)}</a><br><span class="mute">${esc(x.e.why)}</span></span></li>`).join("")}</ul>` : '<p class="mute">Nothing in the last day.</p>'}</div>
    <h2>Company records</h2><div class="card">${records(s)}${heldBy(s)}</div>
    <h2>Past headlines</h2><div class="card">${pastNews[s] ? archiveList(pastNews[s]) : '<p class="mute">Searching…</p>'}</div>
    <h2>Recent exchange filings</h2><div class="card">${filings.length ? `<ul class="story">${filings.map((f) => `<li><span class="mute when">${ago(f.at)}</span><span>${esc(f.kind)}: ${link(f.link, f.text)}</span></li>`).join("")}</ul>` : '<p class="mute">None recently.</p>'}</div>`;
}
function loadPast(s) {
  if (s in pastNews || !data.by.has(s)) return;
  pastNews[s] = null;
  archive(shortName(s), 25).then((rows) => { pastNews[s] = rows; render(); }, () => { delete pastNews[s]; });
}
let riskyOpen = "";
const LEVEL = { avoid: ["r", "Avoid"], "very high": ["a", "Very high risk"], high: ["a", "High risk"] };
const outcomes = (first, rows) => table([first, "Past cases", "Average", "Middle result", "Made money", "Lost 20% or more", "Could not sell at once"], rows.map(([name, o]) => `<tr><td>${esc(name)}</td><td>${num(o.trades, 0)}</td><td class="${cls(o.average)}">${pct(o.average, 1)}</td><td class="${cls(o.typical)}">${pct(o.typical, 1)}</td><td>${o.won}%</td><td>${o.lost20}%</td><td>${o.stuck}%</td></tr>`));
function riskyPage() {
  const r = data.risky;
  if (isUS()) return '<div class="card empty">This page is for Indian shares.</div>';
  if (!r?.stocks) return '<div class="card empty">Not sent yet. Run the dashboard on your computer and press Check again on its Risky shares page.</div>';
  const s = r.stocks.find((x) => x.symbol === riskyOpen) ?? r.stocks[0];
  const detail = s ? `<h2>${esc(s.symbol)} in detail</h2><div class="card"><div class="row" style="justify-content:space-between"><b>${esc(s.name)}</b><span class="pill ${LEVEL[s.level][0]}">${LEVEL[s.level][1]}</span></div>
    <p>Price ${num(s.price)}, up ${s.up20}% in 20 days, Rs ${s.crore} crore traded a day${s.delivery == null ? "" : `, ${s.delivery}% taken for delivery`}.</p>
    ${s.flags.length ? `<ul>${s.flags.map((f) => `<li>${esc(f)}</li>`).join("")}</ul>` : '<p class="mute">No warning sign beyond the rise itself.</p>'}
    <p>Past rises rated about this dangerous (${s.danger} of 100) averaged <b class="${cls(r.bands[s.band].average)}">${pct(r.bands[s.band].average, 1)}</b> over 20 days; ${r.bands[s.band].lost20}% lost a fifth or more and ${r.bands[s.band].stuck}% could not be sold when wanted.</p>
    ${chart("risky", s.prices.map((p) => [p.t, p.v]))}</div>` : "";
  return `<div class="note-box bad"><b>If you want to take the risk</b><ul><li>Avoid those marked Avoid: you may not be able to get out.</li><li>A low danger score is not a buy signal. Even the best-rated group lost a little on average in testing.</li><li>Use only money you can lose entirely, and do not count on a stop while a share is locked.</li></ul></div>
    <p class="hint">Shares up 30% or more in 20 trading days, prices of ${esc(r.asOf)}. A sharp rise does not prove manipulation. SME shares are not covered. Danger 100 is the worst.</p>
    <div class="card">${table(["Share", "Verdict", "Danger", "Price", "Up, 20 days", "Warning signs"], r.stocks.map((x) => `<tr><td><button type="button" data-risky="${esc(x.symbol)}">${esc(x.symbol)}</button></td><td><span class="pill ${LEVEL[x.level][0]}">${LEVEL[x.level][1]}</span></td><td>${x.danger}</td><td>${num(x.price)}</td><td class="pos">+${x.up20}%</td><td class="why">${esc(x.flags.slice(0, 2).join("; ") || "none beyond the rise")}</td></tr>`), "None today.")}</div>
    ${detail}
    <h2>What happened after rises like these, 2019 to now</h2><div class="card">${outcomes("Kind", r.kinds.map((k) => [k.kind, k]))}</div>
    <h2>Does the danger score work?</h2><div class="card">${outcomes("Danger score", r.bands.map((b, i) => [`${i * 20} to ${i * 20 + 20}`, b]))}</div>`;
}

/* ---------- the lessons ---------- */
const doneLessons = () => { try { return JSON.parse(localStorage.getItem("algoveda.lessons")) ?? []; } catch { return []; } };
const understood = (all) => `${doneLessons().filter((id) => all.some((l) => l.id === id)).length} of ${all.length} lessons understood`;
function learnPage() {
  const learn = (sets.in ?? data).learn;
  if (!learn) return '<div class="card empty">Not sent yet. Start the dashboard on your computer once.</div>';
  const all = learn.lessons, done = doneLessons();
  const part = (label, v) => (v ? `<p><b>${label}</b> ${esc(v)}</p>` : "");
  const card = (l) => `<details class="card lesson" data-id="${esc(l.id)}"><summary>${esc(l.title)}</summary><p>${esc(l.what)}</p>${part("How it works:", l.how)}${part("Example:", l.example)}${l.up ? `<p><span class="pill g">up</span> ${esc(l.up)}</p>` : ""}${l.down ? `<p><span class="pill r">down</span> ${esc(l.down)}</p>` : ""}${part("What we measured:", l.found)}${part("Common mistake:", l.mistake)}<p class="mute small">In the terminal on your computer: ${l.see.map((c) => `<code>${esc(c)}</code>`).join(" ")}</p><details><summary>Check yourself: ${esc(l.ask[0])}</summary><p>${esc(l.ask[1])}</p></details><label class="tick"><input type="checkbox" data-done ${done.includes(l.id) ? "checked" : ""}> I have understood this</label></details>`;
  const levels = [...new Set(all.map((l) => l.level))];
  return `<div id="learn"><p class="hint">Start at level 1 and go down the page. ${esc(learn.note)}</p>
    <p><b id="progress">${understood(all)}</b></p>
    <div class="levels">${levels.map((v, i) => `<button type="button" data-level="${i}">${esc(v)}</button>`).join("")}</div>
    <input id="lesson-find" type="search" placeholder="Search: delivery, P/E, options..." autocomplete="off">
    ${levels.map((v, i) => `<section id="level-${i}"><h2>Level ${esc(v)}</h2>${[...new Set(all.filter((l) => l.level === v).map((l) => l.group))].map((g) => `<div class="part"><p class="hint">${esc(g)}</p>${all.filter((l) => l.level === v && l.group === g).map(card).join("")}</div>`).join("")}</section>`).join("")}</div>`;
}
document.addEventListener("click", (e) => { const b = e.target.closest("[data-level]"); if (b) document.getElementById(`level-${b.dataset.level}`)?.scrollIntoView({ behavior: "smooth" }); });
document.addEventListener("change", (e) => {
  if (!e.target.matches("[data-done]")) return;
  const id = e.target.closest("[data-id]").dataset.id;
  const done = e.target.checked ? [...new Set([...doneLessons(), id])] : doneLessons().filter((x) => x !== id);
  try { localStorage.setItem("algoveda.lessons", JSON.stringify(done)); } catch { /* not kept */ }
  $("#progress").textContent = understood((sets.in ?? data).learn.lessons);
});
document.addEventListener("input", (e) => {
  if (e.target.id !== "lesson-find") return;
  const q = e.target.value.trim().toLowerCase();
  document.querySelectorAll("#learn .lesson").forEach((c) => (c.hidden = !!q && !c.textContent.toLowerCase().includes(q)));
  document.querySelectorAll("#learn .part, #learn section").forEach((c) => (c.hidden = !c.querySelector(".lesson:not([hidden])")));
});

/* ---------- the live strip ---------- */
let board = null;
const india = () => new Date(Date.now() + 19800000);
/** Whether today is a day the exchange trades, and the seconds from 9:15 (negative before it). */
function session() {
  const t = india(), day = t.getUTCDay();
  return { trading: day > 0 && day < 6 && !(data?.holidays ?? []).includes(t.toISOString().slice(0, 10)), since: t.getUTCHours() * 3600 + t.getUTCMinutes() * 60 + t.getUTCSeconds() - (9 * 3600 + 15 * 60) };
}
const marketOpen = () => { const s = session(); return s.trading && s.since >= 0 && s.since <= 6.25 * 3600; };
function drawBoard() {
  let el = $("#live");
  if (!el) { el = document.createElement("div"); el.id = "live"; $("#view").before(el); }
  el.hidden = !login || !board || isUS();
  if (el.hidden) return;
  const s = session(), left = -s.since;
  const index = (name, x) => `<span><b>${name}</b> ${x ? `${num(x.price)} <span class="${cls(x.change)}">${x.points > 0 ? "+" : ""}${num(x.points, 0)} (${pct(x.change)})</span>${x.asOf && /^\d\d:\d\d$/.test(x.asOf) ? ` <span class="mute">at ${x.asOf}</span>` : ""}` : '<span class="mute">not yet today</span>'}</span>`;
  el.innerHTML = `<div class="card"><div class="row" style="justify-content:space-between;flex-wrap:wrap;gap:14px">${index("NIFTY 50", board.nifty)}${index("SENSEX", board.sensex)}${s.trading && left > 0 && left <= 600 ? `<span class="pill a">Opens in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}</span>` : ""}<span class="mute">${esc(s.trading ? board.message : "No trading today")}</span></div></div>`;
}
async function loadBoard() {
  if (!login || document.hidden) return;
  try { board = await rpc("live_board"); } catch { /* the last figures stay */ }
  drawBoard();
}
setInterval(loadBoard, 10000);
setInterval(drawBoard, 1000);
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-risky]");
  if (b) { riskyOpen = b.dataset.risky; render(true); }
});

const PAGES = {
  risky: ["Risky shares", riskyPage],
  home: ["Home", () => {
    const b = book(), o = data.overview, m = o.market;
    const movers = (dir) => [...data.stocks].filter((r) => r[3] != null && (r[12] == null || r[12] >= 5)).sort((x, y) => (y[3] - x[3]) * dir).slice(0, 5).map((r) => `<tr><td class="sym">${symLink(r[0])}</td><td>${num(r[2])}</td><td class="${cls(r[3])}">${pct(r[3], 1)}</td><td><button type="button" class="buy" data-buy="${esc(r[0])}">Buy</button></td></tr>`);
    const mine = new Set(b.holdings.map((h) => h.symbol));
    return `${[...mine].filter((s) => flagsOf(s)[0]?.[0] === "high").map((s) => `<div class="note-box bad"><b>${esc(s)}:</b> ${esc(flagsOf(s).map((f) => f[1]).join(". "))}</div>`).join("")}${data.filings.filter((f) => mine.has(f.symbol) && f.kind.startsWith("Warning")).map((f) => `<div class="note-box bad"><b>${esc(f.symbol)}: ${esc(f.kind)}.</b> ${esc(f.text)}</div>`).join("")}
      ${summary(b)}
      ${isUS() ? "" : `<h2>Market now</h2>${Market.html()}`}
      <h2>Account value over time</h2><div class="card">${chart("equity", acct.history.map((h) => [h.day, h.equity]), rs)}</div>
      <div class="grid g4">${m ? stat(isUS() ? "S&P 500" : "Nifty 50", num(m.close, 0), `<span class="${cls(m.day)}">${pct(m.day)}</span> on ${esc(m.asOf)}`) + stat("Trend", m.vsAvg < 0 ? "Weak" : "Strong", `${num(Math.abs(m.vsAvg), 1)}% ${m.vsAvg < 0 ? "below" : "above"} 200 day average`) : ""}${isUS() ? stat("Headlines", esc(o.mood.count), "read in the last day") : stat("News mood", o.mood.tone > 0.05 ? "Positive" : o.mood.tone < -0.05 ? "Negative" : "Mixed", `${esc(o.mood.count)} headlines today`)}</div>
      <h2>Your holdings</h2><div class="card">${holdingsTable(b)}</div>
      <h2>News moving stocks <a class="more" href="#news">all news</a></h2><div class="grid g3">${data.impacts.slice(0, 6).map(newsCard).join("") || '<p class="mute">No story has been read yet.</p>'}</div>
      <div class="grid g2"><div><h2>Rose most</h2><div class="card">${table(["Stock", "Close", "Day", ""], movers(1))}</div></div><div><h2>Fell most</h2><div class="card">${table(["Stock", "Close", "Day", ""], movers(-1))}</div></div></div>`;
  }],
  trade: ["Trade", () => {
    const b = book(), open = acct.orders.filter((o) => o.status === "open"), done = acct.orders.filter((o) => o.status !== "open").slice(0, 60);
    const what = (o) => `${o.side === "buy" ? "Buy" : "Sell"} ${o.kind}${o.note && o.status === "open" ? ` (${esc(o.note)})` : ""}`;
    return `${summary(b)}
      <div class="grid desk"><div><h2>Order ticket</h2>${ticketForm()}<h2>Sell at a percentage</h2>${exitsForm()}</div>
      <div><h2>Holdings</h2><div class="card">${holdingsTable(b)}</div>
      <h2>Waiting orders</h2><div class="card">${table(["Stock", "Order", "Shares", "At", "Now", ""], open.map((o) => `<tr><td class="sym">${symLink(o.symbol)}</td><td>${what(o)}</td><td>${o.qty}</td><td>${o.trigger ? num(o.trigger) : "market"}</td><td>${num(priceOf(o.symbol))}</td><td><button type="button" data-cancel="${o.id}">Cancel</button></td></tr>`), "No order is waiting.")}</div>
      <h2>Profit by stock</h2><div class="card tscroll">${profitByStock()}<p class="hint">Day high, day and sold at are against the previous close. They show when the latest price is from that day; older days are on the computer dashboard.</p></div>
      <h2>Order history</h2><div class="card">${table(["When", "Stock", "Order", "Shares", "Price", "Result"], done.map((o) => `<tr><td>${ago(o.filled_at ?? o.created_at)}</td><td class="sym">${symLink(o.symbol)}</td><td>${what(o)}</td><td>${o.qty}</td><td>${o.price ? num(o.price) : ""}</td><td class="${o.status === "filled" ? "pos" : "mute"}">${esc(o.status === "rejected" ? o.note : o.status)}</td></tr>`))}</div></div></div>
      <h2>Start again</h2><form id="reset" class="card form narrow"><label>New starting money (${isUS() ? "dollars" : "rupees"})<input name="amount" type="number" min="100" max="100000000" inputmode="numeric" value="${esc(Math.round(b.start))}" required></label><button>Erase everything and start again</button></form>
      <p class="hint">Practice money. Orders fill at the live Yahoo price (which can lag a little), slightly worse than shown, with about ${isUS() ? "0.05%" : "0.12%"} charges each way. Works with your computer off.${isUS() ? " The US market is open about 7 pm to 1:30 am India time (8 pm to 2:30 am in winter). Exchange rate costs of a real investment are not counted." : ""}</p>`;
  }],
  stocks: ["Stocks", () => `<div class="card form"><input id="search" placeholder="Search ${data.stocks.length} stocks by symbol or company" value="${esc(screen.text)}" autocomplete="off">
      <div class="tabs">${[...Object.entries(SORTS).map(([k, v]) => [k, v[0]]), ["watch", "Watchlist"], ...(isUS() ? [] : [["flag", "Serious warnings"]])].map(([k, t]) => `<button type="button" class="${screen.sort === k ? "on" : ""}" data-sort="${k}">${t}</button>`).join("")}</div></div>
    <div class="card" id="found">${screenTable()}</div>`],
  news: ["News", () => {
    if (isUS()) return usNews();
    const e = data.events;
    return `<div class="card form"><input id="past-search" placeholder="Search past headlines: a company, a country, a topic" value="${esc(pastText)}" autocomplete="off"></div>
      <div class="card scroll" id="past-rows"${pastRows ? "" : " hidden"}>${pastRows ? archiveList(pastRows) : ""}</div>
      <p class="hint">Press a story to see which shares it could lift or hurt, and why. ${recordLine()}</p>
      <div class="grid g3">${data.impacts.map(newsCard).join("") || '<p class="mute">No story has been read yet.</p>'}</div>
      ${e.brief ? `<h2>Briefing</h2><div class="grid g2">${e.brief.items.map((i) => `<div class="card"><b>${esc(i.event)}</b><p>${esc(i.happened)}</p><p><b>Could mean:</b> ${esc(i.effect)}</p><p><span class="pos">May help:</span> ${esc(i.helped)}<br><span class="neg">May hurt:</span> ${esc(i.hurt)}</p><p><b>Experts:</b> ${esc(i.experts)}</p>${i.sources.map((s) => `<p class="src">${link(s.link, s.title)}</p>`).join("")}</div>`).join("")}</div>` : ""}
      <h2>Company filings</h2><div class="card scroll"><ul class="story">${data.filings.map((f) => `<li><span class="mute when">${ago(f.at)}</span><span><b>${data.by.has(f.symbol) ? symLink(f.symbol) : esc(f.symbol)}</b> ${esc(f.kind)}: ${link(f.link, f.text)}</span></li>`).join("")}</ul></div>
      <h2>Headlines by kind</h2><div class="grid g2">${e.themes.map((t) => `<div class="card"><b>${esc(t.name)}</b> <span class="mute">${esc(t.count)}</span><ul class="story">${[...t.experts, ...t.latest].map(headline).join("")}</ul></div>`).join("")}</div>`;
  }],
  market: ["Market", () => {
    if (isUS()) return usMarket();
    const x = data.intel;
    if (!x) return '<p class="mute">Money flow figures have not arrived yet.</p>';
    const crore = (v) => `Rs ${num(v, 0)} cr`;
    const sum = (rows, n) => rows.slice(-n).reduce((a, r) => a + r[1], 0);
    const flow = (name, rows) => stat(`${name}, last 5 days`, `<span class="${cls(sum(rows, 5))}">${crore(sum(rows, 5))}</span>`, `20 days: ${crore(sum(rows, 20))}. To ${esc(rows.at(-1)?.[0])}`);
    const running = (rows) => rows.reduce((out, r) => [...out, [r[0], (out.at(-1)?.[1] ?? 0) + r[1]]], []);
    const panel = (title, body, hint = "") => `<div><h2>${title}</h2>${hint ? `<p class="hint">${hint}</p>` : ""}<div class="card">${body}</div></div>`;
    const moves = (rows) => table(["Stock", "Rs crore", "Shares held"], rows.map((r) => `<tr><td class="sym">${data.by.has(r.symbol) ? symLink(r.symbol) : esc(r.symbol)}</td><td class="${cls(r.crore)}">${num(r.crore, 0)}</td><td>${r.change == null ? "new" : pct(r.change, 0)}</td></tr>`));
    const ranked = (rows, unit) => table(["Sector", unit], rows.map((r) => `<tr><td>${esc(r[0])}</td><td class="${cls(r[1])}">${num(r[1], unit === "%" ? 1 : 0)}</td></tr>`));
    return `<div class="grid g4">${flow("Foreign funds", x.fpi)}${flow("Indian institutions", x.dii)}${stat("Foreign index futures", num(x.futures.at(-1)?.[1], 2), "contracts bet on a rise for each on a fall")}${stat("Monthly SIP", crore(x.sip.at(-1)?.[1]), esc(x.sip.at(-1)?.[0]))}</div>
      <div class="grid g2">${panel("Foreign funds in shares, running total", chart("m:fpi", running(x.fpi), crore, false))}${panel("Indian institutions, running total", chart("m:dii", running(x.dii), crore, false))}
      ${panel("Foreign index futures, long for each short", chart("m:fut", x.futures, (v) => num(v, 2), false))}${panel("Money into share funds by month", chart("m:eq", x.equityFlow, crore, false))}
      ${panel(`Foreign money by sector`, ranked(x.sectors.rows, "Rs crore"), `Fortnight to ${esc(x.sectors.date)}.`)}${panel("Bank lending, growth in a year", ranked(x.credit.rows, "%"), `To ${esc(x.credit.date)}.`)}
      ${panel("Funds bought most", moves(x.funds.bought), `${x.funds.funds} share funds, month to ${esc(x.funds.month)}. Published weeks late.`)}${panel("Funds sold most", moves(x.funds.sold))}</div>
      <h2>Credit rating cuts</h2><div class="card scroll">${table(["Date", "Company", "Now rated", "By"], x.downgrades.map((r) => `<tr><td>${esc(r[0])}</td><td class="sym">${data.by.has(r[1]) ? symLink(r[1]) : esc(r[1])}</td><td>${esc(r[2])}</td><td class="why">${esc(r[3])}</td></tr>`))}</div>
      <h2>Largest share mutual funds</h2><div class="card scroll">${table(["Fund", "Kind", "Size, Rs crore", "Risk"], x.schemes.map((s) => `<tr><td class="why">${esc(s[0])}</td><td>${esc(s[1])}</td><td>${num(s[2], 0)}</td><td>${esc(s[3])}</td></tr>`))}</div>
      <p class="hint">From NSE, NSDL, AMFI and RBI publications, gathered by TigZig. Read once a day. None of it has been shown to predict prices.</p>`;
  }],
  funds: ["Funds", (id) => {
    if (isUS()) return usFunds();
    if (id) {
      loadFund(id);
      const r = library?.funds.rows.find((x) => String(x[0]) === id) ?? null;
      const hit = fundHits?.find((x) => String(x.scheme_code) === id);
      const name = r?.[1] ?? hit?.scheme_name ?? `Fund ${id}`, c = fundCharts[id];
      const held = Object.entries(library?.funds.holdings ?? {}).find(([n]) => name.startsWith(n))?.[1];
      return `<div class="card"><h3>${esc(name)}</h3><div class="mute">${esc(r?.[2] ?? hit?.category ?? "")}</div></div>
        ${r ? `<div class="grid g4">${[["1 month", r[5]], ["1 year", r[7]], ["3 years, a year", r[8]], ["5 years, a year", r[9]]].map(([k, v]) => stat(k, `<span class="${cls(v)}">${pct(v, 1)}</span>`)).join("")}</div>` : ""}
        <h2>Price (NAV), up to 5 years</h2><div class="card">${Array.isArray(c) ? chart("f:" + id, c, (v) => num(v, 2)) : '<p class="mute">Loading the chart…</p>'}</div>
        ${held ? `<h2>Largest holdings, month to ${esc(library.funds.month)}</h2><div class="card">${table(["Company", "% of the fund", ""], held.map((h) => `<tr><td class="why">${data.by.has(h[0]) ? symLink(h[0]) : esc(h[1])}</td><td>${num(h[2], 2)}</td><td>${data.by.has(h[0]) ? buttons(h[0]) : ""}</td></tr>`))}</div>` : ""}
        <p class="hint">Past returns say nothing certain about future ones.</p>`;
    }
    const list = (rows) => table(["Fund", "Kind", "Size Rs cr", "NAV", "1 month", "6 months", "1 year", "3 years", "5 years"], rows.map((r) => `<tr><td class="why"><a href="#funds/${r[0]}">${esc(r[1])}</a></td><td>${esc(r[2])}</td><td>${num(r[3], 0)}</td><td>${num(r[4])}</td>${[5, 6, 7, 8, 9].map((i) => `<td class="${cls(r[i])}">${pct(r[i], 1)}</td>`).join("")}</tr>`));
    return `<div class="card form"><input id="fund-search" placeholder="Search any mutual fund by name" value="${esc(fundText)}" autocomplete="off"></div>
      <div class="card" id="fund-hits"${fundHits ? "" : " hidden"}>${fundHits ? fundList() : ""}</div>
      <h2>Largest share and mixed funds, direct plans</h2><p class="hint">3 and 5 years are per year. Sorted by size.</p><div class="card">${library ? list(library.funds.rows) : waiting}</div>`;
  }],
  data: ["Data", (id) => {
    if (!library) return waiting;
    if (id) {
      const d = library.datasets.find((x) => x.id === id);
      if (!d) return '<p class="mute">No such dataset.</p>';
      return `<div class="card"><h3>${esc(d.title)}</h3><p>${esc(d.about)}</p><p class="mute small">${esc(d.by)} ${esc(d.covers)} · ${d.total ? num(d.total, 0) + " rows in full" : ""}</p>
        <p>${d.files.map((f) => link(f[1], `Download all (${f[0]})`)).join(" · ")}</p></div>
        ${d.rows.length ? `<div class="card form"><input id="data-filter" placeholder="Filter these rows" autocomplete="off"></div><p class="hint">The newest ${d.rows.length} rows.</p><div class="card scroll" id="data-rows">${plain(d.cols, d.rows)}</div>` : '<p class="hint">Too large or a bundle of the other tables: use the download.</p>'}`;
    }
    const groups = { vigil: "Company filings and signals", tremor: "Money flows, economy and global credit", mf: "Mutual funds", sif: "Specialised investment funds", news: "Headlines", cricket: "Cricket" };
    return `${Object.entries(groups).map(([app, title]) => `<h2>${title}</h2><div class="grid g3">${library.datasets.filter((d) => d.app === app).map((d) => `<a class="card news" href="#data/${encodeURIComponent(d.id)}"><b>${esc(d.title)}</b><div class="mute small">${d.total ? num(d.total, 0) + " rows" : ""} ${esc(d.covers).slice(0, 60)}</div></a>`).join("")}</div>`).join("")}
      ${library.cricket.length ? `<h2>Cricket leaders</h2><div class="grid g2">${library.cricket.map((c) => `<div class="card"><h3>${esc(c.name)}</h3>${table(["Batter", "Runs"], c.runs.map((r) => `<tr><td>${esc(r[0])}</td><td>${num(r[1], 0)}</td></tr>`))}${table(["Bowler", "Wickets"], c.wickets.map((r) => `<tr><td>${esc(r[0])}</td><td>${num(r[1], 0)}</td></tr>`))}</div>`).join("")}</div><p class="hint">From Cricsheet (ODC-BY 1.0).</p>` : ""}`;
  }],
  learn: ["Learn", () => learnPage()],
  bots: ["Strategies", () => {
    if (isUS()) return usBots();
    const o = data.overview;
    return `${scoreboard(o.sessions.filter((s) => s.name !== "practice"))}<h2>Strategies</h2><p class="hint">Rules the computer follows with its own practice money. Copy one into your account to try it yourself.</p>
      <div class="grid g2">${o.sessions.filter((s) => s.name !== "practice").map((s) => `<div class="card"><h3>${esc(botName(s.name))}</h3><div class="mute small">${esc(BOTS[s.name]?.[1] ?? "")}</div>
        <div class="row between"><div class="big">${rs(s.equity)} <span class="${cls(s.ret)}">${pct(s.ret)}</span></div><div class="mute small">Nifty ${pct(s.nifty)} · worst drop ${num(s.worst, 1)}%<br>since ${esc(s.startedOn)}</div></div>
        ${chart("b:" + s.name, s.curve, rs)}
        ${table(["Holds", "Shares", "Gain"], s.positions.map((p) => `<tr><td class="sym">${data.by.has(p.symbol) ? symLink(p.symbol) : esc(p.symbol)}</td><td>${p.qty}</td><td class="${cls(p.gainPct)}">${pct(p.gainPct, 1)}</td></tr>`), "Holds nothing yet.")}
        ${s.pending.length ? `<p class="mute small">Next open: ${s.pending.map((p) => `${esc(p.side)} ${esc(p.symbol)}`).join(", ")}</p>` : ""}
        <form class="copy form" data-bot="${esc(s.name)}"><div class="row two"><input name="amount" type="number" min="1000" inputmode="numeric" placeholder="Rupees to put in" required><button class="primary">Copy into my account</button></div></form></div>`).join("")}</div>
      <h2>Momentum leaders</h2><div class="note-box">These have already risen. It is not a forecast.</div><div class="card">${table(["Stock", "Close", "6 months", "12 months", "Swing", ""], data.leaders.rows.map((r, i) => `<tr><td class="sym">${i + 1}. ${symLink(r.symbol)}</td><td>${num(r.close)}</td><td>${pct(r.ret6, 0)}</td><td>${pct(r.ret12, 0)}</td><td>${num(r.swing, 0)}%</td><td>${buttons(r.symbol)}</td></tr>`))}</div>
      <h2>How well can it predict?</h2><div class="card">${table(["Idea", "What happened", "Verdict"], (o.scorecard?.rows ?? []).map((r) => `<tr><td>${esc(r.what)}</td><td class="why">${esc(r.result)}</td><td><span class="pill ${r.tone === "r" ? "r" : "a"}">${esc(r.verdict)}</span></td></tr>`))}</div>`;
  }],
};

const TABS = ["home", "trade", "stocks", "learn", "risky", "news", "market", "funds", "data", "bots"];
function route() {
  const [page, ...rest] = location.hash.slice(1).split("/");
  return { page: page === "stock" || TABS.includes(page) ? page : "home", id: rest.join("/") };
}
const fundList = () => table(["Fund", "Kind", "Since"], fundHits.map((h) => `<tr><td class="why"><a href="#funds/${h.scheme_code}">${esc(h.scheme_name)}</a></td><td>${esc(h.category_sub)}</td><td>${esc(h.first_date)}</td></tr>`), "No fund found.");

/** Draws the page. A field being typed in is left alone unless `force`. */
function render(force) {
  if (!data) return;
  const { page, id } = route();
  document.body.classList.remove("gate");
  $("#login").hidden = true;
  $("#signout").hidden = false;
  $("#subtitle").textContent = isUS() ? `US market, prices to ${data.us.asOf}, research ${ago(data.us.at)}` : `Research from your computer ${ago(sentAt)}${newsAt ? `, news ${ago(newsAt)}` : ""}`;
  $("#market").hidden = !sets.us;
  $("#market").innerHTML = [["in", "India"], ["us", "US"]].map(([k, t]) => `<button type="button" class="${k === mkt ? "on" : ""}" data-market="${k}">${t}</button>`).join("");
  const tab = page === "stock" ? "stocks" : page;
  $("#nav").innerHTML = TABS.map((k) => `<a href="#${k}" class="${k === tab ? "on" : ""}">${PAGES[k][0]}</a>`).join("");
  $("#toast").textContent = toast;
  $("#toast").hidden = !toast;
  // drawn once, so that an opened lesson stays open while the page refreshes
  if (page === "learn" && $("#learn")) return;
  if (!force && document.activeElement?.matches?.("#view input, #view select")) {
    if ($("#quote")) $("#quote").innerHTML = quoteHtml();
    return;
  }
  const s = page === "stock" ? decodeURIComponent(id) : "";
  if (s && ours(s)) { loadDetail(s); loadPast(s); if (isUS()) loadSec(s); }
  if (!isUS() && (s || page === "funds") || page === "data") needLibrary();
  $("#title").textContent = tick(s) || (page === "news" && id ? "Story" : PAGES[page][0]);
  $("#view").innerHTML = s ? stockPage(s) : page === "news" && id ? newsDetail(id) : PAGES[page][1](decodeURIComponent(id));
  if ($("#market-live")) Market.show(() => rpc("live_map", { shares: window.NIFTY100.map((r) => r[0]) }), (s) => `#stock/${encodeURIComponent(s)}`);
}

/** Prices for every stock a story names, which the account may not be following. */
async function quoteStory(id) {
  const i = data?.impacts.find((x) => x.id === id);
  if (!i) return;
  await Promise.all([...i.up, ...i.down].map((e) => rpc("paper_quote", { s: e.symbol }).then((q) => { acct.quotes[q.symbol] = q; }, () => {})));
  render();
}

let turns = 0;
async function refresh() {
  if (!login || busy) return;
  busy = true;
  try {
    const first = !data;
    if (first || turns % 3 === 0) await loadSnapshot();
    // while the market is open the prices of what is held are asked for every time, not once a minute
    progress("Loading your account");
    // the research is worth showing even when the account cannot be read just now
    await loadAccount(!first && (turns % 3 === 0 || marketOpen())).catch((e) => { if (!first) throw e; toast = `Your account could not be read: ${e.message}`; });
    turns++;
    render();
    if (first) { enter(); rpc("paper_refresh").then(() => loadAccount(false)).then(() => render(), () => {}); }
  } catch (e) {
    if (!gated()) $("#subtitle").textContent = `Could not refresh: ${e.message}`;
    else { data = null; version = ""; login = null; token = ""; $("#login").hidden = false; progress(e.message, true); $("#password").focus(); }
  }
  busy = false;
}
/** Opened from the dashboard on this computer, the US pages can fetch fresh figures, as the India ones do there. */
function localJobs() {
  const box = $("#localjobs");
  if (!["localhost", "127.0.0.1"].includes(location.hostname) || !location.pathname.startsWith("/web") || document.body.classList.contains("embed")) return;
  box.hidden = false;
  box.innerHTML = '<button type="button" data-local="usNews">Get US headlines</button> <button type="button" data-local="usPrices">Download fresh US prices</button> <span class="mute small"></span>';
  const note = box.querySelector("span"), buttons = [...box.querySelectorAll("button")];
  const busyNow = (on) => buttons.forEach((b) => (b.disabled = on));
  const watch = async (id) => {
    const j = await (await fetch(`/api/job?id=${id}`)).json();
    if (j.status === "running") {
      note.textContent = `${j.label}...${j.left ? ` about ${j.left < 90 ? `${j.left} s` : `${Math.round(j.left / 60)} min`} left` : ""}`;
      return void setTimeout(() => watch(id), 2000);
    }
    busyNow(false);
    note.textContent = j.status === "done" ? "Done." : `Failed: ${(j.log || "").trim().split("\n").pop().slice(0, 140)}`;
    turns = 0; // fetch the fresh copy now, not at the next round
    refresh();
  };
  box.addEventListener("click", async (e) => {
    const name = e.target.dataset?.local;
    if (!name) return;
    busyNow(true);
    const r = await (await fetch("/api/job", { method: "POST", body: JSON.stringify({ name }) })).json();
    if (r.error) { busyNow(false); note.textContent = r.error; return; }
    watch(r.id);
  });
}
localJobs();

/** What a page needs fetched when it is opened. */
function enter() {
  const { page, id } = route();
  if (page === "news" && id && !id.startsWith("u:")) quoteStory(id);
  if (page === "trade" && ticket.symbol) setSymbol(ticket.symbol);
}

/* ---------- what you press and type ---------- */
function openTicket(symbol, side) {
  const h = book().holdings.find((x) => x.symbol === symbol);
  Object.assign(ticket, { symbol, side, kind: "market", by: "shares", qty: side === "sell" && h ? String(h.qty) : "", trigger: "" });
  toast = "";
  if (route().page === "trade") { setSymbol(symbol); render(true); } else location.hash = "#trade";
}
/** Shows the other market: its own shares, account, news and pages. */
async function switchMarket(to) {
  if (to === mkt || !sets[to]) return;
  // opened from the dashboard on this computer, India is the dashboard itself
  if (to === "in" && ["localhost", "127.0.0.1"].includes(location.hostname) && location.pathname.startsWith("/web") && !document.body.classList.contains("embed")) {
    localStorage.setItem("market", to);
    return void (location.href = "/");
  }
  mkt = to;
  localStorage.setItem("market", to);
  data = sets[to];
  Object.assign(ticket, { symbol: "", qty: "", trigger: "" });
  Object.assign(screen, { text: "", sort: "day", sector: "" });
  pastText = ""; pastRows = null; toast = "";
  if (route().page === "stock" || route().id) location.hash = "#home";
  await loadAccount(false).catch((err) => { toast = err.message; });
  render(true);
}
document.addEventListener("click", (e) => {
  if (e.target.dataset?.market) return void switchMarket(e.target.dataset.market);
  if (e.target.id === "toast") { toast = ""; e.target.hidden = true; return; }
  const b = e.target.closest("button[data-buy], button[data-sell], button[data-cancel], button[data-star], button[data-sort], button[data-set], button[data-span]");
  if (!b) return;
  const d = b.dataset;
  if (d.buy) openTicket(d.buy, "buy");
  else if (d.sell) openTicket(d.sell, "sell");
  else if (d.set) { ticket[d.set] = d.value; if (d.set === "by") ticket.qty = ""; render(true); }
  else if (d.sort) { screen.sort = d.sort; render(true); }
  else if (d.span) { span = d.span; render(true); }
  else if (d.star) act("paper_star", { p_symbol: d.star, p_on: !acct.watch.includes(d.star) });
  else if (d.cancel && confirm("Cancel this order?")) act("paper_cancel", { p_id: Number(d.cancel) }, "Order cancelled.");
});
document.addEventListener("input", (e) => {
  if (e.target.id === "search") { screen.text = e.target.value; $("#found").innerHTML = screenTable(); return; }
  if (e.target.id === "data-filter") {
    const t = e.target.value.toLowerCase();
    for (const tr of [...$("#data-rows").querySelectorAll("tr")].slice(1)) tr.hidden = !tr.textContent.toLowerCase().includes(t);
    return;
  }
  if (e.target.id === "fund-search" || e.target.id === "past-search") {
    const fund = e.target.id === "fund-search", text = e.target.value;
    if (fund) fundText = text; else pastText = text;
    const n = fund ? ++fundSeq : ++pastSeq;
    // wait until the typing pauses
    setTimeout(async () => {
      if (n !== (fund ? fundSeq : pastSeq)) return;
      const box = () => $(fund ? "#fund-hits" : "#past-rows");
      if (text.trim().length < 3) { if (fund) fundHits = null; else pastRows = null; if (box()) box().hidden = true; return; }
      try {
        const rows = fund ? await rpc("fund_search", { q: text }) : await archive(text);
        if (n !== (fund ? fundSeq : pastSeq)) return;
        if (fund) fundHits = rows; else pastRows = rows;
        if (box()) { box().hidden = false; box().innerHTML = fund ? fundList() : archiveList(rows); }
      } catch (err) { if (box()) { box().hidden = false; box().textContent = err.message; } }
    }, 350);
    return;
  }
  if (e.target.dataset?.x) { exits[e.target.dataset.x] = e.target.value; return; }
  const field = e.target.dataset?.t;
  if (!field) return;
  if (field === "symbol") setSymbol(e.target.value);
  else ticket[field] = e.target.value;
  if (field === "kind") render(true);
  else if ($("#quote")) $("#quote").innerHTML = quoteHtml();
});
document.addEventListener("change", (e) => {
});
document.addEventListener("submit", (e) => {
  if (e.target.id === "login") return;
  e.preventDefault();
  const f = Object.fromEntries(new FormData(e.target));
  if (e.target.id === "exits") {
    const remove = e.submitter?.name === "remove", all = exitable(), list = exits.symbol === "all" || !all.includes(exits.symbol) ? all : [exits.symbol];
    const target = remove ? null : Number(exits.target) || null, stop = remove ? null : Number(exits.stop) || null;
    if (!list.length) toast = "Nothing is held or waiting.";
    else if (!remove && !target && !stop) toast = "Enter a percentage to sell at, or press Remove.";
    else if (confirm(remove ? `Remove automatic selling for ${list.map(tick).join(", ")}?` : `For ${list.length === 1 ? tick(list[0]) : `all ${list.length} shares`}: ${[target ? `sell when ${target}% up` : "", stop ? `stop-loss ${stop}% down` : ""].filter(Boolean).join(", ")}. Practice money.${atOnce(list, target, stop)}`)) {
      document.activeElement?.blur();
      (async () => { for (const s of list) await rpc("paper_exits", { p_symbol: s, p_target: target, p_stop: stop }).catch((err) => { toast = `${tick(s)}: ${err.message}`; }); toast ||= "Done."; await loadAccount(false); render(true); })();
      return;
    }
    return render(true);
  }
  if (e.target.id === "order") {
    const n = ticketQty(), s = ticket.symbol;
    if (!(n >= 1)) { toast = ticket.by === "rupees" ? "That amount buys no share." : "Enter a number of shares."; return render(); }
    const warn = ticket.side === "buy" && flagsOf(s).length ? `\n\nWarnings:\n- ${flagsOf(s).map((f) => f[1]).join("\n- ")}` : "";
    if (!confirm(`${ticket.side === "buy" ? "Buy" : "Sell"} ${n} ${tick(s)} (${ticket.kind}), about ${rs(n * ticketPrice())}? Practice money.${warn}`)) return;
    document.activeElement?.blur();
    act("paper_place", { p_symbol: s, p_side: ticket.side, p_qty: n, p_kind: ticket.kind, p_trigger: Number(ticket.trigger) || null, p_stop: Number(ticket.stop) || null, p_target: Number(ticket.target) || null }).then(() => { ticket.qty = ""; render(true); });
  } else if (e.target.id === "reset") {
    if (confirm(`Erase all your practice trades and start with ${rs(Number(f.amount))}?`)) { document.activeElement?.blur(); act("paper_reset", { p_amount: Number(f.amount), p_market: mkt }, "Started again."); }
  } else if (e.target.dataset.bot) copyBot(e.target.dataset.bot, Number(f.amount));
});
/** Buys what a strategy holds, in the same proportions. */
async function copyBot(name, amount) {
  // the US list is bought in equal parts
  const s = isUS() ? { equity: data.leaders.rows.length, positions: data.leaders.rows.map((r) => ({ symbol: r.symbol, qty: 1 / (priceOf(r.symbol) || r.close), price: priceOf(r.symbol) || r.close })) } : data.overview.sessions.find((x) => x.name === name);
  const total = s.equity, plan = s.positions.map((p) => ({ symbol: p.symbol, qty: Math.floor((amount * (p.qty * p.price)) / total / p.price) })).filter((p) => p.qty >= 1);
  if (!plan.length) { toast = s.positions.length ? "That amount is too small to buy any of its shares." : "It holds nothing at the moment."; return render(true); }
  const flagged = plan.filter((p) => flagsOf(p.symbol).length).map((p) => `${p.symbol}: ${flagsOf(p.symbol)[0][1]}`);
  if (!confirm(`Buy ${plan.map((p) => `${p.qty} ${tick(p.symbol)}`).join(", ")}? Practice money.${flagged.length ? `\n\nWarnings:\n${flagged.join("\n")}` : ""}`)) return;
  document.activeElement?.blur();
  const results = [];
  for (const p of plan) results.push(await rpc("paper_place", { p_symbol: p.symbol, p_side: "buy", p_qty: p.qty }).then((m) => m, (e) => `${p.symbol}: ${e.message}`));
  toast = results.join(" · ").replace(/US:/g, "");
  await loadAccount(false);
  render(true);
}

const signOut = () => location.reload();
$("#login").addEventListener("submit", (e) => {
  e.preventDefault();
  const user = $("#username").value.trim().toLowerCase(), password = $("#password").value;
  if (!user || !password) { progress("Enter the username and the password.", true); $(user ? "#password" : "#username").focus(); return; }
  login = { user, password };
  $("#password").value = "";
  progress("Checking your login");
  refresh();
});
$("#reveal").addEventListener("click", () => {
  const box = $("#password"), show = box.type === "password";
  box.type = show ? "text" : "password";
  $("#reveal").textContent = show ? "Hide" : "Show";
  $("#reveal").setAttribute("aria-pressed", String(show));
});
for (const kind of ["keydown", "keyup"]) $("#password").addEventListener(kind, (e) => { $("#caps").hidden = !e.getModifierState?.("CapsLock"); });
$("#signout").addEventListener("click", signOut);
window.addEventListener("hashchange", () => { toast = ""; document.activeElement?.blur(); render(); enter(); window.scrollTo(0, 0); });
// a phone left in a pocket should not stay signed in
let hiddenAt = 0;
document.addEventListener("visibilitychange", () => {
  if (document.hidden) hiddenAt = Date.now();
  else if (data && hiddenAt && Date.now() - hiddenAt > 15 * 60000) signOut();
  else refresh();
});
setInterval(() => { if (!document.hidden) refresh(); }, 20000);

if (new URLSearchParams(location.search).has("embed")) document.body.classList.add("embed");
// opened from the dashboard on this computer: it already knows the login
if (["localhost", "127.0.0.1"].includes(location.hostname) && location.pathname.startsWith("/web")) {
  fetch("/api/weblogin").then((r) => (r.ok ? r.json() : null)).then((known) => {
    if (!known) return;
    login = known;
    $("#signout").style.display = "none";
    progress("Signing in with this computer's login");
    refresh();
  }).catch(() => {});
}
