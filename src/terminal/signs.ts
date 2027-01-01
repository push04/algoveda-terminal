// What can be known beforehand, for the pages: how far to trust the opening forecast tonight, which days shares have mostly
// risen on, and how far each share usually swings. Tested in docs/notes/2027-01-01.md. Nothing here places or changes an order.
import fs from "node:fs";
import path from "node:path";
import { atTurn, nextSession } from "../strategies/guarded.js";
import { BENCH, bars, readJson } from "./market.js";
import { alike } from "./risk.js";
import { LIST, PART, type SwingList } from "./swinglist.js";
import { col, f, need, table, text, type Block, type Fn } from "./kit.js";

// what research_py/quant/nights.py writes: the sure calls of the evening, and the list made before the close
const CALLS = "signals/direction_calls.json", NIGHT = "signals/night_list.json", NIGHTS = "state/night_record.jsonl";
interface Call { symbol: string; chance: number }
interface Calls { asOf: string; looked: number; open_up: Call[]; open_down: Call[]; close_up: Call[]; close_down: Call[] }
interface NightList { asOf: string; at: string; looked: number; picks: { s: string; price: number; expected: number; cost: number; chance: number }[]; made?: number; market?: number }
const nightRecord = () => (fs.existsSync(NIGHTS) ? fs.readFileSync(NIGHTS, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as NightList).filter((x) => x.made != null) : []);

const kept = new Map<string, { at: number; value: unknown }>();
/** A file read once, and again only after it has changed. */
function cached<T>(file: string): T | null {
  const full = path.resolve(file);
  const at = fs.existsSync(full) ? fs.statSync(full).mtimeMs : 0;
  if (kept.get(file)?.at !== at) kept.set(file, { at, value: at ? readJson(file) : null });
  return kept.get(file)!.value as T | null;
}

// ---- how far to trust the opening forecast ----
// The limits are the thirds of 2022-24. On 2024-26, not used to set them, the accuracy of the next day was 0.10 after a low
// reading and 0.14 after a usual one.
export const LOW = 0.148, HIGH = 0.192, WEAK_LINK = 0.2;
export interface Confidence { level: "low" | "usual" | "high"; accuracy: number; link: number | null; asOf: string; why: string }

/** Only its own accuracy decides. The link with the US is said beside it: a weak link went with worse openings in 2023-26 but not in 2019-22. */
export function judge(accuracy: number, link: number | null): Pick<Confidence, "level" | "why"> {
  const level = accuracy < LOW ? "low" : accuracy >= HIGH ? "high" : "usual";
  const own = `its ranking of shares has been ${level === "low" ? "less accurate than" : level === "high" ? "more accurate than" : "about as accurate as"} usual over the last 20 sessions`;
  return { level, why: link != null && link < WEAK_LINK ? `${own}. Also, for 60 sessions the Nifty has hardly followed the US close` : own };
}

/** Each session's opening move beside the other market's last finished day before it, both as fractions. */
export function beside(nifty: { t: string; o: number; c: number }[], other: { t: string; c: number }[], sameDay = false): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = [];
  for (let i = 1, k = 0; i < nifty.length; i++) {
    while (k + 1 < other.length && (sameDay ? other[k + 1].t <= nifty[i].t : other[k + 1].t < nifty[i].t)) k++;
    if (k > 0 && (sameDay ? other[k].t === nifty[i].t : other[k].t < nifty[i].t)) out.push({ x: other[k].c / other[k - 1].c - 1, y: (sameDay ? nifty[i].c : nifty[i].o) / nifty[i - 1].c - 1 });
  }
  return out;
}
/** The world files hold a day and a close only. */
function world(name: string): { t: string; c: number }[] {
  const file = path.resolve("data_global", `${name}.csv`);
  if (!fs.existsSync(file)) return [];
  const [head, ...rows] = fs.readFileSync(file, "utf8").trim().split(/\r?\n/).map((l) => l.split(","));
  const t = head.indexOf("t"), c = head.indexOf("c");
  return rows.slice(-1700).map((r) => ({ t: r[t].slice(0, 10), c: Number(r[c]) })).filter((r) => r.c > 0);
}
const link = (rows: { x: number; y: number }[]) => alike(rows.map((r) => r.x), rows.map((r) => r.y));

