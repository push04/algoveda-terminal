// One test for each mistake found in the audit of 1 January 2027. Each fails without its fix.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Engine, lockedDay } from "../src/engine.js";
import { loadGlobals } from "../src/predict/run.js";
import { countSteps, lastSession, upTo } from "../src/jobs/checks.js";
import { functionList } from "../src/terminal/functions.js";
import { settle, type Account } from "../src/terminal/manual.js";
import { bars } from "../src/terminal/market.js";
import { flatBars } from "./helpers.js";
import type { Bar } from "../src/types.js";

test("every source file is in git, so a fresh copy of the project can run", () => {
  const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${d}/${e.name}`) : [`${d}/${e.name}`]));
  let hidden = "";
  // git answers 1 when nothing in the list is ignored
  try { hidden = execFileSync("git", ["check-ignore", "--no-index", "--stdin"], { input: walk("src").join("\n"), encoding: "utf8" }); } catch { /* none */ }
  assert.equal(hidden.trim(), "");
});

test("no two terminal functions answer to the same word", () => {
  const words = functionList().flatMap((f) => [f.code, ...f.aliases]);
  assert.deepEqual(words.filter((w, i) => words.indexOf(w) !== i), []);
});

test("a market still open at India's close is not read as if its day were over", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "late-"));
  for (const name of ["COPPER", "ALUMINIUM", "ZINC", "SOMETHINGNEW", "INDIAVIX"]) fs.writeFileSync(path.join(dir, `${name}.csv`), "t,c\n2024-01-01,100\n2024-01-02,102\n");
  const g = loadGlobals(dir);
  for (const name of ["COPPER", "ALUMINIUM", "ZINC", "SOMETHINGNEW"]) {
    const ret = g.find((x) => x.name === name)!.ret;
    assert.equal(ret.get("2024-01-02"), undefined, name);
    assert.ok(Math.abs(ret.get("2024-01-03")! - 2) < 1e-9, name);
  }
  assert.ok(Math.abs(g.find((x) => x.name === "INDIAVIX")!.ret.get("2024-01-02")! - 2) < 1e-9);
  fs.rmSync(dir, { recursive: true });
});

test("the terminal repairs a split the price source missed, and leaves the index and world series alone", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "split-"));
  const body = "t,o,h,l,c,v\n2024-01-01,1000,1010,990,1000,10\n2024-01-02,200,205,198,202,50\n";
  for (const s of ["AAA", "NIFTY50"]) fs.writeFileSync(path.join(dir, `${s}.csv`), body);
  fs.writeFileSync(path.join(dir, "WORLD.csv"), "t,c\n2024-01-01,1000\n2024-01-02,200\n");
  const a = bars("AAA", 0, dir)!;
  assert.ok(Math.abs(a[0].c - 200) < 1e-9 && a[1].c === 202);
  assert.equal(bars("NIFTY50", 0, dir)![0].c, 1000);
  assert.equal(bars("WORLD", 0, dir)![0].c, 1000);
  fs.rmSync(dir, { recursive: true });
});

const setup = { cost: "none", slippageBps: 0, killDrawdown: 0, maxParticipation: 0, capital: 100_000, sizing: "fixed", maxPositions: 1, maxPositionPct: 1 } as const;
const one = (b: Bar, p: number): Bar => ({ ...b, o: p, h: p, l: p, c: p });

test("lockedDay knows a stuck share from a quiet or ordinary day", () => {
  const b = flatBars(1, 105)[0];
  assert.equal(lockedDay(b, 100), 1);
  assert.equal(lockedDay(b, 110), -1);
  assert.equal(lockedDay(b, 105), 0);
  assert.equal(lockedDay({ ...b, l: 101 }, 100), 0);
});

test("a share stuck at its upper limit all day is not bought", () => {
  const b = flatBars(4);
  b[1] = one(b[1], 110);
  const e = new Engine(setup, new Map([["X", b]]));
  e.step(b[0].t);
  e.decide(b[0].t, [{ symbol: "X", want: "long" }]);
  e.step(b[1].t);
  assert.equal(e.state.positions.X, undefined);
  assert.ok(e.state.journal.some((j) => j.kind === "skip" && /upper limit/.test(j.note ?? "")));
});

test("a share stuck at its lower limit is sold on the first day it trades, by order or by stop", () => {
  for (const stop of [undefined, 95]) {
    const b = flatBars(5);
    b[2] = one(b[2], 90); b[3] = one(b[3], 81); b[4] = { ...b[4], o: 75, h: 80, l: 74, c: 78 };
    const e = new Engine(setup, new Map([["X", b]]));
    e.step(b[0].t);
    e.decide(b[0].t, [{ symbol: "X", want: "long", stop }]);
    e.step(b[1].t);
    if (!stop) e.decide(b[1].t, [{ symbol: "X", want: "flat" }]);
    e.step(b[2].t); e.step(b[3].t);
    assert.equal(e.state.trades.length, 0, "nobody was buying");
    e.step(b[4].t);
    assert.equal(e.state.trades[0].exitPrice, 75);
  }
});

test("a practice order of your own waits while the share is stuck against it", () => {
  const b = flatBars(4);
  b[1] = one(b[1], 105); b[2] = one(b[2], 110.25); b[3] = { ...b[3], o: 112, h: 115, l: 111, c: 113 };
  const a: Account = { start: 1e4, cash: 1e4, holdings: {}, open: [{ id: 1, symbol: "X", side: "buy", qty: 1, placed: b[0].t }], done: [], nextId: 2 };
  settle(a, () => b.slice(0, 3));
  assert.equal(a.open.length, 1);
  settle(a, () => b);
  assert.equal(a.done[0].price, 112);
});

test("the evening job's total is the number of steps it really has", () => {
  const source = fs.readFileSync("src/jobs/evening.ts", "utf8");
  assert.equal(countSteps('progress("a");\n  progress("not at the start");\nprogress("b");\n'), 2);
  assert.equal(countSteps(source), (source.match(/progress\("/g) ?? []).length, "a step hidden inside a block would not be counted");
  assert.ok(!/\/16:|, 16, /.test(source));
});

test("yesterday's prices do not pass for today's after the close, nor before it, at a weekend or on a holiday", () => {
  const at = (s: string) => Date.parse(`${s}+05:30`);
  assert.equal(lastSession(at("2027-01-01T19:00:00"), []), "2027-01-01");
  assert.equal(lastSession(at("2027-01-01T11:00:00"), []), "2026-12-31");
  assert.equal(lastSession(at("2027-01-03T19:00:00"), []), "2027-01-01");
  assert.equal(lastSession(at("2027-01-26T19:00:00"), ["2027-01-26"]), "2027-01-25");
  assert.equal(lastSession(at("2027-01-05T02:00:00"), []), "2027-01-04");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "upto-"));
  for (const [s, d] of [["A", "2027-01-01"], ["B", "2026-12-31"], ["C", "2027-01-01"]]) fs.writeFileSync(path.join(dir, `${s}.csv`), `t,o,h,l,c,v\n2026-12-30,1,1,1,1,1\n${d},1,1,1,1,1\n`);
  assert.deepEqual(upTo(dir, "2027-01-01"), { ok: 2, all: 3 });
  fs.rmSync(dir, { recursive: true });
});

test("every forecast that replaces tonight's list takes the costs out first", () => {
  for (const f of ["dashboard/server.mjs", "src/jobs/evening.ts"]) {
    const calls = fs.readFileSync(f, "utf8").match(/[("]predict"[^)\]]*/g) ?? [];
    assert.ok(calls.length, f);
    for (const c of calls) assert.match(c, /--with-costs/, f);
  }
});
