// What of a conversation the model gets to see. Its window is small, and more than fits is never sent: servers would cut it themselves,
// without a word and at the wrong place. First old output of tools is shortened, then the oldest turns are left out.
import type { Msg, ToolSpec } from "./wire.ts";

/** Nobody but the server can count tokens, so this guesses, rather too many: Hebrew or Chinese need far more of them than English. */
export function guess(s: string): number {
  let wide = 0;
  for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) > 0x24f) wide++;
  return Math.ceil((s.length - wide) / 3.4 + wide / 1.4);
}
export const sizeOf = (m: Msg): number =>
  8 +
  guess(m.text) +
  (m.role === "assistant" ? guess(m.think || "") + (m.calls || []).reduce((n, c) => n + 16 + guess(JSON.stringify(c.args)), 0) : 0) +
  (m.role === "user" ? (m.images?.length || 0) * 1200 : 0);
export const sizeOfTools = (l: ToolSpec[]) => l.reduce((n, t) => n + 20 + guess(JSON.stringify(t)), 0);
/** A request of the owner. Everything up to the next one belongs to it. */
const begins = (m: Msg) => m.role === "user" && !m.own;
/** The part of a window that is kept for the answer. */
export const reserve = (ctx: number) => Math.round(Math.min(12_000, Math.max(ctx * 0.3, 700)));

/** The beginning and the end of a text. */
export function squeeze(s: string, max: number): string {
  if (s.length <= max) return s;
  const a = Math.floor(max * 0.65),
    b = Math.max(0, max - a - 40);
  return `${s.slice(0, a)}\n[… shortened …]\n${b ? s.slice(-b) : ""}`;
}
const SHORT = 400;
export interface Fitted {
  msgs: Msg[];
  /** Tokens, as far as they can be guessed. */ size: number;
  /** What had to go now, compared with the last time. */ news: { squeezed: boolean; dropped: number };
}
/**
 * Remembers what was left out, so that the beginning of what is sent stays the same from request to request: servers keep it in memory and
 * would have to read everything again. For the same reason it makes room for a while when it has to make room.
 */
export class Window {
  /** Messages before this one are left out. */ private from = 0;
  private short = new Set<Msg>();
  private told = false;
  /** How many tokens the server really counted for one that was guessed. */ private factor = 1;
  /** The last guess. */ private raw = 0;

  /** What the server counted for the last request. */
  count(real: number | undefined) {
    if (!real || this.raw < 200) return;
    const f = real / this.raw;
    if (f > 0.4 && f < 3) this.factor = Math.max(0.6, f); // some servers only count what was new to them
  }
  /** The server says that it was too much, whatever was guessed. */
  tighten() {
    this.factor = Math.min(4, this.factor * 1.5);
  }
  reset() {
    this.from = 0;
    this.short.clear();
    this.told = false;
  }
  get left() {
    return this.from;
  }
  private seen = (m: Msg): Msg => (this.short.has(m) ? ({ ...m, text: squeeze(m.text, SHORT) } as Msg) : m);
  /**
   * `head`: tokens of the instructions and the tools. `room`: tokens that everything together may have. A conversation can have many
   * megabytes, and all of Baton waits for this: the size of a message is found out once, and from then on only added and taken away.
   */
  fit(all: Msg[], head: number, room: number): Fitted {
    const known = new Map<Msg, number>(),
      one = (m: Msg) => known.get(m) ?? known.set(m, sizeOf(this.seen(m))).get(m)!,
      whole = (n: number) => Math.ceil((head + n) * this.factor),
      before = this.from,
      lastTurn = all.findLastIndex(begins);
    let squeezed = false,
      sum = 0;
    for (let i = this.from; i < all.length; i++) sum += one(all[i]);
    let size = whole(sum),
      l: Msg[] | null = null;
    if (size > room) {
      const goal = room * 0.7,
        results = all.map((m, i) => ({ m, i })).filter((x) => x.i >= this.from && x.m.role === "tool" && x.m.text.length > SHORT * 1.5),
        press = (list: typeof results, enough: number) => {
          for (const { m, i } of list) {
            if (whole(sum) <= enough) return;
            if (this.short.has(m)) continue;
            const was = one(m);
            this.short.add(m);
            known.delete(m);
            squeezed = true;
            if (i >= this.from) sum += one(m) - was;
          }
        };
      // What the model has just looked at stays whole as long as anything else can go.
      press(results.slice(0, -2), goal);
      while (whole(sum) > goal && this.from < lastTurn)
        do sum -= one(all[this.from++]);
        while (this.from < lastTurn && !begins(all[this.from]));
      press(results.slice(-2), room);
      size = whole(sum);
      if (size > room) ({ l, size } = this.steps(all.slice(this.from), one, whole, room));
    }
    const news = { squeezed: squeezed && !this.told, dropped: this.from - before };
    if (squeezed) this.told = true;
    this.raw = size / this.factor;
    return { msgs: l ?? all.slice(this.from).map(this.seen), size, news };
  }
  /** One turn alone is too long: its request stays, the oldest steps go, and at last the request itself is shortened. */
  private steps(l: Msg[], one: (m: Msg) => number, whole: (n: number) => number, room: number): { l: Msg[]; size: number } {
    let at = 1, // the first step that stays
      sum = l.reduce((n, m) => n + one(m), 0);
    while (at < l.length && whole(sum) > room) {
      let next = at + 1;
      while (next < l.length && l[next].role === "tool") next++;
      if (next >= l.length) break;
      while (at < next) sum -= one(l[at++]);
    }
    const measure = (x: Msg[]) => whole(x.reduce((n, m) => n + sizeOf(m), 0));
    let out = [l[0], ...l.slice(at)].map(this.seen).map((m) => (m.role === "tool" ? { ...m, text: squeeze(m.text, SHORT) } : m)),
      size = measure(out);
    for (let max = out.reduce((n, m) => Math.max(n, m.text.length), 0); size > room && max > 200; max = Math.floor(max * 0.7)) {
      out = out.map((m) => ({ ...m, text: squeeze(m.text, max) }));
      size = measure(out);
    }
    if (size > room)
      throw new Error("The window of this model is too small for this. Choose a larger one in Settings › Agents › Local models.");
    return { l: out, size };
  }
}
