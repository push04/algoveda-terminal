"use strict";
/* Algoveda for the phone. The account, prices, orders and news live in the online database, which works with every
   computer off. The research lists are whatever the computer last sent. Practice money only. */
const $ = (s) => document.querySelector(s);
const phone = window.Phone; // the installed app; absent in a browser
const DEFAULTS = { lang: "en", theme: "auto", hide: false, lock: false, on: true, fills: true, moves: true, movePct: 3, news: true, events: true, daily: true, lists: true, picks: true, instant: false, alerts: [] };
let prefs = { ...DEFAULTS, ...JSON.parse(localStorage.getItem("prefs") || "{}") };
const keep = () => { localStorage.setItem("prefs", JSON.stringify(prefs)); phone?.setSettings(JSON.stringify(prefs)); };

/* ---------- words and figures ---------- */
const t = (s, ...a) => ((prefs.lang === "hi" && HI[s]) || s).replace(/\{(\d)\}/g, (_, i) => a[i]);
const said = (m) => (prefs.lang === "hi" ? SAID.reduce((out, [from, to]) => out.replace(from, to), String(m)) : String(m));
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const num = (n, d = 2) => (n == null || !isFinite(n) ? "–" : Number(n).toLocaleString("en-IN", { minimumFractionDigits: d, maximumFractionDigits: d }));
const rs = (v, d = 0) => (v == null || !isFinite(v) ? "–" : `${v < 0 ? "−" : ""}₹${num(Math.abs(v), d)}`);
const money = (v, d = 0) => (prefs.hide ? "₹ ••••" : rs(v, d)); // the user's own money, which can be hidden
const gain = (v, d = 0) => (prefs.hide ? "₹ ••••" : (v > 0 ? "+" : "") + rs(v, d));
const pct = (n) => (n == null || !isFinite(n) ? "–" : `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n).toFixed(2)}%`);
const cls = (n) => (n > 0 ? "pos" : n < 0 ? "neg" : "mute");
const ago = (at) => { const m = Math.max(0, Math.round((Date.now() - Date.parse(at)) / 60000)); return m < 1 ? t("just now") : m < 60 ? t("{0} min ago", m) : m < 1440 ? t("{0} h ago", Math.round(m / 60)) : t("{0} d ago", Math.round(m / 1440)); };
const day = (x) => new Date(x).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const shortDay = (x) => new Date(x).toLocaleDateString(prefs.lang === "hi" ? "hi-IN" : "en-IN", { day: "numeric", month: "short", year: "2-digit" });
const FEE = 0.0012;

const PATHS = {
  home: "M4 11l8-7 8 7M6 9.5V20h12V9.5", portfolio: "M4 8h16v11H4zM9 8V5h6v3", trade: "M8 5v14M4 15l4 4 4-4M16 19V5M12 9l4-4 4 4",
  ideas: "M4 6h16M4 12h16M4 18h10", news: "M5 5h14v14H5zM8 9h8M8 12h8M8 15h5",
  grid: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
  gear: "M4 7h10M18 7h2M4 17h2M10 17h10M16 5v4M8 15v4", eye: "M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6zM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z",
  eyeoff: "M4 4l16 16M9.5 6.3A10 10 0 0 1 12 6c6.5 0 10 6 10 6a17 17 0 0 1-3 3.6M6.3 8A17 17 0 0 0 2 12s3.5 6 10 6a10 10 0 0 0 3.3-.5", back: "M15 5l-7 7 7 7",
};
const icon = (name) => `<svg class="ic" viewBox="0 0 24 24"><path d="${PATHS[name]}"/></svg>`;
/* The mark: an A whose crossbar is a price breaking upward. */
const logo = (klass) => `<svg class="${klass}" ${klass === "logo" ? "" : 'id="mark"'} viewBox="0 0 48 48" fill="none" stroke-linecap="square" stroke-linejoin="miter">
  <path class="a" d="M9 41L24 8l15 33" stroke="var(--text)" stroke-width="4.5"/><path class="b" d="M13 33l9-8 6 4 14-13" stroke="var(--accent)" stroke-width="4.5"/></svg>`;
const TABS = [["home", "Home"], ["portfolio", "Portfolio"], ["trade", "Trade"], ["ideas", "Ideas"], ["news", "News"]];
const SHADES = ["var(--text)", "var(--accent)", "#7d8a99", "#a3785c", "#5f7f6d", "var(--line)"];

let tab = "home", part = "holdings", newsPart = "mine", ideasPart = "lists", board = null, data = null, stocks = null, facts = new Map();
let token = "", loading = false, query = "", sort = "up", news = [], seenTab = "";
let events = [], holidays = [], mood = null, moodAt = 0, month = "", picked = "", shareNse = null, holdSort = "value", side = "", feed = null, indices = [], day1 = [], liveAt = 0;
let acct = { account: null, orders: [], quotes: {}, history: [], watch: [] };

/* ---------- kept on the phone ---------- */
// the research is locked with a key made from the password; the phone keeps only that key, which cannot be read back
function store(mode, run) {
  return new Promise((done, fail) => {
    const open = indexedDB.open("algoveda", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("keys");
    open.onerror = () => fail(open.error);
    open.onsuccess = () => { const q = run(open.result.transaction("keys", mode).objectStore("keys")); q.onsuccess = () => done(q.result); q.onerror = () => fail(q.error); };
  });
}
const bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const baseKey = (secret) => crypto.subtle.importKey("raw", new TextEncoder().encode(secret), "PBKDF2", false, ["deriveKey"]);
async function unlock(row, base) {
  const key = await crypto.subtle.deriveKey({ name: "PBKDF2", salt: bytes(row.salt), iterations: 600000, hash: "SHA-256" }, base, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
  const zipped = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes(row.iv) }, key, bytes(row.data));
  return new Response(new Blob([zipped]).stream().pipeThrough(new DecompressionStream("gzip"))).json();
}

