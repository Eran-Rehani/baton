// One question to a model and its answer, on the same drivers as the sessions. It is work of Baton's own and leaves nothing behind: the model
// gets an empty folder, no tools and nothing of the owner's accounts, it is not among the sessions, and its program ends with the answer.
// Whatever would need the owner (a permission, paid usage) ends the question instead of being answered here.
import { AcpDriver } from "./acp.ts";
import { ClaudeDriver, claudeReachable } from "./claude-driver.ts";
import { ClaudeTranscript } from "./claude-index.ts";
import { CodexDriver } from "./codex.ts";
import { prefs } from "./config.ts";
import type { Driver, DriverOpts, Sink } from "./driver.ts";
import { limitSink } from "./hub.ts";
import { LocalDriver } from "./local/driver.ts";
import { aboutLogin, heard } from "./signin.ts";
import { Transcript } from "./transcript.ts";
import type { Account, Item } from "./types.ts";
import { QUIET, ensureDir, log } from "./util.ts";

export interface Question {
  account: Account;
  model?: string;
  effort?: string;
  /** What the model has to do. */ system: string;
  /** What it has to do it with. */ text: string;
}
/** "limit" and "login" say something about the account: another one may have an answer. */
export class NoAnswer extends Error {
  constructor(
    message: string,
    readonly why: "limit" | "login" | "time" | "network" | "closing" | "other" = "other",
    /** When the limit ends. */ readonly until?: number | null,
  ) {
    super(message);
  }
}
const TIME = Number(process.env.BATON_ONESHOT_TIME) || 120_000;
const open = new Set<{ stop(e: Error): void; over?: Promise<unknown> }>();
let closing = false;
/** Before the core ends. No program of a question outlives it. */
export async function endQuestions() {
  closing = true;
  for (const q of open) q.stop(new NoAnswer("Baton is closing", "closing"));
  for (let i = 0; i < 100 && [...open].some((q) => !q.over); i++) await Bun.sleep(20);
  await Promise.allSettled([...open].map((q) => q.over));
}
const DRIVERS = { claude: ClaudeDriver, codex: CodexDriver, acp: AcpDriver, local: LocalDriver },
  driver = (o: DriverOpts): Driver => new DRIVERS[o.account.provider](o);
/** Making a plan or a list is part of answering for some agents. Everything else reaches out of the question. */
const reaches = (i: Item) => i.k === "tool" && !["todo", "plan", "other"].includes(i.kind);

/**
 * Runs a multi-turn ephemeral question on one isolated driver process (preserving prompt cache across turns) and closes it when done.
 * `step(answer, turn)` returns `{ done: T }` to finish, or `{ reply: string }` to send the next turn (e.g. read-only verification results
 * or a schema retry). Never persists a session or allows tools.
 */
