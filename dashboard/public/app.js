"use strict";
/* Icons are drawn by hand as simple strokes. No icon packs. */
const I = {
  mark: '<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 24.5c4-.5 5.5-6 8.5-6s3.2 4 6 4 3.5-9.5 9.5-14.5"/><path d="M22.5 8.5H28v5.5"/><path d="M4 28.5h24" opacity=".35"/></svg>',
  today: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.2"/><path d="M12 12l6.5-6.5M16.5 5.5h2v2"/></svg>',
  results: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 20V9.5M10 20V5M15 20v-8M20 20v-5"/><path d="M3.5 20.5h18"/></svg>',
  learn: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 4.5h11a2 2 0 012 2V20H7a2 2 0 01-2-2V4.5z"/><path d="M8.5 9h6M8.5 12.5h6M8.5 16h3.5"/><path d="M18 8.5h1.6a.9.9 0 01.9.9V19"/></svg>',
  wallet: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8.5a2 2 0 012-2h11.5a1.5 1.5 0 011.5 1.5v2"/><path d="M4 8.5V17a2 2 0 002 2h12.5a1.5 1.5 0 001.5-1.5v-6.5a1.5 1.5 0 00-1.5-1.5H6a2 2 0 01-2-2"/><circle cx="16.3" cy="14.2" r="1.1"/></svg>',
  data: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="12" cy="6" rx="7" ry="2.8"/><path d="M5 6v6c0 1.6 3.1 2.8 7 2.8s7-1.2 7-2.8V6"/><path d="M5 12v6c0 1.6 3.1 2.8 7 2.8s7-1.2 7-2.8v-6"/></svg>',
  refresh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M19.5 12a7.5 7.5 0 01-13 5.1"/><path d="M4.5 12a7.5 7.5 0 0113-5.1"/><path d="M17.5 3.5v3.8h-3.8M6.5 20.5v-3.8h3.8"/></svg>',
  brain: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14"/><path d="M12 7.5C12 5.6 10.4 4.5 8.8 4.8 6.9 5.1 6 6.8 6.6 8.3 5.3 9 4.9 10.7 5.8 11.8 5 12.9 5.3 14.5 6.5 15.2c-.1 1.7 1.2 3.2 2.9 3 1.3-.1 2.6-.6 2.6-2.2"/><path d="M12 7.5c0-1.9 1.6-3 3.2-2.7 1.9.3 2.8 2 2.2 3.5 1.3.7 1.7 2.4.8 3.5.8 1.1.5 2.7-.7 3.4.1 1.7-1.2 3.2-2.9 3-1.3-.1-2.6-.6-2.6-2.2"/></svg>',
  cash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="6.5" width="17" height="11" rx="2"/><circle cx="12" cy="12" r="2.6"/><path d="M7 9.5v.01M17 14.5v.01"/></svg>',
  calendar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="5.5" width="16" height="14.5" rx="2"/><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4"/></svg>',
  warn: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4l9 15.5H3L12 4z"/><path d="M12 10v4.2M12 17.2v.01"/></svg>',
  empty: '<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="7" y="9" width="34" height="30" rx="4"/><path d="M13 29l7-7 5 5 10-11"/><path d="M13 35h22" opacity=".4"/></svg>',
};
// the menu: each entry is a section, and a section with several pages or parts shows them as tabs under the title
const SECTIONS = [
  { label: "Overview", icon: I.today, pages: ["home"] },
  { label: "Portfolio & orders", icon: I.wallet, pages: ["paper", "portfolio"] },
  { label: "Terminal", icon: I.results, pages: ["terminal"] },
  { label: "Ask Gemini", icon: I.brain, pages: ["desk"] },
  { label: "Fund builder", icon: I.wallet, pages: ["fund"] },
  { label: "News & filings", icon: I.data, pages: ["news"] },
  { label: "Stock ideas", icon: I.today, pages: ["today", "leaders", "risky"] },
  { label: "Track record", icon: I.results, pages: ["results", "learning"] },
  { label: "Learn", icon: I.learn, pages: ["learn"] },
  { label: "Data", icon: I.data, pages: ["data", "library"] },
  { label: "Control", icon: I.refresh, pages: ["control"] },
];
const PARTS = {
  paper: [["account", "My account"], ["stocks", "Profit by stock"], ["orders", "All orders"], ["day", "Day trading"], ["bots", "Bot tests"]],
  news: [["headlines", "Headlines"], ["filings", "Company filings"], ["metals", "Metals & oil"], ["briefing", "Briefing"]],
};
const PAGE_NAMES = { portfolio: "Bot test history", today: "Tonight", leaders: "Momentum leaders", risky: "Risky shares", results: "Results", learning: "What it learned", data: "Prices", library: "All data" };
const part = { paper: "account", news: "headlines" };
window.PART = part;

/** The tabs under the title: the parts of the section's first page, then its other pages. */
function tabs(key) {
  const { pages } = SECTIONS.find((x) => x.pages.includes(key));
  const main = pages[0];
  const own = (PARTS[main] ?? []).map(([id, label]) => `<a href="#${main}" data-part="${id}" class="${key === main && part[main] === id ? "on" : ""}">${label}</a>`);
  const rest = pages.length > 1 ? (PARTS[main] ? pages.slice(1) : pages).map((p) => `<a href="#${p}" class="${p === key ? "on" : ""}">${PAGE_NAMES[p]}</a>`) : [];
  return own.join("") + rest.join("");
}
document.addEventListener("click", (e) => {
  const tab = e.target.closest("[data-part]");
  if (!tab) return;
  const page = tab.getAttribute("href").slice(1);
  part[page] = tab.dataset.part;
  // the same address does not tell the pages to redraw, so it is done here
  if (location.hash === `#${page}`) { e.preventDefault(); render(); window.dispatchEvent(new Event("partchange")); }
});
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const pct = (n, d = 2) => (n == null || !isFinite(n) ? "n/a" : (n > 0 ? "+" : "") + n.toFixed(d) + "%");
const cls = (n) => (n > 0 ? "pos" : n < 0 ? "neg" : "mute");
const inr = (n) => (n == null ? "n/a" : "Rs " + Math.round(n).toLocaleString("en-IN"));
const num = (n, d = 2) => (n == null || !isFinite(n) ? "n/a" : n.toFixed(d));

let S = null;
let busy = false;

function stat(icon, label, value, note, c = "") {
  return `<div class="card stat"><div class="label">${icon}${esc(label)}</div><div class="num ${c}">${value}</div><div class="note">${note}</div></div>`;
}
function empty(msg, action) {
  return `<div class="card empty">${I.empty}<div>${msg}</div>${action ?? ""}</div>`;
}

/* ---------- interactive charts ---------- */
const CH = [];
const LW = 760, LH = 230, LPAD = { l: 54, r: 12, t: 12, b: 22 };

function lineSvg(points, base, fmt, W = LW, levels = []) {
  if (!points.length) return "";
  const vals = points.flatMap((p) => (p.v2 != null ? [p.v, p.v2] : [p.v]));
  const marks = levels.map((l) => l.v);
  let lo = Math.min(...vals, ...marks, base ?? Infinity), hi = Math.max(...vals, ...marks, base ?? -Infinity);
  if (hi === lo) { hi += 1; lo -= 1; }
  const x = (i) => LPAD.l + (i / Math.max(1, points.length - 1)) * (W - LPAD.l - LPAD.r);
  const y = (v) => LPAD.t + (1 - (v - lo) / (hi - lo)) * (LH - LPAD.t - LPAD.b);
  const grid = [0, 0.5, 1].map((q) => { const v = lo + (hi - lo) * q; return `<line x1="${LPAD.l}" x2="${W - LPAD.r}" y1="${y(v)}" y2="${y(v)}" stroke="#e3e6ea"/><text x="4" y="${y(v) + 4}">${fmt(v)}</text>`; }).join("");
  const baseLine = base != null ? `<line x1="${LPAD.l}" x2="${W - LPAD.r}" y1="${y(base)}" y2="${y(base)}" stroke="#8a93a0" stroke-dasharray="4 4"/>` : "";
  const path = (key) => { let pen = "M"; return points.map((p, i) => { if (p[key] == null) return ""; const cmd = `${pen}${x(i).toFixed(1)},${y(p[key]).toFixed(1)}`; pen = "L"; return cmd; }).join(""); };
  const d = path("v");
  // names are written from the top down, each at least a line below the one before, so close levels stay readable
  let written = 0;
  const held = [...levels].sort((p, q) => q.v - p.v).map((l) => {
    const c = l.kind === "support" ? "#0b7a3b" : "#c0272d";
    written = Math.max(y(l.v) - 4, written + 13);
    return `<line x1="${LPAD.l}" x2="${W - LPAD.r}" y1="${y(l.v)}" y2="${y(l.v)}" stroke="${c}" stroke-width="1.2" stroke-dasharray="6 4"/><text x="${W - LPAD.r}" y="${written}" text-anchor="end" style="fill:${c}">${esc(l.label)}</text>`;
  }).join("");
  const second = points.some((p) => p.v2 != null) ? `<path d="${path("v2")}" fill="none" stroke="#8a93a0" stroke-width="1.3" stroke-linejoin="round"/>` : "";
  const area = `${d}L${x(points.length - 1).toFixed(1)},${y(Math.max(lo, Math.min(hi, base ?? lo)))}L${x(0).toFixed(1)},${y(Math.max(lo, Math.min(hi, base ?? lo)))}Z`;
  return `<svg class="chart" viewBox="0 0 ${W} ${LH}" width="100%" style="touch-action:none;cursor:crosshair">${grid}${baseLine}
    <path d="${area}" fill="#1d4f8f" opacity=".07"/>${second}<path d="${d}" fill="none" stroke="#1d4f8f" stroke-width="1.6" stroke-linejoin="round"/>${held}
    <rect class="sel" x="0" y="${LPAD.t}" width="0" height="${LH - LPAD.t - LPAD.b}" fill="#1d4f8f" opacity=".15"/>
    <g class="cross" style="display:none"><line y1="${LPAD.t}" y2="${LH - LPAD.b}" stroke="#15191f" stroke-width="1" stroke-dasharray="3 3"/><circle r="4" fill="#fff" stroke="#1d4f8f" stroke-width="2"/></g>
    <text x="${LPAD.l}" y="${LH - 5}">${points[0].t ?? ""}</text><text x="${W - LPAD.r - 66}" y="${LH - 5}">${points[points.length - 1].t ?? ""}</text></svg>`;
}

/** Line chart with hover readout, range buttons and drag to zoom. A point may carry v2 for a second grey line.
 *  opts.tip(p, i, pts) replaces the default readout; opts.legend names the two lines. */
function lineChart(points, { base = null, fmt = (v) => v.toFixed(1), val = (v) => v.toFixed(2), unit = "", tip = null, legend = null, ranges = true, levels = [] } = {}) {
  if (!points.length) return "";
  const id = CH.push({ kind: "line", points, base, fmt, val, unit, tip, levels, from: 0, to: points.length }) - 1;
  const btn = (label, n) => (n < points.length ? `<button data-range="${n}" type="button">${label}</button>` : ""); // a range longer than the data is the same as All
  const lg = legend ? `<span><i class="lg" style="background:#1d4f8f"></i>${esc(legend[0])} <i class="lg" style="background:#8a93a0;margin-left:10px"></i>${esc(legend[1])}</span>` : `<span class="mute">Hover to read, drag to zoom, double click to reset</span>`;
  return `<div class="cbox" data-cid="${id}"><div class="ctools">${lg}${ranges ? `<span>${btn("3M", 63)}${btn("6M", 126)}${btn("1Y", 252)}${btn("All", 0)}</span>` : ""}</div><div class="cplot"></div></div>`;
}

const widths = new ResizeObserver((entries) => entries.forEach(({ target }) => {
  const c = CH[+target.dataset.cid], w = Math.round(target.querySelector(".cplot").clientWidth);
  if (c && w > 320 && Math.abs(w - c.width) > 8) drawLine(target);
}));

