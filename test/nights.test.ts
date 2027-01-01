import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { SIGNS } from "../src/terminal/signs.js";

const run = (code: string, args: string[] = []) => SIGNS.find((x) => x.code === code)!.run({ args } as never) as { blocks: { type: string; rows?: Record<string, unknown>[]; text?: string }[] };

test("the calls and the overnight list are shown from their files, and say so when there is none", () => {
  const home = process.cwd(), dir = fs.mkdtempSync(path.join(os.tmpdir(), "nights-"));
  process.chdir(dir);
  try {
    assert.throws(() => run("CALLS"), /No calls yet/);
    assert.match(JSON.stringify(run("NIGHT")), /No list yet/);
    fs.mkdirSync("signals"); fs.mkdirSync("state");
    fs.writeFileSync("signals/direction_calls.json", JSON.stringify({ asOf: "2027-01-01", looked: 500, open_up: [{ symbol: "TCS", chance: 81 }], open_down: [], close_up: [], close_down: [] }));
    fs.writeFileSync("signals/night_list.json", JSON.stringify({ asOf: "2027-01-04", at: "15:16", looked: 490, picks: [{ s: "TCS", price: 300, expected: 0.6, cost: 0.3, chance: 74 }] }));
    fs.writeFileSync("state/night_record.jsonl", [{ asOf: "2027-01-04", made: 0.4, market: 0.1 }, { asOf: "2027-01-05", made: -0.2, market: 0.2 }, { asOf: "2027-01-06" }].map((x) => JSON.stringify(x)).join("\n") + "\n");
    assert.match(JSON.stringify(run("CALLS")), /TCS.*no share tonight/);
    const night = run("NIGHT", ["100000"]);
    assert.equal(night.blocks.find((b) => b.type === "table")!.rows![0].qty, 33);
    assert.match(JSON.stringify(night), /2 nights, 0\.10% a night/);
    assert.throws(() => run("NIGHT", ["x"]), /capital/);
  } finally { process.chdir(home); }
});
