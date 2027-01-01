// Shares that broke out today, for buying at the next opening and holding for weeks: the evening list of the swing rule.
// The rule itself is in src/strategies/swing.ts. This only makes a list; it orders nothing.   tsx src/terminal/swinglist.ts
import fs from "node:fs";
import { pathToFileURL } from "node:url";
import { listSymbols } from "../data/store.js";
import { FUND, brakeOn, readBrake } from "../strategies/guarded.js";
import { breakouts, figures } from "../strategies/swing.js";
import type { Bar } from "../types.js";
import { BENCH, bars, dataDir } from "./market.js";

export const LIST = "signals/swing_list.json", TRAIL = 1.5, PART = 0.07;
export interface Setup { symbol: string; close: number; swing: number; sellAt: number; room: number; atRisk: number }
export interface SwingList { asOf: string; brake: boolean | null; looked: number; rows: Setup[] }

export function setups(all: Map<string, Bar[]>, brake: boolean | undefined): SwingList {
  const asOf = [...all.values()].reduce((t, b) => (b.at(-1)!.t > t ? b.at(-1)!.t : t), "");
  const today = [...all].filter(([, b]) => b.at(-1)!.t === asOf && b.length > 250);
  const rows = breakouts(today.map(([symbol, b]) => ({ symbol, i: b.length - 1, f: figures(b), traded: b.at(-1)!.c * b.at(-1)!.v })), "calm", 400).map((r): Setup => {
    const room = TRAIL * r.swing;
    return { symbol: r.symbol, close: r.close, swing: r.swing * 100, sellAt: r.close * (1 - room), room: room * 100, atRisk: room * PART * 100 };
  });
  return { asOf, brake: brake ?? null, looked: Math.min(400, today.length), rows };
}

export function writeSwingList(): SwingList {
  const dir = dataDir(), all = new Map<string, Bar[]>();
  for (const s of listSymbols(dir)) {
    const b = s === BENCH || FUND.test(s) ? null : bars(s, 320, dir);
    if (b && b.length > 250) all.set(s, b);
  }
  const first = setups(all, undefined);
  const list = { ...first, brake: brakeOn(first.asOf, readBrake("state/brake_record.csv")) ?? null };
  fs.writeFileSync(LIST, JSON.stringify(list, null, 1));
  // kept day by day, so that the lists can be judged later
  const file = "state/swing_record.jsonl", kept = fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").filter((l) => l && JSON.parse(l).asOf !== list.asOf) : [];
  fs.writeFileSync(file, [...kept, JSON.stringify(list)].join("\n") + "\n");
  return list;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const l = writeSwingList();
  console.log(`swing list after ${l.asOf}: ${l.rows.length} of ${l.looked} shares broke out${l.brake ? "; the market brake is on, so the rule buys none" : ""}`);
}
