// Your own practice trades, with pretend money. An order fills at the open of the first trading day after
// the day it was placed, so it can never be filled at a price that was already known.
import fs from "node:fs";
import path from "node:path";
import { listSymbols, readBars } from "../data/store.js";
import { lockedDay } from "../engine.js";
import type { Bar } from "../types.js";
import { dataDir } from "./market.js";

export const COST_PER_SIDE = 0.0015; // about 0.3% for buying and selling together
const START = 100_000;

export interface Order { id: number; symbol: string; side: "buy" | "sell"; qty: number; placed: string }
export interface Done extends Order { date: string; price: number | null; note?: string }
export interface Account { start: number; cash: number; holdings: Record<string, { qty: number; cost: number }>; open: Order[]; done: Done[]; nextId: number }

const file = () => path.join(process.env.ALGOVEDA_STATE ?? "state", "manual.json");
const fresh = (start: number): Account => ({ start, cash: start, holdings: {}, open: [], done: [], nextId: 1 });
const load = (): Account => (fs.existsSync(file()) ? JSON.parse(fs.readFileSync(file(), "utf8")) : fresh(START));
function save(a: Account) {
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(file() + ".tmp", JSON.stringify(a, null, 1));
  fs.renameSync(file() + ".tmp", file());
}

const gold = "GOLDBEES";
const barsFor = (symbol: string): Bar[] => readBars(symbol, dataDir()) ?? (symbol === gold ? readBars(symbol, "data_history") ?? [] : []);
const today = () => new Date(Date.now() + 5.5 * 36e5).toISOString().slice(0, 10); // India date

/** Fill every order for which a later day's price has arrived. Changes the account it is given. */
export function settle(a: Account, bars: (s: string) => Bar[]) {
  const still: Order[] = [];
  // sells first, so their money can pay for the buys of the same morning
  for (const o of [...a.open].sort((x, y) => (x.side === y.side ? x.id - y.id : x.side === "sell" ? -1 : 1))) {
    // the first day it could trade: no buying while stuck at the upper limit, no selling at the lower
    const bar = bars(o.symbol).find((b, i, all) => b.t > o.placed && (i === 0 || lockedDay(b, all[i - 1].c) !== (o.side === "buy" ? 1 : -1)));
    if (!bar) { still.push(o); continue; }
    const held = a.holdings[o.symbol] ?? { qty: 0, cost: 0 };
    const value = bar.o * o.qty;
    const no = (note: string) => a.done.push({ ...o, date: bar.t, price: null, note });
    if (o.side === "buy") {
      const pay = value * (1 + COST_PER_SIDE);
      if (pay > a.cash) { no("not enough cash at the opening price"); continue; }
      a.cash -= pay;
      a.holdings[o.symbol] = { qty: held.qty + o.qty, cost: held.cost + pay };
    } else {
      if (o.qty > held.qty) { no("more than was held"); continue; }
      a.cash += value * (1 - COST_PER_SIDE);
      const left = held.qty - o.qty;
      if (left) a.holdings[o.symbol] = { qty: left, cost: (held.cost * left) / held.qty };
      else delete a.holdings[o.symbol];
    }
    a.done.push({ ...o, date: bar.t, price: bar.o });
  }
  a.open = still;
}

export function manualView() {
  const a = load();
  const before = a.open.length;
  settle(a, barsFor);
  if (a.open.length !== before) save(a);
  const holdings = Object.entries(a.holdings).map(([symbol, h]) => {
    const last = barsFor(symbol).at(-1)?.c ?? h.cost / h.qty;
    return { symbol, qty: h.qty, paid: h.cost / h.qty, price: last, value: last * h.qty, gain: last * h.qty - h.cost };
  });
  const equity = a.cash + holdings.reduce((s, h) => s + h.value, 0);
  return { start: a.start, cash: a.cash, equity, holdings, open: a.open.map((o) => ({ ...o, price: barsFor(o.symbol).at(-1)?.c ?? null })), done: a.done.slice(-30).reverse() };
}

export function placeOrder(symbolIn: unknown, side: unknown, qtyIn: unknown) {
  const symbol = String(symbolIn ?? "").trim().toUpperCase();
  const qty = Number(qtyIn);
  if (symbol !== gold && !listSymbols(dataDir()).includes(symbol)) throw new Error(`No prices for "${symbol}".`);
  if (side !== "buy" && side !== "sell") throw new Error("Choose buy or sell.");
  if (!Number.isInteger(qty) || qty < 1) throw new Error("The number of shares must be a whole number above 0.");
  const a = load();
  settle(a, barsFor);
  const last = barsFor(symbol).at(-1)?.c;
  if (!last) throw new Error(`No prices for "${symbol}".`);
  if (side === "buy") {
    const promised = a.open.filter((o) => o.side === "buy").reduce((s, o) => s + (barsFor(o.symbol).at(-1)?.c ?? 0) * o.qty, 0);
    if ((last * qty) * (1 + COST_PER_SIDE) > a.cash - promised) throw new Error("Not enough free cash for this order.");
  } else {
    const promised = a.open.filter((o) => o.side === "sell" && o.symbol === symbol).reduce((s, o) => s + o.qty, 0);
    if (qty > (a.holdings[symbol]?.qty ?? 0) - promised) throw new Error(`You do not hold ${qty} of ${symbol} that is free to sell.`);
  }
  a.open.push({ id: a.nextId++, symbol, side, qty, placed: today() });
  save(a);
}

export function cancelOrder(id: unknown) {
  const a = load();
  a.open = a.open.filter((o) => o.id !== Number(id));
  save(a);
}

/** Start again with new pretend money. The old account is kept beside it. */
export function resetManual(amount: unknown) {
  const start = Number(amount);
  if (!(start >= 10_000 && start <= 100_000_000)) throw new Error("Choose between Rs 10,000 and Rs 10 crore.");
  if (fs.existsSync(file())) fs.renameSync(file(), file().replace(/\.json$/, `.${Date.now()}.old.json`));
  save(fresh(start));
}