function drawLine(box) {
  widths.observe(box);
  const c = CH[+box.dataset.cid];
  const pts = c.points.slice(c.from, c.to);
  const plot = box.querySelector(".cplot");
  const W = c.width = Math.max(320, Math.round(plot.clientWidth) || LW);
  plot.innerHTML = lineSvg(pts, c.base, c.fmt, W, c.levels) + '<div class="ctip" style="display:none"></div>';
  const svg = plot.querySelector("svg"), tip = plot.querySelector(".ctip"), cross = svg.querySelector(".cross"), sel = svg.querySelector(".sel");
  box.querySelectorAll("[data-range]").forEach((b) => b.classList.toggle("on", (+b.dataset.range === 0 && c.from === 0 && c.to === c.points.length) || (+b.dataset.range > 0 && c.points.length - c.from === +b.dataset.range && c.to === c.points.length)));
  const vals = pts.flatMap((p) => (p.v2 != null ? [p.v, p.v2] : [p.v]));
  const marks = (c.levels ?? []).map((l) => l.v);
  const lo0 = Math.min(...vals, ...marks, c.base ?? Infinity), hi0 = Math.max(...vals, ...marks, c.base ?? -Infinity), lo1 = lo0 === hi0 ? lo0 - 1 : lo0, hi1 = lo0 === hi0 ? hi0 + 1 : hi0;
  const xOf = (i) => LPAD.l + (i / Math.max(1, pts.length - 1)) * (W - LPAD.l - LPAD.r);
  const yOf = (v) => LPAD.t + (1 - (v - lo1) / (hi1 - lo1)) * (LH - LPAD.t - LPAD.b);
  const idxAt = (ev) => { const r = svg.getBoundingClientRect(); const xv = ((ev.clientX - r.left) / r.width) * W; return Math.max(0, Math.min(pts.length - 1, Math.round(((xv - LPAD.l) / (W - LPAD.l - LPAD.r)) * (pts.length - 1)))); };
  let drag = null;
  svg.addEventListener("mousemove", (ev) => {
    const i = idxAt(ev), p = pts[i];
    cross.style.display = ""; cross.querySelector("line").setAttribute("x1", xOf(i)); cross.querySelector("line").setAttribute("x2", xOf(i));
    cross.querySelector("circle").setAttribute("cx", xOf(i)); cross.querySelector("circle").setAttribute("cy", yOf(p.v));
    tip.style.display = "";
    if (c.tip) tip.innerHTML = c.tip(p, i, pts);
    else {
      const first = pts[0].v, prev = i > 0 ? pts[i - 1].v : p.v;
      let peak = -Infinity; for (let k = 0; k <= c.from + i; k++) peak = Math.max(peak, c.points[k].v);
      const dd = (p.v / peak - 1) * 100, since = (p.v / first - 1) * 100, day = (p.v / prev - 1) * 100;
      tip.innerHTML = `<b>${esc(p.t ?? "")}</b><div>${c.val(p.v)}${c.unit}</div><div class="${cls(since)}">${pct(since, 1)} since ${esc(pts[0].t ?? "start")}</div><div class="${cls(day)}">${pct(day, 2)} that day</div><div class="${cls(dd)}">${pct(dd, 1)} from the peak</div>${p.v2 != null ? `<div class="mute">Average stock: ${c.val(p.v2)}</div>` : ""}`;
    }
    const r = svg.getBoundingClientRect(), left = (xOf(i) / W) * r.width;
    tip.style.left = (left > r.width * 0.62 ? left - tip.offsetWidth - 12 : left + 12) + "px"; tip.style.top = "6px";
    if (drag !== null) { const a = Math.min(drag, i), b = Math.max(drag, i); sel.setAttribute("x", xOf(a)); sel.setAttribute("width", xOf(b) - xOf(a)); }
  });
  svg.addEventListener("mouseleave", () => { cross.style.display = "none"; tip.style.display = "none"; drag = null; sel.setAttribute("width", 0); });
  svg.addEventListener("mousedown", (ev) => { drag = idxAt(ev); });
  svg.addEventListener("mouseup", (ev) => {
    if (drag === null) return;
    const a = Math.min(drag, idxAt(ev)), b = Math.max(drag, idxAt(ev)); drag = null; sel.setAttribute("width", 0);
    if (b - a >= 3) { c.to = c.from + b + 1; c.from = c.from + a; drawLine(box); }
  });
  svg.addEventListener("dblclick", () => { c.from = 0; c.to = c.points.length; drawLine(box); });
}

function barSvg(items, bottom = false, w = 520, h = 190) {
  const m = Math.max(0.0001, ...items.map((i) => Math.abs(i.v)));
  const pad = { l: 8, r: 8, t: 14, b: 26 };
  const bw = (w - pad.l - pad.r) / items.length, zero = bottom ? h - pad.b : pad.t + (h - pad.t - pad.b) / 2;
  const room = bottom ? h - pad.t - pad.b - 4 : (h - pad.t - pad.b) / 2 - 4;
  const bars = items.map((it, k) => {
    const hh = (Math.abs(it.v) / m) * room, yy = it.v >= 0 ? zero - hh : zero;
    return `<g class="bar" data-i="${k}"><rect x="${pad.l + k * bw}" y="${pad.t}" width="${bw}" height="${h - pad.t - pad.b}" fill="transparent"/><rect class="b" x="${pad.l + k * bw + (items.length > 14 ? 1 : 5)}" y="${yy}" width="${Math.max(1, bw - (items.length > 14 ? 2 : 10))}" height="${Math.max(1, hh)}" fill="${it.color ?? (it.v >= 0 ? "#0b7a3b" : "#c0272d")}"/><text x="${pad.l + k * bw + bw / 2}" y="${h - 8}" text-anchor="middle">${esc(it.label)}</text></g>`;
  }).join("");
  return `<svg class="chart" viewBox="0 0 ${w} ${h}" width="100%"><line x1="${pad.l}" x2="${w - pad.r}" y1="${zero}" y2="${zero}" stroke="#8a93a0"/>${bars}</svg>`;
}

function barChart(items, opts = {}) {
  const id = CH.push({ kind: "bar", items, tip: opts.tip ?? ((it) => `<b>${esc(it.label)}</b><div>${pct(it.v, 3)}</div>`) }) - 1;
  return `<div class="cbox" data-cid="${id}"><div class="cplot">${barSvg(items, !!opts.bottom)}<div class="ctip" style="display:none"></div></div></div>`;
}

function drawBar(box) {
  const c = CH[+box.dataset.cid], plot = box.querySelector(".cplot"), tip = plot.querySelector(".ctip");
  plot.querySelectorAll(".bar").forEach((g) => {
    const it = c.items[+g.dataset.i];
    g.addEventListener("mousemove", (ev) => {
      plot.querySelectorAll(".b").forEach((b) => (b.style.opacity = ".45")); g.querySelector(".b").style.opacity = "1";
      tip.style.display = ""; tip.innerHTML = c.tip(it);
      const r = plot.getBoundingClientRect(); tip.style.left = Math.max(0, Math.min(r.width - tip.offsetWidth - 4, ev.clientX - r.left + 12)) + "px"; tip.style.top = "6px";
    });
    g.addEventListener("mouseleave", () => { tip.style.display = "none"; plot.querySelectorAll(".b").forEach((b) => (b.style.opacity = "1")); });
  });
}

/** Month by month grid. Cells are shaded by size of the return; hover for the exact number. */
function heatmap(daily) {
  const m = new Map();
  for (const r of daily) { const k = r.t.slice(0, 7); m.set(k, (m.get(k) ?? 1) * (1 + r.v / 100)); }
  const years = [...new Set([...m.keys()].map((k) => k.slice(0, 4)))].sort();
  const names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const big = Math.max(1, ...[...m.values()].map((v) => Math.abs(v - 1) * 100));
  const cell = (y, mo) => {
    const v = m.get(`${y}-${String(mo + 1).padStart(2, "0")}`);
    if (v === undefined) return '<td class="hm empty"></td>';
    const r = (v - 1) * 100, a = Math.min(1, Math.abs(r) / big) * 0.85 + 0.1;
    return `<td class="hm" style="background:${r >= 0 ? `rgba(11,122,59,${a})` : `rgba(192,39,45,${a})`};color:${a > 0.7 ? "#fff" : "#15191f"}" data-tip="<b>${names[mo]} ${y}</b><div>${pct(r, 1)} for the month</div>">${r.toFixed(0)}</td>`;
  };
  return `<table class="heat"><tr><th></th>${names.map((n) => `<th>${n}</th>`).join("")}<th>Year</th></tr>${years.map((y) => {
    let tot = 1; for (let i = 0; i < 12; i++) { const v = m.get(`${y}-${String(i + 1).padStart(2, "0")}`); if (v) tot *= v; }
    return `<tr><td>${y}</td>${names.map((_, i) => cell(y, i)).join("")}<td class="${cls(tot - 1)}">${((tot - 1) * 100).toFixed(0)}</td></tr>`;
  }).join("")}</table>`;
}

function wireCharts(root = document) {
  root.querySelectorAll(".cbox").forEach((box) => {
    const c = CH[+box.dataset.cid];
    if (!c) return;
    if (c.kind === "line") {
      drawLine(box);
      box.querySelectorAll("[data-range]").forEach((b) => b.addEventListener("click", () => { const n = +b.dataset.range; c.to = c.points.length; c.from = n ? Math.max(0, c.points.length - n) : 0; drawLine(box); }));
    } else drawBar(box);
  });
}

let hmTip = null;
document.addEventListener("mouseover", (e) => {
  const t = e.target.closest?.("td.hm[data-tip]");
  if (!hmTip) { hmTip = document.createElement("div"); hmTip.className = "ctip"; hmTip.style.position = "fixed"; document.body.appendChild(hmTip); }
  if (!t) { hmTip.style.display = "none"; return; }
  hmTip.innerHTML = t.dataset.tip; hmTip.style.display = "";
  const r = t.getBoundingClientRect(); hmTip.style.left = r.left + r.width / 2 - hmTip.offsetWidth / 2 + "px"; hmTip.style.top = r.top - hmTip.offsetHeight - 6 + "px";
});
/* ---------- views ---------- */
﻿function viewToday() {
  const F = S.forecast, G = S.gap, t = S.today;
  if (!F.today && !t && !G.today) return empty("No shortlist yet. Run the evening routine to pull prices, forecast tomorrow's openings and build the list.", `<p><button class="primary" data-job="daily">${I.refresh}Run the evening routine</button></p>`);
  const fe = F.eval?.table?.gap5;
  const rows = (F.today?.byGap ?? []).slice(0, 10).map((p) => `<tr><td class="sym">${esc(p.symbol)}</td><td>${num(p.close)}</td><td><span class="${cls(p.gapPct)}">${pct(p.gapPct)}</span> <span class="mute">(range ${pct(p.gapPct - p.gapBand, 1)} to ${pct(p.gapPct + p.gapBand, 1)})</span></td><td>${p.hitRate == null ? "n/a" : Math.round(p.hitRate * 100) + "%"}</td><td>${num(p.close * (1 + p.gapPct / 100))}</td></tr>`).join("");
  const gp = G.today?.picks ?? [];
  const second = gp.map((p) => `<tr><td class="sym">${esc(p.symbol)}</td><td>${num(p.last_close)}</td><td>${num(p.score)}</td><td>${Math.round(p.weight * 100)}%</td></tr>`).join("");
  const agree = new Set((F.today?.byGap ?? []).slice(0, 15).map((p) => p.symbol));
  const both = gp.filter((p) => agree.has(p.symbol)).map((p) => p.symbol);
  return `
  <div class="grid g4">
    ${stat(I.calendar, "Based on prices up to", esc(F.today?.asOf ?? t?.asOf ?? G.today?.asOf ?? "n/a"), "The idea: buy near the close, sell at the next open")}
    ${fe ? stat(I.cash, "Typical day, top 5 openings", `<span class="${cls(fe.avgNetPct)}">${pct(fe.avgNetPct, 3)}</span>`, "On days it had not seen. Before fees and taxes. See the warning on Track record") : ""}
    ${fe ? stat(I.today, "Days that reached +1%", num(fe.daysOver1Pct, 0) + "%", `Days that reached +2%: ${num(fe.daysOver2Pct, 0)}%`) : ""}
    ${fe ? stat(I.warn, "Worst day so far", `<span class="neg">${pct(fe.worstPct, 1)}</span>`, `Deepest drop from a peak ${num(fe.maxDrawdownPct, 0)}%`) : ""}
  </div>
  ${Signs.swingList()}
  ${Signs.calls()}
  ${Signs.trust()}
  ${F.today?.call ? `<div class="note-box" style="border-left-color:${F.today.call === "trade" ? "var(--gain)" : "var(--loss)"};background:${F.today.call === "trade" ? "var(--gainbg)" : "var(--lossbg)"}"><b>${F.today.call === "trade" ? "Tonight looks worth trading." : "Tonight, stay in cash."}</b> The top five are expected to open about ${pct(F.today.exp5, 2)} higher, and the bot only trades when that is at least ${pct(F.today.gatePct, 1)}. The whole market is expected to open ${pct(F.today.expectedMarketGap, 2)}. <b>Do not trade on this with real money:</b> this list is made after the close, when these prices can no longer be bought. The overnight list above is made before it.</div>` : ""}
  <h2>Stocks most likely to open higher</h2>
  <p class="hint">Only stocks you could really trade: enough volume, price above Rs 20, and not locked at a price limit. The range is where the opening move landed 80% of the time in similar past cases. <b>This is not a list to buy in the morning:</b> the rise is measured from the last close, which has already gone, and in past tests these stocks more often fell between the open and the close.</p>
  <div class="card">${rows ? `<table><tr><th>Stock</th><th>Last close</th><th>Expected opening move</th><th>Right so far</th><th>Rough open</th></tr>${rows}</table>` : '<div class="empty">No forecast yet.</div>'}</div>
  ${F.today?.byGap?.length ? `<h2>The same list as a picture</h2><p class="hint">Expected opening move for the ten stocks. Hover a bar for the likely range.</p><div class="card">${barChart(F.today.byGap.slice(0, 10).map((p) => ({ label: p.symbol.slice(0, 7), v: p.gapPct, p })), { tip: (it) => `<b>${esc(it.p.symbol)}</b><div class="pos">${pct(it.p.gapPct, 2)} expected open</div><div class="mute">Likely range ${pct(it.p.gapPct - it.p.gapBand, 1)} to ${pct(it.p.gapPct + it.p.gapBand, 1)}</div><div>Last close ${num(it.p.close)}</div><div>Right so far ${it.p.hitRate == null ? "n/a" : Math.round(it.p.hitRate * 100) + "%"}</div>` })}</div>` : ""}
  ${gp.length ? `<h2>A second opinion</h2><p class="hint">A different method (several tree models, retrained every few months) on the same question. ${both.length ? `Both methods like: <b>${esc(both.join(", "))}</b>.` : "The two lists do not overlap tonight."}</p>
  <div class="card"><table><tr><th>Stock</th><th>Last close</th><th>Score</th><th>Share of money</th></tr>${second}</table></div>` : ""}
  <div class="note-box">Plain truth: these are estimates, and they are wrong often. Most gaps are tiny and a few are big surprises. Nothing here has ever earned a steady 1% to 2% a day once costs and untradeable stocks are removed. The Track record tab shows what it really did. <b>Do not buy these at the open:</b> from 2019 to 2026 its 15 best picks opened about 0.5% to 0.6% higher on average, then lost about 0.5% between the open and the close.</div>`;
}