export function confidence(): Confidence | null {
  const s = cached<{ series?: { t: string; ic: number }[] }>("state/forecast_eval.json")?.series?.filter((x) => Number.isFinite(x.ic)).slice(-20) ?? [];
  if (s.length < 20) return null;
  const accuracy = s.reduce((a, x) => a + x.ic, 0) / s.length;
  const near = beside(bars(BENCH, 90) ?? [], world("SP500")).slice(-60);
  const us = near.length === 60 ? link(near) : NaN;
  return { ...judge(accuracy, Number.isFinite(us) ? us : null), accuracy, link: Number.isFinite(us) ? us : null, asOf: s.at(-1)!.t };
}

// ---- the turn of the month ----
export interface BuyDays { next: string; turn: boolean; from: string; to: string }
/** Is the next session one of the month's last or first four, and when is the next such stretch? */
export function buyDays(today = new Date(Date.now() + 19_800_000).toISOString().slice(0, 10), shut = new Set(cached<string[]>("state/holidays.json") ?? [])): BuyDays {
  const next = nextSession(today, shut);
  let from = next;
  for (let i = 0; i < 40 && !atTurn(from, shut); i++) from = nextSession(from, shut);
  let to = from;
  for (let i = 0; i < 6 && atTurn(nextSession(to, shut), shut); i++) to = nextSession(to, shut);
  return { next, turn: atTurn(next, shut), from, to };
}

// ---- how far a share swings ----
export interface Swings { asOf: string; days: number; hits: Record<string, number>; month: Record<string, number> }
export const swings = () => cached<Swings>("state/swing.json");

/** In 100 shares that swing this much, how many reach a stop `pct` below the price within a month by ordinary movement. */
export function stopHit(pct: number, month: number, hits: Record<string, number>): number {
  const at = [[0, 1], ...Object.entries(hits).map(([k, v]) => [Number(k), v])].sort((a, b) => a[0] - b[0]);
  const x = pct / month;
  const i = at.findIndex(([k]) => k >= x);
  if (i < 0) return at.at(-1)![1] * 100;
  if (i === 0) return 100;
  const [[a, va], [b, vb]] = [at[i - 1], at[i]];
  return (va + ((vb - va) * (x - a)) / (b - a)) * 100;
}

/** A stop that ordinary movement reaches about 1 time in 9 within a month. */
export const roomy = (month: number) => Math.round(month * 1.5);

// ---- links between markets ----
const LINKS: [string, string, boolean, string][] = [
  ["SP500", "US shares (S&P 500)", false, "the Nifty's next opening"], ["NASDAQ", "US technology (Nasdaq)", false, "the Nifty's next opening"], ["USVIX", "US fear gauge (VIX)", false, "the Nifty's next opening"],
  ["HANGSENG", "Hong Kong", true, "the Nifty the same day"], ["NIKKEI", "Japan", true, "the Nifty the same day"], ["DAX", "Germany", true, "the Nifty the same day"],
  ["INDIAVIX", "Indian fear gauge (VIX)", true, "the Nifty the same day"], ["USDINR", "Dollar in rupees", true, "the Nifty the same day"], ["BRENT", "Brent oil", false, "the Nifty's next opening"], ["GOLD", "Gold", false, "the Nifty's next opening"],
];
export interface Link { name: string; to: string; now: number; low: number; high: number; state: "broken" | "stronger" | "usual" }

/** The last 60 sessions' link against where nine in ten of its past five years' readings lay. */
export function linksNow(): Link[] {
  const nifty = bars(BENCH, 1300) ?? [];
  return LINKS.flatMap(([file, name, sameDay, to]) => {
    const rows = beside(nifty, world(file), sameDay);
    if (rows.length < 400) return [];
    const past: number[] = [];
    for (let end = 60; end <= rows.length - 60; end += 5) past.push(link(rows.slice(end - 60, end)));
    past.sort((a, b) => a - b);
    const now = link(rows.slice(-60)), low = past[Math.floor(past.length * 0.05)], high = past[Math.floor(past.length * 0.95)], mid = past[past.length >> 1];
    const weaker = mid >= 0 ? now < low : now > high, stronger = mid >= 0 ? now > high : now < low;
    return [{ name, to, now, low, high, state: weaker ? "broken" : stronger ? "stronger" : "usual" } satisfies Link];
  });
}

