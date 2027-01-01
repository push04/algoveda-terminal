// Calls to Google's Gemini API with the key in .env. Three roles use different models, because the free
// limits are counted per model. Google may use free requests to improve its models, so what goes out is limited:
// headlines, company filings, market totals and figures worked out from prices (the owner allowed these on 1 January 2027).
// Never a name, a login, what is held, or an amount of money.
import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
import { offline, request } from "../sources/http.js";

export type Role = "decide" | "quick" | "news";

/** First choice first. A later model is used only when an earlier one is over its limit or not answering. */
export const MODELS: Record<Role, string[]> = {
  decide: ["gemini-4-hydrogen", "gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-flash-lite-latest"],
  quick: ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-flash-lite-latest"],
  news: ["gemini-3.1-flash-lite", "gemini-3.5-flash-lite", "gemini-flash-lite-latest"],
};

const USAGE = "state/gemini_usage.json";
/** Google counts a day in US Pacific time. */
const day = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });
const resting = new Map<string, number>(); // model -> time before which it is not tried again

export function usage(): Record<string, number> {
  try { return (JSON.parse(fs.readFileSync(path.resolve(USAGE), "utf8")) as Record<string, Record<string, number>>)[day()] ?? {}; }
  catch { return {}; }
}

function count(model: string) {
  const today = usage();
  today[model] = (today[model] ?? 0) + 1;
  fs.mkdirSync(path.resolve("state"), { recursive: true });
  fs.writeFileSync(path.resolve(USAGE), JSON.stringify({ [day()]: today }));
}

function key(): string {
  if (!process.env.GEMINI_API_KEY) dotenv.config({ path: path.resolve(".env"), quiet: true });
  if (!process.env.GEMINI_API_KEY) throw new Error("No GEMINI_API_KEY. Put it in the .env file in the Algoveda folder.");
  return process.env.GEMINI_API_KEY;
}

/** Asks for JSON matching `schema`. Returns it with the name of the model that answered. */
export async function ask<T>(role: Role, instruction: string, data: unknown, schema: object): Promise<{ answer: T; model: string }> {
  if (offline()) throw new Error("gemini: offline mode is on (ALGOVEDA_OFFLINE)");
  const apiKey = key();
  const failures: string[] = [];
  for (const model of MODELS[role]) {
    if ((resting.get(model) ?? 0) > Date.now()) { failures.push(`${model} is resting`); continue; }
    try {
      count(model);
      const res = await request(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: instruction }] },
          contents: [{ role: "user", parts: [{ text: JSON.stringify(data) }] }],
          generationConfig: { temperature: 0.2, responseMimeType: "application/json", responseSchema: schema },
        }),
      }, role === "decide" ? 40_000 : 30_000);
      const body = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
      const out = body.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("");
      if (!out) throw new Error("empty answer");
      return { answer: JSON.parse(out) as T, model };
    } catch (e) {
      const why = (e as Error).name === "TimeoutError" ? "no answer in time" : (e as Error).message;
      // a model over its limit or not answering is skipped for a while, so the next request is not held up
      if (/too many requests/.test(why)) resting.set(model, Date.now() + 65_000);
      else if (/no answer in time|HTTP 5\d\d/.test(why)) resting.set(model, Date.now() + 10 * 60_000);
      failures.push(`${model}: ${why}`);
    }
  }
  throw new Error(`gemini: no model answered. ${failures.join("; ")}`);
}
