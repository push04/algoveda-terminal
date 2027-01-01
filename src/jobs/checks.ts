// What the evening job needs to tell a finished day from a stale one.
import fs from "node:fs";
import path from "node:path";

/** The last day whose closing prices should be out, in India: today from 16:00 on a trading day, else the one before. */
export function lastSession(now: number, holidays: string[]): string {
  const india = now + 19_800_000;
  let day = Math.floor(india / 86_400_000) - (india % 86_400_000 < 16 * 3_600_000 ? 1 : 0);
  for (;; day--) {
    const d = new Date(day * 86_400_000), t = d.toISOString().slice(0, 10);
    if (d.getUTCDay() % 6 && !holidays.includes(t)) return t;
  }
}

/** How many price files in a folder reach `day`, and how many there are. */
export function upTo(dir: string, day: string): { ok: number; all: number } {
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".csv"));
  const ends = files.filter((f) => {
    const text = fs.readFileSync(path.join(dir, f), "utf8").trimEnd();
    return text.slice(text.lastIndexOf("\n") + 1, text.lastIndexOf("\n") + 11) >= day;
  });
  return { ok: ends.length, all: files.length };
}

/** How many steps a job script announces, counted in the script itself so that the total cannot go out of date. */
export const countSteps = (source: string) => (source.match(/^progress\("/gm) ?? []).length;
