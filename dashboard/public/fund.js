"use strict";
/* The fund builder: type an amount, a time and how far it may fall; see what the tested years say, then have a basket made. */
const Fund = (() => {
  const form = { amount: "100000", months: "12", bear: "20", goal: "", kind: "steady", wish: "" };
  let now = null, funds = null, busy = false, problem = "", timer = 0, turn = 0, shown = "";
  const rs = (n) => `Rs\u00a0${Math.round(n).toLocaleString("en-IN")}`;
  const mixText = (m) => [[m.shares, "shares"], [m.gold, "gold"], [m.cash, "cash or a liquid fund"]].filter(([x]) => x > 0).map(([x, w]) => `${Math.round(x * 100)}% ${w}`).join(", ");
  const RISK = { low: "g", medium: "a", high: "r" };
  const pick = (name, rows) => `<select name="${name}">${rows.map(([v, t]) => `<option value="${v}" ${form[name] === v ? "selected" : ""}>${esc(t)}</option>`).join("")}</select>`;

  const formHtml = () => `<div class="card"><form id="fund-form"><div class="row" style="flex-wrap:wrap;gap:12px;align-items:flex-end">
      <label>Money to put in, Rs<br><input name="amount" inputmode="numeric" value="${esc(form.amount)}" style="width:130px"></label>
      <label>For how long<br>${pick("months", [["3", "3 months"], ["6", "6 months"], ["12", "1 year"], ["18", "1 and a half years"], ["24", "2 years"], ["36", "3 years"]])}</label>
      <label>Most it may fall on the way<br>${pick("bear", [["5", "5%"], ["10", "10%"], ["15", "15%"], ["20", "20%"], ["30", "30%"], ["40", "40%"]])}</label>
      <label>Wanted at the end, Rs (if any)<br><input name="goal" inputmode="numeric" value="${esc(form.goal)}" style="width:130px"></label>
      <label>Kind of shares<br>${pick("kind", [["steady", "Steady risers"], ["growing", "Steady risers with growing sales"]])}</label></div>
      <label style="display:block;margin-top:10px">Any wish? For example: no tobacco, more banks<br><input name="wish" maxlength="300" value="${esc(form.wish)}" style="width:100%"></label>
      <p class="row" style="margin-top:10px"><button class="primary" ${busy ? "disabled" : ""}>${busy ? "Choosing shares, about a minute..." : "Make my fund"}</button></p>
      <p class="hint">Your wish goes to Google's Gemini with a list of 30 shares and their figures. Your amount, your goal and what you hold are not sent.</p></form></div>`;

  function planHtml() {
    if (!now) return '<div class="card empty">Working out the plan...</div>';
    if (now.error) return `<div class="note-box bad">${esc(now.error)}</div>`;
    const a = now.wish.amount, o = now.now, end = (p) => rs(a * (1 + p / 100));
    const box = (label, value, note) => `<div class="card"><div class="mute">${label}</div><b style="font-size:20px">${value}</b><div class="mute" style="font-size:12px">${note}</div></div>`;
    return `<h2>What to expect</h2>
      <div class="grid g4">
        ${box("How to split it", mixText(now.mix), "the best tested split that stayed within your limit")}
        ${box("Middle result", end(o.middle), `${pct(o.middle, 1)} in ${now.wish.months} months: half the tested stretches did better, half worse`)}
        ${box("Bad to good range", `${end(o.low)} to ${end(o.high)}`, "8 in 10 tested stretches ended between these")}
        ${box("Risk", `<span class="pill ${RISK[now.risk]}">${esc(now.risk)}</span>`, `worst fall on the way ${pct(o.worstFall, 0)}; ended with a loss ${Math.round(o.lossChance)} times in 100`)}
      </div>
      ${now.wish.goal ? `<div class="note-box ${o.reach < 50 ? "bad" : ""}"><b>${rs(now.wish.goal)} was reached in ${Math.round(o.reach)} of 100 tested stretches.</b> It needs ${pct(now.neededPct, 0)} in ${now.wish.months} months, which is ${num(now.perMonthPct, 1)}% every month. ${now.needed ? `With a middle result you would need to put in ${rs(now.needed)}.` : ""} More time helps more than more risk.</div>` : ""}
      <div class="grid g2"><div class="card tscroll"><b>If you wait longer, same split</b><table><tr><th>Time</th><th>Bad</th><th>Middle</th><th>Good</th><th>Loss, in 100</th></tr>${now.waits.map((w) => `<tr><td>${w.months} months</td><td>${end(w.low)}</td><td><b>${end(w.middle)}</b></td><td>${end(w.high)}</td><td>${Math.round(w.lossChance)}</td></tr>`).join("")}</table></div>
      <div class="card tscroll"><b>If you can bear more or less</b><table><tr><th>Limit</th><th>Split</th><th>Middle</th><th>Worst fall tested</th></tr>${now.falls.map((w) => `<tr><td>${w.bear}%</td><td>${mixText(w.mix)}</td><td><b>${end(w.middle)}</b></td><td class="neg">${pct(w.worstFall, 0)}</td></tr>`).join("")}</table></div></div>
      <p class="hint">From every stretch of this length in ${esc(now.tested.join(" and "))}, after trading costs and before tax; each figure is the worse of the two periods. It was measured on the tested rule with twelve steady risers, not on the exact shares Gemini picks. The past is not a promise, and a fall can be deeper than any seen.</p>`;
  }

  function fundHtml(f) {
    const p = f.plan, s = f.since, on = p.brake?.brake, live = f.rows.filter((r) => r.live).length;
    return `<div class="card" style="margin-top:12px"><div class="row" style="justify-content:space-between"><b style="font-size:18px">${esc(f.name)}</b><span class="mute">${ago(f.at)}${f.model ? `, shares chosen by ${esc(f.model)}` : ", shares chosen by the rule"} <button type="button" data-fund-drop="${esc(f.id)}">Remove</button></span></div>
      <p style="font-size:14px;line-height:1.6">${esc(f.idea)}</p>
      <p>${rs(p.wish.amount)} for ${p.wish.months} months: ${mixText(p.mix)}. Middle tested result <b>${rs(p.wish.amount * (1 + p.now.middle / 100))}</b>.</p>
      ${f.note ? `<div class="note-box bad">${esc(f.note)}</div>` : ""}
      ${on && p.mix.shares ? `<div class="note-box bad"><b>The market brake is on since ${esc(p.brake.since)}.</b> The tested plan would buy only the gold now and keep the money for shares in cash until the brake comes off. Then make the fund again, since the best shares change.</div>` : ""}
      <div class="tscroll"><table class="score"><tr><th>Share</th><th>Price</th><th>Buy</th><th>Cost</th><th>Part</th><th class="wrap">Why</th><th>Year</th><th>Sales</th><th>Usual month</th><th>Sell under</th></tr>
      ${f.rows.map((r) => `<tr><td class="sym">${esc(r.symbol)}<div class="mute" style="font-size:11px">${esc(r.industry)}</div></td><td>${num(r.price)}</td><td><b>${r.qty}</b></td><td>${rs(r.cost)}</td><td>${num((r.cost / p.wish.amount) * 100, 1)}%</td><td class="wrap">${esc(r.why)}</td><td>${r.yearRise == null ? "" : pct(r.yearRise, 0)}</td><td>${r.salesGrowth == null ? "" : pct(r.salesGrowth, 0)}</td><td>${r.swing == null ? "" : `${num(r.swing, 0)}%`}</td><td>${r.sellUnder == null ? "" : num(r.sellUnder)}</td></tr>`).join("")}</table></div>
      <p class="hint">${live ? `${live} of ${f.rows.length} prices came from the market, newest ${new Date(Math.max(...f.rows.filter((r) => r.live).map((r) => Date.parse(r.priceAt)))).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}; the rest are the last stored close.` : "Prices are the last stored close."} ${rs(f.left)} stays in cash. Year: rise over a year. Sales: the newest quarter against a year before. "Sell under" is 1.5 usual monthly swings below the price.</p>
      ${f.worries.length ? `<b>What could go wrong</b><ul>${f.worries.map((w) => `<li>${esc(w)}</li>`).join("")}</ul>` : ""}
      <p class="hint">Gemini chose only from ${f.checks.offered} shares listed by the rule. ${f.checks.refused ? `${f.checks.refused} of its choices were refused. ` : ""}${f.checks.rewritten ? `${f.checks.rewritten} reasons had a figure that is not in our data and were replaced. ` : ""}${s.chosen == null ? "" : `Since it was made, to ${esc(s.to)}: its shares ${pct(s.chosen, 1)}, the rule's own first choices ${s.plain == null ? "n/a" : pct(s.plain, 1)}, Nifty ${s.nifty == null ? "n/a" : pct(s.nifty, 1)}. Gemini's choosing has not been tested yet; this line will show whether it adds anything.`}</p></div>`;
  }

  const draw = () => { const el = document.querySelector("#fund-plan"); if (el) el.innerHTML = planHtml(); };
  const post = async (body) => (await fetch("/api/fund", { method: "POST", body: JSON.stringify(body) })).json();
  async function replan() {
    const mine = ++turn;
    let got;
    try { got = await post({ action: "plan", ...form }); } catch { got = { error: "The dashboard server did not answer." }; }
    if (mine !== turn) return; // a newer one is on its way
    now = got;
    shown = JSON.stringify(form);
    draw();
  }
  async function load() {
    try { const r = await (await fetch("/api/fund")).json(); if (r.error) problem = r.error; else funds = r.funds; } catch { problem = "The dashboard server did not answer."; }
    if (here() && !document.activeElement?.closest("#fund-form")) render();
  }
  async function change(body) {
    busy = body.action === "make"; problem = ""; render();
    try { const r = await post(body); if (r.error) problem = r.error; else funds = r.funds; } catch { problem = "The dashboard server did not answer."; }
    busy = false;
    if (here()) render();
  }
  function view() {
    if (shown !== JSON.stringify(form)) replan();
    return `${formHtml()}${problem ? `<div class="note-box bad">${esc(problem)}</div>` : ""}<div id="fund-plan">${planHtml()}</div>
      <h2>Your funds</h2>${funds == null ? '<div class="card empty">Loading...</div>' : funds.length ? funds.map(fundHtml).join("") : '<div class="card empty">None yet. Fill in the form and press Make my fund.</div>'}
      <p class="hint">A fund here is a list to follow, not a registered mutual fund and not advice. Nothing is bought until you buy it yourself.</p>`;
  }
  const here = () => location.hash === "#fund";
  const typed = (e) => { const el = e.target; if (!el.closest?.("#fund-form") || !el.name) return; form[el.name] = el.name === "amount" || el.name === "goal" ? el.value.replace(/[^\d.]/g, "") : el.value; if (el.name === "wish") { shown = JSON.stringify(form); return; } clearTimeout(timer); timer = setTimeout(replan, 400); };
  document.addEventListener("input", typed);
  document.addEventListener("submit", (e) => { if (e.target.id !== "fund-form") return; e.preventDefault(); document.activeElement?.blur(); if (!busy) change({ action: "make", ...form }); });
  document.addEventListener("click", (e) => { const d = e.target.closest?.("[data-fund-drop]"); if (d && !busy) change({ action: "drop", id: d.dataset.fundDrop }); });
  window.addEventListener("hashchange", () => { if (here()) load(); });
  return { view, load };
})();
