import assert from "node:assert/strict";
import { test } from "node:test";
import { authCode, expiry, fromFyers, loginUrl } from "../src/sources/fyers.js";

const now = Date.parse("2027-01-01T11:00:00+05:30");
const row = (tt: number) => ({ n: "NSE:SBIN-EQ", s: "ok", v: { lp: 110, prev_close_price: 100, open_price: 101, high_price: 112, tt: String(tt) } });

test("a FYERS price counts only when it is from today's trading", () => {
  const q = fromFyers(row(now / 1000), now)!;
  assert.equal(q.price, 110);
  assert.equal(Math.round(q.change), 10);
  assert.equal(fromFyers(row(now / 1000 - 86_400), now), null);
  assert.equal(fromFyers({ n: "NSE:X-EQ", s: "error" }, now), null);
});

test("the FYERS sign-in ends at the next six in the morning, India time", () => {
  assert.equal(expiry(now), "2027-01-02T00:30:00.000Z");
  assert.equal(expiry(Date.parse("2027-01-02T05:00:00+05:30")), "2027-01-02T00:30:00.000Z");
});

test("the code is taken from the address FYERS sends the browser to", () => {
  assert.equal(authCode("https://x.in/cb?s=ok&code=200&auth_code=abc.def&state=1"), "abc.def");
  assert.equal(authCode("  abc.def "), "abc.def");
  assert.match(loginUrl("A-100", "https://x.in/cb", "s1"), /client_id=A-100&redirect_uri=https%3A%2F%2Fx\.in%2Fcb&response_type=code&state=s1/);
});
