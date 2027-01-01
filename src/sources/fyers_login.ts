// The once-a-day FYERS sign-in: npm run fyers (or Connect_FYERS.bat).
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { createClient } from "@supabase/supabase-js";
import dotenv from "dotenv";
import { authCode, fyersQuotes, keys, loginUrl, signIn } from "./fyers.js";

process.chdir(path.resolve(import.meta.dirname, "../.."));
const ask = createInterface({ input: process.stdin, output: process.stdout });

let { app, secret, redirect } = keys();
if (!app || !secret) {
  console.log(`First time only. At https://myapi.fyers.in open Dashboard, then Create App:
  Redirect URL:  ${redirect}
  Permissions:   market data only. Do NOT give order or trading permission.
Then copy the two values here. They are saved in the file .env on this computer and go nowhere else.\n`);
  app = (await ask.question("App ID: ")).trim();
  secret = (await ask.question("Secret ID: ")).trim();
  if (!app || !secret) throw new Error("Both are needed.");
  fs.appendFileSync(".env", `\nFYERS_APP_ID=${app}\nFYERS_SECRET=${secret}\n`);
  process.env.FYERS_APP_ID = app;
  process.env.FYERS_SECRET = secret;
}

const url = loginUrl(app, redirect, randomBytes(8).toString("hex"));
console.log(`\nYour browser opens the FYERS sign-in. Sign in, then copy the WHOLE address of the page you land on and paste it here.\nIf the browser does not open: ${url}\n`);
spawn("rundll32", ["url.dll,FileProtocolHandler", url], { detached: true, stdio: "ignore" }).unref();
const session = await signIn(authCode(await ask.question("Paste the address: ")));
ask.close();
console.log(`Signed in until ${new Date(session.expires).toLocaleString("en-IN")}.`);

const test = await fyersQuotes(["SBIN", "RELIANCE"]);
console.log(Object.keys(test).length ? `Prices arriving: ${Object.entries(test).map(([s, q]) => `${s} ${q.price}`).join(", ")}` : "No price for today yet (the market may be shut).");

// the trader runs in the online database, so the day's sign-in is put there too
dotenv.config({ quiet: true });
const { SUPABASE_URL: to, SUPABASE_SERVICE_ROLE_KEY: key } = process.env;
if (to && key) {
  const { error } = await createClient(to, key, { auth: { persistSession: false } }).from("fyers_token").upsert({ id: 1, app: session.app, token: session.token, expires: session.expires });
  console.log(error ? `The trader did not get it: ${error.message}` : "The trader can use it too.");
}