export const SIGNS: Fn[] = [
  {
    code: "LINKS", aliases: ["TRUST"], usage: "LINKS", help: "Which markets the Nifty is following now, which links have broken, and how far to trust the opening forecast",
    run: () => {
      const c = confidence(), rows = linksNow();
      return { title: "Links between markets", asOf: bars(BENCH, 1)?.[0]?.t, source: "stored prices", blocks: [
        ...(c ? [{ type: "stats" as const, items: [
          { label: "Trust in the opening forecast", value: c.level === "low" ? "Low" : c.level === "high" ? "High" : "Usual", note: c.why, tone: c.level === "low" ? -1 : c.level === "high" ? 1 : 0 },
          { label: "Its accuracy, last 20 sessions", value: f(c.accuracy, 2), note: `under ${LOW} is low, over ${HIGH} is high; 1 would be perfect` },
          { label: "Nifty's link with the US", value: c.link == null ? "n/a" : f(c.link, 2), note: "60 sessions. In 2023-26 the Nifty opened the US way 56 days in 100 when this was under 0.2, and 76 otherwise; in 2019-22 it made little difference" },
        ] }] : []),
        table([col("name", "Market", "text"), col("to", "Against", "text"), col("now", "Link now"), col("low", "Usually from"), col("high", "to"), col("state", "State", "text")], rows.map((r) => ({ ...r, state: r.state === "broken" ? "weaker than usual" : r.state === "stronger" ? "stronger than usual" : "as usual" }))),
        text("A link of 1 means the two move together, 0 that they do not, -1 that they move opposite ways. Links change, and a broken one does not say which way prices go: it says an old rule of thumb is not working now."),
      ] };
    },
  },
  {
    code: "SETUPS", aliases: ["SWINGLIST"], usage: "SETUPS  or  SETUPS 500000", help: "Shares that broke out to a new high today after a calm spell, for holding for weeks: where to sell and how many to buy",
    run: ({ args }) => {
      const l = cached<SwingList>(LIST), capital = Number(args[0] ?? 500000);
      if (!l) throw new Error("No swing list yet. The evening run makes it.");
      if (!(capital > 0)) throw new Error("Give your capital in rupees, for example SETUPS 500000");
      return { title: "Swing list", asOf: l.asOf, source: "stored prices, the 400 most traded shares", blocks: [
        text(l.brake ? "The market brake is on. The tested rule buys none of these now: it waits until the brake comes off. Read the list, do not buy it." : l.brake === null ? "There is no brake reading for this day, so the tested rule would not buy." : "The market brake is off, so the tested rule may buy these at the next opening, best first, until it holds ten."),
        table([col("symbol", "Share", "sym"), col("close", "Close"), col("swing", "Usual month's swing", "pct"), col("sellAt", "Sell if it closes under"), col("room", "That far below", "pct"), col("qty", "Shares to buy", "int"), col("lose", "Lost if sold there, Rs", "int")],
          l.rows.map((r) => { const qty = Math.floor((capital * PART) / r.close); return { ...r, room: -r.room, qty, lose: qty * (r.close - r.sellAt) }; }), `Broke out on ${l.asOf}, best first`),
        text(`Sizes are for Rs ${Math.round(capital).toLocaleString("en-IN")}, 7% in each share. The selling level is counted from the best close since buying, so it moves up with the share and the sale is at the next opening. In testing about 46 trades in 100 made money: the gains come from a few shares held for months, so selling winners early breaks the rule. A share can open far below the level.`),
      ] };
    },
  },
  {
    code: "CALLS", aliases: ["UPDOWN"], usage: "CALLS", help: "Shares the model is sure about for the next session: opens higher, closes higher or closes lower. Silent on all the others",
    run: () => {
      const c = cached<Calls>(CALLS);
      if (!c) throw new Error("No calls yet. The evening run makes them.");
      const part = (rows: Call[], title: string): Block => rows.length ? table([col("symbol", "Share", "sym"), col("chance", "Chance, %")], rows.slice(0, 25).map((r) => ({ ...r })), `${title}: ${rows.length} shares`) : text(`${title}: no share tonight.`);
      return { title: "Up or down, only when sure", asOf: c.asOf, source: `the ${c.looked} most traded shares`, blocks: [
        text("Most evenings most shares get no view, and that is the point. In testing on 2025-26, calls for the opening were right 77 times in 100 and calls for the next close 61, against 61 and 54 when it had to speak about every share."),
        part(c.open_up, "Opens higher"), part(c.close_up, "Closes higher"), part(c.close_down, "Closes lower"),
        text("An opening jump cannot be bought after it has happened, and shares that jump often give some back during the day. Use the lower list as a reason to wait before buying, and the opening list to avoid paying a high opening price."),
      ] };
    },
  },
  {
    code: "NIGHT", usage: "NIGHT  or  NIGHT 100000", help: "Ten shares to hold for one night: made about 15:15, bought before the close, sold in the next opening auction. With its own record",
    run: ({ args }) => {
      const l = cached<NightList>(NIGHT), capital = Number(args[0] ?? 100000);
      if (!(capital > 0)) throw new Error("Give your capital in rupees, for example NIGHT 100000");
      const kept = nightRecord(), mean = (f: (x: NightList) => number) => kept.reduce((a, x) => a + f(x), 0) / kept.length;
      return { title: "Overnight list", asOf: l?.asOf, source: "prices of that minute, the 500 most traded shares", blocks: [
        text(l ? `Made at ${l.at} on ${l.asOf}. It can be bought only that afternoon, before the close.` : "No list yet. Press Overnight list on the Tonight page between 15:00 and 15:29."),
        ...(l ? [table([col("s", "Share", "sym"), col("price", "Price then"), col("expected", "Expected by the opening", "pct"), col("cost", "Costs", "pct"), col("chance", "Opens higher, %", "int"), col("qty", "Shares to buy", "int")], l.picks.map((p) => ({ ...p, cost: -p.cost, qty: Math.floor(capital / 10 / p.price) })))] : []),
        kept.length ? text(`Its own record since it began: ${kept.length} nights, ${mean((x) => x.made!).toFixed(2)}% a night after costs, every busy share ${mean((x) => x.market!).toFixed(2)}% before costs. Under about 60 nights this can still be luck.`) : text("Its own record: no night scored yet."),
        text("In testing ten shares made about 0.12% a night after costs in 2025-26, and on real 15:25 prices 0.15% over 58 nights. The worst fall was 31%. If buying and selling costs twice as much as assumed, little is left. The sale must go in before 9:08 for the opening auction: five minutes after the opening the gain was gone. Practice money first."),
      ] };
    },
  },
  {
    code: "SWING", aliases: ["STOP"], usage: "TCS SWING  or  TCS SWING 5", help: "How far a share usually swings in a month, and how often a stop at your distance is hit by ordinary movement", symbol: true,
    run: ({ symbol, args }) => {
      const s = need(symbol), w = swings(), month = w?.month[s];
      if (!w || !month) throw new Error(`No expected swing for ${s} yet. It is worked out in the evening run for shares that trade enough.`);
      const typed = Number(args[0]);
      const close = bars(s, 1)?.[0]?.c ?? NaN;
      const at = [...new Set([...(typed > 0 && typed < 90 ? [typed] : []), 2, 5, 10, roomy(month)])].sort((a, b) => a - b);
      return { title: `${s}: expected swing and stops`, symbol: s, asOf: w.asOf, source: "its own last 5, 20 and 60 sessions", blocks: [
        { type: "stats", items: [
          { label: "Usual swing in a month", value: `${f(month, 1)}%`, note: "a typical size, up or down" },
          { label: "A stop with room", value: `${roomy(month)}% below`, note: `${f(close * (1 - roomy(month) / 100))}, reached by ordinary movement about 1 time in 9` },
        ] },
        table([col("stop", "Stop below the price", "pct"), col("price", "At"), col("hit", "Reached within a month, in 100", "int")], at.map((x) => ({ stop: -x, price: close * (1 - x / 100), hit: Math.round(stopHit(x, month, w.hits)) })), "How often a stop is reached"),
        text("Measured on 2023-26 after fitting on 2019-22. A tight stop is mostly hit by ordinary movement, not by bad news. A wide stop loses more when it is hit, so buy fewer shares with it (SIZE). A share can open far below any stop."),
      ] };
    },
  },
];

/** For the front page, Tonight and the order form. */
export function signs() {
  const w = swings();
  return { confidence: confidence(), buyDays: buyDays(), swingList: cached<SwingList>(LIST), calls: cached<Calls>(CALLS), night: cached<NightList>(NIGHT), swings: w && { asOf: w.asOf, hits: w.hits, month: w.month }, brake: readJson<{ asOf: string; brake: boolean; since: string; over100: number }>("signals/brake.json"),
    broken: linksNow().filter((l) => l.state === "broken").map((l) => `${l.name} with ${l.to}`) };
}
