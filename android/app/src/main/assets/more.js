"use strict";
/* What the website has beyond the five screens: warnings, company figures, the risky list, the track record, the
   lessons and the headline search. Everything here is used by app.js, which loads after this file. */

/* ---------- warnings ---------- */
const flagsOf = (s) => data?.intel?.risk?.[s] ?? [];
const riskyOf = (s) => data?.risky?.stocks?.find((x) => x.symbol === s);
const LEVEL = { avoid: "Avoid", "very high": "Very high risk", high: "High risk" };
/* the models' tags, the same ones the computer's dashboard shows. Looked up in sets: the lists are long */
let tagged = null, taggedFrom = null;
function tagSets() {
  if (taggedFrom !== data?.warnings) {
    taggedFrom = data?.warnings;
    tagged = Object.fromEntries(["fall", "third", "tenth", "avoid", "next", "weak"].map((k) => [k, new Set(taggedFrom?.[k] ?? [])]));
  }
  return tagged;
}
/** [word shown beside the share, what it means], worst first. */
function tags(s) {
  const x = tagSets(), out = [];
  if (!x) return out;
  if (x.fall.has(s)) out.push([t("don't buy: may fall hard"), t("Among the 20 shares likeliest to lock at the lower limit or fall 10% on the next trading day. In past tests 22 in 100 did, against 1 in 100 of all shares.")]);
  if (x.weak.has(s) && data.warnings.weakDay === day(Date.now())) out.push([t("expected to fall"), t("On this morning's list of shares the model expects to fall today.")]);
  if (x.next.has(s)) out.push([t("may fall hard"), t("Among the 20 shares rated likeliest to fall 8% or more on the next trading day.")]);
  if (x.tenth.has(s)) out.push([t("high crash risk"), t("In the riskiest tenth for a 15% fall within five days.")]);
  else if (x.third.has(s)) out.push([t("crash risk"), t("In the riskiest third for a 15% fall within five days.")]);
  if (x.avoid.has(s)) out.push([t("avoid for now"), t("In the tenth expected to trail the typical share over five days. In past testing it did 0.7% to 1% worse than average.")]);
  return out;
}
/** The tags in a line under a share's name; nothing for a share with none. */
const tagLine = (s) => { const x = tags(s); return x.length ? `<small class="neg">${x.map((y) => y[0]).join(" · ")}</small>` : ""; };
/** Everything known to be wrong with a share: the models' tags first, then the company's flags in their own words. */
const warnings = (s) => [...tags(s).map((x) => x[1]), ...flagsOf(s).map((f) => f[1]), ...(riskyOf(s)?.flags ?? [])];
/** The same in a line, for Home: the tags' words, and the company's flags. */
const briefly = (s) => [...tags(s).map((x) => x[0]), ...flagsOf(s).map((f) => f[1]), ...(riskyOf(s)?.flags ?? [])].slice(0, 3).join(" · ");
const serious = (s) => flagsOf(s)[0]?.[0] === "high" || !!riskyOf(s) || tags(s).length > 0;
function warnBlock(s) {
  const list = warnings(s), r = riskyOf(s);
  if (!list.length && !r) return "";
  return `<h2 class="neg">${t("Warnings")}${r ? ` · ${t(LEVEL[r.level] ?? "High risk")}` : ""}</h2>
    ${r ? `<p class="fact">${t("Up {0}% in 20 trading days. Danger {1} of 100.", r.up20, r.danger)}</p>` : ""}
    ${list.map((w) => `<p class="fact">⚠ ${esc(w)}</p>`).join("")}`;
}

