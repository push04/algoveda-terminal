import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beside, buyDays, judge, roomy, stopHit } from "../src/terminal/signs.js";
import { keep } from "../src/terminal/archive.js";
import { MAY_USE, asText, scoreDangers, topEvents } from "../src/terminal/analyst.js";
import { functionList } from "../src/terminal/functions.js";

test("trust follows the forecast's own accuracy; the US link is only said beside it", () => {
  assert.equal(judge(0.11, 0.5).level, "low");
  assert.equal(judge(0.17, 0.05).level, "usual");
  assert.match(judge(0.17, 0.05).why, /hardly followed the US/);
  assert.equal(judge(0.2, null).level, "high");
});

test("an opening is set beside the other market's day before it, never the same day", () => {
  const nifty = [{ t: "2026-01-05", o: 100, c: 100 }, { t: "2026-01-06", o: 102, c: 103 }, { t: "2026-01-07", o: 104.03, c: 103 }];
  const us = [{ t: "2026-01-02", c: 50 }, { t: "2026-01-05", c: 51 }, { t: "2026-01-06", c: 52.02 }, { t: "2026-01-07", c: 99 }];
  const rows = beside(nifty, us);
  assert.equal(rows.length, 2);
  assert.ok(Math.abs(rows[0].x - 0.02) < 1e-9 && Math.abs(rows[0].y - 0.02) < 1e-9);
  assert.ok(Math.abs(rows[1].x - 0.02) < 1e-9 && Math.abs(rows[1].y - 0.01) < 1e-9);
  assert.ok(Math.abs(beside(nifty, us, true)[0].y - 0.03) < 1e-9, "for the same day the close is used");
});

test("good days to buy: the last session of a month and the first four, holidays left out", () => {
  const shut = new Set(["2027-01-26"]);
  assert.deepEqual(buyDays("2027-01-01", shut), { next: "2027-01-04", turn: true, from: "2027-01-04", to: "2027-01-06" });
  assert.deepEqual(buyDays("2027-01-07", shut), { next: "2027-01-08", turn: false, from: "2027-01-29", to: "2027-02-04" });
});

test("a wider stop is reached less often, and a share that swings more reaches it more often", () => {
  const hits = { "0.5": 0.61, "1": 0.3, "1.5": 0.11, "3": 0 };
  assert.equal(stopHit(10, 10, hits), 30);
  assert.ok(stopHit(5, 10, hits) > stopHit(7, 10, hits));
  assert.ok(stopHit(5, 20, hits) > stopHit(5, 8, hits));
  assert.equal(stopHit(90, 10, hits), 0);
  assert.equal(roomy(9.2), 14);
});

test("the archive adds each story once, across months, with the time it was seen", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "news-"));
  const a = { link: "https://x/1", title: "one" }, b = { link: "https://x/2", title: "two" };
  assert.equal(keep([a, a], "", new Date("2026-12-31T10:00:00Z"), dir), 1);
  assert.equal(keep([a, b], "", new Date("2027-01-01T10:00:00Z"), dir), 1, "last month's story is not written again");
  assert.equal(keep([a, b], "", new Date("2027-01-02T10:00:00Z"), dir), 0);
  const kept = JSON.parse(fs.readFileSync(path.join(dir, "2027-01.jsonl"), "utf8"));
  assert.equal(kept.seen, "2027-01-01T10:00:00.000Z");
  fs.rmSync(dir, { recursive: true });
});

test("the model may open only pages that exist and show nothing of what is held", () => {
  const codes = new Set(functionList().map((x) => x.code));
  for (const c of MAY_USE) assert.ok(codes.has(c), `${c} is not a function`);
  for (const c of ["PORT", "RISK", "W", "ALRT", "SIZE", "MCP", "BRIEF", "NA", "BT"]) assert.ok(!MAY_USE.has(c), `${c} must stay closed`);
});

test("a page becomes short text, without the personal Google News feed", () => {
  const t = asText({ title: "T", asOf: "2027-01-01", source: "", blocks: [{ type: "stats", items: [{ label: "A", value: "1", note: "n" }] }, { type: "table", columns: [{ key: "x", label: "X", kind: "num" }], rows: [{ x: 1.23456 }] },
    { type: "news", items: [{ at: "2027-01-01T00:00:00Z", source: "s", title: "seen", link: "https://a" }, { at: "2027-01-01T00:00:00Z", source: "s", title: "hidden", link: "https://news.google.com/x" }] }] });
  assert.match(t, /A: 1 \(n\)/);
  assert.match(t, /1\.23/);
  assert.match(t, /seen/);
  assert.doesNotMatch(t, /hidden/);
  assert.equal(asText({ title: "x".repeat(50), source: "", blocks: [] }, 10).length, 10);
});

test("one event told by several papers is one event, and comes first", () => {
  const s = (title: string, source: string) => ({ title, source, link: title + source, at: "2027-01-01T00:00:00Z" });
  const got = topEvents([s("Small company opens canteen in Nagpur", "a"), s("Trump announces tariff on copper imports", "b"), s("Copper surges after Trump imposes tariff", "c"), s("Trump tariff lifts copper miners", "d")]);
  assert.equal(got.length, 2);
  assert.equal(got[0].papers, 3);
  assert.match(got[0].story.title, /Trump/);
});

test("danger labels are scored only when the days have passed", () => {
  const b = [10, 9, 8, 12].map((c, i) => ({ t: `d${i}`, c }));
  const got = scoreDangers([{ symbol: "A", asOf: "d0", danger: "high" }, { symbol: "A", asOf: "d2", danger: "low" }], () => b, 3);
  assert.deepEqual(Object.keys(got), ["high"]);
  assert.ok(Math.abs(got.high.move - 20) < 1e-9 && Math.abs(got.high.worst + 20) < 1e-9);
});
