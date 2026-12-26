// What it costs to go on with a conversation. The provider keeps it ready for a while after each step (the prompt cache). After that the next
// step reads all of it again at the full price, and a long one uses up a good part of a 5-hour window before any work is done.
import { LONG } from "./calls.ts";
import { costOf } from "./claude-index.ts";
import { db } from "./db.ts";
import { now } from "./util.ts";

/** From here on a conversation is long: a new session that starts from a hand-over is cheaper. Claude Code's own windows use this number. */
export const LARGE = LONG;
const HOUR = 3600_000,
  REAL = Number(process.env.BATON_TTL) || HOUR; // shorter in tests
/** How long it stays ready after its last step: an hour, five minutes for the helpers of Claude Code. */
export const life = (ttl?: number | null) => ((ttl || HOUR) / HOUR) * REAL;

export const SLOT = 300_000;
const worth = new Map<string, { at: number; v?: number }>();
/**
 * What one percent of the 5-hour window was worth lately, at list prices: the readings of each window against what was used in it on this Mac.
 * An estimate: nobody publishes how the quota weighs tokens, and use on other machines counts in the readings as well.
 */
export function percentWorth(acc: string): number | undefined {
  const had = worth.get(acc);
  if (had && now() - had.at < 600_000) return had.v;
  const rows = db
      .query(
        "SELECT at,used,resetsAt FROM quota_samples WHERE account=? AND at>? AND window='claude.session' AND resetsAt IS NOT NULL ORDER BY at",
      )
      .all(acc, now() - 21 * 86400_000) as { at: number; used: number; resetsAt: number }[],
    spans: { a: (typeof rows)[0]; b: (typeof rows)[0] }[] = [];
  for (const r of rows) {
    const s = spans.at(-1);
    // Readings of one window name its end with some minutes of difference.
    if (s && Math.abs(s.b.resetsAt - r.resetsAt) < 900_000 && r.used >= s.b.used - 1) s.b = r;
    else spans.push({ a: r, b: r });
  }
  const spent = db.query("SELECT sum(cost) c FROM spend WHERE account=? AND slot>=? AND slot<=?"),
    l = spans
      .slice(-40)
      .map(({ a, b }) => ({
        d: b.used - a.used,
        t: b.at - a.at,
        c: ((spent.get(acc, Math.floor(a.at / SLOT), Math.floor(b.at / SLOT)) as any)?.c as number) || 0,
      }))
      // Next to nothing spent here for so much of a window: it was used elsewhere, for example in the browser.
      .filter((x) => x.d >= 5 && x.c / x.d > 0.05 && x.t >= 1200_000),
    mid = l.map((x) => x.c / x.d).sort((a, b) => a - b)[l.length >> 1],
    // A window in which much was used elsewhere says little about this Mac.
    good = l.filter((x) => x.c / x.d > mid / 3 && x.c / x.d < mid * 3).slice(-12),
    d = good.reduce((n, x) => n + x.d, 0),
    v = d >= 10 ? good.reduce((n, x) => n + x.c, 0) / d : undefined;
  worth.set(acc, { at: now(), v });
  return v;
}
/** Estimated share of a 5-hour window, in percent, for reading this much again. Unknown without prices or readings. */
export function share(acc: string, model: string, tokens: number, ttl?: number | null): number | undefined {
  const w = tokens > 0 ? percentWorth(acc) : undefined,
    long = (ttl || HOUR) >= HOUR,
    c =
      w &&
      costOf(
        {
          cache_creation_input_tokens: tokens,
          cache_creation: long ? { ephemeral_1h_input_tokens: tokens } : { ephemeral_5m_input_tokens: tokens },
        },
        model,
      );
  // More than a whole window is no estimate but a sign that this Mac knows too little.
  return w && c && c / w <= 100 ? c / w : undefined;
}
/** For the texts of Baton: "888,000". */
export const thousands = (n: number) => (Math.round(n / 1000) * 1000).toLocaleString("en-US");
export const about = (pct?: number) =>
  pct === undefined ? "" : `, ${pct < 1 ? "1% or less" : `about ${Math.round(pct)}%`} of a 5-hour window (estimate)`;