/* ---------- a share in more detail ---------- */
const companies = new Map();
/** Company figures, asked for once a share and kept. */
function companyFacts(s) {
  if (!companies.has(s)) {
    companies.set(s, null);
    api(`stock_facts?symbol=eq.${encodeURIComponent(s)}&select=at,body`).then((r) => { companies.set(s, r?.[0] ?? false); if (open === s) redrawStock(); }, () => companies.delete(s));
  }
  return companies.get(s);
}
function companyBlock(s) {
  const f = companyFacts(s);
  if (!f) return "";
  const b = f.body ?? {}, cr = (v) => (v == null ? null : t("{0} Cr", num(v / 1e7, 0))), of = (v) => (v == null ? null : pct(v * 100)), n = (v, d) => (v == null ? null : num(v, d));
  const items = [["Market value", cr(b.marketCap)], ["Price to earnings", n(b.trailingPE, 1)], ["Expected price to earnings", n(b.forwardPE, 1)], ["Price to book", n(b.priceToBook, 2)],
    ["Profit per share", n(b.trailingEps, 2)], ["Dividend a year", b.dividendYield == null ? null : `${num(b.dividendYield)}%`], ["Return on owners' money", of(b.returnOnEquity)], ["Profit on sales", of(b.profitMargins)],
    ["Sales growth", of(b.revenueGrowth)], ["Profit growth", of(b.earningsGrowth)], ["Debt to owners' money", b.debtToEquity == null ? null : `${num(b.debtToEquity, 0)}%`], ["Cash held", cr(b.totalCash)], ["Debt", cr(b.totalDebt)],
    ["Held by insiders", of(b.heldPercentInsiders)], ["Held by institutions", of(b.heldPercentInstitutions)]].filter(([, v]) => v != null);
  const results = b.results?.length
    ? `<h2>${t("Quarterly results")}</h2><div class="scroll"><table><tr><th></th>${b.quarters.map((q) => `<th>${esc(q)}</th>`).join("")}</tr>${b.results.map(([label, v]) => `<tr><td>${esc(label)}</td>${v.map((x) => `<td>${x == null ? "–" : label === "Profit per share" ? num(x) : num(x / 1e7, 0)}</td>`).join("")}</tr>`).join("")}</table></div><p class="mute" style="font-size:12px">${t("In crore rupees, except per share.")}</p>` : "";
  return `${items.length || b.about ? `<h2>${t("The company")}</h2>` : ""}${b.about ? `<details class="fold"><summary>${t("What it does")}</summary><p>${esc(b.about)}${b.about.length >= 700 ? "…" : ""}</p></details>` : ""}
    <div class="facts">${items.map(([k, v]) => `<div><span>${t(k)}</span><b>${v}</b></div>`).join("")}</div>${results}
    ${items.length ? `<p class="mute gap" style="font-size:12px">${t("Company figures from Yahoo Finance, collected {0}. Check the company's own filings before relying on one.", ago(f.at))}</p>` : ""}`;
}
/** What the daily closes say about how it has moved. Descriptions of the past, not forecasts. */
function trendBlock(all) {
  if (all.length < 20) return "";
  const close = all.map((r) => r[1]), last = close.at(-1);
  const since = (n) => (close.length > n ? (last / close.at(-1 - n) - 1) * 100 : null);
  const average = (n) => (close.length >= n ? close.slice(-n).reduce((a, v) => a + v, 0) / n : null);
  const moves = close.slice(-15).map((v, i, a) => v - a[i - 1]).slice(1);
  const up = moves.reduce((a, m) => a + Math.max(m, 0), 0), down = moves.reduce((a, m) => a + Math.max(-m, 0), 0), rsi = up + down ? (up / (up + down)) * 100 : 50;
  const cells = [["1 week", since(5)], ["3 months", since(63)], ["3 years", since(756)]].map(([k, v]) => [t(k), pct(v), cls(v)]);
  for (const n of [50, 200]) { const a = average(n); cells.push([t("{0} day average", n), a == null ? "–" : rs(a, 2), a == null ? "" : cls(last - a)]); }
  cells.push([word("rsi", t("RSI, 14 days")), num(rsi, 0), ""]);
  return `<h2>${t("How it has moved")}</h2><div class="facts">${cells.map(([k, v, c]) => `<div><span>${k}</span><b class="${c}">${v}</b></div>`).join("")}</div>`;
}

/* ---------- the risky list ---------- */
function riskyScreen() {
  const r = data?.risky;
  if (!r?.stocks?.length) return `<p class="empty">${t("No list yet. Your computer sends it.")}</p>`;
  return `<p class="mute gap" style="font-size:13px">${t("Shares up 30% or more in 20 trading days, prices of {0}. A sharp rise does not prove manipulation.", esc(r.asOf))}</p>
    <div>${r.stocks.map((x) => row(x.symbol, esc(x.flags.slice(0, 2).join("; ") || x.name), `<span class="${x.level === "high" ? "" : "neg"}">${t(LEVEL[x.level] ?? "High risk")}</span>`, `+${x.up20}% · ${rs(x.price, 2)}`)).join("")}</div>
    <p class="mute gap" style="font-size:12.5px">${t("A share marked Avoid may not be possible to sell when you want to.")}</p>`;
}

