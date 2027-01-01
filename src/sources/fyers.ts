// Live prices from FYERS, for when the exchange's own quote does not answer. Prices only: nothing here can place an order.
// Sign in once a day with Connect_FYERS.bat; the sign-in ends at about 6 in the morning.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
import type { Quote } from "../terminal/live.js";

const API = "https://api-t1.fyers.in";
const FILE = "state/fyers.json";
const IST = 19_800_000;
export const REDIRECT = "https://trade.fyers.in/api-login/redirect-uri/index.html";

export interface Session { app: string; token: string; expires: string }

export const keys = () => {
  dotenv.config({ path: path.resolve(".env"), quiet: true });
  return { app: process.env.FYERS_APP_ID ?? "", secret: process.env.FYERS_SECRET ?? "", redirect: process.env.FYERS_REDIRECT || REDIRECT };
};

/** The next 6:00 in the morning in India: FYERS ends every sign-in by 6:30. */
export function expiry(now = Date.now()) {
  const india = new Date(now + IST);
  let six = Date.UTC(india.getUTCFullYear(), india.getUTCMonth(), india.getUTCDate(), 6) - IST;
  if (six <= now) six += 86_400_000;
  return new Date(six).toISOString();
}

export const loginUrl = (app: string, redirect: string, state: string) =>
  `${API}/api/v3/generate-authcode?client_id=${encodeURIComponent(app)}&redirect_uri=${encodeURIComponent(redirect)}&response_type=code&state=${state}`;

/** The code FYERS puts on the address it sends the browser to; the whole address or the bare code may be given. */
export const authCode = (pasted: string) => /[?&]auth_code=([^&\s]+)/.exec(pasted)?.[1] ?? pasted.trim();

export async function signIn(code: string): Promise<Session> {
  const { app, secret } = keys();
  const res = await fetch(`${API}/api/v3/validate-authcode`, {
    method: "POST", headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(20_000),
    body: JSON.stringify({ grant_type: "authorization_code", appIdHash: createHash("sha256").update(`${app}:${secret}`).digest("hex"), code }),
  });
  const x = (await res.json()) as { s?: string; message?: string; access_token?: string };
  if (x.s !== "ok" || !x.access_token) throw new Error(`FYERS refused the sign-in: ${x.message ?? res.status}`);
  const session = { app, token: x.access_token, expires: expiry() };
  fs.mkdirSync("state", { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(session));
  return session;
}

export function session(now = Date.now()): Session | null {
  try {
    const x = JSON.parse(fs.readFileSync(FILE, "utf8")) as Session;
    return Date.parse(x.expires) > now ? x : null;
  } catch { return null; }
}

export interface FyersRow { n?: string; s?: string; v?: { lp?: number; prev_close_price?: number; open_price?: number; high_price?: number; tt?: string | number } }

/** One row of an answer; null unless it is a price from today's trading. */
export function fromFyers(x: FyersRow, now = Date.now()): Quote | null {
  const v = x.v, at = Number(v?.tt) * 1000;
  const day = (ms: number) => new Date(ms + IST).toISOString().slice(0, 10);
  if (x.s !== "ok" || !v?.lp || !v.prev_close_price || !at || day(at) !== day(now)) return null;
  return { price: v.lp, prev: v.prev_close_price, change: (v.lp / v.prev_close_price - 1) * 100, at: new Date(at).toISOString(), ...(v.open_price ? { open: v.open_price, high: v.high_price || v.open_price } : {}) };
}

// the free plan allows 50 requests a minute; stay below it, as going over too often shuts the day
const asked: number[] = [];
const room = (now = Date.now()) => {
  while (asked.length && now - asked[0]! > 60_000) asked.shift();
  return asked.length < 40 && !!asked.push(now);
};

/** Prices by NSE symbol. Nothing, without complaint, when not signed in or when FYERS does not answer. */
export async function fyersQuotes(symbols: string[], get: typeof fetch = fetch): Promise<Record<string, Quote>> {
  const s = session(), out: Record<string, Quote> = {};
  if (!s || !symbols.length) return out;
  // most shares trade in the EQ series; those under watch trade in BE
  for (const series of ["EQ", "BE"]) {
    const left = [...new Set(symbols)].filter((x) => !out[x]);
    for (let i = 0; i < left.length; i += 50) {
      if (!room()) return out;
      try {
        const names = left.slice(i, i + 50).map((x) => `NSE:${x}-${series}`).join(",");
        const res = await get(`${API}/data/quotes?symbols=${encodeURIComponent(names)}`, { headers: { Authorization: `${s.app}:${s.token}` }, signal: AbortSignal.timeout(8000) });
        for (const row of ((await res.json()) as { d?: FyersRow[] }).d ?? []) {
          const q = fromFyers(row);
          const name = /^NSE:(.+)-(?:EQ|BE)$/.exec(row.n ?? "")?.[1];
          if (q && name) out[name] = q;
        }
      } catch { return out; }
    }
  }
  return out;
}