/* ---------- the database ---------- */
async function ask(path, options) {
  const { url, key } = window.ALGOVEDA;
  try { return await fetch(url + path, { ...options, headers: { apikey: key, "Content-Type": "application/json", ...options.headers }, signal: AbortSignal.timeout(45000) }); }
  catch { throw new Error(t("No connection. Check the internet.")); }
}
async function grant(type, body) {
  const res = await ask(`/auth/v1/token?grant_type=${type}`, { method: "POST", headers: {}, body: JSON.stringify(body) });
  if (res.ok) return res.json();
  if (res.status === 429) throw new Error(t("Too many tries. Wait a minute."));
  // only a refused sign-in is the end of it: a server having a bad minute must not sign anyone out
  if (![400, 401, 403].includes(res.status)) throw new Error(t("The server did not answer. Trying again shortly."));
  throw new Error(type === "password" ? t("Wrong username or password.") : "signed-out");
}
function hold(answer) { token = answer.access_token; localStorage.setItem("refresh", answer.refresh_token); }
let renewing = null;
let session = 0; // goes up at each sign-out, so that answers still on the way are thrown away
const renew = () => {
  const mine = session;
  return (renewing ??= grant("refresh_token", { refresh_token: localStorage.getItem("refresh") }).then((a) => { if (mine === session) hold(a); }).finally(() => (renewing = null)));
};
/* asking these a second time changes nothing; an order is never sent twice */
const READS = /^rpc\/(paper_quote|paper_bars|paper_intraday|stock_why|stocks_all|live_map|live_board|live_fresh|live_feed)$/;
async function api(path, body) {
  if (!token) await renew();
  const send = () => ask(`/rest/v1/${path}`, { method: body ? "POST" : "GET", cache: "no-store", headers: { Authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
  let res = await send();
  if (res.status === 401) { await renew(); res = await send(); }
  // the database now and then gives up on a question while it is busy: ask once more
  if (res.status >= 500 && (!body || READS.test(path))) { await new Promise((done) => setTimeout(done, 1500)); res = await send(); }
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).message || `Error ${res.status}`);
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}
const rpc = (fn, args = {}) => api(`rpc/${fn}`, args);

async function signIn(user, password) {
  const name = user.trim().toLowerCase(), login = { email: `${name}@algoveda.example.com`, password };
  const answer = await grant("password", login);
  const own = `${name}\n${password}`, sealed = answer.user?.app_metadata?.key;
  const secret = sealed ? await unlock(sealed, await baseKey(own)) : own;
  const key = await baseKey(secret);
  await store("readwrite", (s) => s.put(key, "data"));
  hold(answer);
  // price alerts belong to the account, not to the phone
  localStorage.setItem("user", name);
  prefs.alerts = JSON.parse(localStorage.getItem(`alerts:${name}`) || "[]");
  keep();
  // the background checker gets a sign-in of its own, so the two never spend each other's one-time token
  if (phone) { const other = await grant("password", login); phone.setSession(window.ALGOVEDA.url, window.ALGOVEDA.key, other.refresh_token); keep(); phone.askNotifications(); }
}
function signOut() {
  const name = localStorage.getItem("user");
  if (name) localStorage.setItem(`alerts:${name}`, JSON.stringify(prefs.alerts));
  prefs.alerts = [];
  keep();
  session++;
  news = []; events = []; holidays = []; indices = []; month = picked = query = past = "";
  feed = mood = board = calls = pastRows = null; liveAt = moodAt = callsAt = researchAt = 0; byName = null; tab = "home"; part = "holdings";
  whys.clear(); companies.clear(); navs.clear();
  library = market = pc = fundHits = null; marketAt = pcAt = botAt = 0; bot = null; fundText = filter = ""; morePart = "bot";
  localStorage.removeItem("refresh");
  store("readwrite", (s) => s.clear()).catch(() => {});
  phone?.clear();
  token = ""; data = null; acct = { account: null, orders: [], quotes: {}, history: [], watch: [] }; $("#confirm")?.remove(); closeSheet(); showSignIn();
}

async function loadAccount() {
  const mine = session;
  await rpc("paper_refresh").catch(() => {});
  const [account, orders, quotes, history, watch] = await Promise.all([
    api("paper_account?select=*&id=eq.1"), api("paper_orders?select=*&order=id.desc&limit=1000"), api("paper_quotes?select=*"),
    api("paper_history?select=*&order=day&market=eq.in"), api("paper_watch?select=symbol"),
  ]);
  if (mine !== session) return;
  const ours = (x) => !x.symbol.startsWith("US:");
  acct = { account: account[0], orders: orders.filter(ours), quotes: Object.fromEntries(quotes.map((q) => [q.symbol, q])), history, watch: watch.filter(ours).map((w) => w.symbol) };
  board = await rpc("live_board").catch(() => board);
}
/** Headlines, filings and index charts: read afresh by the database if they are more than two minutes old. */
async function loadLive() {
  const [fresh, map] = await Promise.all([rpc("live_fresh").catch(() => rpc("live_feed").catch(() => feed)), rpc("live_map", { shares: [] }).catch(() => null)]);
  feed = fresh ?? feed;
  indices = map?.indices ?? indices;
  const from = day(Date.now());
  [events, holidays] = await Promise.all([api(`stock_events?select=*&day=gte.${from}&order=day&limit=1000`).catch(() => events), api("market_holidays?select=*&order=day").catch(() => holidays)]);
  if (phone && Date.now() - moodAt > 600000) { moodAt = Date.now(); nse("eod", "get_market_mood", { date: "" }).then((m) => { mood = m; if (tab === "home" && !document.activeElement?.matches("input")) render(); }, () => {}); }
  const mine = [...new Set([...book().holdings.map((h) => h.symbol), ...acct.watch])];
  news = mine.length ? await api(`stock_news?symbol=in.(${mine.map((s) => encodeURIComponent(`"${s}"`)).join(",")})&select=symbol,at,kind,title,url&order=at.desc&limit=60`).catch(() => news) : [];
}
let researchAt = 0, stocksAt = 0;
async function loadResearch() {
  const mine = session;
  // the share list is large: a few times a day is enough, but an empty answer is asked for again
  const wanted = !stocks?.length || Date.now() - stocksAt > 3 * 3600000;
  const [head, listed, base] = await Promise.all([api("site_snapshot?select=updated_at&id=eq.1"), wanted ? rpc("stocks_all").catch(() => null) : null, store("readonly", (s) => s.get("data"))]);
  if (mine !== session) return;
  if (listed?.length) {
    stocks = listed.map(([symbol, name, close, move, m1, m6, y1, high, mcap, pe, sector, deliv, turnover, on, industry]) => ({ symbol, name, close, move, m1, m6, y1, high, mcap, pe, sector: industry || sector, deliv, turnover, on }));
    facts = new Map(stocks.map((s) => [s.symbol, s]));
    stocksAt = Date.now(); byName = null;
  }
  // the research is fetched whole only when the computer has sent a newer one
  if (head[0] && base && data?.sentAt !== head[0].updated_at) {
    const rows = await api("site_snapshot?select=*&id=eq.1");
    const opened = rows[0] ? await unlock(rows[0], base).catch(() => null) : null;
    if (mine === session && opened) data = { ...opened, sentAt: rows[0].updated_at };
  }
  researchAt = Date.now();
}

/* NSE's official MCP server does not answer web pages, so the installed app asks it from the phone itself. */
const asked = new Map();
let asks = 0;
function nse(server, tool, args) {
  if (!phone) return Promise.reject(new Error("no phone"));
  return new Promise((done, fail) => {
    const id = ++asks;
    asked.set(id, { done, fail });
    setTimeout(() => window.nseReply(id, ""), 25000);
    phone.nse(id, server, tool, JSON.stringify(args));
  });
}
window.nseReply = (id, text) => {
  const wait = asked.get(id);
  if (!wait) return;
  asked.delete(id);
  try { wait.done(JSON.parse(text)); } catch (e) { wait.fail(e); }
};

/* ---------- words explained ---------- */
const WORDS = {
  pe: ["P/E", "The share price divided by one year's profit per share. 20 means you pay ₹20 for every ₹1 the company earns in a year. Compare it with companies in the same business. A low number is not always a bargain.", "शेयर के भाव को साल के प्रति-शेयर मुनाफ़े से भाग दें। 20 का मतलब है कि कंपनी साल में जो ₹1 कमाती है, उसके लिए आप ₹20 दे रहे हैं। इसकी तुलना उसी कारोबार की कंपनियों से करें। कम संख्या हमेशा सस्ता सौदा नहीं होती।"],
  vix: ["Fear index (VIX)", "How big a swing the market expects over the next month, worked out from option prices. About 12 is calm; above 20 is nervous. It says how much prices may move, not which way.", "अगले एक महीने में बाज़ार में कितने उतार-चढ़ाव की उम्मीद है, जो ऑप्शन के भाव से निकलती है। लगभग 12 यानी शांति, 20 से ऊपर यानी घबराहट। यह बताता है कि भाव कितना हिल सकते हैं, किस तरफ़ नहीं।"],
  stop: ["Stop-loss", "A limit on your loss. With 3%, the shares are sold by themselves once the price is 3% under what you paid. The price is checked every minute, so after a sudden fall the sale can be lower than that.", "नुक़सान की एक सीमा। 3% रखें तो भाव आपके ख़रीद भाव से 3% नीचे आते ही शेयर अपने आप बिक जाते हैं। भाव हर मिनट देखा जाता है, इसलिए अचानक गिरावट में बिक्री उससे भी नीचे हो सकती है।"],
  support: ["Support", "A price the share fell to and turned back up from more than once in the last year. It can break.", "वह भाव जहाँ तक गिरकर शेयर पिछले एक साल में एक से ज़्यादा बार वापस चढ़ा। यह टूट भी सकता है।"],
  resistance: ["Resistance", "A price the share rose to and turned back down from more than once in the last year. It can be crossed.", "वह भाव जहाँ तक चढ़कर शेयर पिछले एक साल में एक से ज़्यादा बार वापस गिरा। यह पार भी हो सकता है।"],
  delivery: ["Delivery", "Of the shares traded that day, the part buyers kept rather than selling the same day. A high figure means more buyers stayed.", "उस दिन जितने शेयरों का सौदा हुआ, उनमें से कितने ख़रीदारों ने उसी दिन बेचने के बजाय अपने पास रखे। ज़्यादा आँकड़ा यानी ज़्यादा ख़रीदार टिके।"],
  size: ["Company size", "What all the company's shares are worth together, in crore rupees. Small companies usually swing much more than large ones.", "कंपनी के सारे शेयरों की कुल कीमत, करोड़ रुपये में। छोटी कंपनियों के भाव आम तौर पर बड़ी कंपनियों से बहुत ज़्यादा हिलते हैं।"],
  yearhigh: ["From year high", "How far the price is below its highest of the last year.", "पिछले एक साल के सबसे ऊँचे भाव से अभी का भाव कितना नीचे है।"],
  nifty: ["Nifty", "One number for 50 of the largest companies on NSE. It is the usual measure of how the market did.", "NSE की 50 सबसे बड़ी कंपनियों की एक संख्या। बाज़ार कैसा रहा, यह आम तौर पर इसी से मापा जाता है।"],
  sensex: ["Sensex", "One number for 30 of the largest companies on BSE.", "BSE की 30 सबसे बड़ी कंपनियों की एक संख्या।"],
  rsi: ["RSI, 14 days", "Compares the size of recent rises with recent falls, from 0 to 100. Above 70 means it has risen fast lately, below 30 that it has fallen fast. It can stay there for weeks.", "हाल की बढ़त और गिरावट की तुलना, 0 से 100 तक। 70 से ऊपर यानी हाल में तेज़ी से चढ़ा है, 30 से नीचे यानी तेज़ी से गिरा है। यह हफ़्तों तक वहीं रह सकता है।"],
  limit: ["Limit order", "Buys only at your price or lower, sells only at your price or higher. It waits until then, and may never fill.", "सिर्फ़ आपके भाव या उससे सस्ते में ख़रीदता है, आपके भाव या उससे महँगे में बेचता है। तब तक इंतज़ार करता है, और हो सकता है कभी पूरा न हो।"],
  trigger: ["Stop order", "Waits until the price reaches your figure, then trades at whatever the price is: to buy once it has risen to it, or to sell once it has fallen to it.", "भाव आपके आँकड़े तक पहुँचने का इंतज़ार करता है, फिर उस समय के भाव पर सौदा होता है: चढ़कर पहुँचने पर ख़रीद, गिरकर पहुँचने पर बिक्री।"],
  charges: ["Charges paid", "What buying and selling costs: brokerage, taxes and exchange fees. Here it is counted at 0.12% of each order, so trading often costs more.", "ख़रीदने और बेचने का ख़र्च: दलाली, टैक्स और एक्सचेंज शुल्क। यहाँ हर ऑर्डर पर 0.12% गिना जाता है, इसलिए बार-बार ट्रेड करने में ज़्यादा ख़र्च होता है।"],
  exdate: ["Ex date", "From this day a new buyer does not get the dividend, split or bonus. The price usually drops by about what is given away, so that fall is not a loss by itself.", "इस दिन से ख़रीदने वाले को डिविडेंड, स्प्लिट या बोनस नहीं मिलता। भाव आम तौर पर उतना ही गिरता है जितना बाँटा जाता है, इसलिए वह गिरावट अपने आप में नुक़सान नहीं है।"],
};
const word = (key, html) => `<span class="word" data-word="${key}">${html ?? t(WORDS[key][0])}</span>`;
function explain(key) {
  const [name, en, hi] = WORDS[key];
  tell(`<h3>${t(name)}</h3><p class="gap">${prefs.lang === "hi" ? hi : en}</p>`);
}

/* ---------- why a share moved ---------- */
const BIG = 2; // per cent in a day
const whys = new Map();
/** One share's filings and headlines, asked for again after ten minutes. Answers null until they arrive. */
function why(symbol) {
  const kept = whys.get(symbol);
  if (!kept || Date.now() - kept.at > 600000) {
    const next = { at: Date.now(), items: kept?.items ?? null };
    whys.set(symbol, next);
    rpc("stock_why", { s: symbol }).then((items) => { next.items = items ?? []; }, () => { next.items = next.items ?? false; })
      .then(() => { if (open === symbol && !side && !drag && !document.activeElement?.matches("input")) drawStock(); else if (!open && tab === "home" && !document.activeElement?.matches("input")) render(); });
  }
  return whys.get(symbol).items;
}
/** What was out between the close before the move and now; filings first, then headlines that speak of the share. */
function since(symbol, items) {
  const at = acct.quotes[symbol]?.market_at;
  let d = new Date(`${day(at ?? Date.now())}T12:00:00+05:30`);
  do d = new Date(d - 86400000); while ([0, 6].includes(d.getUTCDay()) || holidays.some((x) => x.day === day(d)));
  const from = Date.parse(`${day(d)}T15:30:00+05:30`);
  const rank = (n) => (n.kind === "filing" ? 0 : /share|stock|price|surg|jump|rall|gain|fall|drop|slump|crash|result|order|contract|profit|stake|deal|upgrade|downgrade|target/i.test(n.title) ? 1 : 2);
  const inside = items.filter((n) => Date.parse(n.at) >= from).sort((a, b) => rank(a) - rank(b) || Date.parse(b.at) - Date.parse(a.at));
  return { inside, before: items.filter((n) => Date.parse(n.at) < from) };
}
/** Facts of the day that bear on a move: what the company had set for it, and which way the whole market went. */
function context(symbol) {
  const q = acct.quotes[symbol], on = day(q?.market_at ?? Date.now()), move = moveOf(symbol), out = [];
  for (const e of events.filter((e) => e.symbol === symbol && e.day === on && e.kind !== "meeting" && e.kind !== "other"))
    out.push(e.kind === "results" ? t("Results are due today.") : `${t("Today is the {0} date: {1}", word("exdate", t("Ex date")), esc(e.detail))}`);
  const nifty = indices.find((i) => i.key === "^NSEI")?.pct ?? board?.nifty?.change;
  if (nifty != null && Math.abs(nifty) >= 1 && Math.sign(nifty) === Math.sign(move)) out.push(t("The whole market moved the same way: {0} {1}.", word("nifty"), pct(nifty)));
  return out;
}
/** The line under a big mover on Home. */
function whyLine(symbol) {
  if (!(Math.abs(moveOf(symbol)) >= BIG)) return "";
  const items = why(symbol), facts_ = context(symbol);
  const top = items ? since(symbol, items).inside[0] : null;
  const text = facts_[0] ?? (top ? esc(top.title) : items === null ? t("Looking for news…") : items === false ? t("News could not be read just now.") : t("No filing or headline since the last close."));
  return `<button class="why" data-stock="${esc(symbol)}"><i>${t("Why?")}</i><span>${text}</span></button>`;
}
/** The same at the top of a share's own page, with the sources. */
function whyBlock(symbol) {
  const move = moveOf(symbol);
  if (!(Math.abs(move) >= BIG)) return "";
  const items = why(symbol), facts_ = context(symbol), found = items ? since(symbol, items) : null;
  const story = (n) => link(n.url, `<small>${n.kind === "filing" ? t("Company filing") : esc(n.source)} · ${ago(n.at)}</small><b>${esc(n.title)}</b>`);
  return `<h2>${t("Why did it move?")}</h2>${facts_.map((f) => `<p class="fact">${f}</p>`).join("")}
    ${items === null ? `<div class="skel"></div>` : items === false ? `<p class="empty">${t("News could not be read just now.")}</p>`
      : found.inside.length ? found.inside.slice(0, 3).map(story).join("")
      : `<p class="empty">${t("No filing or headline since the last close.")}</p>${found.before.length ? `<p class="mute gap" style="font-size:12.5px">${t("From before that:")}</p>${found.before.slice(0, 2).map(story).join("")}` : ""}`}
    <p class="mute gap" style="font-size:12px">${t("These came out around the move. They may not be the reason.")}</p>`;
}

/* ---------- the figures ---------- */
const quoteOf = (s) => { const q = acct.quotes[s], on = facts.get(s)?.on; return q && (!on || !q.market_at || day(q.market_at) >= on) ? q : null; };
const priceOf = (s) => Number(quoteOf(s)?.price ?? facts.get(s)?.close);
const moveOf = (s) => { const q = quoteOf(s); return q?.prev > 0 ? (q.price / q.prev - 1) * 100 : facts.get(s)?.move; };
const nameOf = (s) => facts.get(s)?.name ?? "";
const plain = (name) => String(name).toUpperCase().replace(/\b(LIMITED|LTD)\b/g, "").replace(/[^A-Z0-9]/g, "");
let byName = null;
/** The exchange names a company in its filings; the app shows its symbol. */
const symbolOf = (company) => (byName ??= stocks?.length ? new Map(stocks.map((s) => [plain(s.name), s.symbol])) : null)?.get(plain(company));
const clock = (at) => new Date(at * 1000).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" });
/** Indian market hours, holidays aside. */
function trading() {
  const [wd, h, m] = new Intl.DateTimeFormat("en-US", { weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Asia/Kolkata" }).format(new Date()).split(/[ :]/);
  const at = Number(h) * 60 + Number(m);
  return !/Sat|Sun/.test(wd) && !holidays.some((x) => x.day === day(Date.now())) && at >= 540 && at <= 945;
}
/** What a holding made today: from yesterday's close, or from the price paid for any bought today. */
function dayGain(symbol, held, price) {
  const q = acct.quotes[symbol], now = day(Date.now());
  if (!(q?.prev > 0) || !q.market_at || day(q.market_at) !== now) return 0;
  let fresh = 0, paid = 0;
  for (const o of acct.orders) if (o.symbol === symbol && o.side === "buy" && o.status === "filled" && o.price > 0 && day(o.filled_at) === now) { fresh += o.qty; paid += o.qty * o.price; }
  const counted = Math.min(fresh, held);
  return held * price - (held - counted) * q.prev - (fresh ? (paid / fresh) * counted : 0);
}
function book() {
  const seen = new Map();
  for (const o of acct.orders.filter((o) => o.status === "filled").sort((a, b) => a.filled_at.localeCompare(b.filled_at) || a.id - b.id)) {
    const x = seen.get(o.symbol) ?? { symbol: o.symbol, bought: 0, paid: 0, sold: 0, held: 0, cost: 0, booked: 0, sale: null };
    const value = o.qty * o.price, fee = Number(o.charges);
    if (o.side === "buy") { x.bought += o.qty; x.paid += value + fee; x.held += o.qty; x.cost += value + fee; }
    else if (x.held > 0) { const was = (x.cost / x.held) * o.qty; x.sold += o.qty; x.booked += value - fee - was; x.cost -= was; x.held -= o.qty; x.sale = o; }
    seen.set(o.symbol, x);
  }
  const all = [...seen.values()].map((x) => {
    const price = priceOf(x.symbol) || (x.held ? x.cost / x.held : 0), value = x.held * price, open = x.held ? value - x.cost : 0;
    return { ...x, price, value, open, total: x.booked + open, today: x.held ? dayGain(x.symbol, x.held, price) : 0 };
  });
  const holdings = all.filter((x) => x.held > 0).sort((a, b) => b.value - a.value);
  const cash = Number(acct.account?.cash ?? 0), start = Number(acct.account?.start ?? 0), invested = holdings.reduce((s, x) => s + x.value, 0);
  // the whole account since the last close: this counts what was sold and the charges, which the shares alone miss
  const before = acct.history.filter((h) => h.day < day(Date.now())).at(-1);
  return { all: all.sort((a, b) => b.total - a.total), holdings, cash, start, invested, worth: cash + invested, today: cash + invested - Number(before?.equity ?? start) };
}
const waiting = () => acct.orders.filter((o) => o.status === "open");
/** Prices a share has turned back from twice or more in a year, from closing prices; the same rule as the dashboard. */
function levels(closes) {
  let x = closes.slice(-252);
  let cut = 0;
  for (let i = 1; i < x.length; i++) if (Math.abs(x[i] / x[i - 1] - 1) > 0.3) cut = i;
  x = x.slice(cut);
  const turns = [];
  for (let i = 5; i < x.length - 5; i++) { const near = x.slice(i - 5, i + 6); if (x[i] === Math.max(...near) || x[i] === Math.min(...near)) turns.push({ v: x[i], at: i }); }
  const zones = [];
  for (const u of turns.sort((a, b) => a.v - b.v)) { const z = zones.at(-1); if (z && u.v <= z[0].v * 1.02) z.push(u); else zones.push([u]); }
  const held = zones.filter((z) => z.map((u) => u.at).sort((a, b) => a - b).filter((d, i, all) => !i || d - all[i - 1] > 5).length >= 2).map((z) => z.reduce((s, u) => s + u.v, 0) / z.length);
  const last = x.at(-1);
  return { support: held.filter((v) => v < last).at(-1), resistance: held.find((v) => v > last) };
}

/** How the selling has gone so far, one line per completed sale. */
function record() {
  const held = new Map(), sales = [];
  let charges = 0;
  for (const o of acct.orders.filter((o) => o.status === "filled").sort((a, b) => a.filled_at.localeCompare(b.filled_at) || a.id - b.id)) {
    const x = held.get(o.symbol) ?? { qty: 0, cost: 0 }, fee = Number(o.charges);
    charges += fee;
    if (o.side === "buy") { x.qty += o.qty; x.cost += o.qty * o.price + fee; }
    else if (x.qty > 0) { const was = (x.cost / x.qty) * o.qty; sales.push(o.qty * o.price - fee - was); x.cost -= was; x.qty -= o.qty; }
    held.set(o.symbol, x);
  }
  if (!sales.length) return "";
  const wins = sales.filter((v) => v > 0), losses = sales.filter((v) => v <= 0), mean = (l) => (l.length ? l.reduce((a, v) => a + v, 0) / l.length : 0);
  const cell = (label, value, klass = "") => `<div><span class="label">${label === "Charges paid" ? word("charges") : t(label)}</span><b class="${klass}">${value}</b></div>`;
  return `<h2>${t("Your selling record")}</h2><div class="stats" style="margin-top:4px">${cell("Sales in profit", `${wins.length} / ${sales.length}`)}${cell("Charges paid", money(charges))}${cell("Average gain", gain(mean(wins)), "pos")}${cell("Average loss", gain(mean(losses)), "neg")}</div>`;
}
function exportHistory() {
  const rows = acct.orders.filter((o) => o.status === "filled").map((o) => [day(o.filled_at), o.symbol, o.side, o.qty, o.price, o.charges].join(","));
  const text = ["date,symbol,side,qty,price,charges", ...rows].join("\n");
  if (phone) phone.share(text); else navigator.share?.({ text });
}

/* ---------- what is coming, and the calendar ---------- */
const KIND = { results: "Results", dividend: "Dividend", split: "Share split", bonus: "Bonus issue", rights: "Rights issue", meeting: "Board meeting", other: "Corporate action" };
const eventRow = (e, held) => `<button class="row" data-stock="${esc(e.symbol)}"><span><b>${esc(e.symbol)} · ${t(KIND[e.kind] ?? "Corporate action")}</b><small>${esc(e.detail)}</small>
  ${held && (e.kind === "split" || e.kind === "bonus") ? `<small class="neg">${t("The price will drop on that day. Your shares, average price, stop-loss and target are adjusted to match.")}</small>` : ""}</span><span class="r"><b>${shortDay(e.day)}</b></span></button>`;
/** Profit or loss of each day the market was open, from the account's value at the end of each. */
function daily() {
  let before = Number(acct.account?.start ?? 0);
  const out = new Map();
  for (const h of acct.history) { out.set(h.day, Number(h.equity) - before); before = Number(h.equity); }
  return out;
}
const small = (v) => (prefs.hide ? "••" : `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v) >= 1000 ? `${(Math.abs(v) / 1000).toFixed(1)}k` : Math.abs(v).toFixed(0)}`);
function calendar() {
  const days = daily(), first = acct.history[0]?.day.slice(0, 7), now = day(Date.now()).slice(0, 7);
  if (!first) return "";
  month = month || now;
  const [y, m] = month.split("-").map(Number), count = new Date(Date.UTC(y, m, 0)).getUTCDate(), lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7;
  const shift = (by) => new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
  const name = new Date(Date.UTC(y, m - 1, 15)).toLocaleDateString(prefs.lang === "hi" ? "hi-IN" : "en-IN", { month: "long", year: "numeric" });
  const total = [...days].filter(([d]) => d.startsWith(month)).reduce((a, [, v]) => a + v, 0), peak = Math.max(1, ...[...days.values()].map(Math.abs));
  const cells = Array.from({ length: count }, (_, i) => {
    const d = `${month}-${String(i + 1).padStart(2, "0")}`, v = days.get(d), off = [0, 6].includes(new Date(`${d}T12:00:00Z`).getUTCDay()), holiday = holidays.find((x) => x.day === d);
    const shade = v && !off && !holiday ? `background:color-mix(in srgb, var(--${v > 0 ? "up" : "down"}) ${Math.round(12 + (Math.abs(v) / peak) * 38)}%, transparent)` : "";
    return `<button class="cell ${off || holiday ? "off" : ""} ${picked === d ? "on" : ""}" style="${shade}" data-day="${d}"><span>${i + 1}</span><b>${v != null && !off && !holiday ? small(v) : holiday ? "•" : ""}</b></button>`;
  });
  const chosen = picked.startsWith(month) ? picked : "", holiday = holidays.find((x) => x.day === chosen);
  return `<h2>${t("Profit by day")}</h2><div class="calhead"><button class="link" data-month="${shift(-1)}" ${month <= first ? "disabled" : ""}>‹</button><span><b>${name}</b> <span class="${cls(total)}">${gain(total)}</span></span><button class="link" data-month="${shift(1)}" ${month >= now ? "disabled" : ""}>›</button></div>
    <div class="cal">${["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].map((d) => `<i>${t(d)}</i>`).join("")}${"<span></span>".repeat(lead)}${cells.join("")}</div>
    ${chosen ? `<p class="gap">${shortDay(chosen)}: ${holiday ? `${t("Market holiday")}, ${esc(holiday.name)}` : days.has(chosen) ? `<span class="${cls(days.get(chosen))}">${gain(days.get(chosen), 2)}</span>` : t("No record for this day.")}</p>` : ""}`;
}

/* ---------- pieces ---------- */
let charts = {};
/** A line chart you can drag a finger along. */
function chart(id, values, labels, height = 130, marks = [], still = false) {
  if (values.length < 2) return `<p class="empty">${t("The chart appears after two days of figures.")}</p>`;
  charts[id] = { values, labels };
  const all = [...values, ...marks], lo = Math.min(...all), hi = Math.max(...all), span = hi - lo || 1;
  const y = (v) => (height - 4 - ((v - lo) / span) * (height - 8)).toFixed(1);
  const line = values.map((v, i) => `${((i / (values.length - 1)) * 600).toFixed(1)},${y(v)}`).join(" ");
  const colour = `var(--${values.at(-1) >= values[0] ? "up" : "down"})`;
  return `<div class="chart" data-chart="${id}"><svg class="spark ${still ? "still" : ""}" viewBox="0 0 600 ${height}" preserveAspectRatio="none" style="height:${height}px">
    ${marks.map((v) => `<line class="lv" x1="0" x2="600" y1="${y(v)}" y2="${y(v)}" vector-effect="non-scaling-stroke"/>`).join("")}
    <polyline class="line" points="${line}" stroke="${colour}" vector-effect="non-scaling-stroke"/></svg></div>`;
}
const row = (symbol, sub, right, rightSub) => `<button class="row" data-stock="${esc(symbol)}"><span><b>${esc(symbol)}</b><small>${sub}</small></span><span class="r"><b>${right}</b><small>${rightSub}</small></span></button>`;
const list = (rows, empty) => (rows.length ? `<div>${rows.join("")}</div>` : `<div class="empty">${empty}</div>`);
const priceRow = (s) => row(s, `${esc(nameOf(s))}${tags(s).length ? `</small>${tagLine(s)}<small>` : ""}`, rs(priceOf(s), 2), `<span class="${cls(moveOf(s))}">${pct(moveOf(s))}</span>`);
const shares = (n) => t(n === 1 ? "{0} share" : "{0} shares", n);
const holdingRow = (h) => row(h.symbol, `${shares(h.held)} · ${rs(h.price, 2)}</small>${tagLine(h.symbol)}<small>`, money(h.value), `<span class="${cls(h.open)}">${gain(h.open)} (${pct((h.value / h.cost - 1) * 100)})</span>`);
const seg = (attr, items, on) => `<div class="seg">${items.map(([id, label]) => `<button data-${attr}="${id}" class="${on === id ? "on" : ""}">${t(label)}</button>`).join("")}</div>`;
const link = (url, html) => (/^https:\/\//i.test(url ?? "") ? `<a class="row" href="${esc(url)}">${html}</a>` : `<div class="row"><span>${html}</span></div>`);
const newsRow = (n, held) => link(n.url ?? n.link, `<small>${esc(n.symbol)}${held ? ` · ${t("you hold it")}` : ""} · ${ago(n.at)}</small><b>${esc(String(n.title ?? n.text).split(/\s*\|SUBJECT:/)[0].slice(0, 180))}</b>`);

/* ---------- the five screens ---------- */
const SCREENS = {
  home() {
    const b = book(), total = b.worth - b.start;
    const index = (name, key, x) => {
      const line = indices.find((i) => i.key === key), last = line?.last ?? x?.price, change = line?.pct ?? x?.change;
      return `<div><span class="label">${word(name.toLowerCase(), name)}</span>${last ? `<b>${num(last, 0)}</b><small class="${cls(change)}">${pct(change)}</small>${line?.c.length > 1 ? chart(key, line.c, line.t.map((at, i) => `${clock(at)} · ${num(line.c[i], 0)}`), 34, [], true) : ""}` : `<small class="mute" style="display:block">${t("Not answering just now")}</small>`}</div>`;
    };
    const by = new Map();
    for (const h of b.holdings) { const k = facts.get(h.symbol)?.sector || t("Other"); by.set(k, (by.get(k) ?? 0) + h.value); }
    const top = [...by].sort((a, c) => c[1] - a[1]);
    const parts = [...top.slice(0, 4), ...(top.length > 4 ? [[t("Other"), top.slice(4).reduce((s, x) => s + x[1], 0)]] : []), [t("Cash"), Math.max(0, b.cash)]];
    return `<span class="label">${t("Account value")}</span><div class="big">${money(b.worth)}</div>
      <div class="${cls(total)}">${gain(total)} (${pct((b.worth / b.start - 1) * 100)}) <span class="mute">${t("all time")}</span></div>
      ${chart("equity", acct.history.map((h) => Number(h.equity)), acct.history.map((h) => `${shortDay(h.day)} · ${money(h.equity)}`), 96, [], seenTab === "home")}
      <div class="stats"><div><span class="label">${t("Today")}</span><b class="${cls(b.today)}">${gain(b.today)}</b></div><div><span class="label">${t("Cash")}</span><b>${money(b.cash)}</b></div>${index("Nifty", "^NSEI", board?.nifty)}${index("Sensex", "^BSESN", board?.sensex)}</div>
      ${botCard()}
      ${suggestions()}
      ${waiting().length ? `<button class="row" data-go="portfolio:orders"><span><b>${t("{0} orders waiting", waiting().length)}</b><small>${t("They fill by themselves in market hours")}</small></span><span class="mute">›</span></button>` : ""}
      ${b.holdings.filter((h) => serious(h.symbol)).map((h) => `<button class="row" data-stock="${esc(h.symbol)}"><span><b class="neg">⚠ ${esc(h.symbol)}</b><small>${esc(briefly(h.symbol))}</small></span><span class="mute">›</span></button>`).join("")}
      ${ahead(b)}
      <h2>${t("Biggest moves in your shares today")}</h2>${list([...b.holdings].sort((x, y) => Math.abs(y.today) - Math.abs(x.today)).slice(0, 5).map((h) => `<div class="mover">${row(h.symbol, shares(h.held), `<span class="${cls(h.today)}">${gain(h.today)}</span>`, pct(moveOf(h.symbol)))}${whyLine(h.symbol)}</div>`), t("You hold nothing yet. Open Trade to buy."))}
      ${watched(b)}
      ${b.worth > 0 && b.holdings.length ? `<h2>${t("Where your money is")}</h2><div class="bar">${parts.map(([, v], i) => `<i style="width:${(v / b.worth) * 100}%;background:${SHADES[i]}"></i>`).join("")}</div>${parts.map(([k, v], i) => `<div class="key"><i style="background:${SHADES[i]}"></i><span>${esc(k)}</span>${((v / b.worth) * 100).toFixed(0)}%</div>`).join("")}` : ""}`;
  },
  portfolio() {
    const b = book();
    const head = seg("part", [["holdings", "Holdings"], ["profit", "Profit"], ["orders", "Orders"]], part);
    if (part === "profit") {
      const booked = b.all.reduce((s, x) => s + x.booked, 0), open = b.all.reduce((s, x) => s + x.open, 0);
      return `${head}<h2>${t("Profit on all shares")}</h2><div class="big ${cls(booked + open)}">${gain(booked + open)}</div><p class="mute">${t("Taken by selling {0} · still open {1}", gain(booked), gain(open))}</p>
        ${calendar()}${record(b)}<h2>${t("By share")}</h2><div>${list(b.all.map((x) => { const q = acct.quotes[x.symbol], sameDay = q?.prev > 0 && q.market_at && (!x.sale || day(x.sale.filled_at) === day(q.market_at));
          return row(x.symbol, `${t("bought {0}", x.bought)}${x.sold ? ` · ${t("sold {0}", x.sold)}` : ""}${sameDay ? `<br>${t("day high {0}, now {1}", pct((q.high / q.prev - 1) * 100), pct((q.price / q.prev - 1) * 100))}${x.sale ? `, ${t("you sold at {0}", pct((x.sale.price / q.prev - 1) * 100))}` : ""}` : ""}`, `<span class="${cls(x.total)}">${gain(x.total, 2)}</span>`, pct((x.total / x.paid) * 100)); }), t("Nothing bought yet."))}</div>${b.all.length ? `<button class="btn line gap" data-export>${t("Share my trade history")}</button>` : ""}`;
    }
    if (part === "orders") {
      const done = acct.orders.filter((o) => o.status !== "open").slice(0, 40);
      const what = (o) => o.price != null && Number(o.price) === 0 ? `${t("{0} shares added", o.qty)} · ${t(o.note)}` : `${t(o.side === "buy" ? "Buy {0}" : "Sell {0}", o.qty)}${o.kind === "market" ? "" : ` · ${t("at {0}", num(o.trigger))}`}`;
      return `${head}<h2>${t("Waiting")}</h2>${waiting().length > 1 ? `<button class="link" data-cancel-all>${t("Cancel all waiting orders")}</button>` : ""}${list(waiting().map((o) => `<div class="row"><span><b>${esc(o.symbol)}</b><small>${what(o)}</small>${o.side === "buy" ? tagLine(o.symbol) : ""}</span><button class="link" data-cancel="${o.id}">${t("Cancel")}</button></div>`), t("No order is waiting."))}
        <h2>${t("History")}</h2>${list(done.map((o) => row(o.symbol, `${what(o)} · ${ago(o.filled_at ?? o.created_at)}`, o.price ? num(o.price) : "–", `<span class="${o.status === "filled" ? "pos" : "mute"}">${esc(o.status === "rejected" ? said(o.note) : t(o.status))}</span>`)), t("Nothing yet."))}`;
    }
    const key = { value: (h) => h.value, today: (h) => h.today, profit: (h) => h.value / h.cost }[holdSort];
    const order = b.holdings.length > 1 ? `<div class="chips" style="margin:12px 0 4px">${[["value", "Value"], ["today", "Today"], ["profit", "Profit %"]].map(([id, label]) => `<button class="chip ${holdSort === id ? "on" : ""}" data-hsort="${id}">${t(label)}</button>`).join("")}</div>` : "";
    return `${head}${order}${list([...b.holdings].sort((x, y) => key(y) - key(x)).map(holdingRow), t("You hold nothing yet."))}${b.holdings.length ? `<button class="btn line gap" data-exits="all">${t("Sell all of these at a percentage")}</button>` : ""}`;
  },
  trade() {
    return `<input id="search" placeholder="${t("Search any share")}" value="${esc(query)}" autocomplete="off" autocapitalize="characters"><div id="found">${found()}</div>`;
  },
  ideas() {
    const head = seg("ideas", [["lists", "Lists"], ["risky", "Risky"], ["record", "Record"], ["learn", "Learn"]], ideasPart);
    if (ideasPart !== "lists") return head + { risky: riskyScreen, record: recordScreen, learn: learnScreen }[ideasPart]();
    const p = data?.picks, leaders = data?.leaders?.rows ?? [];
    const names = (title, items, note) => (items?.length ? `<h2>${t(title)}</h2>${note ? `<p class="mute" style="font-size:12.5px">${note}</p>` : ""}${list(items.slice(0, 10).map((s) => priceRow(typeof s === "string" ? s : s.symbol)), "")}` : "");
    return `${head}<p class="mute gap" style="font-size:13px">${t("Lists from your computer")}. ${data?.sentAt ? t("Last sent {0}.", ago(data.sentAt)) : t("Nothing sent yet.")} ${t("None of them is proven to make money after costs.")}</p>
      ${names("May rise", p?.rise, p?.asOf ? t("Made from prices to {0}. A watch list.", shortDay(p.asOf)) : "")}${names("May open higher", p?.opening)}${names("May fall hard", p?.fall, t("Higher risk of a large fall the next day."))}${names("Steady risers", leaders)}`;
  },
  news() {
    const held = new Set(book().holdings.map((h) => h.symbol));
    const head = `${seg("news", [["mine", "My shares"], ["market", "Market"], ["filings", "Filings"]], newsPart)}<p class="mute" style="font-size:12px;padding:8px 0">${feed?.at ? t("Updated {0}", ago(feed.at)) : ""}</p>`;
    if (newsPart === "mine") return head + list(news.map((n) => newsRow(n, held.has(n.symbol))), t("No news on your shares or watchlist yet."));
    if (newsPart === "filings") {
      const rows = (feed?.filings ?? []).map((f) => ({ ...f, symbol: symbolOf(f.company) ?? f.company }));
      return head + list(rows.sort((a, b) => held.has(b.symbol) - held.has(a.symbol) || b.at.localeCompare(a.at)).map((f) => newsRow(f, held.has(f.symbol))), t("No filings yet."));
    }
    // stories with the shares they may move: from the database, and from the computer while it is on
    const stories = new Map([...(data?.impacts ?? []), ...(feed?.impacts ?? [])].map((i) => [i.title, i]));
    const tags = (i) => [...(i.up ?? []).map((e) => `<span class="pos">▲ ${esc(e.symbol)}</span>`), ...(i.down ?? []).map((e) => `<span class="neg">▼ ${esc(e.symbol)}</span>`)].join("");
    const recent = [...stories.values()].filter((i) => Date.now() - Date.parse(i.at) < 36 * 3600000).sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 20);
    return `${head}<input id="past" placeholder="${t("Search past headlines")}" value="${esc(past)}" autocomplete="off"><div id="past-rows">${pastList()}</div><h2>${t("May move shares")}</h2>${list(recent.map((i) => link(i.link ?? i.url, `<small>${ago(i.at)}</small><b>${esc(i.title)}</b><span class="tags">${tags(i)}</span>`)), t("No stories yet."))}
      <h2>${t("Latest headlines")}</h2>${list((feed?.news ?? []).slice(0, 40).map((n) => link(n.url, `<small>${esc(n.source)} · ${ago(n.published_utc)}</small><b>${esc(n.title)}</b>`)), t("No stories yet."))}`;
  },
};
SCREENS.more = moreScreen;
/** Watched shares, not held, that moved a lot today. */
function watched(b) {
  const held = new Set(b.holdings.map((h) => h.symbol));
  const moved = acct.watch.filter((s) => !held.has(s) && Math.abs(moveOf(s)) >= BIG).sort((x, y) => Math.abs(moveOf(y)) - Math.abs(moveOf(x))).slice(0, 5);
  return moved.length ? `<h2>${t("Big moves on your watchlist")}</h2><div>${moved.map((s) => `<div class="mover">${priceRow(s)}${whyLine(s)}</div>`).join("")}</div>` : "";
}
/** On Home: the next results, ex dates and holiday that matter, and how the whole exchange did. */
function ahead(b) {
  const held = new Set(b.holdings.map((h) => h.symbol)), mine = new Set([...held, ...acct.watch]), until = day(Date.now() + 30 * 86400000);
  const coming = events.filter((e) => mine.has(e.symbol) && e.day <= until && e.kind !== "other").slice(0, 6);
  const shut = holidays.find((x) => x.day >= day(Date.now()) && x.day <= day(Date.now() + 10 * 86400000));
  const breadth = mood?.stock_breadth ? `<h2>${t("The whole exchange")} · NSE</h2><div class="stats" style="margin-top:4px"><div><span class="label">${t("Rose / fell")}</span><b><span class="pos">${num(mood.stock_breadth.up, 0)}</span> / <span class="neg">${num(mood.stock_breadth.down, 0)}</span></b></div>${mood.india_vix ? `<div><span class="label">${word("vix")}</span><b>${num(mood.india_vix.level)} <small class="${cls(-mood.india_vix.change_1d_pct)}">${pct(mood.india_vix.change_1d_pct)}</small></b></div>` : ""}</div>` : "";
  return `${shut ? `<div class="row"><span><b>${t("Market holiday")}</b><small>${esc(shut.name)}</small></span><span class="r"><b>${shortDay(shut.day)}</b></span></div>` : ""}
    <h2>${t("Coming up on your shares")}</h2>${list(coming.map((e) => eventRow(e, held.has(e.symbol))), t("Nothing announced in the next 30 days."))}${breadth}`;
}

/* how Trade can rank shares: id, figure, which way, label */
const RANKS = [["up", "move", 1, "Gainers"], ["down", "move", -1, "Fallers"], ["busy", "turnover", 1, "Most traded"], ["month", "m1", 1, "1 month"], ["year", "y1", 1, "1 year"], ["high", "high", 1, "Near year high"]];
/** What Trade shows under the search box. */
function found() {
  const q = query.trim().toUpperCase();
  if (q) return list((stocks ?? []).filter((x) => x.symbol.startsWith(q) || x.name.toUpperCase().includes(q)).sort((a, b) => (b.symbol === q) - (a.symbol === q) || b.symbol.startsWith(q) - a.symbol.startsWith(q) || (b.turnover ?? 0) - (a.turnover ?? 0)).slice(0, 25).map((x) => priceRow(x.symbol)), t("No share by that name."));
  const busy = [...(stocks ?? [])].filter((s) => s.turnover > 0 && s.move != null).sort((a, b) => b.turnover - a.turnover).slice(0, 300);
  const [, value, way] = RANKS.find((x) => x[0] === sort) ?? RANKS[0];
  const movers = busy.filter((s) => s[value] != null).sort((a, b) => (b[value] - a[value]) * way);
  return `<h2>${t("Watchlist")}</h2>${list(acct.watch.map(priceRow), t("Search for a share, then tap Watch."))}
    <h2>${t("Among the most traded shares, as of the last trading day.")}</h2><div class="chips">${RANKS.map(([id, , , label]) => `<button class="chip ${sort === id ? "on" : ""}" data-sort="${id}">${t(label)}</button>`).join("")}</div>
    ${list(movers.slice(0, 15).map((s) => { const v = s[value === "turnover" ? "move" : value]; return row(s.symbol, esc(s.name), rs(s.close, 2), `<span class="${cls(v)}">${pct(v)}</span>`); }), "")}`;
}

let drawn = "";
function render(animate = false) {
  if (!acct.account) return;
  const view = $("#view");
  const html = SCREENS[tab]();
  if (animate || html !== drawn) {
    view.classList.remove("in");
    view.innerHTML = drawn = html;
    if (animate) { void view.offsetWidth; view.classList.add("in"); }
  }
  seenTab = tab;
  $("#top").innerHTML = `${logo("")}<div><h1>${tab === "home" ? "Algoveda" : t(TABS.find((x) => x[0] === tab)?.[1] ?? "More")}</h1><p id="sub">${esc(board?.message ? said(board.message) : t("Practice money only"))}</p></div>
    <button class="icon" data-go="more" aria-label="${t("More")}">${icon("grid")}</button><button class="icon" data-hide aria-label="${t("Hide amounts")}">${icon(prefs.hide ? "eyeoff" : "eye")}</button><button class="icon" data-settings aria-label="${t("Settings")}">${icon("gear")}</button>`;
  const nav = $("#tabs");
  nav.hidden = false;
  if (!nav.querySelector("#mover")) nav.innerHTML = `<span id="mover"></span>${TABS.map(([id]) => `<button data-go="${id}"></button>`).join("")}`;
  $("#mover").hidden = tab === "more";
  TABS.forEach(([id, label], i) => { const b = nav.querySelector(`[data-go="${id}"]`); b.className = tab === id ? "on" : ""; b.innerHTML = `${icon(id)}<span>${t(label)}</span>`; if (tab === id) $("#mover").style.left = `${i * 20}%`; });
}
function showSignIn(message = "") {
  $("#tabs").hidden = true;
  $("#top").innerHTML = `<div></div><button class="link" data-lang="${prefs.lang === "hi" ? "en" : "hi"}">${prefs.lang === "hi" ? "English" : "हिन्दी"}</button>`;
  drawn = "";
  $("#view").innerHTML = `<div class="gate">${logo("logo")}<h3>${t("Sign in to Algoveda")}</h3><p class="mute">${t("Practice account. No real orders are placed.")}</p></div>
    <form id="login"><label for="u">${t("Username")}</label><input id="u" autocomplete="username" autocapitalize="none" required><label for="p">${t("Password")}</label><input id="p" type="password" autocomplete="current-password" required>
    <button class="btn gap">${t("Sign in")}</button><p class="neg gap">${esc(message)}</p></form>`;
}
const skeleton = () => (drawn = "", $("#view").innerHTML = '<div class="skel"></div>'.repeat(7));
function toast(text, ok = false) {
  const x = $("#toast");
  x.innerHTML = `${ok ? '<svg class="tick" viewBox="0 0 24 24"><path d="M4 12l5 5L20 6"/></svg>' : ""}<span>${esc(said(text))}</span>`;
  x.hidden = false;
  if (ok) phone?.haptic();
  clearTimeout(toast.timer); toast.timer = setTimeout(() => (x.hidden = true), 4500);
}
let again = null; // asked for while a round was under way: done when it ends, not dropped
async function reload(research = false, animate = false) {
  if (loading) { again = { research: research || again?.research, animate: animate || again?.animate }; return; }
  loading = true; $("#busy").hidden = false;
  const mine = session;
  try {
    if (research || !data || !stocks?.length || Date.now() - researchAt > 600000) await loadResearch().catch((e) => acct.account && toast(e.message));
    await loadAccount();
    if (mine !== session) return;
    // redrawing under someone's fingers would lose what they are typing
    const draw = (move) => document.activeElement?.matches("input") || render(move);
    draw(animate);
    const now = book(), priced = Object.values(acct.quotes).some((q) => q.market_at && day(q.market_at) === day(Date.now()));
    phone?.widget(now.worth, priced ? String(now.today) : "");
    // headlines and index charts are large: once a minute is enough
    if (research || Date.now() - liveAt > 60000) { await loadLive(); liveAt = Date.now(); draw(false); }
  } catch (e) {
    if (mine !== session) return;
    if (e.message === "signed-out") signOut();
    else if (acct.account) toast(e.message);
    // opened without a connection: say so in place of the grey bars, and keep trying
    else { drawn = ""; $("#view").innerHTML = `<div class="empty">${esc(said(e.message))}<br><button class="btn line gap" data-reload>${t("Try again")}</button></div>`; }
  } finally {
    loading = false; $("#busy").hidden = true;
    const next = again; again = null;
    if (next && localStorage.getItem("refresh")) reload(next.research, next.animate);
  }
}

/* ---------- the sheet: one share, or the settings ---------- */
let open = "", range = 1, bars = [], shareNews = [];
function closeSheet() { open = ""; side = ""; $("#sheet").hidden = $("#shade").hidden = true; $("#sheet").style.transform = ""; }
function sheet(html, animate) {
  const el = $("#sheet"), at = el.scrollTop;
  el.classList.toggle("in", animate);
  el.innerHTML = `<div class="grab"></div>${html}`;
  el.hidden = $("#shade").hidden = false;
  el.scrollTop = animate ? 0 : at;
}
const field = (id, label, value = "", hint = "none") => `<div><label for="${id}">${t(label)}${/stop-loss/i.test(label) ? ` <span class="word" data-word="stop">?</span>` : ""}</label><input id="${id}" type="number" inputmode="decimal" value="${value}" placeholder="${hint ? t(hint) : ""}"></div>`;
function exitsForm(symbols) {
  return `<h2>${t("Sell by itself at a percentage")}</h2><div class="two">${field("x-target", "When up %", 2)}${field("x-stop", "Stop-loss when down %")}</div>
    <div class="two gap"><button class="btn" data-set-exits="${esc(symbols)}">${t("Set")}</button><button class="btn line" data-clear-exits="${esc(symbols)}">${t("Remove")}</button></div>`;
}
/** The order itself: how many, what it costs, and what is at risk. */
let kind = "market";
function drawOrder(animate = false) {
  const s = open, h = book().holdings.find((x) => x.symbol === s), buy = side === "buy";
  const was = animate ? [] : ["qty", "target", "stop", "trigger"].map((id) => [id, document.getElementById(id)?.value]);
  sheet(`<button class="link" data-side="">‹ ${esc(s)}</button><h3 class="gap">${t(buy ? "Buy {0}" : "Sell {0}", esc(s))}</h3><p class="mute">${rs(priceOf(s), 2)} · ${t("Cash")} ${money(book().cash)}</p>
    <div class="chips">${[["market", t("Now")], ["limit", t("Limit")], ["stop", t("Stop")]].map(([id, label]) => `<button class="chip ${kind === id ? "on" : ""}" data-kind="${id}">${label}</button>`).join("")}</div>
    ${kind === "market" ? "" : `<label for="trigger">${word(kind === "limit" ? "limit" : "trigger", t(kind === "limit" ? "Limit order" : "Stop order"))} · ${t("Price")}</label><input id="trigger" type="number" inputmode="decimal" step="0.05">`}
    <label for="qty">${t("Number of shares")}</label><input id="qty" type="number" inputmode="numeric" min="1" value="${buy ? 1 : h.held}">
    <div class="chips">${buy ? `<span class="mute" style="font-size:12px;align-self:center">${t("Or invest an amount")}</span>${[5000, 10000, 25000].map((v) => `<button class="chip" data-amount="${v}">${rs(v)}</button>`).join("")}`
      : [["25%", 0.25], ["50%", 0.5], ["All", 1]].map(([label, f]) => `<button class="chip" data-fraction="${f}">${t(label)}</button>`).join("")}</div>
    ${buy ? `<div class="two">${field("target", "Buy: sell when up %")}${field("stop", "Buy: stop-loss %")}</div>` : ""}
    <p class="gap" id="cost"></p><p class="mute" id="risk" style="font-size:13px"></p>
    <button class="btn ${side} gap" data-order="${side}">${t(buy ? "Buy" : "Sell")}</button>`, animate);
  for (const [id, v] of was) if (v != null && document.getElementById(id)) document.getElementById(id).value = v;
  cost();
}
/** What an order will be counted at: the price typed for a limit or stop order, else the price now. */
const orderPrice = () => (kind !== "market" && Number($("#trigger")?.value) > 0 ? Number($("#trigger").value) : priceOf(open));
function drawStock(animate = false) {
  if (side) return;
  const s = open, h = book().holdings.find((x) => x.symbol === s), f = facts.get(s), watched = acct.watch.includes(s), price = priceOf(s);
  const today = range === 1;
  const failed = today ? day1 === false : bars === false;
  const shown = today ? day1 || [] : (bars || []).slice(-range), lv = bars && bars.length > 20 ? levels(bars.map((r) => r[1])) : {};
  const alerts = prefs.alerts.filter((a) => a.s === s);
  const was = ["x-target", "x-stop", "a-price"].map((id) => [id, document.getElementById(id)?.value]);
  sheet(`<div style="display:flex;justify-content:space-between;gap:12px"><div><h3>${esc(s)}</h3><p class="mute">${esc(nameOf(s))}</p></div><button class="link" data-watch="${esc(s)}">${watched ? `★ ${t("Watching")}` : `☆ ${t("Watch")}`}</button></div>
    <div class="big gap">${rs(price, 2)}</div><span class="${cls(moveOf(s))}">${pct(moveOf(s))} <span class="mute">${t("today")}</span></span>
    ${shown.length ? chart("share", shown.map((r) => r[1]), shown.map((r) => `${today ? clock(r[0]) : shortDay(r[0])} · ${rs(r[1], 2)}`), 150, today ? [] : [lv.support, lv.resistance].filter((v) => v && v >= Math.min(...shown.map((r) => r[1])) * 0.93 && v <= Math.max(...shown.map((r) => r[1])) * 1.07), !animate && !drawStock.fresh) : failed ? `<p class="empty">${t("The chart could not be loaded.")} <button class="link" data-retry>${t("Try again")}</button></p>` : today && day1 ? `<p class="empty">${t("No prices for today yet.")}</p>` : !today && bars?.length === 0 && drawStock.read ? `<p class="empty">${t("No price history for this share.")}</p>` : `<div class="skel gap" style="height:150px"></div>`}
    <div class="chips">${[[1, "1D"], [22, "1M"], [66, "3M"], [126, "6M"], [252, "1Y"], [2000, "All"]].map(([n, label]) => `<button class="chip ${range === n ? "on" : ""}" data-range="${n}">${t(label)}</button>`).join("")}</div>
    ${lv.support || lv.resistance ? `<p class="mute gap" style="font-size:12.5px">${[lv.support && word("support", t("Support {0}", rs(lv.support, 1))), lv.resistance && word("resistance", t("Resistance {0}", rs(lv.resistance, 1)))].filter(Boolean).join(" · ")}. ${t("Lines show prices it turned back from before. Not a forecast.")}</p>` : ""}
    ${warnBlock(s)}
    ${whyBlock(s)}
    ${h ? `<h2>${t("You hold {0}", h.held)}</h2><div class="row"><span>${t("Bought at {0}", rs(h.cost / h.held, 2))}</span><span class="${cls(h.open)}">${gain(h.open, 2)}</span></div>` : ""}
    ${h ? exitsForm(s) : ""}
    ${events.filter((e) => e.symbol === s).map((e, i) => `${i ? "" : `<h2>${t("Coming up")}</h2>`}${eventRow(e, !!h)}`).join("")}
    ${shareNse?.quote ? `<h2>${t("NSE official")}</h2><div class="row"><span>${rs(shareNse.quote.lastTradedPrice, 2)} <span class="${cls(shareNse.quote.perChange)}">${pct(shareNse.quote.perChange)}</span><small>${t("Day {0} to {1}", rs(shareNse.quote.lowPrice, 2), rs(shareNse.quote.highPrice, 2))} · ${t("delayed 1 to 3 minutes")}</small></span></div>` : ""}
    ${shareNse?.actions?.length ? `<h2>${t("Past dividends and splits")} · NSE</h2>${shareNse.actions.map((a) => `<div class="row"><span><small>${esc(a.purpose)}</small></span><span class="r"><small>${isNaN(Date.parse(a.exDate)) ? esc(a.exDate) : shortDay(a.exDate)}</small></span></div>`).join("")}` : ""}
    <h2>${t("Price alert")}</h2>${alerts.map((a) => `<div class="row"><span>${t(a.above ? "rises to {0}" : "falls to {0}", rs(a.above ?? a.below, 2))}</span><button class="link" data-drop="${a.id}">${t("Remove")}</button></div>`).join("")}
    <label for="a-price">${t("Tell me when it reaches")}</label><div class="two"><input id="a-price" type="number" inputmode="decimal" placeholder="${t("Price")}"><button class="btn line" data-alert>${t("Add alert")}</button></div>
    ${f ? `<h2>${t("Key figures")}</h2><div class="facts">${[["1 month", pct(f.m1), cls(f.m1)], ["6 months", pct(f.m6), cls(f.m6)], ["1 year", pct(f.y1), cls(f.y1)], ["From year high", pct(f.high), cls(f.high), "yearhigh"], ["Company size", f.mcap ? t("{0} Cr", num(f.mcap, 0)) : "–", "", "size"], ["P/E", f.pe ? num(f.pe, 1) : "–", "", "pe"], ["Delivery", f.deliv ? `${num(f.deliv, 0)}%` : "–", "", "delivery"], ["Sector", esc(f.sector || "–")]].map(([k, v, c, w]) => `<div><span>${w ? word(w, t(k)) : t(k)}</span><b class="${c ?? ""}">${v}</b></div>`).join("")}</div>` : ""}
    ${trendBlock(bars || [])}
    ${companyBlock(s)}
    ${shareNews.length ? `<h2>${t("News on this share")}</h2>${shareNews.map((n) => newsRow({ symbol: s, ...n })).join("")}` : ""}
    <button class="btn line gap" data-share="${esc(s)}">${t("Share")}</button>
    <div class="dock"><button class="btn buy" data-side="buy">${t("Buy")}</button>${h ? `<button class="btn sell" data-side="sell">${t("Sell")}</button>` : ""}</div>`, animate);
  if (!animate) for (const [id, v] of was) if (v != null && document.getElementById(id)) document.getElementById(id).value = v;
}
function cost() {
  const el = $("#cost"), q = Math.floor(Number($("#qty")?.value));
  if (!el) return;
  const value = q * orderPrice(), worth = book().worth, stop = Number($("#stop")?.value);
  el.textContent = q >= 1 ? t("About {0} including charges", rs(value * (side === "sell" ? 1 - FEE : 1 + FEE))) : "";
  // what this buy puts on the line, before it is made
  $("#risk").textContent = side === "buy" && q >= 1 && worth > 0 ? [t("{0}% of your account in one share.", ((value / worth) * 100).toFixed(value / worth < 0.01 ? 2 : 0)), stop > 0 ? t("The stop-loss would lose about {0}.", rs(value * (stop / 100 + 2 * FEE), value < 1000 ? 2 : 0)) : t("No stop-loss set.")].join(" ") : "";
}
async function openStock(symbol) {
  open = symbol; side = ""; kind = "market"; shareNse = null; bars = []; day1 = null; shareNews = []; range = 1; drawStock.read = false;
  drawStock(true);
  const line = (d) => { if (open === symbol) { day1 = d; drawStock.fresh = true; drawStock(); drawStock.fresh = false; } };
  rpc("paper_intraday", { s: symbol }).then((d) => line(d ?? []), () => line(false));
  const redrawNse = (part) => { if (open !== symbol) return; shareNse = { ...shareNse, ...part }; drawStock(); };
  nse("live", "cm_get_stock_quote", { symbol }).then((q) => redrawNse({ quote: q.stock }), () => {});
  nse("eod", "get_corporate_actions", { symbol, fromDate: day(Date.now() - 1095 * 86400000), toDate: day(Date.now()) }).then((r) => redrawNse({ actions: [...(r.actions ?? [])].reverse().slice(0, 6) }), () => {});
  const [quote, b, n] = await Promise.all([rpc("paper_quote", { s: symbol }).catch(() => null), rpc("paper_bars", { s: symbol }).catch(() => false), api(`stock_news?symbol=eq.${encodeURIComponent(symbol)}&select=at,kind,title,url&order=at.desc&limit=6`).catch(() => [])]);
  if (quote?.symbol) acct.quotes[quote.symbol] = quote;
  if (open !== symbol) return;
  bars = b ?? []; shareNews = n ?? []; drawStock.read = true;
  drawStock.fresh = true; drawStock(); drawStock.fresh = false;
}

/** While a share is open its price and today's line keep moving. */
/** The share's page again, unless a finger or a half-typed figure is on it. */
const redrawStock = () => { if (open && !open.startsWith("*") && !side && !drag && !document.activeElement?.matches("input")) drawStock(); };
async function tick() {
  const symbol = open;
  if (!symbol || side || symbol.startsWith("*") || document.hidden || !trading()) return;
  const [quote, line] = await Promise.all([rpc("paper_quote", { s: symbol }).catch(() => null), rpc("paper_intraday", { s: symbol }).catch(() => null)]);
  if (quote?.symbol) acct.quotes[quote.symbol] = quote;
  if (line?.length) day1 = line;
  if (bars === false) bars = await rpc("paper_bars", { s: symbol }).catch(() => false);
  // not while a finger is on the chart or a figure is being typed
  if (open === symbol && !drag && !document.activeElement?.matches("input")) drawStock();
}

const toggle = (key, label, note) => `<div class="set"><span>${t(label)}${note ? `<small>${t(note)}</small>` : ""}</span><button class="sw ${prefs[key] ? "on" : ""}" role="switch" aria-checked="${!!prefs[key]}" aria-label="${t(label)}" data-toggle="${key}"></button></div>`;
const choice = (attr, items, on) => `<div class="chips">${items.map(([v, label]) => `<button class="chip ${on === v ? "on" : ""}" data-${attr}="${v}">${label}</button>`).join("")}</div>`;
function drawSettings(animate = false) {
  open = "*settings";
  const allowed = phone?.notificationsAllowed();
  const alerts = prefs.alerts.map((a) => `<div class="row"><span><b>${esc(a.s)}</b><small>${t(a.above ? "rises to {0}" : "falls to {0}", rs(a.above ?? a.below, 2))}</small></span><button class="link" data-drop="${a.id}">${t("Remove")}</button></div>`);
  sheet(`<h3>${t("Settings")}</h3>
    <h2>${t("Language")}</h2>${choice("lang", [["en", "English"], ["hi", "हिन्दी"]], prefs.lang)}
    <h2>${t("Appearance")}</h2>${choice("theme", [["auto", t("Auto")], ["light", t("Light")], ["dark", t("Dark")]], prefs.theme)}
    <h2>${t("Notifications")}</h2>${!phone ? `<p class="empty">${t("Notifications work in the installed app.")}</p>` : !phone.hasSession() ? `<p class="empty">${t("Sign out and in again to turn on notifications.")}</p>` : `
      ${allowed ? "" : `<button class="btn" data-permit>${t("Allow notifications")}</button>`}
      ${toggle("on", "Phone notifications", "They work with your computer off")}
      ${prefs.on ? `${toggle("fills", "Orders bought or sold")}${toggle("moves", "Big moves in your shares")}
        ${prefs.moves ? `<div class="set"><span>${t("When a share moves by")}</span>${choice("move", [[2, "2%"], [3, "3%"], [5, "5%"], [10, "10%"]], prefs.movePct)}</div>` : ""}
        ${toggle("news", "News on your shares")}${toggle("events", "Results, dividends and splits")}${toggle("picks", "Suggestions each trading morning", "A notice from 8:45 when the list is ready")}${toggle("daily", "Day's result after the close")}${toggle("lists", "New lists from your computer")}
        ${toggle("instant", "Instant alerts", "Checks every minute in market hours. Uses more battery and keeps a small notice on screen. Off: checks about every 15 minutes.")}
        <div class="two gap"><button class="btn line" data-test>${t("Send a test")}</button><button class="btn line" data-battery>${t("Let it run in the background")}</button></div>` : ""}`}
    <h2>${t("Price alerts")}</h2>${list(alerts, t("No price alert set. Open a share to add one."))}
    <h2>${t("Privacy")}</h2>${toggle("hide", "Hide amounts")}${phone ? toggle("lock", "App lock", "Ask for your phone's lock when opening") : ""}
    <h2>${t("Words explained")}</h2><div class="chips">${Object.keys(WORDS).map((k) => `<button class="chip" data-word="${k}">${t(WORDS[k][0])}</button>`).join("")}</div>
    <h2>${t("Start again")}</h2><p class="mute" style="font-size:12.5px">${t("Erases every practice trade and order of this account.")}</p><div class="two"><input id="reset-amount" type="number" inputmode="numeric" min="100" placeholder="${t("Amount in rupees")}"><button class="btn line" data-reset>${t("Reset account")}</button></div>
    <h2>${t("App")}</h2>${phone ? `<div class="set"><span>${t("Version {0}", phone.version())}</span><button class="link" data-update>${t("Check for update")}</button></div>` : ""}
    <button class="btn line gap" data-signout>${t("Sign out")}</button>`, animate);
}

/** Something to read, on a card from the bottom. */
function tell(html) {
  const box = document.createElement("div");
  box.id = "confirm";
  box.innerHTML = `<div>${html}<button class="btn line gap">${t("OK")}</button></div>`;
  box.addEventListener("click", (e) => { e.stopPropagation(); if (e.target.closest("button") || e.target === box) box.remove(); });
  document.body.append(box);
}
/** A question from the bottom of the screen; resolves true when agreed. */
function confirmAsk(text) {
  return new Promise((done) => {
    const box = document.createElement("div");
    box.id = "confirm";
    box.innerHTML = `<div><p style="white-space:pre-line">${esc(text)}</p><div class="two gap"><button class="btn line">${t("Cancel")}</button><button class="btn">${t("Yes")}</button></div></div>`;
    box.addEventListener("click", (e) => { e.stopPropagation(); const b = e.target.closest("button"); if (b || e.target === box) { box.remove(); done(!!b && !b.classList.contains("line")); } });
    document.body.append(box);
  });
}
async function act(run) {
  try { const reply = await run(); closeSheet(); if (reply) toast(reply, !/^(Not done)/.test(reply)); await reload(); }
  catch (e) { toast(e.message); }
}
async function setExits(which, clear) {
  const symbols = which === "all" ? book().holdings.map((h) => h.symbol) : [which];
  const target = clear ? null : Number($("#x-target").value) || null, stop = clear ? null : Number($("#x-stop").value) || null;
  if (!clear && !target && !stop) return toast(t("Enter a percentage first."));
  const past = book().holdings.filter((h) => symbols.includes(h.symbol)).filter((h) => { const up = (h.price / (h.cost / h.held) - 1) * 100; return (target && up >= target) || (stop && up <= -stop); });
  const who = which === "all" ? t("All {0} shares", symbols.length) : which;
  const text = clear ? t("Remove automatic selling for {0}?", which === "all" ? t("all your shares") : which) : `${who}: ${[target && t("sell when {0}% up", target), stop && t("stop-loss {0}% down", stop)].filter(Boolean).join(", ")}.${past.length ? `\n\n${t("Already past the mark, so these sell at once: {0}", past.map((h) => h.symbol).join(", "))}` : ""}`;
  if (!(await confirmAsk(text))) return;
  act(async () => { let reply = ""; for (const s of symbols) reply = await rpc("paper_exits", { p_symbol: s, p_target: target, p_stop: stop }); return symbols.length === 1 ? reply : t("Done."); });
}
async function checkUpdate() {
  try {
    const answer = await fetch("https://api.github.com/repos/push04/algoveda-terminal/releases/tags/app", { signal: AbortSignal.timeout(20000) });
    // while a new version is being put up there is none to find for a moment: that is not "you have the latest"
    if (!answer.ok) return toast(t("Could not check for a new version just now. Try again in a few minutes."));
    const release = await answer.json();
    const newest = Number(/build (\d+)/.exec(release.name ?? "")?.[1]);
    if (!(newest > phone.version())) return toast(t("You have the latest version."), true);
    if (await confirmAsk(t("A newer version is ready. Download it?"))) location.href = release.assets.find((a) => a.name.endsWith(".apk")).browser_download_url;
  } catch { toast(t("No connection. Check the internet.")); }
}

/* ---------- theme ---------- */
function paint() {
  const dark = prefs.theme === "dark" || (prefs.theme === "auto" && (phone ? phone.systemDark() : matchMedia("(prefers-color-scheme: dark)").matches));
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  document.documentElement.lang = prefs.lang;
  phone?.setBars(dark);
}
window.themeChanged = paint;
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", paint);
function redraw() { paint(); if (acct.account) render(); else showSignIn(); if (open === "*settings") drawSettings(); else if (open.startsWith("*")) redrawExtra(); else if (side) drawOrder(); else if (open) drawStock(); }

/* ---------- what you press ---------- */
$("#shade").addEventListener("click", closeSheet);
document.addEventListener("click", async (e) => {
  // a dotted word explains itself, and does nothing else
  const asked_ = e.target.closest("[data-word]");
  if (asked_) { e.preventDefault(); return explain(asked_.dataset.word); }
  const b = e.target.closest("button");
  if (!b) return;
  const d = b.dataset;
  if (d.go) { const [to, sub] = d.go.split(":"); if (to === tab && !sub) return scrollTo({ top: 0, behavior: "smooth" }); tab = to; if (sub) part = sub; render(true); scrollTo(0, 0); }
  else if (d.part) { part = d.part; render(true); }
  else if (d.news) { newsPart = d.news; render(true); }
  else if (d.ideas) { ideasPart = d.ideas; render(true); }
  else if (d.more) { morePart = d.more; render(true); }
  else if (d.bot !== undefined) { tab = "more"; morePart = "bot"; render(true); }
  else if (d.botswitch !== undefined) { b.disabled = true; await rpc("bot_switch", { p_on: !bot?.active }).then(() => loadBot(true), (x) => toast(x.message)); b.disabled = false; }
  else if (d.fund) { open = `*fund:${d.fund}`; redrawExtra(true); }
  else if (d.setId) { open = `*set:${d.setId}`; filter = ""; redrawExtra(true); }
  else if (d.library !== undefined) { library = null; loadLibrary(); render(); }
  else if (d.job) { b.disabled = true; await rpc("pc_ask", { p_name: d.job }).then((said) => { toast(said === "Asked" ? t("Asked. The computer takes it up within a few seconds.") : t("Already asked for."), said === "Asked"); loadPc(true); }, (x) => toast(x.message)); b.disabled = false; }
  else if (d.level) { level = d.level; render(); }
  else if (d.done) { toggleDone(d.done); render(); }
  else if (d.kind) { kind = d.kind; drawOrder(); if (kind !== "market" && !$("#trigger").value) { $("#trigger").value = priceOf(open).toFixed(2); cost(); } }
  else if (d.reset !== undefined) {
    const amount = Math.round(Number($("#reset-amount").value));
    if (!(amount >= 100 && amount <= 100000000)) return toast(t("Enter an amount from 100 to 10 crore."));
    if (await confirmAsk(t("Erase all your practice trades and start with {0}?", rs(amount)))) act(async () => { await rpc("paper_reset", { p_amount: amount, p_market: "in" }); return t("Done."); });
  }
  else if (d.sort) { sort = d.sort; $("#found").innerHTML = found(); drawn = ""; }
  else if (d.stock) openStock(d.stock);
  else if (d.settings !== undefined) drawSettings(true);
  else if (d.hide !== undefined) { prefs.hide = !prefs.hide; keep(); redraw(); }
  else if (d.lang) { prefs.lang = d.lang; keep(); redraw(); }
  else if (d.theme) { prefs.theme = d.theme; keep(); redraw(); }
  else if (d.move) { prefs.movePct = Number(d.move); keep(); drawSettings(); }
  else if (d.toggle) {
    if (d.toggle === "lock" && !prefs.lock && !phone.lockAvailable()) return toast(t("Set a screen lock on your phone first."));
    prefs[d.toggle] = !prefs[d.toggle]; keep(); redraw();
  }
  else if (d.permit !== undefined) phone.askNotifications();
  else if (d.test !== undefined) phone.test();
  else if (d.battery !== undefined) phone.batterySettings();
  else if (d.update !== undefined) checkUpdate();
  else if (d.signout !== undefined) { if (await confirmAsk(t("Sign out of this phone?"))) signOut(); }
  else if (d.reload !== undefined) { skeleton(); reload(true, true); }
  else if (d.retry !== undefined) openStock(open);
  else if (d.side !== undefined) { side = d.side; kind = "market"; if (side) drawOrder(true); else drawStock(true); }
  else if (d.hsort) { holdSort = d.hsort; render(); }
  else if (d.export !== undefined) exportHistory();
  else if (d.cancelAll !== undefined) { if (await confirmAsk(t("Cancel all {0} waiting orders?", waiting().length))) act(async () => { for (const o of waiting()) await rpc("paper_cancel", { p_id: o.id }).catch(() => {}); return t("Done."); }); }
  else if (d.fraction) { $("#qty").value = Math.max(1, Math.floor(book().holdings.find((x) => x.symbol === open).held * Number(d.fraction))); cost(); }
  else if (d.month) { month = d.month; picked = ""; render(); }
  else if (d.day) { picked = d.day; render(); }
  else if (d.range) { range = Number(d.range); drawStock.fresh = true; drawStock(); drawStock.fresh = false; }
  else if (d.amount) { $("#qty").value = Math.max(1, Math.floor(Number(d.amount) / (priceOf(open) * (1 + FEE)))); cost(); }
  else if (d.alert !== undefined) {
    const v = Number($("#a-price").value);
    if (!(v > 0)) return toast(t("Enter a price first."));
    prefs.alerts.push({ id: Date.now(), s: open, ...(v >= priceOf(open) ? { above: v } : { below: v }) }); keep();
    $("#a-price").value = ""; toast(t("Alert added."), true); phone?.askNotifications(); drawStock();
  }
  else if (d.drop) { prefs.alerts = prefs.alerts.filter((a) => a.id !== Number(d.drop)); keep(); if (open === "*settings") drawSettings(); else drawStock(); }
  else if (d.share) { const text = `${d.share} ${rs(priceOf(d.share), 2)} (${pct(moveOf(d.share))})`; if (phone) phone.share(text); else navigator.share?.({ text }); }
  else if (d.cancel) { if (await confirmAsk(t("Cancel this order?"))) act(async () => { await rpc("paper_cancel", { p_id: Number(d.cancel) }); return t("Order cancelled."); }); }
  else if (d.watch) {
    const on = !acct.watch.includes(d.watch);
    await rpc("paper_star", { p_symbol: d.watch, p_on: on }).then(() => { acct.watch = on ? [...acct.watch, d.watch] : acct.watch.filter((s) => s !== d.watch); b.textContent = on ? `★ ${t("Watching")}` : `☆ ${t("Watch")}`; render(); }).catch((x) => toast(x.message));
  }
  else if (d.exits) { open = ""; sheet(exitsForm("all"), true); }
  else if (d.setExits) setExits(d.setExits, false);
  else if (d.clearExits) setExits(d.clearExits, true);
  else if (d.order) {
    const symbol = open, qty = Math.floor(Number($("#qty").value)), buy = d.order === "buy";
    if (!(qty >= 1)) return toast(t("Enter a number of shares"));
    const target = buy ? Number($("#target").value) || null : null, stop = buy ? Number($("#stop").value) || null : null;
    const trigger = kind === "market" ? null : Number($("#trigger").value) || null;
    if (kind !== "market" && !(trigger > 0)) return toast(t("Enter a price first."));
    const value = qty * orderPrice(), order = kind;
    const when = trigger ? `\n${t(order === "limit" ? (buy ? "Only at {0} or less." : "Only at {0} or more.") : (buy ? "Once the price rises to {0}." : "Once the price falls to {0}."), rs(trigger, 2))}` : "";
    const warn = buy && warnings(symbol).length ? `\n\n⚠ ${warnings(symbol).slice(0, 3).join("\n⚠ ")}` : "";
    if (await confirmAsk(`${t("{0} {1} {2}, about {3} plus {4} charges?", t(buy ? "Buy" : "Sell"), qty, symbol, rs(value), rs(value * FEE, 2))}${when}${warn}${target ? `\n${t("Sells when {0}% up.", target)}` : ""}${stop ? `\n${t("Stop-loss {0}% down.", stop)}` : ""}\n${t("Practice money.")}`))
      act(() => rpc("paper_place", { p_symbol: symbol, p_side: d.order, p_qty: qty, p_kind: order, p_trigger: trigger, p_target: target, p_stop: stop }));
  }
});
document.addEventListener("input", (e) => {
  if (e.target.id === "search") { query = e.target.value; $("#found").innerHTML = found(); }
  else if (["qty", "stop", "trigger"].includes(e.target.id)) cost();
  else if (e.target.id === "past") searchPast(e.target.value);
  else if (e.target.id === "fund") searchFunds(e.target.value);
  else if (e.target.id === "filter") { filter = e.target.value; const d = library?.datasets?.find((x) => x.id === open.slice(5)); if (d) $("#set-rows").innerHTML = setRows(d); }
});
document.addEventListener("submit", async (e) => {
  if (e.target.id !== "login") return;
  e.preventDefault();
  const button = e.target.querySelector("button"), user = $("#u").value, password = $("#p").value;
  button.disabled = true; button.textContent = t("Signing in…");
  try { await signIn(user, password); document.activeElement?.blur(); skeleton(); await reload(true, true); }
  catch (x) { showSignIn(x.message); }
});

// a lesson left open stays open when the screen is drawn again
document.addEventListener("toggle", (e) => { const id = e.target.dataset?.lesson; if (id) { if (e.target.open) opened.add(id); else opened.delete(id); drawn = ""; } }, true);

/* drag along a chart, pull the page down to refresh, pull the sheet down to close */
function scrub(e) {
  const box = e.target.closest?.(".chart");
  if (!box) return;
  const c = charts[box.dataset.chart], r = box.getBoundingClientRect(), at = Math.min(1, Math.max(0, (e.touches[0].clientX - r.left) / r.width)), i = Math.round(at * (c.values.length - 1));
  box.querySelector(".cursor")?.remove(); box.querySelector(".tip")?.remove();
  box.insertAdjacentHTML("beforeend", `<div class="cursor" style="left:${(i / (c.values.length - 1)) * 100}%"></div><div class="tip" style="left:${Math.min(78, Math.max(22, at * 100))}%">${esc(c.labels[i])}</div>`);
}
let drag = null;
document.addEventListener("touchstart", (e) => {
  scrub(e);
  drag = e.target.closest(".grab") ? { what: "sheet", y: e.touches[0].clientY, by: 0 } : scrollY <= 0 && $("#sheet").hidden && acct.account && !e.target.closest(".chart") ? { what: "page", y: e.touches[0].clientY, by: 0 } : null;
}, { passive: true });
document.addEventListener("touchmove", (e) => {
  scrub(e);
  if (!drag) return;
  drag.by = e.touches[0].clientY - drag.y;
  if (drag.what === "sheet") $("#sheet").style.transform = `translateY(${Math.max(0, drag.by)}px)`;
  else if (drag.by > 0) { $("#pull").style.top = `${Math.min(14, drag.by / 3 - 46)}px`; $("#pull").textContent = t(drag.by > 130 ? "Release to refresh" : "Pull down to refresh"); }
}, { passive: true });
document.addEventListener("touchend", () => {
  document.querySelectorAll(".cursor,.tip").forEach((x) => x.remove());
  if (drag?.what === "sheet") { if (drag.by > 110) closeSheet(); else $("#sheet").style.transform = ""; }
  if (drag?.what === "page") { $("#pull").style.top = ""; if (drag.by > 130) reload(true, true); }
  drag = null;
});

/** The phone's back button: closes what is open first. Answers false when the app may close. */
window.goBack = () => {
  const ask = $("#confirm");
  if (ask) { ask.querySelector(".line").click(); return true; }
  if (side) { side = ""; drawStock(true); return true; }
  if (!$("#sheet").hidden) { closeSheet(); return true; }
  if (tab !== "home" && acct.account) { tab = "home"; render(true); return true; }
  return false;
};
/** Called when a notification is tapped. */
window.showStock = (s) => { if (acct.account) openStock(s); else window.pending = s; };
window.permissionChanged = () => { if (open === "*settings") drawSettings(); };

let last = Date.now();
setInterval(() => {
  if (document.hidden) return;
  if (!acct.account) { if (localStorage.getItem("refresh") && !$("#login") && !loading) reload(true, true); return; }
  if (!token) return;
  if (!$("#sheet").hidden) return tick();
  if (tab === "home" || (tab === "more" && morePart === "bot")) loadBot();
  // every ten seconds in market hours, once a minute otherwise
  if (!drag && (trading() || Date.now() - last > 55000)) { last = Date.now(); reload(); }
}, 10000);
/** An alert that has been sent is finished with. */
function dropFired() {
  const fired = JSON.parse(phone?.fired() || "[]");
  if (fired.length) prefs.alerts = prefs.alerts.filter((a) => !fired.includes(a.id));
  keep();
}
document.addEventListener("visibilitychange", () => { if (document.hidden) return; dropFired(); if (acct.account) reload(); });
paint();
dropFired();
if (localStorage.getItem("refresh")) { skeleton(); reload(true, true).then(() => { if (window.pending) { openStock(window.pending); window.pending = null; } }); } else showSignIn();