/* ---------- the track record ---------- */
let calls = null, callsAt = 0;
function loadCalls() {
  if (Date.now() - callsAt < 300000) return;
  callsAt = Date.now();
  api("paper_calls?select=symbol,dir,at,price,later&order=at.desc&limit=600").then((r) => { calls = r; if (tab === "ideas") render(); }, () => { callsAt = 0; });
}
/** News calls are judged by day, since calls made on one day tend to be right or wrong together. */
function newsScore() {
  const days = new Map();
  for (const c of calls ?? []) {
    if (c.later == null || !(Number(c.price) > 0) || Number(c.later) === Number(c.price) || c.symbol.startsWith("US:")) continue;
    const d = days.get(c.at.slice(0, 10)) ?? [0, 0];
    d[0] += Math.sign(c.later - c.price) === c.dir ? 1 : 0;
    d[1]++;
    days.set(c.at.slice(0, 10), d);
  }
  const rates = [...days.values()].map(([r, n]) => r / n), count = [...days.values()].reduce((s, d) => s + d[1], 0);
  const mean = rates.reduce((a, b) => a + b, 0) / (rates.length || 1);
  const se = rates.length > 1 ? Math.sqrt(rates.reduce((a, r) => a + (r - mean) ** 2, 0) / (rates.length - 1) / rates.length) : 1;
  return { calls: count, days: rates.length, mean: mean * 100, verdict: count < 300 || rates.length < 30 ? "testing" : mean - 2 * se > 0.5 ? "pass" : "fail" };
}
const BOTS = { stocks: "Momentum stock picker", mix: "Stocks, gold and cash mix", lowloss: "Low-loss mix", guarded: "Risers, gold and market brake", "guarded-turn": "Risers, gold, brake and month-turn", swing: "Swing breakouts, gold and brake", highwin: "Small-gain seller", split: "Four-day split picker", model: "Weekly GPU model" };
const VERDICT = { pass: ["Passed", "pos"], fail: ["Failed", "neg"], testing: ["Testing", "mute"] };
function recordScreen() {
  loadCalls();
  const sessions = (data?.overview?.sessions ?? []).filter((s) => s.score);
  const line = (title, sub, right, verdict) => `<div class="row"><span><b>${title}</b><small>${sub}</small></span><span class="r"><b>${right}</b><small class="${VERDICT[verdict][1]}">${t(VERDICT[verdict][0])}</small></span></div>`;
  const n = newsScore();
  return `<p class="mute gap" style="font-size:13px">${t("Before real money, a strategy needs 6 months of practice trading, to be ahead of the Nifty after charges, and never more than 15% below its best.")}</p>
    <h2>${t("Strategies on practice money")}</h2>${list(sessions.map((s) => line(esc(BOTS[s.name] ? t(BOTS[s.name]) : t("Strategy test: {0}", s.name)), `${t("Nifty")} ${pct(s.nifty)} · ${t("worst drop {0}%", num(s.worst, 1))}<br>${esc(s.score.why)}`, `<span class="${cls(s.ret)}">${pct(s.ret)}</span>`, s.score.verdict)), t("Nothing sent yet."))}
    <h2>${t("Are the news calls right?")}</h2>${calls === null ? '<div class="skel"></div>' : line(t("{0} calls checked against a later close", n.calls), t("A coin gets 50%. Judged after 300 calls over 30 days; {0} days so far.", n.days), n.calls ? `${Math.round(n.mean)}%` : "–", n.verdict)}`;
}

/* ---------- the lessons ---------- */
let level = "";
const opened = new Set();
const doneLessons = () => { try { return JSON.parse(localStorage.getItem("lessons")) ?? []; } catch { return []; } };
function learnScreen() {
  const all = data?.learn?.lessons;
  if (!all?.length) return `<p class="empty">${t("No lessons yet. Your computer sends them.")}</p>`;
  const levels = [...new Set(all.map((l) => l.level))], now = levels.includes(level) ? level : levels[0], done = doneLessons();
  const part = (label, v) => (v ? `<p><b>${t(label)}</b> ${esc(v)}</p>` : "");
  return `<p class="mute gap" style="font-size:13px">${t("{0} of {1} lessons understood", done.filter((id) => all.some((l) => l.id === id)).length, all.length)}</p>
    <div class="chips">${levels.map((v) => `<button class="chip ${v === now ? "on" : ""}" data-level="${esc(v)}">${esc(v)}</button>`).join("")}</div>
    ${all.filter((l) => l.level === now).map((l) => `<details class="fold" data-lesson="${esc(l.id)}" ${opened.has(l.id) ? "open" : ""}><summary>${done.includes(l.id) ? "✓ " : ""}${esc(l.title)}</summary><p>${esc(l.what)}</p>${part("How it works:", l.how)}${part("Example:", l.example)}${part("What we measured:", l.found)}${part("Common mistake:", l.mistake)}${l.ask ? `<details><summary>${t("Check yourself:")} ${esc(l.ask[0])}</summary><p>${esc(l.ask[1])}</p></details>` : ""}<button class="chip gap ${done.includes(l.id) ? "on" : ""}" data-done="${esc(l.id)}">${t("I have understood this")}</button></details>`).join("")}`;
}
function toggleDone(id) {
  const done = doneLessons();
  localStorage.setItem("lessons", JSON.stringify(done.includes(id) ? done.filter((x) => x !== id) : [...done, id]));
}

