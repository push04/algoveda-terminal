import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

const { check } = createRequire(import.meta.url)("../dashboard/public/orders.js");
const limits = { order: 2000, day: 5000 };
const o = { symbol: "sbin", side: "BUY", qty: "2", price: "800", product: "CNC" };

test("a real order is a limit order within both limits", () => {
  const got = check(o, limits, 0);
  assert.equal(got.order.tradingsymbol, "SBIN");
  assert.equal(got.order.order_type, "LIMIT");
  assert.equal(got.buying, 1600);
  assert.match(check({ ...o, qty: "3" }, limits, 0).error, /an order/);
  assert.match(check(o, limits, 4000).error, /today/);
  assert.equal(check({ ...o, side: "SELL" }, limits, 4000).buying, 0);
});

test("an order with anything missing is not opened", () => {
  for (const bad of [{ price: "" }, { qty: "1.5" }, { qty: "0" }, { symbol: "<x>" }]) assert.ok(check({ ...o, ...bad }, limits, 0).error);
  assert.ok(check(o, { order: 0, day: 5000 }, 0).error);
});
