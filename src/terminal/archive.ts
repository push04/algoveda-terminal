// Every headline for good, with the minute it was first seen here. state/news.json keeps 30 days; a study of news needs years.
// One file a month in data_history/headlines, a line a story, only ever added to. What a model said about a story is kept
// beside it, in tags-YYYY-MM.jsonl, with the time it was said, so a later test cannot use a tag made after the event.
import fs from "node:fs";
import path from "node:path";
import type { Story } from "./news.js";

export const HEADLINES = "data_history/headlines";
const month = (at: Date) => at.toISOString().slice(0, 7);
const had = new Map<string, { size: number; links: Set<string> }>();

/** The links a file holds already; read again only when it has grown. */
function links(file: string): Set<string> {
  const size = fs.existsSync(file) ? fs.statSync(file).size : 0;
  const old = had.get(file);
  if (old?.size === size) return old.links;
  const found = new Set(size ? fs.readFileSync(file, "utf8").split("\n").flatMap((l) => { try { return l ? [(JSON.parse(l) as { link: string }).link] : []; } catch { return []; } }) : []);
  had.set(file, { size, links: found });
  return found;
}

/** Adds the rows whose link is not in this month's file or last month's. Returns how many were new. */
export function keep<T extends { link: string }>(rows: T[], prefix = "", now = new Date(), dir = HEADLINES): number {
  fs.mkdirSync(path.resolve(dir), { recursive: true });
  const before = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const file = path.resolve(dir, `${prefix}${month(now)}.jsonl`);
  const here = links(file), last = links(path.resolve(dir, `${prefix}${month(before)}.jsonl`));
  const seen = now.toISOString();
  const fresh = rows.filter((r, i) => !here.has(r.link) && !last.has(r.link) && rows.findIndex((x) => x.link === r.link) === i);
  if (fresh.length) fs.appendFileSync(file, fresh.map((r) => `${JSON.stringify({ ...r, seen })}\n`).join(""));
  return fresh.length;
}

/** Headlines as they came, without a round-up's long text. */
export const keepHeadlines = (list: Story[], now = new Date(), dir = HEADLINES) =>
  keep(list.map(({ about, ...s }) => ({ ...s, ...(about ? { about: about.slice(0, 500) } : {}) })), "", now, dir);