/* ---------- past headlines ---------- */
let past = "", pastRows = null, pastAsked = 0;
function pastList() {
  if (pastRows === null) return "";
  if (pastRows === "wait") return `<p class="empty">${t("Searching…")}</p>`;
  if (pastRows === false) return `<p class="empty">${t("The search did not answer. Type again to retry.")}</p>`;
  return list(pastRows.map((r) => link(r.url, `<small>${esc(r.publisher)} · ${shortDay(r.at)}</small><b>${esc(r.title)}</b>`)), t("No headline found."));
}
/** Asks once typing pauses, and only the newest question's answer is shown. */
function searchPast(text) {
  past = text;
  const mine = ++pastAsked;
  setTimeout(async () => {
    if (mine !== pastAsked) return;
    const wanted = text.replace(/[*%_(),"\\]/g, " ").trim();
    let rows = null;
    if (wanted.length >= 3) {
      // the first search of the day can take a few seconds
      pastRows = "wait";
      if ($("#past-rows")) $("#past-rows").innerHTML = pastList();
      try { rows = await api(`news_archive?select=at,publisher,title,url&title=ilike.${encodeURIComponent(`*${wanted}*`)}&order=at.desc&limit=40`); }
      catch { rows = false; }
    }
    if (mine !== pastAsked) return;
    pastRows = rows;
    const box = $("#past-rows");
    if (box) box.innerHTML = pastList();
  }, 350);
}

/* ---------- today's suggestions ---------- */
/** Shares from the computer's likely-risers list that carry no warning, with how the list has done so far. */
function suggestions() {
  const p = data?.picks;
  if (!p?.rise?.length || !p.asOf) return "";
  const head = `<h2>${t("Suggested to buy")}</h2>`;
  if (Date.now() - Date.parse(p.asOf) > 5 * 86400000) return `${head}<p class="empty">${t("The newest list is from {0}: too old to suggest from. Your computer makes a new one each evening it is on.", shortDay(p.asOf))}</p>`;
  const r = data.listRecord;
  // a list that has trailed every share over thirty days or more is no longer suggested from
  const trails = (data.scoreboard ?? []).find((x) => x.list === "rise" && x.days >= 30 && x.edge < 0);
  if (trails) return `${head}<p class="empty">${t("Suggestions are off: over {0} days the list behind them did {1} against all busy shares, after costs.", trails.days, pct(trails.edge))}</p>${scores()}`;
  const clear = p.rise.filter((s) => facts.has(s) && !warnings(s).length).slice(0, 5);
  return `${head}<p class="mute" style="font-size:12.5px">${t("From prices to {0}. Shares with any warning are left out.", shortDay(p.asOf))} ${r ? t("Checked on {0} days so far: bought at the open and sold at the close, this list made {1} on average, all busy shares {2}.", r.days, pct(r.list), pct(r.market)) : t("Not yet checked against what happened.")} ${t("In tests on 2022 to 2026 it did not make money that way.")}</p>
    ${list(clear.map(priceRow), t("No share on the newest list is free of warnings."))}${scores()}`;
}

const LISTS = { rise: "Likely risers", "big rise": "Big rise", opening: "Likely to open higher", day: "Likely to close higher" };
function scores() {
  const all = (data?.scoreboard ?? []).filter((x) => LISTS[x.list]);
  if (!all.length) return "";
  return `<details style="margin:10px 0"><summary>${t("How each list has done")}</summary><p class="mute" style="font-size:12.5px">${t("Bought at the open and sold at the close, after costs. The second figure is against all busy shares: below zero means choosing did not help.")}</p>
    ${all.map((x) => `<div style="display:flex;justify-content:space-between;gap:8px;padding:6px 0"><span>${t(LISTS[x.list])} <span class="mute">${t("{0} days", x.days)}</span></span><span><b class="${cls(x.net)}">${pct(x.net)}</b> · <b class="${cls(x.edge)}">${pct(x.edge)}</b></span></div>`).join("")}</details>`;
}

/* the automatic trader: it runs in the online database and has its own pretend money */
const RULES = {
  fall: ["Bought after a sharp fall at the open"], volume: ["Bought a breakout on heavy volume"], news: ["", "Sold short on news and heavy volume"], weak: ["", "Sold short the weakest at 11:00"],
  gap: ["Bought after a gap down", "Sold short after a gap up"], break15: ["Bought a 15-minute breakout", "Sold short a 15-minute breakdown"], break30: ["Bought a 30-minute breakout", "Sold short a 30-minute breakdown"],
  vwap10: ["Bought on the 10:00 average-price signal", "Sold short on the 10:00 average-price signal"], vwap11: ["Bought on the 11:00 average-price signal", "Sold short on the 11:00 average-price signal"], vwap13: ["Bought on the 13:00 average-price signal", "Sold short on the 13:00 average-price signal"],
};
const ruleName = (x) => t(RULES[x.rule]?.[x.side === 1 ? 0 : 1] || x.rule);
const WHY = { "Stop reached": "Stop reached", "End of day": "End of day" };
let bot = null, botAt = 0;
function loadBot(now = false) {
  if (!now && Date.now() - botAt < 14000) return;
  botAt = Date.now();
  const mine = session;
  rpc("bot_status").then((b) => { if (mine !== session) return; bot = b; if (tab === "home" || tab === "more") render(); }, () => { bot = bot || false; if (tab === "more") render(); });
}
const gainRs = (v) => `${v > 0 ? "+" : ""}${rs(v, 0)}`;
const botRow = (x) => `<button class="row" data-stock="${esc(x.symbol)}"><span><b>${esc(x.symbol)}</b><small>${ruleName(x)}<br>${x.qty} × ${rs(x.entry, 2)} → ${rs(x.open ? x.last : x.exit, 2)} · ${x.open ? t("Open, stop {0}", rs(x.stop, 2)) : t(WHY[x.why] ?? x.why)}</small></span><span class="r"><b class="${cls(x.pnl)}">${gainRs(x.pnl)}</b></span></button>`;
/** One line on Home: how the trader is doing today. */
function botCard() {
  loadBot();
  if (!bot) return "";
  const open = bot.trades.filter((x) => x.open).length;
  return `<h2>${t("Auto trader")}</h2><button class="row" data-bot><span><b>${bot.active ? t("{0} open, {1} closed today", open, bot.trades.length - open) : t("Switched off")}</b><small>${t("Practice money. Tap to see every trade.")}</small></span><span class="r"><b class="${cls(bot.today)}">${gainRs(bot.today)}</b></span></button>`;
}
function botScreen() {
  loadBot();
  if (bot === null) return '<div class="skel gap"></div><div class="skel"></div>';
  if (!bot) return `<p class="empty">${t("The trader could not be reached. Check the internet.")}</p>`;
  const open = bot.trades.filter((x) => x.open), done = bot.trades.filter((x) => !x.open);
  return `<div class="stats gap"><div><span class="label">${t("Balance")}</span><b>${rs(bot.balance, 0)}</b><small class="${cls(bot.balance - bot.start)}">${gainRs(bot.balance - bot.start)}</small></div><div><span class="label">${t("Today")}</span><b class="${cls(bot.today)}">${gainRs(bot.today)}</b></div></div>
    <div class="set"><span>${t("Trading by itself")}<small>${t("Checks every minute, 9:15 to 3:15, with your computer off")}</small></span><button class="sw ${bot.active ? "on" : ""}" role="switch" aria-checked="${!!bot.active}" aria-label="${t("Trading by itself")}" data-botswitch></button></div>
    ${bot.note ? `<p class="mute" style="font-size:12px">${esc(bot.note)}${bot.lastRun ? ` · ${ago(bot.lastRun)}` : ""}</p>` : ""}
    ${bot.learner ? `<h2>${t("What it has learned")}</h2><p class="fact">${t("Taught by {0} past signals. Today it saw {1} and passed over {2}.", num(bot.learner.signals, 0), bot.learner.today, bot.learner.passed)}${bot.learner.passedAvg == null ? "" : ` ${t("Those passed over would so far have averaged {0}.", pct(bot.learner.passedAvg))}`}</p><p class="mute" style="font-size:12px">${t("It buys or sells only when it expects a gain after costs, and learns each evening from every signal.")}</p>` : ""}
    <h2>${t("Open now")}</h2>${list(open.map(botRow), t("Nothing open."))}
    <h2>${t("Closed today")}</h2>${list(done.map(botRow), t("Nothing closed yet."))}
    ${bot.rules.length ? `<h2>${t("How each rule has done")}</h2>${bot.rules.map((r) => `<div class="row"><span><b>${ruleName(r)}</b><small>${t("{0} trades, {1} won", r.n, r.won)}</small></span><span class="${cls(r.pnl)}">${gainRs(r.pnl)}</span></div>`).join("")}` : ""}
    ${bot.days.length ? `<h2>${t("Day by day")}</h2>${bot.days.map((d) => `<div class="row"><span>${shortDay(d.day)}</span><span class="${cls(d.pnl)}">${gainRs(d.pnl)}</span></div>`).join("")}` : ""}
    <p class="mute gap" style="font-size:12px">${t("Pretend money; no order goes to a broker. At most {0} a trade, and no new trades after losing {1} in a day. In tests on past days it did not earn: watch it before trusting it.", rs(bot.perTrade, 0), rs(bot.dayLoss, 0))}</p>`;
}

/* ---------- market map, funds, data, the computer's jobs ---------- */
let morePart = "bot";
function moreScreen() {
  return seg("more", [["bot", "Auto trader"], ["map", "Map"], ["funds", "Funds"], ["data", "Data"], ["pc", "Computer"]], morePart) + { bot: botScreen, map: mapScreen, funds: fundsScreen, data: dataScreen, pc: pcScreen }[morePart]();
}
/** Draws the screen again when something it was waiting for arrives. */
const arrived = () => { if (tab === "more" && !document.activeElement?.matches("input")) render(); };

let market = null, marketAt = 0;
function loadMarket() {
  if (Date.now() - marketAt < 55000) return;
  marketAt = Date.now();
  rpc("live_map", { shares: window.NIFTY100.map((r) => r[0]) }).then((m) => { market = m ?? false; arrived(); }, () => { market = market || false; marketAt = 0; arrived(); });
}
const heat = (p) => `background:color-mix(in srgb, var(--${p >= 0 ? "up" : "down"}) ${Math.round(14 + Math.min(1, Math.abs(p) / 3) * 66)}%, transparent)`;
function mapScreen() {
  loadMarket();
  if (market === null) return '<div class="skel gap"></div><div class="skel"></div>';
  if (!market) return `<p class="empty">${t("The market map could not be loaded.")}</p>`;
  const groups = new Map(), all = [];
  for (const [symbol, industry] of window.NIFTY100) {
    const q = market.stocks?.[symbol];
    if (!q) continue;
    const item = [symbol, Number(q[0]), Number(q[1])];
    all.push(item);
    if (!groups.has(industry)) groups.set(industry, []);
    groups.get(industry).push(item);
  }
  all.sort((a, b) => b[2] - a[2]);
  const up = all.filter((x) => x[2] > 0).length, down = all.filter((x) => x[2] < 0).length;
  const line = ([s, price, p]) => row(s, esc(nameOf(s)), rs(price, 2), `<span class="${cls(p)}">${pct(p)}</span>`);
  const figure = (x) => `<div><span class="label">${esc(x.name)}</span><b>${num(x.last)}</b><small class="${cls(x.pct)}">${pct(x.pct)}</small></div>`;
  return `<p class="mute gap" style="font-size:12px">${t("Updated {0}", ago(market.at))} · ${t("from Yahoo, can lag a few minutes")}</p>
    ${up + down ? `<h2>${t("Nifty 100")} · <span class="pos">${up}</span> / <span class="neg">${down}</span></h2>
    ${[...groups].sort((a, b) => b[1].length - a[1].length).map(([industry, items]) => `<p class="mute" style="font-size:12px;margin:12px 0 4px">${esc(industry)}</p><div class="tiles">${items.sort((a, b) => b[2] - a[2]).map(([s, , p]) => `<button data-stock="${esc(s)}" style="${heat(p)}"><b>${esc(s)}</b><span>${pct(p)}</span></button>`).join("")}</div>`).join("")}
    <h2>${t("Rose most")}</h2>${list(all.slice(0, 5).map(line), "")}<h2>${t("Fell most")}</h2>${list(all.slice(-5).reverse().map(line), "")}` : ""}
    ${market.sectors?.length ? `<h2>${t("Sectors today")}</h2>${[...market.sectors].sort((a, b) => b.pct - a.pct).map((x) => `<div class="row"><span>${esc(x.name)}</span><span class="${cls(x.pct)}">${pct(x.pct)}</span></div>`).join("")}` : ""}
    ${market.world?.length ? `<h2>${t("World, currency and commodities")}</h2><div class="stats" style="margin-top:4px">${market.world.map(figure).join("")}</div>` : ""}`;
}

/* the data library: one large sealed record, fetched when first wanted */
let library = null, libraryBusy = false;
function loadLibrary() {
  if (library || libraryBusy) return;
  libraryBusy = true;
  const mine = session;
  Promise.all([api("site_snapshot?select=*&id=eq.3"), store("readonly", (s) => s.get("data"))])
    .then(async ([rows, key]) => { const got = rows[0] && key ? await unlock(rows[0], key) : false; if (mine === session) library = got; })
    .catch(() => { if (mine === session) library = false; })
    .finally(() => { libraryBusy = false; arrived(); if (open.startsWith("*")) redrawExtra(); });
}
const libraryMissing = () => (library === false ? `<p class="empty">${t("The library could not be loaded.")} <button class="link" data-library>${t("Try again")}</button></p>` : '<div class="skel gap"></div><div class="skel"></div><div class="skel"></div>');

let fundText = "", fundHits = null, fundAsked = 0;
const navs = new Map();
const fundRow = (code, name, kind, right) => `<button class="row" data-fund="${esc(code)}"><span><b>${esc(name)}</b><small>${esc(kind)}</small></span><span class="r">${right}</span></button>`;
function fundHitList() {
  if (fundHits === null) return "";
  if (fundHits === false) return `<p class="empty">${t("The search did not answer. Type again to retry.")}</p>`;
  return list(fundHits.map((h) => fundRow(h.scheme_code, h.scheme_name, h.category_sub ?? "", "")), t("No fund found."));
}
function searchFunds(text) {
  fundText = text;
  const mine = ++fundAsked;
  setTimeout(async () => {
    if (mine !== fundAsked) return;
    let rows = null;
    if (text.trim().length >= 3) { try { rows = await rpc("fund_search", { q: text }); } catch { rows = false; } }
    if (mine !== fundAsked) return;
    fundHits = rows;
    const box = $("#fund-hits");
    if (box) box.innerHTML = fundHitList();
  }, 350);
}
function fundsScreen() {
  loadLibrary();
  const search = `<input id="fund" class="gap" placeholder="${t("Search any mutual fund by name")}" value="${esc(fundText)}" autocomplete="off"><div id="fund-hits">${fundHitList()}</div>`;
  if (!library) return search + libraryMissing();
  return `${search}<h2>${t("Largest share and mixed funds, direct plans")}</h2><p class="mute" style="font-size:12px">${t("Largest first. The figure is the return over one year.")}</p>
    ${list(library.funds.rows.slice(0, 60).map((r) => fundRow(r[0], r[1], r[2], `<b class="${cls(r[7])}">${pct(r[7])}</b>`)), t("No fund found."))}`;
}
function fundSheet(code, animate) {
  const r = library?.funds?.rows.find((x) => String(x[0]) === code), hit = fundHits?.find?.((x) => String(x.scheme_code) === code);
  const name = r?.[1] ?? hit?.scheme_name ?? code;
  if (!navs.has(code)) {
    navs.set(code, null);
    rpc("fund_nav", { code: Number(code) }).then((rows) => { navs.set(code, rows ?? []); redrawExtra(); }, () => { navs.set(code, false); redrawExtra(); });
  }
  const nav = navs.get(code), held = Object.entries(library?.funds?.holdings ?? {}).find(([n]) => name.startsWith(n))?.[1];
  sheet(`<h3>${esc(name)}</h3><p class="mute">${esc(r?.[2] ?? hit?.category_sub ?? "")}</p>
    ${r ? `<div class="facts gap">${[["1 month", r[5]], ["6 months", r[6]], ["1 year", r[7]], ["3 years, a year", r[8]], ["5 years, a year", r[9]]].map(([k, v]) => `<div><span>${t(k)}</span><b class="${cls(v)}">${pct(v)}</b></div>`).join("")}</div>` : ""}
    <h2>${t("Price (NAV), up to 5 years")}</h2>${nav === null ? '<div class="skel" style="height:150px"></div>' : nav === false ? `<p class="empty">${t("The chart could not be loaded.")}</p>` : chart("fund", nav.map((x) => Number(x.nav)), nav.map((x) => `${shortDay(x.date)} · ${num(x.nav)}`), 150)}
    ${held ? `<h2>${t("Largest holdings, month to {0}", esc(library.funds.month))}</h2>${held.map((h) => (facts.has(h[0]) ? row(h[0], esc(nameOf(h[0])), `${num(h[2])}%`, "") : `<div class="row"><span>${esc(h[1])}</span><span>${num(h[2])}%</span></div>`)).join("")}` : ""}
    <p class="mute gap" style="font-size:12px">${t("Past returns say nothing certain about future ones.")}</p>`, animate);
}

const GROUPS = { vigil: "Company filings and signals", tremor: "Money flows, economy and global credit", mf: "Mutual funds", sif: "Specialised investment funds", news: "Headlines", cricket: "Cricket" };
function dataScreen() {
  loadLibrary();
  if (!library) return libraryMissing();
  return `${Object.entries(GROUPS).map(([app, title]) => { const sets = library.datasets.filter((d) => d.app === app); return sets.length ? `<h2>${t(title)}</h2>${sets.map((d) => `<button class="row" data-set-id="${esc(d.id)}"><span><b>${esc(d.title)}</b><small>${d.total ? t("{0} rows", num(d.total, 0)) : ""} ${esc(String(d.covers ?? "").slice(0, 60))}</small></span><span class="mute">›</span></button>`).join("")}` : ""; }).join("")}
    ${library.cricket?.length ? `<h2>${t("Cricket leaders")}</h2>${library.cricket.map((c) => `<details class="fold"><summary>${esc(c.name)}</summary>${[["Runs", c.runs], ["Wickets", c.wickets]].map(([label, rows]) => `<p>${t(label)}</p>${rows.map((r) => `<div class="row"><span>${esc(r[0])}</span><span>${num(r[1], 0)}</span></div>`).join("")}`).join("")}</details>`).join("")}<p class="mute gap" style="font-size:12px">Cricsheet (ODC-BY 1.0)</p>` : ""}`;
}
let filter = "";
/** The rows of a dataset that hold what is typed, a hundred at most. */
function setRows(d) {
  const q = filter.trim().toLowerCase(), hits = q ? d.rows.filter((r) => r.join(" ").toLowerCase().includes(q)) : d.rows;
  return `<p class="mute" style="font-size:12px">${t("Showing {0} of {1} rows", Math.min(100, hits.length), hits.length)}</p><div class="scroll"><table><tr>${d.cols.map((c) => `<th>${esc(c)}</th>`).join("")}</tr>${hits.slice(0, 100).map((r) => `<tr>${r.map((v) => `<td>${/^https:\/\//.test(v) ? `<a href="${esc(v)}">${t("open")}</a>` : esc(String(v).slice(0, 80))}</td>`).join("")}</tr>`).join("")}</table></div>`;
}
function setSheet(id, animate) {
  const d = library?.datasets?.find((x) => x.id === id);
  if (!d) return sheet(libraryMissing(), animate);
  sheet(`<h3>${esc(d.title)}</h3><p class="mute gap">${esc(d.about)}</p><p class="mute" style="font-size:12px">${esc(d.by)} ${esc(d.covers)}</p>
    <div class="chips">${(d.files ?? []).map((f) => (/^https:\/\//.test(f[1]) ? `<a class="chip" href="${esc(f[1])}">${t("Download all ({0})", esc(f[0]))}</a>` : "")).join("")}</div>
    ${d.rows?.length ? `<input id="filter" class="gap" placeholder="${t("Filter these rows")}" value="${esc(filter)}" autocomplete="off"><div id="set-rows">${setRows(d)}</div>` : `<p class="empty">${t("Too large to show here: use the download.")}</p>`}`, animate);
}
/** A fund or a dataset open in the sheet is drawn again as its figures arrive. */
function redrawExtra(animate = false) {
  if (drag || (!animate && document.activeElement?.matches("input"))) return;
  if (open.startsWith("*fund:")) fundSheet(open.slice(6), animate);
  else if (open.startsWith("*set:")) setSheet(open.slice(5), animate);
}

/* the computer's jobs: the phone asks through the database, the dashboard on the computer runs them */
const PC_JOBS = [["daily", "Evening routine", "Everything for tomorrow: prices, forecasts, lists, risk ratings. Takes hours."], ["refresh", "Download fresh prices", ""], ["news", "Get headlines", ""], ["picks", "Build tonight's shortlist", ""], ["forecast", "Forecast tomorrow's openings", ""], ["pumps", "Check shares that have shot up", ""], ["learn", "Learn from the latest results", ""], ["paper", "Update the practice strategies", ""]];
const PC_SAYS = { waiting: "Waiting for the computer", running: "Running now", done: "Done", failed: "Failed", expired: "Not run: the computer was off" };
let pc = null, pcAt = 0;
function loadPc(now = false) {
  if (!now && Date.now() - pcAt < 9000) return;
  pcAt = Date.now();
  rpc("pc_status").then((s) => { pc = s; arrived(); }, () => { pc = pc || false; arrived(); });
}
function pcScreen() {
  loadPc();
  if (pc === null) return '<div class="skel gap"></div><div class="skel"></div>';
  if (!pc) return `<p class="empty">${t("The computer could not be asked about. Check the internet.")}</p>`;
  const on = pc.seen && Date.now() - Date.parse(pc.seen) < 90000;
  const name = (id) => t(PC_JOBS.find((j) => j[0] === id)?.[1] ?? id);
  return `<div class="row"><span><b class="${on ? "pos" : "neg"}">${t(on ? "Your computer is on" : "Your computer is not answering")}</b><small>${on ? (pc.busy ? t("Busy: {0}", esc(pc.busy)) : t("Ready")) : `${pc.seen ? t("Last seen {0}.", ago(pc.seen)) : ""} ${t("Open the dashboard on it. What you ask for waits up to 12 hours.")}`}</small></span></div>
    <h2>${t("Run on the computer")}</h2>${PC_JOBS.map(([id, label, note]) => `<div class="set"><span>${t(label)}${note ? `<small>${t(note)}</small>` : ""}</span><button class="link" data-job="${id}">${t("Run")}</button></div>`).join("")}
    ${pc.jobs?.length ? `<h2>${t("Asked for")}</h2>${pc.jobs.map((j) => `<div class="row"><span><b>${name(j.name)}</b><small>${ago(j.ended_at ?? j.started_at ?? j.asked_at)}${j.note ? ` · ${esc(j.note)}` : ""}</small></span><span class="${j.status === "failed" ? "neg" : j.status === "done" ? "pos" : "mute"}">${t(PC_SAYS[j.status] ?? j.status)}</span></div>`).join("")}` : ""}`;
}
