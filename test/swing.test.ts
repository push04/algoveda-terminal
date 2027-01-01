import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Engine } from "../src/engine.js";
import { breakouts, calmBreak, figures, monthSwing, swing } from "../src/strategies/swing.js";
import { setups } from "../src/terminal/swinglist.js";
import { sortedCalendar } from "../src/data/store.js";
import type { Bar } from "../src/types.js";
import { flatBars } from "./helpers.js";

const N = 420, BREAK = 320;
const days = flatBars(N, 100).map((b) => b.t);
/** Rises unevenly for 260 days, lies still until day BREAK, closes at a new high, climbs, and falls 30% at day `drop`. */
function riser(drop = N + 1, lift = 1): Bar[] {
  let c = 100;
  return days.map((t, i) => {
    const wave = i % 2 ? 1 : -1;
    c *= i < 290 ? 1.002 + 0.015 * wave : i < BREAK ? 1 + 0.001 * wave : i === BREAK ? 1.06 : i === drop ? 0.7 : 1.004 + 0.008 * wave;
    return { t, o: c, h: c * 1.01, l: c * 0.99, c, v: 1e6 * lift };
  });
}
const still = (): Bar[] => days.map((t, i) => { const c = 100 * (1 + (i % 2 ? 0.01 : 0)); return { t, o: c, h: c * 1.01, l: c * 0.99, c, v: 1e6 }; });
const file = (on: (i: number) => boolean) => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "brake-")), "b.csv");
  fs.writeFileSync(f, "asOf,brake\n" + days.map((t, i) => `${t},${on(i) ? "True" : "False"}`).join("\n"));
  return f;
};
function play(bars: Bar[], on: (i: number) => boolean) {
  const u = new Map([["UP", bars], ["STILL", still()], ["GOLDBEES", flatBars(N, 50)]]);
  const eng = new Engine({ capital: 5e5, maxPositions: 11, maxPositionPct: 0.3, slippageBps: 0 }, u);
  const s = swing.create({ ...swing.defaults, brakeFile: file(on) }, u);
  const held: string[][] = [];
  for (const d of sortedCalendar(u)) { eng.step(d); eng.decide(d, s.onBar(eng.context(d))); held.push(Object.keys(eng.state.positions)); }
  return { eng, held };
}

test("swing: a breakout is seen on its own day, and later prices change nothing", () => {
  const a = riser(), f = figures(a), cut = figures(a.slice(0, BREAK + 1));
  assert.ok(calmBreak(f, BREAK) && !calmBreak(f, BREAK - 1));
  assert.equal(calmBreak(cut, BREAK), true);
  assert.equal(monthSwing(f, BREAK), monthSwing(cut, BREAK));
});

test("swing: bought at the next opening, sold at the opening after it has fallen back", () => {
  const { eng, held } = play(riser(360), () => false);
  assert.ok(!held[BREAK].includes("UP") && held[BREAK + 1].includes("UP"));
  const t = eng.state.trades.find((x) => x.symbol === "UP")!;
  assert.equal(t.entryDate, days[BREAK + 1]);
  assert.equal(t.exitDate, days[361]);
  assert.equal(t.exitReason, "fell_back");
  assert.ok(held.every((h) => !h.includes("STILL")));
});

test("swing: no share is bought while the brake is on or has no record, and held ones are sold when it goes on", () => {
  assert.ok(play(riser(), () => true).held.every((h) => !h.includes("UP")));
  const { eng } = play(riser(), (i) => i >= 340);
  assert.equal(eng.state.trades.find((x) => x.symbol === "UP")!.exitDate, days[341]);
  assert.ok(eng.state.positions.GOLDBEES);
});

test("swing: only the most traded shares are looked at", () => {
  const rows = [["BIG", riser(N + 1, 10)], ["SMALL", riser()]].map(([symbol, b]) => ({ symbol: symbol as string, i: BREAK, f: figures(b as Bar[]), traded: 1 }));
  assert.deepEqual(breakouts(rows, "calm", 1).map((r) => r.symbol), ["BIG"]);
});

test("the swing list leaves out shares with no price that day and sets the selling level by the share's own swing", () => {
  const a = riser().slice(0, BREAK + 1);
  const l = setups(new Map([["UP", a], ["OLD", a.slice(0, -1)]]), true);
  assert.deepEqual([l.asOf, l.brake, l.looked, l.rows.length], [days[BREAK], true, 1, 1]);
  const r = l.rows[0];
  assert.ok(Math.abs(r.room - 1.5 * r.swing) < 1e-9 && Math.abs(r.sellAt - r.close * (1 - r.room / 100)) < 1e-9);
});
