import test from "node:test";
import assert from "node:assert/strict";
import { buyWhole, chooseMix, figuresHold, outlook, plainReason, rankShares, readWish, settle, since, usable, worstFall, type Candidate, type Span } from "../src/terminal/fund.js";
import { flatBars } from "./helpers.js";

const span = (name: string, daily: number, dip = 0): Span => {
  const n = 1500, t = Array.from({ length: n }, (_, i) => String(i)), shares = [1];
  for (let i = 1; i < n; i++) shares.push(shares[i - 1] * (i === 700 ? 1 - dip : 1 + daily));
  return { name, t, shares, gold: t.map(() => 1) };
};
const share = (symbol: string, industry = "Banks", more: Partial<Candidate> = {}): Candidate => ({ symbol, name: symbol, industry, close: 100, asOf: "2026-12-31", yearRisePct: 41.2, monthPct: 3, usualMonthSwingPct: 8.4, belowYearHighPct: 2.5, tradedCroreADay: 55, rank: 17, results: { quarterEnd: "2026-09-30", salesGrowthPct: 23.3 }, news: [], filings: [], ...more });

test("fund: what to expect is the worse of the two tested periods, and the goal is counted there", () => {
  const good = span("a", 0.002), bad = span("b", 0.0005);
  const o = outlook([good, bad], { shares: 1, gold: 0, cash: 0 }, 12, 20)!;
  assert.ok(Math.abs(o.middle - ((1.0005 ** 248 - 1) * 100)) < 0.01);
  assert.equal(o.reach, 0);
  assert.equal(outlook([good], { shares: 1, gold: 0, cash: 0 }, 12, 20)!.reach, 100);
  assert.equal(outlook([good], { shares: 1, gold: 0, cash: 0 }, 120), null, "too short a history says nothing");
});

test("fund: the split keeps the tested fall within the limit", () => {
  const h = [span("a", 0.001, 0.3), span("b", 0.001, 0.2)];
  for (const bear of [5, 10, 20, 40]) assert.ok(outlook(h, chooseMix(h, bear, 12), 12)!.worstFall >= -bear);
  assert.ok(chooseMix(h, 40, 12).shares > chooseMix(h, 10, 12).shares);
  assert.ok(Math.abs(worstFall([1, 2, 1, 3]) + 50) < 1e-9);
});

test("fund: a figure that is not in the share's data is caught, also when it equals its rank or a date", () => {
  const c = share("A");
  assert.ok(figuresHold("Sales were 23.3% higher, and it swings about 8% in a month.", c));
  assert.ok(!figuresHold("Sales were 61% higher.", c));
  assert.ok(!figuresHold("It has 17 new plants.", c));
  assert.ok(!figuresHold("It won 31 orders.", c));
  assert.ok(figuresHold(plainReason(c), c));
});

test("fund: shares off the list, named twice or too many of one industry are refused, and the rule fills the gap", () => {
  const list = [share("A"), share("B"), share("C"), share("D", "Power"), share("E", "Steel")];
  const said = [["MADEUP", "It is a fine company."], ["A", "Sales were 23.3% higher."], ["A", "Sales were 23.3% higher."], ["B", "Profit will rise 400%."]].map(([symbol, why]) => ({ symbol, why, size: "normal" as const }));
  const got = settle(said, list, 3);
  assert.deepEqual(got.picks.map((p) => [p.symbol, p.by]), [["A", "Gemini"], ["D", "the rule"], ["E", "the rule"]]);
  assert.equal(got.refused, 3);
  assert.ok(Math.abs(got.picks.reduce((s, p) => s + p.weight, 0) - 1) < 1e-9);
  const one = settle([{ symbol: "D", why: "Profit will rise 400%.", size: "large" }], list, 3);
  assert.equal(one.rewritten, 1);
  assert.equal(one.picks[0].why, plainReason(list[3]));
});

test("fund: whole shares never cost more than the money", () => {
  for (const money of [5000, 20000, 100000]) {
    const rows = [{ weight: 0.5, price: 1490 }, { weight: 0.3, price: 333.3 }, { weight: 0.2, price: 71 }], qty = buyWhole(money, rows);
    const cost = rows.reduce((s, r, i) => s + r.price * qty[i], 0);
    assert.ok(cost <= money && qty.every((q) => Number.isInteger(q) && q >= 0) && cost > money * 0.8, `${money}: ${qty}`);
  }
});

test("fund: bad forms are refused, and odd sales figures are not used", () => {
  assert.throws(() => readWish({ amount: 100, months: 12, bear: 20 }));
  assert.throws(() => readWish({ amount: 1e5, months: 120, bear: 20 }));
  assert.throws(() => readWish({ amount: 1e5, months: 12, bear: 20, goal: 9e4 }));
  assert.equal(readWish({ amount: "100000", months: "12", bear: "20", goal: "" }).goal, undefined);
  const row = { quarterEnd: "", filed: "", profitChangePctOfSales: 1, marginPct: 1, marginChange: 1, loss: false };
  assert.deepEqual(Object.keys(usable({ A: { ...row, salesGrowthPct: 20 }, B: { ...row, salesGrowthPct: 199.6 }, C: { ...row, salesGrowthPct: null } })), ["A"]);
});

test("fund: shares are ranked on the day most have reached, and those left out stay out", () => {
  const b = flatBars(300, 100), all = new Map([["A", b], ["B", b], ["C", b], ["AHEAD", flatBars(301, 100)]]);
  assert.deepEqual(rankShares(all, {}, "steady", new Set(["B"])).map((r) => r.symbol).sort(), ["A", "C"]);
});

test("fund: later results compare its choice with the rule's own and the Nifty", () => {
  const look = (s: string) => [{ t: "d0", c: 100 }, { t: "d1", c: s === "A" ? 110 : s === "B" ? 90 : 101 }];
  const s = since({ start: { asOf: "d0", picks: { A: 0.75, B: 0.25 }, plain: ["A", "B"] } }, look);
  assert.ok(Math.abs(s.chosen! - 5) < 1e-9 && Math.abs(s.plain!) < 1e-9 && Math.abs(s.nifty! - 1) < 1e-9);
});
