import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Engine } from "../src/engine.js";
import { brakeOn, guarded } from "../src/strategies/guarded.js";
import { synthUniverse, flatBars } from "./helpers.js";
import { sortedCalendar } from "../src/data/store.js";

const { universe, bench } = synthUniverse(60, 3, 5);
const cal = sortedCalendar(universe);
universe.set("GOLDBEES", flatBars(cal.length + 20, 100, cal[0]).filter((b) => b.t <= cal.at(-1)!));
const file = (rows: [string, boolean][]) => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "brake-")), "b.csv");
  fs.writeFileSync(f, "asOf,brake,since\n" + rows.map(([t, on]) => `${t},${on ? "True" : "False"},x`).join("\n"));
  return f;
};
const params = (brakeFile: string, more = {}) => ({ ...guarded.defaults, pool: 50, topN: 5, holdRank: 10, brakeFile, ...more });
/** Runs the strategy through the engine from day `from` on. */
function play(p: ReturnType<typeof params>, from: number, days: number) {
  const eng = new Engine({ capital: 5e6, maxPositions: 6, maxPositionPct: 0.3, slippageBps: 0 }, universe, bench);
  const s = guarded.create(p, universe, bench), seen: { t: string; shares: number; gold: boolean }[] = [];
  eng.prime(cal[from]);
  for (const d of cal.slice(from, from + days)) {
    eng.step(d);
    eng.decide(d, s.onBar(eng.context(d)));
    const held = Object.keys(eng.state.positions);
    seen.push({ t: d, shares: held.filter((x) => x !== "GOLDBEES").length, gold: held.includes("GOLDBEES") });
  }
  return { eng, seen };
}

test("guarded: brake on means gold and no shares; off means shares come back the next day", () => {
  const a = 400, flip = a + 30;
  const { seen } = play(params(file(cal.map((t, i): [string, boolean] => [t, i < flip]))), a, 60);
  assert.ok(seen.slice(0, 31).every((x) => x.shares === 0));
  assert.ok(seen.slice(1).every((x) => x.gold));
  assert.equal(seen[31].shares, 5); // decided at the close of the day it came off, bought at the next open
});

test("guarded: shares are sold the day after the brake goes on", () => {
  const a = 400, flip = a + 40;
  const { seen } = play(params(file(cal.map((t, i): [string, boolean] => [t, i >= flip])), { startOn: cal[a] }), a, 60);
  assert.equal(seen[40].shares, 5);
  assert.ok(seen.slice(41).every((x) => x.shares === 0));
});

test("guarded: with no brake record no share is bought", () => {
  assert.ok(play(params("no-such-file.csv"), 400, 60).seen.every((x) => x.shares === 0));
  assert.equal(brakeOn("2027-01-11", [["2027-01-04", false]]), undefined); // a week old says nothing
  assert.equal(brakeOn("2027-01-06", [["2027-01-04", false], ["2027-01-07", true]]), false); // and nothing from later days
});

test("guarded: nothing is ordered before its start day, so no open that has passed is used", () => {
  const { eng, seen } = play(params(file(cal.map((t): [string, boolean] => [t, false])), { startOn: cal[410] }), 400, 20);
  assert.ok(seen.slice(0, 11).every((x) => !x.gold && !x.shares));
  assert.ok(Object.values(eng.state.positions).every((p) => p.entryDate === cal[411]));
  assert.equal(seen[11].shares, 5);
});
