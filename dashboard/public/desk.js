"use strict";
/* The Gemini desk: its note on the day, a question box and what could go wrong with the listed shares. Also the small
   signs other pages show: trust in the opening forecast, good days to buy, and stops against a share's usual swing. */
const Desk = (() => {
  let data = null, asked = "", busy = "", problem = "";
  const talk = []; // this visit's questions and answers, newest first
  const IDEAS = ["Why did the market move the last session?", "Which industries are strongest now, and why?", "How risky is Cupid now?", "What could go wrong next week?", "Compare TCS and Infosys on sales, profit and debt"];
  const SURE = { clear: ["g", "clear"], likely: ["a", "likely"], guess: ["r", "a guess"] }, VIEW = { up: ["g", "higher"], down: ["r", "lower"], none: ["a", "no view"] }, DANGER = { high: ["r", "high"], medium: ["a", "medium"], low: ["g", "low"] };
  // the words come from a model, so a label it makes up must not break the page
  const pill = (map, key) => { const [c, word] = map[key] ?? ["a", String(key ?? "")]; return `<span class="pill ${c}">${esc(word)}</span>`; };
  const safe = (link) => (/^https?:\/\//i.test(link ?? "") ? esc(link) : "#");
  const wait = (what) => (busy === what ? "disabled" : "");

  const reply = (r) => `<div class="card" style="margin-top:10px"><b>${esc(r.question)}</b><p style="font-size:14px;line-height:1.6">${esc(r.answer)}</p>
    ${r.points.length ? `<ul>${r.points.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
    <p class="mute"><b>Not known:</b> ${esc(r.notKnown)}</p>
    <p class="hint">Looked at: ${r.looked.length ? r.looked.map((x) => `${esc(x.command)}${x.ok ? "" : " (did not open)"}`).join(", ") : "headlines only"}. Answered by ${esc(r.model)}.</p></div>`;

  const note = (n) => `<div class="card"><div class="row" style="justify-content:space-between"><b style="font-size:17px">${esc(n.headline)}</b><span class="mute">${ago(n.at)}, prices to ${esc(n.asOf)}, by ${esc(n.model)}</span></div>
      <p style="font-size:14px;line-height:1.6">${esc(n.summary)}</p></div>
    <h2>What moved, and why</h2>
    <div class="grid g2">${n.why.map((w) => `<div class="card"><div class="row" style="justify-content:space-between"><b>${esc(w.what)}</b>${pill(SURE, w.sure)}</div><p>${esc(w.because)}</p><div class="mute" style="font-size:11.5px">${w.sources.map((s) => `<a href="${safe(s.link)}" target="_blank" rel="noopener noreferrer">${esc(s.title)}</a>`).join("<br>")}</div></div>`).join("")}</div>
    ${n.unexplained ? `<div class="note-box"><b>Not explained by the news:</b> ${esc(n.unexplained)}</div>` : ""}
    <div class="grid g2"><div class="card"><b>Watch next</b><ul>${n.watch.map((w) => `<li><b>${esc(w.what)}</b>: ${esc(w.why)}</li>`).join("")}</ul></div>
      <div class="card"><b>Risks</b><ul>${n.risks.map((r) => `<li>${esc(r)}</li>`).join("")}</ul></div></div>
    <h2>Its view of the next five sessions</h2>
    <div class="card tscroll"><p>Nifty: ${pill(VIEW, n.market.view)} <span class="mute">its own confidence ${Number(n.market.confidence) || 0} of 100, not a measured chance.</span> ${esc(n.market.reason)}</p>
      ${n.shares.length ? `<table class="score"><tr><th>Share</th><th>View</th><th class="wrap">Why</th><th>Sure?</th></tr>${n.shares.map((s) => `<tr><td class="sym">${esc(s.symbol)}</td><td>${pill(VIEW, s.view)}</td><td class="wrap">${esc(s.why)}</td><td>${pill(SURE, s.sure)}</td></tr>`).join("")}</table>` : ""}
      <p class="hint">These are written down and scored after five sessions. They are not tips. In our tests good news was mostly in the price by the next opening.</p></div>`;

  function record(d) {
    const r = d.record, levels = Object.entries(d.dangerRecord);
    return `<h2>Has it been right?</h2><div class="card"><p>${r.scored ? `${r.rightPct}% of its ${r.scored} scored views went the way it said.` : "No view is old enough to score yet."} ${r.scored < 100 ? "Fewer than 100 scored views cannot tell skill from luck." : ""} ${r.viewsGiven} views are written down, and the misses are shown to it before it writes again.</p>
      ${levels.length ? `<table><tr><th>It said danger was</th><th>Shares</th><th>Change in a month</th><th>Lowest on the way</th></tr>${levels.map(([k, v]) => `<tr><td>${pill(DANGER, k)}</td><td>${v.n}</td><td class="${cls(v.move)}">${pct(v.move, 1)}</td><td class="neg">${pct(v.worst, 1)}</td></tr>`).join("")}</table>` : '<p class="mute">The danger labels are scored a month after each review.</p>'}</div>`;
  }

  function view() {
    if (!data) return '<div class="card empty">Loading...</div>';
    if (data.error) return empty(esc(data.error));
    const n = data.note;
    return `<div class="card"><form id="desk-ask" class="row"><input name="question" maxlength="600" autocomplete="off" placeholder="Ask about a share, an industry or the market" value="${esc(asked)}" style="flex:1;min-width:220px"><button class="primary" ${wait("ask")}>${busy === "ask" ? "Looking it up..." : "Ask"}</button></form>
      <div class="chips" style="margin-top:8px">${IDEAS.map((x) => `<button type="button" class="chip" data-idea="${esc(x)}" ${wait("ask")}>${esc(x)}</button>`).join("")}</div>
      <p class="hint">It opens up to five pages of the terminal by itself, then answers from them. Usually under a minute. Your question goes to Google, so leave out names and amounts of money. What you hold is not sent.</p></div>
    ${problem ? `<div class="note-box bad">${esc(problem)}</div>` : ""}
    ${talk.map(reply).join("")}
    <h2>Today's note</h2>
    <p class="row"><button type="button" data-desk="note" ${wait("note")}>${busy === "note" || data.writing ? "Writing a new note..." : "Write a new note now"}</button>${data.problem ? `<span class="mute">${esc(data.problem)}</span>` : ""}</p>
    ${n ? note(n) : '<div class="card empty">The first note is being written. It takes about a minute.</div>'}
    <h2>What could go wrong with the listed shares</h2>
    <p class="hint">Tonight's list and the monthly lists, whoever holds them. The label compares shares within the list, and is a model's reading, not a measured chance.</p>
    <p><button type="button" data-desk="dangers" ${wait("dangers")}>${busy === "dangers" ? "Reading, about two minutes..." : "Review them now"}</button></p>
    ${data.dangers.length ? `<div class="card tscroll"><table class="score"><tr><th>Share</th><th>Danger</th><th class="wrap">Why it might fall</th><th class="wrap">Watch</th><th>List</th></tr>${data.dangers.map((x) => `<tr><td class="sym">${esc(x.symbol)}</td><td>${pill(DANGER, x.danger)}</td><td class="wrap">${esc(x.why)}</td><td class="wrap">${esc(x.watch)}</td><td>${esc(x.lists.join(", "))}</td></tr>`).join("")}</table></div>` : '<div class="card empty">Not reviewed yet.</div>'}
    ${record(data)}
    ${data.earlier.length ? `<h2>Earlier notes</h2><div class="card"><ul class="story">${data.earlier.map((e) => `<li><span class="mute" style="width:78px;flex:none">${ago(e.at)}</span><span>${esc(e.headline)}</span></li>`).join("")}</ul></div>` : ""}`;
  }

  const here = () => location.hash === "#desk";
  const typing = () => document.activeElement?.closest("#desk-ask");
  async function load() {
    try { data = await (await fetch("/api/desk")).json(); } catch { data = { error: "The dashboard server did not answer." }; }
    if (here() && !typing()) render();
  }
  async function send(what, body) {
    if (busy) return;
    busy = what; problem = ""; render();
    try {
      const r = await (await fetch("/api/desk", { method: "POST", body: JSON.stringify(body) })).json();
      if (r.error) problem = r.error;
      else if (what === "ask") { talk.unshift(r); asked = ""; } else data = r;
    } catch { problem = "The dashboard server did not answer."; }
    busy = "";
    if (here()) render();
  }
  const question = (q) => { asked = q; if (q.trim()) send("ask", { action: "ask", question: q, earlier: talk.slice(0, 3).reverse().map((x) => ({ question: x.question, answer: x.answer })) }); };
  document.addEventListener("input", (e) => { if (e.target.closest?.("#desk-ask")) asked = e.target.value; });
  document.addEventListener("submit", (e) => { if (e.target.id !== "desk-ask") return; e.preventDefault(); document.activeElement?.blur(); question(asked); });
  document.addEventListener("click", (e) => {
    const idea = e.target.closest("[data-idea]"), run = e.target.closest("[data-desk]");
    if (idea) question(idea.dataset.idea);
    if (run) send(run.dataset.desk, { action: run.dataset.desk });
  });
  window.addEventListener("hashchange", () => { if (here()) load(); });
  setInterval(() => { if (here() && !busy && (data?.writing || !data?.note || Date.now() - Date.parse(data.note.at) > 10 * 60_000)) load(); }, 30_000);
  return { view, load };
})();

/* ---------- signs for the other pages ---------- */
const Signs = (() => {
  let now = null;
  const day = (t) => new Date(`${t}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  async function load() { try { const r = await (await fetch("/api/signs")).json(); if (!r.error) now = r; } catch { /* the pages do without */ } }
  const trust = (c) => (c ? `<div class="note-box ${c.level === "low" ? "bad" : ""}"><b>Trust in the opening forecast: ${esc(c.level)}.</b> ${esc(c.why[0].toUpperCase() + c.why.slice(1))}. ${c.level === "low" ? "In testing the list earned about half as much on days like this." : ""} <span class="mute">Type LINKS in the Terminal for the markets behind it.</span></div>` : "");
  const buyDays = (b) => (b ? [b.turn ? "Now" : "Not now", `${day(b.from)} to ${day(b.to)}: since 2009 the market rose mostly around the turn of the month${now?.brake?.brake ? ". The market brake is on, so more risk" : ""}`] : null);
  /** In 100 months, how many reach a stop this far down by ordinary movement: the same sum as src/terminal/signs.ts. */
  function hit(stop, month, hits) {
    const at = [[0, 1], ...Object.entries(hits).map(([k, v]) => [Number(k), v])].sort((a, b) => a[0] - b[0]), x = stop / month, i = at.findIndex(([k]) => k >= x);
    if (i < 0) return at[at.length - 1][1] * 100;
    if (i === 0) return 100;
    const [[a, va], [b, vb]] = [at[i - 1], at[i]];
    return (va + ((vb - va) * (x - a)) / (b - a)) * 100;
  }
  /** Each share's usual swing beside the stop typed in the form. */
  function stops(symbols, stop) {
    const w = now?.swings, rows = symbols.filter((s) => w?.month[s]);
    if (!rows.length) return "";
    const typed = Number(stop) > 0 ? Number(stop) : 5;
    return `<details style="margin-top:8px"><summary>How far do these shares usually swing? Is my stop-loss too tight?</summary>
      <table><tr><th>Share</th><th>Usual swing in a month</th><th>A ${typed}% stop is reached by ordinary movement</th><th>A stop with room</th></tr>${rows.sort((a, b) => w.month[b] - w.month[a]).map((s) => `<tr><td class="sym">${esc(s)}</td><td>${num(w.month[s], 1)}%</td><td class="${hit(typed, w.month[s], w.hits) > 50 ? "neg" : ""}">${Math.round(hit(typed, w.month[s], w.hits))} months in 100</td><td>${Math.round(w.month[s] * 1.5)}% down</td></tr>`).join("")}</table>
      <p class="hint">Worked out each evening from the share's own last 60 sessions, prices to ${esc(w.asOf)}. Type a stop-loss above to change the third column. A wider stop is hit less often but loses more each time, so it goes with fewer shares. This only informs: it changes none of your settings.</p></details>`;
  }
  /** Shares that broke out today, for holding for weeks. */
  function swingList() {
    const l = now?.swingList;
    if (!l) return "";
    const rows = l.rows.slice(0, 10).map((r) => `<tr><td class="sym">${esc(r.symbol)}</td><td>${num(r.close)}</td><td>${num(r.swing, 1)}%</td><td>${num(r.sellAt)} <span class="mute">(${num(r.room, 0)}% down)</span></td></tr>`).join("");
    return `<h2>Swing list: shares to hold for weeks</h2>
      <p class="hint">Shares that closed at a new 50-day high on ${esc(l.asOf)} after a calm spell, best first. The rule buys at the next opening, holds ten at most with 7% of the money in each, and sells when a share closes under the level. The level moves up with the share's best close.</p>
      ${l.brake !== false ? `<div class="note-box bad"><b>${l.brake ? "The market brake is on: the rule buys none of these now." : "No brake reading for this day: the rule buys none of these."}</b> The list is for reading only.</div>` : ""}
      <div class="card">${rows ? `<table><tr><th>Share</th><th>Close</th><th>Usual swing in a month</th><th>Sell if it closes under</th></tr>${rows}</table>` : '<div class="empty">No share broke out today.</div>'}</div>
      <p class="hint">In testing fewer than half of the trades made money, and the worst fall was about 20%. Type SETUPS and your capital in the Terminal for the number of shares.</p>`;
  }
  /** Calls for the next session, only where the model is sure, and the list for one night. */
  function calls() {
    const c = now?.calls, n = now?.night;
    const part = (rows, title, none) => `<div><h3>${title} <span class="mute">${rows.length || ""}</span></h3>${rows.length ? `<table>${rows.slice(0, 10).map((r) => `<tr><td class="sym">${esc(r.symbol)}</td><td>${num(r.chance, 0)} in 100</td></tr>`).join("")}</table>` : `<p class="mute">${none}</p>`}</div>`;
    return `${c ? `<h2>Up or down, only when sure</h2>
      <p class="hint">Made from prices to ${esc(c.asOf)}. Of the ${c.looked} most traded shares, only these get a view. In testing on 2025-26 the opening calls were right 77 times in 100 and the closing calls 61. An opening jump cannot be bought once it has happened.</p>
      <div class="card grid g3">${part(c.open_up, "Opens higher", "No sure call tonight.")}${part(c.close_up, "Closes higher", "No sure call tonight.")}${part(c.close_down, "Closes lower", "No sure call tonight.")}</div>` : ""}
      <h2>Overnight list: bought before the close, sold at the next opening</h2>
      <p class="hint">Ten shares, made from the prices of that minute. Press the button between 15:00 and 15:29 on a trading day. In testing it made about 0.12% a night after costs in 2025-26, with a worst fall of 31%; if costs are twice as high, little is left. It places no orders. Use practice money until its own record is at least 60 nights long.</p>
      <p><button type="button" data-job="nightlist">Overnight list</button></p>
      ${n ? `<div class="card"><p class="mute">Made at ${esc(n.at)} on ${esc(n.asOf)}</p><table><tr><th>Share</th><th>Price then</th><th>Expected by the opening</th><th>Costs</th></tr>${n.picks.map((p) => `<tr><td class="sym">${esc(p.s)}</td><td>${num(p.price)}</td><td>${num(p.expected)}%</td><td>${num(p.cost)}%</td></tr>`).join("")}</table></div>` : ""}`;
  }
  load();
  setInterval(load, 10 * 60_000);
  return { trust: (c) => trust(c ?? now?.confidence), buyDays: (b) => buyDays(b ?? now?.buyDays), stops, swingList, calls, now: () => now };
})();