function approachRow(name, s, note) {
  if (!s) return "";
  return `<tr><td>${esc(name)}<div class="mute" style="font-size:12px">${esc(note)}</div></td><td class="${cls(s.avgNetPct)}">${pct(s.avgNetPct, 3)}</td><td>${num(s.winDaysPct, 0)}%</td><td>${num(s.daysOver1Pct, 0)}%</td><td>${num(s.daysOver2Pct, 0)}%</td><td class="neg">${pct(s.worstPct, 1)}</td><td class="neg">${num(s.maxDrawdownPct, 0)}%</td></tr>`;
}
const fromMl = (e) => e && e.top5 ? { avgNetPct: e.top5.avg_daily_net_pct, winDaysPct: e.top5.win_days_pct, daysOver1Pct: e.top5.days_over_1pct, daysOver2Pct: e.top5.days_over_2pct, worstPct: e.top5.worst_day_pct, maxDrawdownPct: e.top5.max_drawdown_pct } : null;

function viewResults() {
  const F = S.forecast.eval, G = S.gap.eval, E = S.eval;
  if (!F && !G && !E) return empty("No track record yet. It appears after the bot has replayed your price history.", `<p><button class="primary" data-job="forecast">${I.brain}Replay history now</button></p>`);
  const t = F?.table ?? {};
  const main = t.gap5;
  let curve = [];
  let extra = "";
  if (F) {
    let eq = 100, mk = 100;
    curve = F.series.map((r) => ({ t: r.t, v: (eq *= 1 + r.gap5 / 100), v2: (mk *= 1 + r.market / 100) }));
    let peak = 100;
    const under = curve.map((p) => { peak = Math.max(peak, p.v); return { t: p.t, v: (p.v / peak - 1) * 100 }; });
    const roll = F.series.map((r, i, a) => { const w = a.slice(Math.max(0, i - 59), i + 1); return { t: r.t, v: w.reduce((x, y) => x + y.gap5, 0) / w.length }; }).slice(59);
    const bins = []; for (let b = -4; b <= 4.01; b += 0.5) bins.push(b);
    const counts = bins.map(() => 0);
    for (const r of F.series) { const k = Math.max(0, Math.min(bins.length - 1, Math.round((Math.max(-4, Math.min(4, r.gap5)) + 4) / 0.5))); counts[k]++; }
    const hist = bins.map((b, i) => ({ label: i % 4 === 0 ? String(b) : "", v: counts[i], color: b >= 0 ? "#0b7a3b" : "#c0272d", lo: b }));
    const histTip = (it) => `<b>${it.lo <= -4 ? "-4% or worse" : it.lo >= 4 ? "+4% or better" : pct(it.lo, 1) + " to " + pct(it.lo + 0.5, 1)}</b><div>${it.v} days (${num((it.v / F.series.length) * 100, 1)}%)</div>`;
    extra = `
  <div class="grid g2">
    <div><h2>Dips along the way</h2><p class="hint">How far below its best point the picks were on each day. Deeper and longer means harder to sit through.</p><div class="card">${lineChart(under, { base: 0, fmt: (v) => v.toFixed(0) + "%", tip: (p) => `<b>${esc(p.t)}</b><div class="${cls(p.v)}">${pct(p.v, 1)} below the peak</div>` })}</div></div>
    <div><h2>Rolling 60 day average</h2><p class="hint">The average daily result over the last 60 days. Above zero means the edge was alive then.</p><div class="card">${lineChart(roll, { base: 0, fmt: (v) => v.toFixed(2) + "%", tip: (p) => `<b>${esc(p.t)}</b><div class="${cls(p.v)}">${pct(p.v, 3)} a day over the prior 60 days</div>` })}</div></div>
  </div>
  <div class="grid g2">
    <div><h2>How days are spread</h2><p class="hint">Every trading day in the test, grouped by result. A wide left side is the risk.</p><div class="card">${barChart(hist, { bottom: true, tip: histTip })}</div></div>
    <div><h2>Month by month</h2><p class="hint">Return for each month if the picks were followed. Hover a cell for the exact figure.</p><div class="card">${heatmap(F.series.map((r) => ({ t: r.t, v: r.gap5 })))}</div></div>
  </div>`;
  }
  const dec = E ? Object.entries(E.deciles).map(([k, v]) => ({ label: String(+k + 1), v })) : [];
  const decTip = (it) => `<b>Tenth ${esc(it.label)} of 10</b><div class="${cls(it.v)}">${pct(it.v, 3)} average next day</div><div class="mute">${it.label === "1" ? "Lowest scores" : it.label === "10" ? "Highest scores" : "Middle"}</div>`;
  return `
  ${main ? `<div class="grid g4">
    ${stat(I.cash, "Average per day, top 5 openings", `<span class="${cls(main.avgNetPct)}">${pct(main.avgNetPct, 3)}</span>`, `The average stock did ${pct(F.marketAvgGapPct, 3)}`)}
    ${stat(I.today, "Winning days", num(main.winDaysPct, 0) + "%", `Days at +1%: ${num(main.daysOver1Pct, 0)}%, at +2%: ${num(main.daysOver2Pct, 0)}%`)}
    ${stat(I.warn, "Biggest drop from a peak", `<span class="neg">${num(main.maxDrawdownPct, 0)}%</span>`, `Worst single day ${pct(main.worstPct, 1)}`)}
    ${stat(I.results, "How well it ranks stocks", num(F.rankIc, 3), `Rank score. 0 is a coin toss. Seen over ${F.days} days`)}
  </div>` : ""}
  <div class="note-box"><b>Read this before trusting any number.</b> The picks were also tested on a full NSE record that includes stocks later delisted, and the result held (about +0.3% a day). But a later test of an overnight strategy at real 5 minute prices kept only about 0.06% a night after costs, so do not count on this. Three weaknesses remain. The official closing price is an average of the last half hour, so buying exactly at it is not possible. Stocks that were suspended before delisting show no final loss. And these figures are before fees, taxes and slippage, which together can take a large part of a gain this small.</div>
  ${curve.length ? `<h2>If you had followed the opening picks every day</h2><p class="hint">Starts at 100. Each evening buy the top 5 near the close and sell at the next open. Only days the model had not learned from. <b>This adds every day's gain back in with no fees, taxes or slippage, so the end number looks huge. Do not read it as a forecast: real costs would cut it by a large share.</b></p><div class="card">${lineChart(curve, { base: 100, val: (v) => "Index " + v.toFixed(2), legend: ["Top 5 picks", "Average stock"] })}</div>` : ""}
  ${extra}
  ${F?.gate ? `<h2>Staying out on weak days</h2><p class="hint">The bot trades only when the expected gain is above a bar. Overnight news from the US, Europe and Asia helps it spot weak mornings (its guess for the whole market's opening matched the real one with a correlation of ${num(F.marketCorr, 2)}).</p>
  <div class="card"><table><tr><th>Trade only if expected gain is at least</th><th>Days traded</th><th>Average per day</th><th>Winning days</th><th>Deepest drop</th></tr>${F.gate.map((g) => `<tr><td>${g.threshold <= -9 ? "Always trade" : pct(g.threshold, 1)}</td><td>${num(g.tradedPct, 0)}%</td><td class="${cls(g.avgPerDay)}">${pct(g.avgPerDay, 3)}</td><td>${num(g.winPct, 0)}%</td><td class="neg">${num(g.maxDrawdownPct, 0)}%</td></tr>`).join("")}</table></div>
  <div class="card" style="margin-top:10px"><p class="hint" style="margin-top:0">Average per day for each bar. Hover for how many days were traded and how deep the drop was.</p>${barChart(F.gate.map((g) => ({ label: g.threshold <= -9 ? "All" : String(g.threshold), v: g.avgPerDay, g })), { tip: (it) => `<b>${it.g.threshold <= -9 ? "Always trade" : "Trade if expected gain is at least " + pct(it.g.threshold, 1)}</b><div>${pct(it.v, 3)} average per day</div><div>${num(it.g.tradedPct, 0)}% of days traded</div><div>${num(it.g.winPct, 0)}% winning days</div><div class="neg">${num(it.g.maxDrawdownPct, 0)}% deepest drop</div>` })}</div>` : ""}
  <h2>Every approach, side by side</h2>
  <p class="hint">All on days the bot had not trained on, all before fees and taxes, all limited to stocks that could really be traded.</p>
  <div class="card"><table><tr><th>Approach</th><th>Average day</th><th>Winning days</th><th>Days at +1%</th><th>Days at +2%</th><th>Worst day</th><th>Deepest drop</th></tr>
    ${approachRow("Opening gap, top 3", t.gap3, "Buy near close, sell at open. Self-correcting model")}
    ${approachRow("Opening gap, top 5", t.gap5, "Same, spread over 5")}
    ${approachRow("Opening gap, top 10", t.gap10, "Same, spread over 10")}
    ${approachRow("Opening gap, tree models, top 5", fromMl(G), "Several models, retrained every few months")}
    ${approachRow("Next day close, top 5", t.day5, "Buy near close, sell next close")}
    ${approachRow("Same day trade, top 5", fromMl(E), "Buy next open, sell next close")}
  </table></div>
  ${dec.length ? `<div class="grid g2"><div><h2>Does a higher score mean a better day?</h2><p class="hint">Same day trade. Tenths of stocks from lowest score (1) to highest (10).</p><div class="card">${barChart(dec, { tip: decTip })}</div></div>
  <div><h2>Reading the table</h2><div class="card"><p>Ranking is real: the bottom tenth does much worse than the top tenth.</p><p>But the average stock loses money between open and close in this data, so buying the open and selling the close does not pay. The money, if any, is in the overnight gap, and that is also where survivorship in the data hurts most.</p></div></div></div>` : ""}
  ${S.reports.includes("tearsheet_y_gap1.html") ? `<p><a class="btn" href="/reports/tearsheet_y_gap1.html" target="_blank">${I.results}Open the full report</a></p>` : S.reports.includes("tearsheet.html") ? `<p><a class="btn" href="/reports/tearsheet.html" target="_blank">${I.results}Open the full report</a></p>` : ""}`;
}

function viewLearning() {
  const F = S.forecast.eval, sm = F?.summary;
  const diary = (L, title) => {
    if (!L.length) return "";
    const items = L.slice().reverse().map((b) => {
      const others = Object.entries(b.val_ic).filter(([k]) => k !== b.champion).map(([k, v]) => `${k} ${num(v, 3)}`).join(", ");
      return `<li><div class="when">${esc(b.from)}<br><span class="mute">to ${esc(b.to)}</span></div><div><b>Trusted ${esc(b.champion)}</b> (score ${num(b.val_ic[b.champion], 3)} on its recent test). Others: ${esc(others)}.${b.drifted ? ` <span class="pill a">Market changed</span> It dropped old history.` : ` Market looked familiar (change score ${num(b.drift_psi, 2)}).`}</div></li>`;
    }).join("");
    return `<h2>${title}</h2><div class="card"><ul class="story">${items}</ul></div>`;
  };
  if (!sm && !S.learning.length && !S.gap.learning.length) return empty("Nothing learned yet. Every lesson gets written down here.", `<p><button class="primary" data-job="forecast">${I.brain}Start learning</button></p>`);
  const reasons = sm ? sm.reasons.slice(0, 6).map(([r, n]) => `<tr><td>${esc(r)}</td><td>${n}</td></tr>`).join("") : "";
  const misses = F ? F.misses.slice(0, 8).map((m) => `<tr><td>${esc(m.date)}</td><td class="sym">${esc(m.symbol)}</td><td>${m.kind === "gap" ? "Opening" : "Week"}</td><td>${pct(m.predicted, 2)}</td><td class="${cls(m.actual)}">${pct(m.actual, 2)}</td><td style="text-align:left">${esc(m.reason)}</td></tr>`).join("") : "";
  return `${sm ? `
  <h2>Does it beat just guessing?</h2>
  <p class="hint">Every forecast is graded against what really happened before the bot learns from it. Then the weights move toward the miss, each stock gets its own correction, and if errors jump the memory shortens.</p>
  <div class="grid g4">
    ${stat(I.brain, "Opening forecast error", num(sm.gapMae, 3) + "%", `Guessing no move gives ${num(sm.gapMaeBaseline, 3)}%. Lower is better`, sm.gapMae < sm.gapMaeBaseline ? "pos" : "neg")}
    ${stat(I.today, "Week direction right", num(sm.weekHitRate * 100, 1) + "%", `${sm.weekSamples.toLocaleString("en-IN")} calls. 50% is a coin toss`)}
    ${stat(I.learn, "Memory", esc(sm.memory), "It shortens when errors jump")}
    ${sm.expertWeights ? stat(I.results, "Which memory it trusts today", num(sm.expertWeights[1] * 100, 0) + "% short", `${num(sm.expertWeights[0] * 100, 0)}% long. It moves toward whichever has ranked stocks better lately`) : ""}
    ${stat(I.results, "What moved most", esc(sm.topShifts[0]?.name ?? "n/a"), "The input it changed its mind about most")}
  </div>
  <div class="note-box">It ranks stocks well but does not size moves better than a plain guess, so treat the expected percentage as a ranking hint, not a price target.</div>
  <div class="grid g2">
    <div><h2>Is its forecast beating a plain guess?</h2><p class="hint">Average opening forecast error per day (blue) against simply guessing no move (grey). Blue under grey is the bot adding value.</p><div class="card">${lineChart((F.errorSeries ?? []).map((d) => ({ t: d.t, v: d.mae, v2: d.base })), { fmt: (v) => v.toFixed(2) + "%", legend: ["Bot error", "Guessing zero"], tip: (p) => `<b>${esc(p.t)}</b><div>Bot error ${num(p.v, 3)}%</div><div class="mute">Guessing zero ${num(p.v2, 3)}%</div><div class="${p.v < p.v2 ? "pos" : "neg"}">${p.v < p.v2 ? "Bot was closer" : "Plain guess was closer"}</div>` })}</div></div>
    <div><h2>Which memory it trusts</h2><p class="hint">Share of the forecast coming from the short memory expert. It rises when recent history predicts better than long history.</p><div class="card">${lineChart((F.weightSeries ?? []).map((d) => ({ t: d.t, v: d.w * 100 })), { base: 50, fmt: (v) => v.toFixed(0) + "%", tip: (p) => `<b>${esc(p.t)}</b><div>${num(p.v, 0)}% short memory</div><div class="mute">${num(100 - p.v, 0)}% long memory</div>` })}</div></div>
  </div>
  <h2>How well it ranks stocks</h2><p class="hint">Rolling 60 day rank score. Above zero means the stocks it liked most really did open higher than the ones it liked least.</p>
  <div class="card">${lineChart(F.series.map((r, i, a) => { const w = a.slice(Math.max(0, i - 59), i + 1); return { t: r.t, v: w.reduce((x, y) => x + y.ic, 0) / w.length }; }).slice(59), { base: 0, fmt: (v) => v.toFixed(2), tip: (p) => `<b>${esc(p.t)}</b><div class="${cls(p.v)}">${num(p.v, 3)} rank score</div><div class="mute">0 is a coin toss</div>` })}</div>
  <div class="grid g2"><div><h2>What it got wrong, and why</h2><p class="hint">Its worst misses counted by the likeliest cause. Except where a filing, headline or deal was found, this is a guess, not proof.</p><div class="card">${barChart(sm.reasons.slice(0, 6).map(([r, n]) => ({ label: r.split(",")[0].split(" ").slice(0, 3).join(" "), v: n, color: "#8a5a00", full: r })), { bottom: true, tip: (it) => `<b>${esc(it.full)}</b><div>${it.v} misses</div>` })}<table style="margin-top:8px"><tr><th>Reason</th><th>Times</th></tr>${reasons}</table></div></div>
  <div><h2>Latest misses</h2><p class="hint">Largest recent gaps between forecast and result.</p><div class="card"><table><tr><th>Day</th><th>Stock</th><th>Kind</th><th>Said</th><th>Got</th><th>Reason</th></tr>${misses}</table></div></div></div>` : ""}
  ${diary(S.gap.learning, "Tree models: how they changed their mind, opening forecasts")}
  ${diary(S.learning, "Tree models: same day trades")}
  <p class="hint">Every few months the tree models try several methods, test them on days they kept aside, and trust the best. They study their own past mistakes harder next round and shorten their memory if the market has changed.</p>`;
}

let LESSONS = null;
async function drawLearn() {
  $("#view").innerHTML = '<div id="learn" class="card empty">Loading...</div>';
  try { LESSONS ??= await (await fetch("/api/lessons")).json(); } catch { $("#view").innerHTML = '<div class="card empty">The dashboard server did not answer.</div>'; return; }
  if (location.hash !== "#learn") return;
  const run = (c) => `<button type="button" data-try="${esc(c)}">${esc(c)}</button>`;
  let done = [];
  try { done = JSON.parse(localStorage.getItem("algoveda.lessons")) ?? []; } catch { /* start unticked */ }
  const part = (label, v) => (v ? `<p><b>${label}</b> ${esc(v)}</p>` : "");
  const card = (l) => `<details class="card lesson" data-id="${esc(l.id)}"><summary><b>${esc(l.title)}</b></summary><p>${esc(l.what)}</p>${part("How it works:", l.how)}${part("Example:", l.example)}${l.up ? `<p><span class="pill g">up</span> ${esc(l.up)}</p>` : ""}${l.down ? `<p><span class="pill r">down</span> ${esc(l.down)}</p>` : ""}${part("What we measured:", l.found)}${part("Common mistake:", l.mistake)}<p>Try it: ${l.see.map(run).join(" ")}</p><details><summary>Check yourself: ${esc(l.ask[0])}</summary><p>${esc(l.ask[1])}</p></details><label><input type="checkbox" data-done ${done.includes(l.id) ? "checked" : ""}> I have understood this</label></details>`;
  const all = LESSONS.lessons;
  const levels = [...new Set(all.map((l) => l.level))];
  const progress = () => `${done.filter((id) => all.some((l) => l.id === id)).length} of ${all.length} lessons understood`;
  $("#view").innerHTML = `<div id="learn"><p class="hint">Start at level 1 and go down the page. ${esc(LESSONS.note)}</p>
    <p><b id="progress">${progress()}</b></p>
    <form class="card" id="explain">Explain a share: <input name="s" placeholder="TCS" required autocomplete="off"> <button class="primary">Explain its readings</button></form>
    <p><input id="find" type="search" placeholder="Search the lessons: delivery, P/E, options..." autocomplete="off"></p>
    ${levels.map((v) => `<section><h2>Level ${esc(v)}</h2>${[...new Set(all.filter((l) => l.level === v).map((l) => l.group))].map((g) => `<div class="part"><p class="hint">${esc(g)}</p><div class="grid">${all.filter((l) => l.level === v && l.group === g).map(card).join("")}</div></div>`).join("")}</section>`).join("")}</div>`;
  $("#learn").addEventListener("click", (e) => { const b = e.target.closest("[data-try]"); if (b) Term.command(b.dataset.try); });
  $("#learn").addEventListener("change", (e) => {
    if (!e.target.matches("[data-done]")) return;
    const id = e.target.closest("[data-id]").dataset.id;
    done = e.target.checked ? [...new Set([...done, id])] : done.filter((x) => x !== id);
    try { localStorage.setItem("algoveda.lessons", JSON.stringify(done)); } catch { /* not kept */ }
    $("#progress").textContent = progress();
  });
  $("#find").addEventListener("input", (e) => {
    const q = e.target.value.trim().toLowerCase();
    document.querySelectorAll("#learn .lesson").forEach((c) => (c.hidden = !!q && !c.textContent.toLowerCase().includes(q)));
    document.querySelectorAll("#learn .part, #learn section").forEach((c) => (c.hidden = !c.querySelector(".lesson:not([hidden])")));
  });
  $("#explain").addEventListener("submit", (e) => { e.preventDefault(); Term.command(`${e.target.s.value.trim().toUpperCase()} LEARN`); });
}

function viewPortfolio() {
  if (!S.paper.length) return empty("No practice portfolio yet. It follows the bot's rules with pretend money so you can watch it before trusting it.", `<p><code>npm run bot -- paper init practice --profile balanced</code></p>`);
  return S.paper.map((p) => {
    const ret = p.start ? (p.equity / p.start - 1) * 100 : 0;
    const pos = p.positions.map((x) => `<tr><td class="sym">${esc(x.symbol)}</td><td>${x.qty}</td><td>${num(x.entryPrice)}</td><td>${x.stop ? num(x.stop) : "none"}</td><td>${esc(x.entryDate)}</td></tr>`).join("");
    const pend = p.pending.map((o) => `<tr><td class="sym">${esc(o.symbol)}</td><td>${o.side === "buy" ? "Buy" : "Sell"}</td><td>${o.side === "buy" ? o.qty : "all"}</td><td>${esc(o.reason ?? "")}</td></tr>`).join("");
    return `<h2>${esc(p.name)}</h2><p class="hint">Rules: ${esc(p.strategy)}. Started ${esc(p.startedOn)}, last updated ${esc(p.lastDate ?? "n/a")}.</p>
    <div class="grid g4">${stat(I.wallet, "Worth now", inr(p.equity), `Started with ${inr(p.start)}`)}${stat(I.results, "Change", `<span class="${cls(ret)}">${pct(ret)}</span>`, `${p.trades} finished trades`)}${stat(I.cash, "Cash", inr(p.cash), "Not invested")}</div>
    <div class="card" style="margin-top:14px">${lineChart(p.curve, { fmt: (v) => (v / 1e5).toFixed(1) + "L", val: (v) => inr(v) })}</div>
    <div class="grid g2" style="margin-top:14px"><div class="card"><b>Holding</b><table><tr><th>Stock</th><th>Shares</th><th>Bought at</th><th>Stop</th><th>Since</th></tr>${pos || '<tr><td colspan="5" class="mute">Nothing held right now</td></tr>'}</table></div>
    <div class="card"><b>Waiting for the next open</b><table><tr><th>Stock</th><th>Action</th><th>Shares</th><th>Why</th></tr>${pend || '<tr><td colspan="4" class="mute">No orders waiting</td></tr>'}</table></div></div>`;
  }).join("");
}

function viewData() {
  const d = S.data;
  return `<div class="grid g4">${stat(I.data, "Stocks stored", String(d.symbols), "Daily prices kept on this computer")}${stat(I.calendar, "Latest price date", esc(d.lastBar ?? "none"), "Refresh to pull newer days")}</div>
  <p class="hint" style="margin-top:14px">Folder: ${esc(d.dir)}</p>
  <div class="note-box">Downloading all prices takes a while and is the only step that needs the internet. Learning, forecasting and the practice portfolio all run offline from these files.</div>`;
}

/* ---------- live news ---------- */
let NEWS = null, newsFilter = "all", EV = null;
const headline = (s) => `<li><span class="mute" style="width:78px;flex:none">${ago(s.at)}</span><span><a href="${esc(s.link)}" target="_blank" rel="noopener noreferrer">${esc(s.title)}</a> <span class="mute">${esc(s.source)}</span></span></li>`;
function viewEvents() {
  if (!EV || EV.error) return "";
  const b = EV.brief;
  const cards = (b?.items ?? []).map((i) => `<div class="card"><b>${esc(i.event)}</b><p>${esc(i.happened)}</p><p><b>Could mean:</b> ${esc(i.effect)}</p><p><span class="pos">May help:</span> ${esc(i.helped)}<br><span class="neg">May hurt:</span> ${esc(i.hurt)}</p><p><b>Experts:</b> ${esc(i.experts)}</p><div class="mute" style="font-size:11.5px">${i.sources.map((s) => `<a href="${esc(s.link)}" target="_blank" rel="noopener noreferrer">${esc(s.title)}</a>`).join("<br>")}</div></div>`).join("");
  const themes = EV.themes.map((t) => `<div class="card"><div class="row" style="justify-content:space-between"><b>${esc(t.name)}</b><span class="mute">${t.count} in 24 hours</span></div><p class="hint">Usual reading: ${esc(t.effect)}</p><ul class="story">${t.latest.map(headline).join("")}</ul>${t.experts.length ? `<h3 class="sub-h">What experts are saying</h3><ul class="story">${t.experts.map(headline).join("")}</ul>` : ""}</div>`).join("");
  return `
  <h2>Briefing</h2>
  ${b ? "" : `<p class="hint">${EV.problem ? esc(EV.problem) : "Being written, this takes a minute."}</p>`}
  <div class="grid g2">${cards}</div>
  <h2>Events by kind</h2>
  <div class="grid g2">${themes}</div>`;
}
const mood = (t) => (t > 0.15 ? ["g", "good"] : t < -0.15 ? ["r", "bad"] : ["a", "neutral"]);
const ago = (at) => { const m = Math.max(0, Math.round((Date.now() - Date.parse(at)) / 60000)); return m < 60 ? m + " min ago" : m < 1440 ? Math.round(m / 60) + " h ago" : Math.round(m / 1440) + " d ago"; };

function viewNews() {
  if (part.news === "metals") return viewMetals();
  if (!NEWS) return '<div class="card empty">Loading headlines...</div>';
  if (NEWS.error) return empty(esc(NEWS.error));
  const m = NEWS.market;
  const shown = NEWS.stories.filter((s) => newsFilter === "all" || (newsFilter === "good" ? s.tone > 0.15 : newsFilter === "bad" ? s.tone < -0.15 : s.symbols.includes(newsFilter)));
  const chips = ["all", "good", "bad"].map((f) => `<button data-news="${f}" class="${newsFilter === f ? "primary" : ""}">${f === "all" ? "All" : f === "good" ? "Good news" : "Bad news"}</button>`).join("");
  const rows = NEWS.companies.map((c) => `<tr><td class="sym">${company(c.symbol)}</td><td><button type="button" class="co" data-news="${esc(c.symbol)}" title="Show these headlines">${c.count}</button></td><td class="${cls(c.tone)}">${c.tone > 0 ? "+" : ""}${c.tone.toFixed(2)}</td></tr>`).join("");
  const list = shown.slice(0, 120).map((s) => { const [c, word] = mood(s.tone); return `<li><span class="mute" style="width:78px;flex:none">${ago(s.at)}</span><span class="pill ${c}" style="width:64px;flex:none;text-align:center">${word}</span><span><a href="${esc(s.link)}" target="_blank" rel="noopener noreferrer">${esc(s.title)}</a><div class="mute" style="font-size:11.5px">${esc(s.source)}${s.symbols.length ? " · " + s.symbols.map(company).join(" ") : ""}</div></span></li>`; }).join("");
  const warnings = (NEWS.filings ?? []).filter((f) => f.kind.startsWith("Warning") && (NEWS.held ?? []).includes(f.symbol)).map((f) => `<div class="note-box" style="border-left-color:var(--loss);background:var(--lossbg)"><b>${company(f.symbol)}, in your practice portfolio: ${esc(f.kind)}.</b> ${esc(f.text)}</div>`).join("");
  if (part.news === "filings") return `${warnings}
  <h2>Company filings that can move a price</h2>
  <p class="hint">Straight from NSE, checked every minute or two while this page is open. A filing is a reason to look, not a buy signal.</p>
  <div class="card">${(NEWS.filings ?? []).length ? `<ul class="story" style="max-height:420px;overflow:auto">${NEWS.filings.slice(0, 60).map((f) => `<li><span class="mute" style="width:78px;flex:none">${ago(f.at)}</span><span class="pill ${f.kind === "Order win" ? "g" : f.kind.startsWith("Warning") ? "r" : "a"}" style="width:110px;flex:none;text-align:center">${esc(f.kind)}</span><span>${company(f.symbol)} ${f.link ? `<a href="${esc(f.link)}" target="_blank" rel="noopener noreferrer">${esc(f.text)}</a>` : esc(f.text)}</span></li>`).join("")}</ul>` : `<div class="empty">${NEWS.filingsProblem ? esc(NEWS.filingsProblem) : "Waiting for NSE..."}</div>`}</div>`;
  if (part.news === "briefing") return viewEvents() || '<div class="card empty">No briefing yet.</div>';
  return `${warnings}
  <div class="grid g4">
    ${stat(I.today, "Mood, last 24 hours", `<span class="${cls(m.tone)}">${m.tone > 0.05 ? "Positive" : m.tone < -0.05 ? "Negative" : "Mixed"}</span>`, `Score ${m.tone.toFixed(2)} on a scale of -1 to +1`)}
    ${stat(I.data, "Headlines, last 24 hours", String(m.count), `${m.good} good, ${m.bad} bad, the rest neutral`)}
    ${stat(I.refresh, "Last updated", NEWS.updated ? ago(NEWS.updated) : "never", NEWS.refreshing ? "Fetching new headlines now" : "New headlines are fetched every minute")}
  </div>
  <div class="note-box">The mood is a count of good and bad words in each headline. It misses sarcasm and "not", and it has not been shown to predict prices.</div>
  <h2>Headlines</h2>
  <div class="row" style="margin-bottom:8px">${chips}${["all", "good", "bad"].includes(newsFilter) ? "" : `<button class="primary" data-news="all">${esc(newsFilter)} (clear)</button>`}</div>
  <div class="card">${list ? `<ul class="story">${list}</ul>` : '<div class="empty">No headline matches.</div>'}</div>
  ${rows ? `<h2>Companies in the news today</h2><div class="card"><table><tr><th>Company</th><th>Headlines</th><th>Tone</th></tr>${rows}</table></div>` : ""}`;
}

/** Metals and oil that moved overnight, and the shares whose openings have followed them. */
let METALS = null;
function viewMetals() {
  if (METALS?.old) return '<div class="card empty">The dashboard is still running its old version. Close its window and run Start_Algoveda.bat again.</div>';
  if (!METALS?.series) return '<div class="card empty">Not worked out yet. The 8:15 morning job does it.</div>';
  const names = (list, up) => list.filter((x) => x.expected > 0 === up).map((x) => `<span class="chip" title="Link ${x.link}">${company(x.symbol)} <span class="${cls(x.expected)}">${pct(x.expected, 1)}</span></span>`).join("") || '<span class="mute">none</span>';
  const both = (list) => `<p class="pos">May open higher</p><div class="chips">${names(list, true)}</div><p class="neg">May open lower</p><div class="chips">${names(list, false)}</div>`;
  const one = (r, i) => `<div class="card" style="margin-top:8px"><details ${r.big && i === 0 ? "open" : ""}><summary><b>${esc(r.name)}</b> <span class="${cls(r.move)}">${pct(r.move, 1)}</span> <span class="mute">on ${esc(r.of)}</span>${r.big ? ' <span class="pill r">big move</span>' : ""} <span class="mute">· ${r.shares.length} shares follow it</span></summary>
    ${both(r.shares.slice(0, 10))}
    ${r.shares.length > 10 ? `<details><summary class="mute">${r.shares.length - 10} more, weaker links</summary>${both(r.shares.slice(10))}</details>` : ""}
    <p class="mute">${r.best == null ? "Too few big days to check." : `Past tests: the ten strongest opened the expected way ${r.best}% of the time on ${r.hitDays} big days. A coin gets 50%.`}</p></details></div>`;
  return `<p class="hint">Worked out ${esc(METALS.made)}. The percentage is how a share usually opens against the others after a move this size. A warning, not a buy or sell call: by the open the move is mostly in the price.</p>${METALS.series.map(one).join("")}`;
}
async function loadMetals() {
  try {
    const r = await fetch("/api/commodities");
    // a server started before this page was added has no such route
    METALS = r.status === 404 ? { made: "old server", old: true } : await r.json();
  } catch { return; }
  if (location.hash === "#news" || isHome()) render();
}
setInterval(loadMetals, 300000);
setTimeout(loadMetals, 0);

const company = (s) => `<button type="button" class="co" data-open="${esc(s)}" title="Open in the terminal">${esc(s)}</button>`;
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-open]");
  if (b) Term.open(b.dataset.open);
});

async function loadNews() {
  try { NEWS = await (await fetch("/api/news")).json(); } catch { NEWS = { error: "The dashboard server did not answer." }; }
  try { EV = await (await fetch("/api/events")).json(); } catch { EV = null; }
  if (location.hash === "#news") render();
  // while the server is still fetching, ask again soon
  if (location.hash === "#news" && NEWS.refreshing) setTimeout(loadNews, 8000);
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-news]");
  if (b) { newsFilter = b.dataset.news; render(); }
});
window.addEventListener("hashchange", () => { if (location.hash === "#news") loadNews(); });
setInterval(() => { if (location.hash === "#news") loadNews(); }, 60000);

/* ---------- shares that have shot up ---------- */
let RISKY = null, riskyOpen = "";
const LEVEL = { avoid: ["r", "Avoid"], "very high": ["a", "Very high risk"], high: ["a", "High risk"] };
function outcomeTable(rows, first) {
  return `<div class="card tscroll"><table><tr><th>${first}</th><th>Past cases</th><th>Average</th><th>Middle result</th><th>Made money</th><th>Lost 20% or more</th><th>Gained 50% or more</th><th>Could not sell at once</th></tr>${rows.map(([name, o]) => `<tr><td>${esc(name)}</td><td>${o.trades.toLocaleString("en-IN")}</td><td class="${cls(o.average)}">${pct(o.average, 1)}</td><td class="${cls(o.typical)}">${pct(o.typical, 1)}</td><td>${o.won}%</td><td>${o.lost20}%</td><td>${o.gained50}%</td><td>${o.stuck}%</td></tr>`).join("")}</table></div>`;
}
function riskyDetail(s) {
  const b = RISKY.bands[s.band];
  const facts = [["Price", `${num(s.price)} <span class="${cls(s.day)}">${pct(s.day, 1)}</span>`], ["Up in 20 days", `${s.up20}%`], ["Up in 60 days", s.up60 == null ? "n/a" : `${s.up60}%`], ["Traded a day", `Rs ${s.crore} cr`],
    ["Taken for delivery", s.delivery == null ? "n/a" : `${s.delivery}%`], ["Volume against usual", s.volume == null ? "n/a" : `${s.volume}x`], ["Upper limits, 10 / 60 days", `${s.upper10} / ${s.upper60}`], ["Series", esc(s.series)]];
  return `<div class="card">
    <div class="row" style="justify-content:space-between"><b>${company(s.symbol)} ${esc(s.name)}</b><span class="pill ${LEVEL[s.level][0]}">${LEVEL[s.level][1]}</span></div>
    <div class="grid g4">${facts.map(([k, v]) => `<div><div class="mute">${k}</div><div>${v}</div></div>`).join("")}</div>
    <h3 class="sub-h">Why it is marked</h3>${s.flags.length ? `<ul>${s.flags.map((f) => `<li>${esc(f)}</li>`).join("")}</ul>` : '<p class="mute">No warning sign beyond the rise itself.</p>'}
    <h3 class="sub-h">What happened to past rises rated about this dangerous (${s.danger} of 100)</h3>
    <p>On years the model had not seen, ${b.trades.toLocaleString("en-IN")} such cases averaged <b class="${cls(b.average)}">${pct(b.average, 1)}</b> over 20 days, ${b.lost20}% lost a fifth or more, and ${b.stuck}% could not be sold when wanted.</p>
    ${lineChart(s.prices, { val: (v) => v.toFixed(2) })}
    <h3 class="sub-h">Latest company filings</h3>${s.filings.length ? `<ul class="story">${s.filings.map((f) => `<li><span class="when">${esc(f.at)}</span><span><b>${esc(f.kind)}</b> ${esc(f.text)}</span></li>`).join("")}</ul>` : '<p class="mute">None saved for this company.</p>'}
    <h3 class="sub-h">Bulk deals, last 30 days</h3>${s.deals.length ? `<table><tr><th>Day</th><th>Who</th><th>Side</th><th>Shares</th><th>Price</th></tr>${s.deals.map((d) => `<tr><td>${esc(d.day)}</td><td class="wrap">${esc(d.client)}</td><td>${esc(d.side)}</td><td>${d.qty.toLocaleString("en-IN")}</td><td>${num(d.price)}</td></tr>`).join("")}</table>` : '<p class="mute">None.</p>'}
  </div>`;
}
function viewRisky() {
  if (!RISKY) return '<div class="card empty">Loading...</div>';
  if (!RISKY.stocks) return '<div class="card empty">Not checked yet. Press Check again (takes a few minutes).</div>';
  const open = RISKY.stocks.find((s) => s.symbol === riskyOpen) ?? RISKY.stocks[0];
  const rows = RISKY.stocks.map((s) => `<tr><td class="sym"><button type="button" class="co" data-risky="${esc(s.symbol)}">${esc(s.symbol)}</button></td><td><span class="pill ${LEVEL[s.level][0]}">${LEVEL[s.level][1]}</span></td><td>${s.danger}</td><td>${num(s.price)}</td><td class="pos">+${s.up20}%</td><td>${s.crore}</td><td class="wrap">${esc(s.flags.slice(0, 2).join("; ") || "none beyond the rise")}</td></tr>`).join("");
  return `
  <div class="note-box bad"><b>If you want to take the risk</b>
    <ul><li>Avoid those marked Avoid. They hit upper limits, are trade-for-trade or rate as the most dangerous, so you may not be able to get out.</li>
    <li>A low danger score is not a buy signal. Even the best-rated group lost a little on average in testing.</li>
    <li>Keep it small. Use only money you can lose entirely, and do not count on a stop while a share is locked.</li></ul></div>
  <p class="hint">Shares up 30% or more in 20 trading days, prices of ${esc(RISKY.asOf)}. A sharp rise does not prove anyone is manipulating a share. SME shares are not covered. Danger is 0 to 100 against past rises, 100 the worst. Click a name for its detail.</p>
  <div class="card tscroll"><table><tr><th>Share</th><th>Verdict</th><th>Danger</th><th>Price</th><th>Up, 20 days</th><th>Rs crore a day</th><th class="wrap">Main warning signs</th></tr>${rows || '<tr><td colspan="7">None today.</td></tr>'}</table></div>
  ${open ? `<h2>${esc(open.symbol)} in detail</h2>${riskyDetail(open)}` : ""}
  <h2>What happened after rises like these, 2019 to now</h2>
  <p class="hint">Bought at the next open, sold after 20 days or a 15% fall, 1.25% costs taken off.</p>
  ${outcomeTable(RISKY.kinds.map((k) => [k.kind, k]), "Kind")}
  <h2>Does the danger score work?</h2>
  <p class="hint">2022 onward, each year rated only from earlier years.</p>
  ${outcomeTable(RISKY.bands.map((b, i) => [`${i * 20} to ${i * 20 + 20}${i === 0 ? " (safest)" : i === 4 ? " (most dangerous)" : ""}`, b]), "Danger score")}`;
}
async function loadRisky() {
  try { RISKY = await (await fetch("/api/pumps")).json(); } catch { RISKY = {}; }
  if (location.hash === "#risky") render();
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-risky]");
  if (b) { riskyOpen = b.dataset.risky; render(); }
});
window.addEventListener("hashchange", () => { if (location.hash === "#risky") loadRisky(); });
setInterval(() => { if (location.hash === "#risky" && !document.querySelector("#view .cbox:hover")) loadRisky(); }, 60000);

/* ---------- momentum leaders ---------- */
let LEAD = null;
function viewLeaders() {
  if (!LEAD) return '<div class="card empty">Ranking every stock, a few seconds...</div>';
  if (LEAD.error) return empty(esc(LEAD.error));
  const rows = LEAD.rows.map((r, i) => `<tr><td class="sym">${i + 1}. ${esc(r.symbol)}</td><td>${num(r.close)}</td><td class="${cls(r.ret6)}">${pct(r.ret6, 0)}</td><td class="${cls(r.ret12)}">${pct(r.ret12, 0)}</td><td>${num(r.swing, 0)}%</td><td>${pct(r.offHigh, 1)}</td><td>${num(r.turnover, 0)}</td></tr>`).join("");
  return `
  <div class="note-box">These stocks have <b>already</b> risen steadily. This is the ranking the <b>stocks</b> paper session buys from (top 5). It is not a forecast, and strong stocks can fall sharply.${LEAD.falling ? " <b>Nifty is below its 200 day average, so the strategy stays in cash now.</b>" : ""}</div>
  <p class="hint">${LEAD.ranked} liquid stocks with a year of prices, up to ${esc(LEAD.asOf)}.</p>
  <div class="card"><table><tr><th>Stock</th><th>Close</th><th>6 months</th><th>12 months</th><th>Yearly swing</th><th>From 52 week high</th><th>Rs crore a day</th></tr>${rows}</table></div>`;
}
async function loadLeaders() {
  try { LEAD = await (await fetch("/api/leaders")).json(); } catch { LEAD = { error: "The dashboard server did not answer." }; }
  if (location.hash === "#leaders") render();
}
window.addEventListener("hashchange", () => { if (location.hash === "#leaders") loadLeaders(); });

/* ---------- overview ---------- */
let HOME = null;
/** One figure in the market line: not a card of its own. */
const fact = (label, value, note) => `<div><span>${esc(label)}</span><b>${value}</b><em>${note}</em></div>`;
const rupees = (v) => (v == null ? "n/a" : (v < 0 ? "-" : "") + "Rs " + Math.abs(Math.round(v)).toLocaleString("en-IN"));
/** The evening run while it is going, started by the button or by the 7 pm timer. */
function eveningBar(r) {
  if (!r) return "";
  const mins = Math.round((Date.now() - new Date(r.since)) / 60000);
  const at = r.step ? `Step ${r.step} of ${r.total}: ${esc(r.name)}` : "Starting";
  return `<div class="note-box"><b>Evening run going, ${mins} minutes so far.</b> ${at}. This page checks every 10 seconds.<progress max="${r.total || 16}" value="${r.step ? r.step - 1 : 0}" style="display:block;width:100%;margin-top:8px"></progress></div>`;
}
function viewHome() {
  if (!HOME) return '<div class="card empty">Loading...</div>';
  if (HOME.error) return empty(esc(HOME.error));
  const m = HOME.market, ev = HOME.evening, main = HOME.sessions.filter((s) => s.name === "stocks" || s.name === "mix");
  const down = m && m.vsAvg < 0;
  const sessionStats = main.map((s) => stat(I.wallet, `Practice: ${s.name}`, rupees(s.equity), `<span class="${cls(s.ret)}">${pct(s.ret)}</span> since ${esc(s.startedOn)}, Nifty ${pct(s.nifty)}. Deepest drop ${num(s.worst, 1)}%`)).join("");
  const session = (s) => {
    const held = s.positions.map((p) => `<tr><td class="sym">${esc(p.symbol)}</td><td>${p.qty}</td><td>${num(p.bought)}</td><td>${num(p.price)}</td><td class="${cls(p.gain)}">${rupees(p.gain)}</td><td class="${cls(p.gainPct)}">${pct(p.gainPct, 1)}</td></tr>`).join("");
    const orders = s.pending.map((o) => `<tr><td class="sym">${esc(o.symbol)}</td><td><span class="pill ${o.side === "buy" ? "g" : "r"}">${esc(o.side)}</span></td><td>${o.qty}</td><td>${num(o.price)}</td><td>${rupees(o.value)}</td><td>${o.value == null ? "n/a" : num((o.value / s.equity) * 100, 0) + "%"}</td></tr>`).join("");
    return `<div class="card"><div class="row" style="justify-content:space-between"><b>${esc(s.name)}</b><span class="mute">${m && s.lastDate < m.asOf ? '<span class="pill a">Not updated</span> ' : ""}prices to ${esc(s.lastDate)}, ${s.trades} finished trades, cash ${rupees(s.cash)}</span></div>
      ${held ? `<table><tr><th>Holding</th><th>Shares</th><th>Bought at</th><th>Last close</th><th>Gain</th><th>%</th></tr>${held}</table>` : '<p class="mute">Nothing held yet.</p>'}
      ${orders ? `<h3 class="sub-h">Waiting for the next open after ${esc(s.pending[0].decidedOn)}</h3><table><tr><th>Stock</th><th>Order</th><th>Shares</th><th>Last close</th><th>About</th><th>Of the money</th></tr>${orders}</table>` : ""}</div>`;
  };
  const score = (HOME.scorecard?.rows ?? []).map((r) => `<tr><td>${esc(r.what)}</td><td class="wrap">${esc(r.result)}</td><td><span class="pill ${r.tone === "g" ? "g" : r.tone === "r" ? "r" : "a"}">${esc(r.verdict)}</span></td></tr>`).join("");
  return `
  ${HOME.warnings.map((w) => `<div class="note-box bad"><b>${esc(w.symbol)}, in a practice portfolio: ${esc(w.kind)}.</b> ${esc(w.text)}</div>`).join("")}
  ${ev?.failed?.length ? `<div class="note-box bad">The last evening run had failed steps: ${esc(ev.failed.join(", "))}.</div>` : ""}
  ${eveningBar(HOME.running)}
  ${METALS?.series?.some((r) => r.big) ? `<div class="note-box">Big overnight move: ${METALS.series.filter((r) => r.big).map((r) => `<b>${esc(r.name)}</b> <span class="${cls(r.move)}">${pct(r.move, 1)}</span>`).join(", ")}. <a href="#news" data-part="metals">See which shares may move</a></div>` : ""}
  ${Market.html()}
  <div class="strip">
    ${m ? fact("Nifty 50", m.close.toLocaleString("en-IN", { maximumFractionDigits: 0 }), `<span class="${cls(m.day)}">${pct(m.day)}</span> on ${esc(m.asOf)}`) : ""}
    ${HOME.signs?.brake ? fact("Market brake", `<span class="${HOME.signs.brake.brake ? "neg" : "pos"}">${HOME.signs.brake.brake ? "On" : "Off"}</span>`, HOME.signs.brake.brake ? `the 400 most traded shares weak since ${esc(HOME.signs.brake.since)}` : "the 400 most traded shares are not weak") : ""}
    ${(() => { const b = Signs.buyDays(HOME.signs?.buyDays); return b ? fact("Month's best days", b[0], b[1]) : ""; })()}
    ${HOME.signs?.confidence ? fact("Trust in the opening forecast", `<span class="${HOME.signs.confidence.level === "low" ? "neg" : ""}">${esc(HOME.signs.confidence.level[0].toUpperCase() + HOME.signs.confidence.level.slice(1))}</span>`, "from its last 20 sessions") : ""}
    ${m ? fact("Nifty filter", `<span class="${down ? "neg" : "pos"}">${down ? "Cash" : "Invest"}</span>`, `${num(Math.abs(m.vsAvg), 1)}% ${down ? "below" : "above"} its 200 day average. Only the 50 biggest shares`) : ""}
    ${fact("News mood, 24 hours", `<span class="${cls(HOME.mood.tone)}">${HOME.mood.tone > 0.05 ? "Positive" : HOME.mood.tone < -0.05 ? "Negative" : "Mixed"}</span>`, `${HOME.mood.count} headlines. Not a price signal`)}
    ${HOME.running ? fact("Evening run", "Running", `started ${ago(HOME.running.since)}`) : fact("Last evening run", ev ? ago(ev.at) : "never", "Scheduled daily at 7 pm")}
  </div>
  ${HOME.note ? `<div class="note-box"><b>${esc(HOME.note.headline)}</b> ${esc(HOME.note.summary)} <a href="#desk">Read why, or ask a question</a></div>` : ""}
  <div class="grid money">
    ${HOME.mine ? stat(I.wallet, "Your account", rupees(HOME.mine.equity), `<span class="${cls(HOME.mine.equity - HOME.mine.start)}">${pct((HOME.mine.equity / HOME.mine.start - 1) * 100)}</span> on ${rupees(HOME.mine.start)}. Same account as your phone.<br><a href="#paper">${HOME.mine.holdings.length ? `See your ${HOME.mine.holdings.length} holdings` : "Nothing held yet"}</a>`) : ""}
    ${sessionStats}
  </div>
  <p><a href="#paper" data-part="account">My holdings and Sell</a> · <a href="#paper" data-part="orders">All orders</a> · <a href="#paper" data-part="day">Day trading</a> · <a href="#paper" data-part="bots">Bot tests</a></p>
  <h2>How well can it predict?</h2>
  <p class="hint">What testing showed, as of ${esc(HOME.scorecard?.asOf ?? "n/a")}. History results are not a promise, and many ideas were tried on the same years, so expect less.</p>
  <div class="card tscroll"><table class="score"><tr><th>Idea</th><th class="wrap">What happened</th><th>Verdict</th></tr>${score}</table></div>`;
}
async function loadHome() {
  try { HOME = await (await fetch("/api/overview")).json(); } catch { HOME = { error: "The dashboard server did not answer." }; }
  if (isHome()) render();
}
const isHome = () => !location.hash || location.hash === "#home";
window.addEventListener("hashchange", () => { if (isHome()) loadHome(); });
setInterval(() => { if (isHome()) loadHome(); }, 60000);
setInterval(() => { if (isHome() && HOME?.running) loadHome(); }, 10000);

/* ---------- paper testing ---------- */
let PT = null, ptNote = "";
/* the percentages typed in the order form are remembered on this computer, and apply to each new buy */
const kept = (name) => localStorage.getItem(`algoveda.order.${name}`) ?? "";
document.addEventListener("input", (e) => { const k = e.target.dataset?.keep; if (k) localStorage.setItem(`algoveda.order.${k}`, e.target.value); });
/* sell by itself at so many per cent: what is typed is kept, so the page refreshing does not wipe it */
const exitForm = { symbol: "all", target: "2", stop: "" };
function exitsCard(m) {
  const symbols = [...new Set([...m.holdings.map((h) => h.symbol), ...m.open.filter((o) => o.side.startsWith("buy")).map((o) => o.symbol)])];
  const set = m.open.filter((o) => o.note === "Target" || o.note === "Stop-loss").map((o) => `<tr><td class="sym">${esc(o.symbol)}</td><td>${o.qty}</td><td>${esc(o.note)}</td><td>${esc(o.side.replace(/^sell (limit|stop) at /, ""))}</td><td>${num(o.price)}</td><td><button type="button" data-cancel="${o.id}">Cancel</button></td></tr>`).join("");
  const later = m.open.filter((o) => o.side.startsWith("buy") && (o.target || o.stop)).map((o) => `<li><b>${esc(o.symbol)}</b>: once the buy fills, ${[o.target ? `sells ${Number(o.target)}% up` : "", o.stop ? `stop-loss ${Number(o.stop)}% down` : ""].filter(Boolean).join(", ")}</li>`).join("");
  return `<div class="card tscroll" style="margin-top:10px"><b>Sell by itself at a percentage</b>
    <form id="pt-exits" class="row" style="margin-top:6px">
      <label>Share <select name="symbol" data-exit="symbol"><option value="all">All held and waiting to buy (${symbols.length})</option>${symbols.map((s) => `<option value="${esc(s)}" ${exitForm.symbol === s ? "selected" : ""}>${esc(s)}</option>`).join("")}</select></label>
      <label>Sell when up % <input name="target" data-exit="target" type="number" step="0.1" min="0.1" max="499" value="${esc(exitForm.target)}" style="width:80px"></label>
      <label>Stop-loss when down % <input name="stop" data-exit="stop" type="number" step="0.1" min="0.1" max="89" value="${esc(exitForm.stop)}" placeholder="none" style="width:80px"></label>
      <button class="primary">Set</button><button name="remove">Remove</button></form>
    <p class="hint">Counted from your average buying price, charges included, so "up 2" leaves a little under 2% after the selling charge. The database checks prices about once a minute in market hours and works with this computer off. A price already past the mark sells at once. A spike that comes and goes between two checks can be missed. In the past year's prices, selling at +2% or +3% with no stop-loss lost money on average for the shares tested on 31 December.</p>
    <div id="stop-room">${Signs.stops(symbols, exitForm.stop)}</div>
    ${later ? `<ul>${later}</ul>` : ""}
    ${set ? `<table><tr><th>Stock</th><th>Shares</th><th>Kind</th><th>Sells at</th><th>Now</th><th></th></tr>${set}</table>` : ""}</div>`;
}
/** Profit taken and still open on each share, beside how far the share itself moved that day. */
function profitByStock(rows) {
  if (!rows?.length) return '<h2>Profit by stock</h2><div class="card"><p class="mute">Nothing has been bought yet.</p></div>';
  const money = (v) => `<span class="${cls(v)}">${v > 0 ? "+" : v < 0 ? "-" : ""}Rs ${Math.abs(v).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>`, move = (v) => `<span class="${cls(v)}">${pct(v)}</span>`;
  const sum = (k) => rows.reduce((s, r) => s + r[k], 0);
  const body = rows.map((r) => { const d = r.day;
    return `<tr><td class="sym">${esc(r.symbol)}</td><td>${r.bought} at ${num(r.avgBuy)}</td><td>${r.sold ? `${r.sold} at ${num(r.avgSell)}` : "-"}</td><td>${r.held || "-"}</td><td>${r.sold ? money(r.booked) : "-"}</td><td>${r.held ? money(r.open) : "-"}</td><td>${money(r.total)}<br><small>${move(r.totalPct)}</small></td>
      <td>${d ? `${esc(d.date.slice(5))}${d.final ? "" : ' <span class="mute">so far</span>'}` : '<span class="mute">not traded yet</span>'}</td><td>${d ? move(d.high) : ""}</td><td>${d ? move(d.close) : ""}</td><td>${d?.sold == null ? "-" : move(d.sold)}</td></tr>`; }).join("");
  return `<h2>Profit by stock</h2>
  <div class="grid g4">${stat(I.wallet, "Total on all shares", money(sum("total")), `after Rs ${num(sum("charges"))} of charges`)}${stat(I.cash, "Taken by selling", money(sum("booked")), "Closed for good")}${stat(I.results, "Still open", money(sum("open")), "Changes with the price")}</div>
  <div class="card tscroll" style="margin-top:10px"><table><tr><th>Stock</th><th>Bought</th><th>Sold</th><th>Held</th><th>Taken</th><th>Open</th><th>Total</th><th>Day</th><th>Highest that day</th><th>Ended that day</th><th>You sold at</th></tr>${body}</table>
  <p class="hint">The last four columns are against the previous day's close. For a share you sold, the day is the day of your last sale, so you can see how much further it went. For one not sold, it is the latest trading day.</p></div>`;
}
function viewPaper() {
  if (!PT) return '<div class="card empty">Loading...</div>';
  if (PT.error) return empty(esc(PT.error));
  const m = PT.manual, ret = (m.equity / m.start - 1) * 100;
  const open = m.open.map((o) => `<tr><td class="sym">${esc(o.symbol)}</td><td>${esc(o.side)}</td><td>${o.qty}</td><td>${num(o.price)}</td><td>${esc(o.placed)}</td><td><button type="button" data-cancel="${o.id}">Cancel</button></td></tr>`).join("");
  const done = m.done.map((d) => `<tr><td>${esc(d.date)}</td><td class="sym">${esc(d.symbol)}</td><td>${esc(d.side)}</td><td>${d.qty}</td><td>${d.price == null ? `<span class="mute">not done: ${esc(d.note ?? "")}</span>` : num(d.price)}</td></tr>`).join("");
  const tests = (S?.paper ?? []).filter((p) => p.name !== "demo").map((p) => `<tr><td class="sym">${esc(p.name)}</td><td>${esc(p.strategy)}</td><td>${esc(p.startedOn)}</td><td>${inr(p.equity)}</td><td class="${cls(p.equity / p.start - 1)}">${pct((p.equity / p.start - 1) * 100)}</td><td><button type="button" data-remove="${esc(p.name)}">Remove</button></td></tr>`).join("");
  const note = ptNote ? `<div class="note-box">${esc(ptNote)}</div>` : "";
  if (part.paper === "day") return note;
  if (part.paper === "stocks") return note + (PT.shared ? profitByStock(m.results) : '<div class="card empty">This needs the online account.</div>');
  if (part.paper === "orders") return `${note}<h2>My orders</h2>
  <div class="card tscroll"><b>Waiting</b>${m.open.length > 1 ? ' <button type="button" data-cancel-all>Cancel all waiting orders</button>' : ""}${open ? `<table><tr><th>Stock</th><th>Order</th><th>Shares</th><th>Last close</th><th>Placed</th><th></th></tr>${open}</table>` : '<p class="mute">No orders waiting.</p>'}</div>
  ${done ? `<div class="card" style="margin-top:10px"><b>Past orders</b><table><tr><th>Filled</th><th>Stock</th><th>Order</th><th>Shares</th><th>Price</th></tr>${done}</table></div>` : ""}`;
  if (part.paper === "bots") return `${note}
  <h2>Strategy tests</h2>
  <p class="hint">The bot trades these by its rules. They move forward with the 7 pm run, or press Update practice portfolio above.</p>
  <div class="card">${tests ? `<table><tr><th>Name</th><th>Rules</th><th>Started</th><th>Worth</th><th>Change</th><th></th></tr>${tests}</table>` : '<p class="mute">No tests yet.</p>'}</div>
  <div class="card" style="margin-top:10px"><form id="pt-start" class="row"><input name="name" placeholder="Name, for example mytest" pattern="[a-z0-9_\-]{1,20}" required><select name="profile">${PT.profiles.map((p) => `<option value="${esc(p.name)}" ${p.name === "stocks" ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select><input name="amount" type="number" min="10000" value="100000" required><button class="primary">Start a test</button></form>
  <table class="score" style="margin-top:8px">${PT.profiles.map((p) => `<tr><td class="sym">${esc(p.name)}</td><td class="wrap">${esc(p.about)}</td></tr>`).join("")}</table></div>`;
  return `${note}
  <h2>Your own trades</h2>
  <p class="hint">${PT.shared ? "Pretend money. This is the same account as on the website: trades made on your phone show here. An order fills at the live price when the market is open, otherwise soon after it next opens." : "Pretend money. An order fills at the opening price of the next trading day, with 0.15% cost on each side. It fills after that day's prices are downloaded."}</p>
  <div class="grid g4">${stat(I.wallet, "Worth now", rupees(m.equity), `<span class="${cls(ret)}">${pct(ret)}</span> on ${rupees(m.start)}`)}${stat(I.cash, "Cash", rupees(m.cash), "Not invested")}</div>
  <div class="card" style="margin-top:10px"><form id="pt-order" class="row"><input name="symbol" list="pt-symbols" placeholder="Stock symbol" required autocomplete="off"><select name="side"><option value="buy">Buy</option><option value="sell">Sell</option></select><input name="qty" type="number" min="1" step="1" placeholder="Shares" required>${PT.shared ? `<input name="target" data-keep="target" type="number" step="0.1" min="0.1" max="499" placeholder="Sell at up %" value="${esc(kept("target"))}" style="width:110px"><input name="stop" data-keep="stop" type="number" step="0.1" min="0.1" max="89" placeholder="Stop at down %" value="${esc(kept("stop"))}" style="width:120px">` : ""}<button class="primary">Place order</button></form><datalist id="pt-symbols">${PT.symbols.map((s) => `<option value="${esc(s.symbol ?? s)}">`).join("")}</datalist></div>
  ${PT.shared ? exitsCard(m) : ""}
  <div class="row" style="margin-top:8px"><form id="pt-reset" class="row"><input name="amount" type="number" min="10000" value="${m.start}"><button>Start this account again</button></form></div>`;
}
document.addEventListener("input", (e) => { const f = e.target.dataset?.exit; if (f) exitForm[f] = e.target.value;
  const room = f === "stop" && $("#stop-room"), m = PT?.manual;
  if (room && m) { const open = !!room.querySelector("details[open]"); room.innerHTML = Signs.stops([...new Set(m.holdings.map((h) => h.symbol))], exitForm.stop); if (open) room.querySelector("details")?.setAttribute("open", ""); } });
async function loadPaper() {
  try { PT = await (await fetch("/api/paper")).json(); } catch { PT = { error: "The dashboard server did not answer." }; }
  if (location.hash === "#paper") render();
}
async function paperPost(body) {
  const r = await (await fetch("/api/paper", { method: "POST", body: JSON.stringify(body) })).json();
  ptNote = r.error ?? r.note ?? "";
  if (r.id) return watchJob(r.id);
  await load();
  await loadPaper();
}
document.addEventListener("submit", (e) => {
  if (e.target.id === "pt-exits") {
    e.preventDefault();
    const remove = e.submitter?.name === "remove", m = PT.manual;
    const all = [...new Set([...m.holdings.map((h) => h.symbol), ...m.open.filter((o) => o.side.startsWith("buy")).map((o) => o.symbol)])];
    const symbols = exitForm.symbol === "all" || !all.includes(exitForm.symbol) ? all : [exitForm.symbol];
    const target = remove ? "" : exitForm.target, stop = remove ? "" : exitForm.stop;
    if (!remove && !target && !stop) { ptNote = "Enter a percentage to sell at, or press Remove."; return render(); }
    const what = [target ? `sell when ${target}% up` : "", stop ? `stop-loss ${stop}% down` : ""].filter(Boolean).join(", ");
    const now = m.holdings.filter((h) => symbols.includes(h.symbol) && h.qty).map((h) => ({ symbol: h.symbol, up: (h.price / h.paid - 1) * 100 })).filter((h) => (target && h.up >= Number(target)) || (stop && h.up <= -Number(stop)));
    const atOnce = now.length ? `\n\nALREADY PAST THE MARK, so ${now.length === 1 ? "this sells" : `these ${now.length} sell`} at once (or when the market next opens):\n${now.map((h) => `${h.symbol} ${pct(h.up)}`).join(", ")}` : "";
    if (!confirm(remove ? `Remove automatic selling for ${symbols.join(", ")}?` : `For ${symbols.length === 1 ? symbols[0] : `all ${symbols.length} shares`}: ${what}. Practice money.${atOnce}`)) return;
    document.activeElement?.blur();
    return void paperPost({ action: "exits", symbols, target, stop });
  }
  const action = { "pt-order": "order", "pt-reset": "reset", "pt-start": "start" }[e.target.id];
  if (!action) return;
  e.preventDefault();
  if (action === "reset" && !confirm("Start your practice account again? The old one is kept in the state folder.")) return;
  paperPost({ action, ...Object.fromEntries(new FormData(e.target)) });
});
document.addEventListener("click", (e) => {
  const cancel = e.target.closest("[data-cancel]"), remove = e.target.closest("[data-remove]");
  if (cancel) paperPost({ action: "cancel", id: cancel.dataset.cancel });
  if (e.target.closest("[data-cancel-all]") && confirm(`Cancel all ${PT.manual.open.length} waiting orders, automatic sells included?`)) (async () => { for (const o of PT.manual.open) await paperPost({ action: "cancel", id: o.id }); })();
  if (remove && confirm(`Remove the test "${remove.dataset.remove}"? Its file is kept in state/removed.`)) paperPost({ action: "remove", name: remove.dataset.remove });
});
window.addEventListener("hashchange", () => { if (location.hash === "#paper") loadPaper(); });
setInterval(() => { if (location.hash === "#paper" && !document.activeElement?.closest("form")) loadPaper(); }, 20000);

const VIEWS = {
  paper: ["Portfolio & orders", "Your practice account, its orders and the bot's tests", viewPaper, ["paper"]],
  home: ["Overview", "Your practice money, today's orders and what testing has shown", viewHome, ["daily", "paper"]],
  leaders: ["Momentum leaders", "The strongest steady risers among liquid stocks", viewLeaders, ["refresh"]],
  risky: ["Risky shares", "Shares that have shot up, and what happened to others like them", viewRisky, ["pumps"]],
  news: ["News & filings", "Headlines, company filings, metals and the daily briefing", viewNews, []],
  desk: ["Ask Gemini", "Gemini explains the day, answers questions and looks for dangers. It never places orders", () => Desk.view(), []],
  fund: ["Fund builder", "A basket of shares, gold and cash for your amount, time and risk, from our own tested data", () => Fund.view(), []],
  learn: ["Learn", "What each reading means, what followed it, and where to see it", null, []],
  terminal: ["Terminal", "Type a stock, then a function. HELP lists them all", null, ["daily", "refresh", "news", "forecast"]],
  today: ["Tonight", "Stocks to look at before tomorrow's open", viewToday, ["daily", "forecast", "picks"]],
  results: ["Track record", "What the picks really earned on days the bot had not trained on", viewResults, []],
  learning: ["What it learned", "A diary of how the bot changes its mind", viewLearning, ["forecast", "learn"]],
  portfolio: ["Practice portfolio", "Pretend money, real rules", viewPortfolio, ["paper"]],
  data: ["Prices", "The history everything is built from", viewData, ["refresh"]],
  control: ["Control", "What runs by itself, whether it worked, and the buttons to run it", () => Control.view(), []],
  library: ["All data", "Every dataset: company filings, money flows, mutual funds, headlines", null, []],
};
const JOB_LABEL = { pumps: [I.refresh, "Check again"], news: [I.data, "Get headlines"], daily: [I.calendar, "Run the evening routine"], forecast: [I.brain, "Replay and forecast"], refresh: [I.refresh, "Download fresh prices"], learn: [I.brain, "Learn and rebuild"], picks: [I.today, "Rebuild tonight's list"], paper: [I.wallet, "Update practice portfolio"] };

function render() {
  const key = VIEWS[location.hash.slice(1)] ? location.hash.slice(1) : "home";
  const v = VIEWS[key];
  document.body.classList.toggle("term", key === "terminal" || key === "library");
  $("#title").textContent = v[0];
  $("#subtitle").textContent = v[1];
  $("#nav").innerHTML = SECTIONS.map((x) => `<a href="#${x.pages[0]}" class="${x.pages.includes(key) ? "on" : ""}">${x.icon}${x.label}</a>`).join("");
  let bar = $("#subnav");
  if (!bar) { bar = document.createElement("div"); bar.id = "subnav"; $("#jobbar").before(bar); }
  bar.innerHTML = tabs(key);
  $("#actions").innerHTML = v[3].map((j) => `<button data-job="${j}" ${busy ? "disabled" : ""} class="${j === "daily" || j === "learn" ? "primary" : ""}">${JOB_LABEL[j][0]}${JOB_LABEL[j][1]}</button>`).join("");
  // left alone once drawn, so an opened lesson stays open
  if (key === "learn") { if (!$("#learn")) drawLearn(); return; }
  if (key === "terminal") { if (!$(".panels")) { CH.length = 0; Term.mount($("#view")); } return; }
  // the website's own data pages, so there is one of them to keep right. Left alone once open, so it keeps its place
  if (key === "library") { if (!$("#library")) $("#view").innerHTML = '<iframe id="library" src="/web/?embed=1#data" title="All data"></iframe>'; return; }
  // the minute's redraw would close what has been opened on the metals part
  const drawn = key === "news" && part.news === "metals" ? `news:metals:${METALS?.made}` : key;
  if (drawn !== key && $("#view").dataset.page === drawn) return;
  CH.length = 0;
  // the page is redrawn every minute, so keep the reader's place in the lists that scroll on their own
  const scrolling = () => [...document.querySelectorAll('#view ul.story[style]')];
  const places = $("#view").dataset.page === key ? scrolling().map((l) => l.scrollTop) : [];
  $("#view").innerHTML = S ? v[2]() : '<div class="card empty">Loading...</div>';
  $("#view").dataset.page = drawn;
  scrolling().forEach((l, i) => (l.scrollTop = places[i] ?? 0));
  wireCharts();
  if ($("#market-live")) Market.show(async () => {
    const m = await (await fetch("/api/market-map")).json();
    if (m.error) throw new Error(m.error);
    return m;
  }, (s) => `/web/#stock/${encodeURIComponent(s)}`);
}

async function load() {
  S = await (await fetch("/api/summary")).json();
  render();
}

async function runJob(name) {
  const bar = $("#jobbar");
  const r = await (await fetch("/api/job", { method: "POST", body: JSON.stringify({ name }) })).json();
  // something else is running: show that one, with its name and time left
  if (r.running) { if (!busy) watchJob(r.running); return; }
  if (r.error) { bar.hidden = false; bar.textContent = r.error; return; }
  watchJob(r.id);
}

function watchJob(id) {
  const bar = $("#jobbar");
  busy = true; render();
  bar.hidden = false;
  const poll = async () => {
    const j = await (await fetch(`/api/job?id=${id}`)).json();
    const done = j.status === "done" ? 100 : Math.floor(((j.step - 1 + (j.part || 0)) / (j.steps || 1)) * 100);
    const spent = Math.round(((j.ended ?? Date.now()) - j.started) / 1000);
    bar.innerHTML = `<b>${esc(j.label)}</b> ${j.status === "running" ? `${done}% done${j.steps > 1 ? `, step ${j.step} of ${j.steps}` : ""}, ${spent} seconds so far${j.left == null ? "" : `, about ${j.left < 90 ? `${j.left} seconds` : `${Math.round(j.left / 60)} minutes`} left`}` : j.status === "done" ? `Finished in ${spent} seconds.` : "Something went wrong, see below."}<progress max="100" value="${done}"></progress><pre>${esc(j.log.slice(-1800))}</pre>`;
    if (j.status === "running") return setTimeout(poll, 1500);
    busy = false;
    await load();
    if (isHome()) await loadHome();
    if (location.hash === "#paper") await loadPaper();
  };
  poll();
}

document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-job]");
  if (b && !busy) runJob(b.dataset.job);
});
window.addEventListener("hashchange", render);
function start() { fetch("/api/job").then((r) => r.json()).then((j) => { if (j.id && !busy) watchJob(j.id); }).catch(() => {}); load(); render(); if (isHome()) loadHome(); if (location.hash === "#paper") loadPaper(); if (location.hash === "#news") loadNews(); if (location.hash === "#risky") loadRisky(); if (location.hash === "#leaders") loadLeaders(); if (location.hash === "#desk") Desk.load(); if (location.hash === "#fund") Fund.load(); }
$("#brand").innerHTML = `${I.mark.replace("<svg", '<svg width="30" height="30"')}<span>Algoveda</span>`;
setInterval(() => { if (!busy && !document.activeElement?.closest("form")) load(); }, 60000);
