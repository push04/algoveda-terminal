import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { modelWarnings } from "../src/sync/snapshot.js";

/** The phone app's own scripts on a made-up page. `net` answers every request. */
function phone(net: (url: string) => { status: number; body: unknown }, kept: Record<string, string> = {}) {
  const made = new Map<string, any>(), every: (() => void)[] = [];
  const element = (): any => ({ innerHTML: "", textContent: "", hidden: false, style: {}, dataset: {}, scrollTop: 0, offsetWidth: 1, className: "", classList: { add() {}, remove() {}, toggle() {} }, addEventListener() {}, append() {}, remove() {}, querySelector: () => element(), querySelectorAll: () => [], setAttribute() {} });
  const find = (s: string) => (s === "#login" || s === "#confirm" ? null : made.get(s) ?? made.set(s, element()).get(s));
  const c: any = {
    console, URL, Response, Blob, TextEncoder, AbortSignal, Intl, Date, crypto: globalThis.crypto, atob, isNaN,
    localStorage: { getItem: (k: string) => kept[k] ?? null, setItem: (k: string, v: string) => (kept[k] = String(v)), removeItem: (k: string) => delete kept[k] },
    document: { querySelector: find, querySelectorAll: () => [], getElementById: () => null, addEventListener() {}, createElement: element, body: element(), documentElement: element(), hidden: false, activeElement: null },
    matchMedia: () => ({ matches: false, addEventListener() {} }), navigator: {}, scrollTo() {}, location: {},
    setTimeout: (f: () => void, ms: number) => (ms < 2000 ? setTimeout(f, 0) : 0), clearTimeout, setInterval: (f: () => void) => every.push(f),
    fetch: async (url: string) => { const r = net(url); if (!r.status) throw new Error("offline"); return new Response(JSON.stringify(r.body), { status: r.status }); },
    indexedDB: { open: () => { const q: any = {}; setTimeout(() => q.onerror?.(), 0); return q; } },
  };
  c.window = c; c.globalThis = c;
  vm.createContext(c);
  for (const f of ["site/config.js", "site/nifty100.js", ...["i18n", "more", "app"].map((x) => `android/app/src/main/assets/${x}.js`)]) vm.runInContext(fs.readFileSync(f, "utf8"), c, { filename: f });
  return { find, every, run: (code: string) => vm.runInContext(code, c) };
}
const settle = () => new Promise((done) => setTimeout(done, 60));

test("opened without a connection the phone app says so, and loads by itself once there is one", async () => {
  let online = false;
  const net = (url: string) => (!online ? { status: 0, body: null } : { status: 200, body: url.includes("/auth/") ? { access_token: "a", refresh_token: "b" } : url.includes("paper_account") ? [{ cash: 5000, start: 5000 }] : url.includes("rpc/") ? null : [] });
  const app = phone(net, { refresh: "r" });
  await settle();
  assert.match(app.find("#view").innerHTML, /No connection/);
  assert.match(app.find("#view").innerHTML, /Try again/);
  online = true;
  app.every.forEach((f) => f());
  await settle();
  assert.match(app.find("#view").innerHTML, /Account value/);
});

test("the update check does not say 'latest version' when it got no answer", async () => {
  for (const [status, body, says] of [[404, { message: "Not Found" }, /Could not check/], [403, {}, /Could not check/], [200, { name: "Algoveda build 3", assets: [] }, /latest version/]] as const) {
    const app = phone(() => ({ status, body }));
    await app.run(`(async () => { const phone = { version: () => 5 }; await eval("(" + checkUpdate.toString() + ")")(); })()`);
    assert.match(app.find("#toast").innerHTML, says, String(status));
  }
});

test("every sentence the phone app shows has a Hindi version", () => {
  const app = phone(() => ({ status: 0, body: null }));
  const source = ["app", "more"].map((x) => fs.readFileSync(`android/app/src/main/assets/${x}.js`, "utf8")).join("\n");
  const used = [...source.matchAll(/\bt\((?:[^"()]*\? ?)?"((?:[^"\\]|\\.)*)"(?: : "((?:[^"\\]|\\.)*)")?/g)].flatMap((m) => [m[1]!, m[2]]).filter((s): s is string => !!s);
  assert.ok(used.length > 200);
  assert.deepEqual(used.filter((s) => !app.run(`HI[${JSON.stringify(s)}]`)), []);
});

test("warnings made from old prices are not sent as if they spoke of tomorrow", () => {
  const home = process.cwd(), dir = fs.mkdtempSync(path.join(os.tmpdir(), "warn-"));
  const at = (days: number) => new Date(Date.now() - days * 86400_000).toISOString().slice(0, 10);
  try {
    fs.mkdirSync(path.join(dir, "state"));
    process.chdir(dir);
    for (const [days, kept] of [[1, 1], [9, 0]] as const) {
      fs.writeFileSync("state/crash.json", JSON.stringify({ asOf: at(days), third: ["AAA"], tenth: ["AAA"], next: ["AAA"], avoid: ["AAA"] }));
      const w = modelWarnings();
      for (const k of ["third", "tenth", "next", "avoid"] as const) assert.equal(w[k].length, kept, `${k}, ${days} days old`);
    }
  } finally { process.chdir(home); fs.rmSync(dir, { recursive: true }); }
});