export async function onceSteps<T>(
  q: Question,
  stepFn: (answer: string, turn: number) => Promise<{ done: T } | { reply: string }> | { done: T } | { reply: string },
  maxTurns = 3,
): Promise<T> {
  if (closing) throw new NoAnswer("Baton is closing", "closing");
  const a = q.account;
  if (a.provider === "claude") {
    let stopProbe: ((e: Error) => void) | undefined;
    const probing = { stop: (e: Error) => stopProbe?.(e) };
    open.add(probing);
    try {
      const ok = await new Promise<boolean>((ok, no) => {
        stopProbe = no;
        claudeReachable().then(ok, () => ok(false));
      });
      if (closing) throw new NoAnswer("Baton is closing", "closing");
      if (!ok) throw new NoAnswer("Couldn’t reach Claude", "network");
    } finally {
      open.delete(probing);
    }
  }
  const tr = a.provider === "claude" ? new ClaudeTranscript("") : new Transcript();
  let done = () => {},
    fail: (e: Error) => void = () => {},
    timer: Timer | undefined,
    checking = false,
    swapped = "";
  /** The end of the next step. Whatever goes wrong meanwhile ends it. */
  const step = () => {
    clearTimeout(timer);
    timer = setTimeout(() => fail(new NoAnswer("It took too long", "time")), TIME);
    const p = new Promise<void>((ok, no) => {
      done = ok;
      fail = no;
    });
    p.catch(() => {}); // it may fail while nobody waits for it
    return p;
  };
  const sink: Sink = {
    items: (l) => void (l.some(reaches) && fail(new NoAnswer("It wanted to use tools instead of answering"))),
    pending: (l) => void (l.length && fail(new NoAnswer("It asked for a permission instead of answering"))),
    limits(l) {
      limitSink(a.id, l);
      if (l.overage && prefs.overageBreaker) fail(new NoAnswer("Stopped before paid usage", "limit", l.resetsAt));
    },
    turnEnd(r) {
      if (!r.limit && !r.cancelled) heard(a.id, r.error);
      if (r.limit) fail(new NoAnswer("Its usage limit is reached", "limit", r.resetsAt));
      else if (r.error || r.cancelled) fail(refusal(r.error || "It was stopped"));
      else done();
    },
    exit(why) {
      if (why) heard(a.id, why);
      fail(refusal(why || "Its program has ended"));
    },
    drop() {},
    status(_s, text) {
      if (a.provider !== "claude" || checking || !text || !/^(Couldn’t reach Claude|No reply from Claude)\b/.test(text)) return;
      checking = true;
      claudeReachable(true)
        .then((ok) => {
          checking = false;
          if (!ok) fail(new NoAnswer("Couldn’t reach Claude", "network"));
        })
        .catch(() => (checking = false));
    },
    // The owner chooses by the name of a model, and reads it under the answer. Another one in its place has to leave a trace.
    info(i) {
      const want = /^(haiku|sonnet|opus|fable)$/.exec(q.model || "")?.[1];
      if (!want || !i.model || i.model.includes(want) || i.model === swapped) return;
      swapped = i.model;
      log("question", a.id, `asked ${want}, answered by ${i.model}`);
    },
    caps() {},
  };
  const d = driver({
      account: a,
      cwd: ensureDir(QUIET),
      model: q.model,
      effort: q.effort,
      access: "plan",
      once: q.system,
      transcript: tr,
      sink,
    }),
    me: { stop(e: Error): void; over?: Promise<unknown> } = { stop: (e) => fail(e) },
    say = async (text: string) => {
      const from = tr.items.length,
        end = step();
      await d.send(text, undefined, crypto.randomUUID());
      await end;
      return tr.items
        .slice(from)
        .flatMap((i) => (i.k === "text" ? [i.text] : []))
        .join("\n")
        .trim();
    };
  open.add(me);
  let ok = false;
  try {
    const begun = step();
    await Promise.race([d.start(), begun]);
    let next = q.text;
    for (let turn = 0; turn < maxTurns; turn++) {
      const ans = await say(next);
      const res = await stepFn(ans, turn);
      if ("done" in res) {
        ok = true;
        return res.done;
      }
      next = res.reply;
    }
    throw new NoAnswer("Its answer was not in the form that was asked for");
  } catch (e) {
    if (e instanceof NoAnswer) throw e;
    heard(a.id, (e as Error).message); // it may have lost its login; anything else is not taken for that
    throw refusal((e as Error).message);
  } finally {
    clearTimeout(timer);
    if (!ok) d.interrupt().catch(() => {});
    // Not waited for: the answer is there. The core waits for it when it ends.
    me.over = d
      .close()
      .catch((e) => log("question", e))
      .finally(() => open.delete(me));
  }
}

/**
 * `read` makes something of the answer, or throws an error that says what is wrong with it. Then the model gets that error and a second try,
 * and `last` is true.
 */
export async function once<T>(q: Question, read: (answer: string, last: boolean) => T): Promise<T> {
  return onceSteps<T>(
    q,
    (ans, turn) => {
      try {
        return { done: read(ans, turn > 0) };
      } catch (e) {
        if (e instanceof NoAnswer) throw e;
        if (turn > 0) throw new NoAnswer("Its answer was not in the form that was asked for");
        const why = (e as Error).message;
        log("answer refused", q.account.id, why.split("(")[0]); // what was wrong with it, and nothing of what was in it
        return {
          reply: `Your answer cannot be used: ${why}\nAnswer once more, with the whole corrected JSON object and nothing else.`,
        };
      }
    },
    2,
  );
}
const NET_ERR = /econnrefused|etimedout|enotfound|enetunreach|ehostunreach|connection error|unable to connect|couldn[’']t reach/i;
const refusal = (why: string) =>
  new NoAnswer(why.split("\n")[0].slice(0, 200), aboutLogin(why) ? "login" : NET_ERR.test(why) ? "network" : "other");
