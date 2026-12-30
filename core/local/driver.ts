// Drives a model on one of the owner's machines. Such a model only writes text; the agent around it is this file: it sends the
// conversation, runs the tools that the model calls, asks the owner where that is needed, and goes on until there is nothing left to do.
import { readFileSync } from "node:fs";
import { McpClient } from "../connections/client.ts";
import type { Tool } from "../connections/mcp.ts";
import type { Answer, Driver, DriverOpts, Sink } from "../driver.ts";
import { describeTool, type ToolView } from "../tools.ts";
import type { Access, Choice, DiffFile, Img, Pending } from "../types.ts";
import { VERB } from "../claude-driver.ts";
import { DATA, clip, log, now, oneLine, rid, sleep, within } from "../util.ts";
import { Window, reserve, sizeOfTools, guess, squeeze } from "./context.ts";
import { Here, type Exec } from "./exec.ts";
import { Lost } from "./net.ts";
import { system } from "./prompt.ts";
import { holdsSignals } from "./sandbox.ts";
import { ahead, caps, choose, epoch, inMemory, leave, onCard, reach, ready, windowOf, type Chosen, type Lease } from "./servers.ts";
import { Taken } from "../pictures/card.ts";
import { fork, index, load, messages, put, show, type Rec } from "./store.ts";
import { Wrong, clean, fenced, own, prepare, specs, toolOf, viewOf, type Place, type Step } from "./tools.ts";
import { chat, type Call, type Msg, type ToolSpec } from "./wire.ts";

/** After so many steps without an answer the owner is asked whether this leads anywhere. */
const STEPS = 150,
  /** The same call, with the same result, so many times in a row: first the model is told, then it is stopped. */ AGAIN = 3,
  STUCK = 6;
interface Ask {
  pending: Pending;
  /** Null: the turn was stopped. */ done(a: Answer | null): void;
}
type Say = Extract<Rec, { t: "say" }>;

export class LocalDriver implements Driver {
  private id = "";
  private dead = false;
  private model = "";
  private effort?: string;
  private access: Access;
  private msgs: Msg[] = [];
  private pane = new Window();
  private exec: Exec = new Here();
  private place!: Place;
  /** Messages that the model has not seen yet. */ private waiting: { id: string; text: string; images?: Img[] }[] = [];
  private stop: AbortController | null = null;
  private turn: Promise<void> | null = null;
  private asks = new Map<string, Ask>();
  /** Commands that the owner has allowed for as long as this agent runs. True: also without the sandbox that there is at Auto. */
  private always = new Map<string, boolean>();
  private door: McpClient | null = null;
  private doorTools: Tool[] = [];
  /** Found out while talking: what this model does not take. */ private no = { tools: false, think: false, see: false };

  constructor(private o: DriverOpts) {
    this.access = o.private ? "ask" : o.access || "ask";
    this.model = o.model || "";
    this.effort = o.effort;
  }
  get alive() {
    return !this.dead;
  }
  /** A single question of Baton itself (oneshot.ts): no tools, and nothing is kept. */
  private get alone() {
    return this.o.once != null;
  }
  /** Neither a single question nor a private session writes a transcript or touches the database. */
  private get ephemeral() {
    return this.alone || !!this.o.private;
  }
  private get s(): Sink {
    return this.o.sink;
  }

  async start() {
    const o = this.o,
      old = o.resume ? load(o.resume) : [];
    if (o.resume && !old.length) throw new Error("The conversation was not found");
    for (const r of old)
      if (r.t === "session" || r.t === "set" || r.t === "say") {
        if (!o.model && r.model) this.model = r.model;
        if (!o.effort && r.t !== "say" && r.effort) this.effort = r.effort;
      }
    this.model ||= caps().defaultModel || "";
    if (!this.model) throw new Error("Add a model server in Settings › Agents › Local models first");
    // Before anything is written: a session that cannot begin leaves no trace. A model that Baton starts itself is started with the first answer.
    const c = ahead(this.model) ?? (await choose(this.model)),
      head = (id: string): Rec => ({
        ...{ t: "session", v: 1, id, at: now(), cwd: o.cwd, model: this.model, effort: this.effort, access: this.access },
        ...{ title: o.title, from: o.fork ? o.resume : undefined },
      });
    if (this.ephemeral) this.id = crypto.randomUUID();
    else if (!o.resume) put((this.id = crypto.randomUUID()), head(this.id));
    else if (o.fork) fork(o.resume, (this.id = crypto.randomUUID()), head(this.id));
    else this.id = o.resume;
    this.msgs = messages(this.ephemeral ? [] : load(this.id), (i) => i.map(picture).filter((x) => x !== null));
    this.place = { exec: this.exec, cwd: await this.exec.real(o.cwd), dirs: [], confined: !!o.private, seen: new Map(), max: 0 };
    if (!o.private) for (const d of o.addDirs || []) this.place.dirs.push(await this.exec.real(d));
    if (o.pass && !o.private) {
      const p = o.pass;
      // Baton asks the owner itself before one of these does something, so a call may take as long as the owner does.
      this.door = new McpClient({
        url: async () => p.url,
        headers: async () => ({ authorization: `Bearer ${p.token}` }),
        refused: async () => false,
        times: { quiet: 120_000, tool: 86_400_000, rest: 20_000 },
      });
    }
    this.s.info({ nativeId: this.id, cwd: o.cwd, model: this.model, effort: this.effort, access: this.access, ctxMax: windowOf(c) });
  }
  private write(...l: Rec[]) {
    try {
      if (!this.ephemeral) put(this.id, ...l);
    } catch (e) {
      throw new Error(`The conversation cannot be saved (${(e as NodeJS.ErrnoException).code || "unknown reason"})`);
    } finally {
      const c = l.flatMap((r) => show(this.o.transcript, r));
      if (c.length) this.s.items(c);
    }
  }
  private note(level: "info" | "warn" | "error", text: string, body?: string) {
    this.write({ t: "note", id: `n${rid(10)}`, at: now(), level, text, body });
  }

  // ---------------------------------------------------------------- what the hub asks for
  async send(text: string, images: Img[] | undefined, id: string) {
    this.waiting.push({ id, text, images });
    if (this.turn) return; // the running turn takes it up with its next request
    this.s.status("working", "Waiting for the model");
    this.turn = this.run();
  }
  async interrupt() {
    this.stop?.abort(new Error("Stopped"));
    await Promise.race([this.turn, sleep(4000)]);
  }
  async configure(c: { model?: string; effort?: string; access?: Access }) {
    const new_ = { model: c.model, effort: c.effort, access: c.access };
    if (c.model && c.model !== this.model) {
      this.model = c.model;
      this.no = { tools: false, think: false, see: false };
      await leave(this.id); // the one before is no longer needed for this session
    }
    if (c.effort) this.effort = c.effort;
    if (c.access && !this.o.private) this.access = c.access;
    this.write({ t: "set", at: now(), ...new_, ...(this.o.private ? { access: undefined } : {}) });
    return true;
  }
  async close() {
    if (this.dead) return;
    this.dead = true;
    this.stop?.abort(new Error("Closed"));
    await Promise.race([this.turn, sleep(4000)]);
    await Promise.allSettled([this.exec.close(), leave(this.id)]);
    this.s.exit(null);
  }
  async answer(id: string, a: Answer) {
    const q = this.asks.get(id);
    if (!q) throw new Error("This request is no longer open");
    this.asks.delete(id);
    this.tell();
    q.done(a);
  }
  private tell() {
    const l = [...this.asks.values()].map((a) => a.pending);
    this.s.pending(l);
    if (l.length) this.s.status("waiting", `Wants to use ${l[0].tool}`);
    else if (this.turn) this.s.status("working");
  }
  private ask(p: Omit<Pending, "id" | "at" | "type">): Promise<Answer | null> {
    return new Promise((ok) => {
      const id = `lo-${rid(12)}`,
        signal = this.stop!.signal,
        gone = () => {
          this.asks.delete(id);
          this.tell();
          ok(null);
        };
      if (signal.aborted) return ok(null);
      signal.addEventListener("abort", gone, { once: true });
      this.asks.set(id, {
        pending: { id, at: now(), type: "permission", ...p },
        done: (a) => {
          signal.removeEventListener("abort", gone);
          ok(a);
        },
      });
      this.tell();
    });
  }

  // ---------------------------------------------------------------- a turn
  private async run() {
    const r: { error?: string; cancelled?: boolean } = {};
    // Whatever happens, for example a full disk: the turn has an end that the hub hears of, or the session would hang for ever.
    try {
      await this.turns(r);
      if (!this.ephemeral) index(this.o.account.id, this.id);
    } catch (e) {
      r.error ||= clip((e as Error).message || String(e), 400);
      log("local", e as Error);
    } finally {
      this.turn = null; // the hub may send the next message at once
      if (!this.dead) this.s.turnEnd(r);
    }
  }
  private async turns(r: { error?: string; cancelled?: boolean }) {
    do {
      const stop = (this.stop = new AbortController());
      this.chosen = null;
      this.anyway = false;
      for (const m of this.msgs) if (m.role === "assistant") m.think = undefined; // of the turns before
      try {
        this.settle("Not done."); // left open by a turn that could not be written down
        await this.work(stop.signal);
      } catch (e) {
        if (stop.signal.aborted) r.cancelled = true;
        else {
          r.error = clip((e as Error).message || String(e), 400);
          if (!(e instanceof Lost)) log("local", e as Error);
          this.note("error", r.error);
        }
      } finally {
        await this.exec.tidy().catch((e) => log("local", e));
      }
      this.settle(r.cancelled ? "Stopped by the user." : "Not done.");
      if (r.cancelled || r.error) this.take(); // what was said meanwhile belongs to the conversation, also when nobody answers it now
    } while (this.waiting.length); // it came in the very last moment
  }
  /** Messages of the owner go in between two steps, where the model can take them up. */
  private take() {
    for (let m; (m = this.waiting[0]); this.waiting.shift()) {
      this.write({ t: "user", id: m.id, at: now(), text: m.text, images: m.images?.map(({ data, ...i }) => i) });
      this.msgs.push({ role: "user", text: m.text, images: m.images?.map(picture).filter((x) => x !== null) });
    }
  }
  /** No call stays without a result: the model would be confused by it, and the list of steps would show it as running for ever. */
  private settle(text: string) {
    const open = new Map<string, string>();
    for (const m of this.msgs)
      if (m.role === "assistant") for (const c of m.calls || []) open.set(c.id, c.name);
      else if (m.role === "tool") open.delete(m.id);
    for (const [id, name] of open) this.result({ id, name, args: {} }, text, "denied", now());
  }
  private result(c: Call, text: string, status: "ok" | "err" | "denied", since: number, files?: DiffFile[]) {
    this.write({ t: "result", id: c.id, name: c.name, at: now(), ms: now() - since, text, status, files });
    this.msgs.push({ role: "tool", id: c.id, name: c.name, text });
  }
  private async work(signal: AbortSignal) {
    let last = "",
      again = 0,
      silent = 0;
    this.take();
    for (let n = 0; n < STEPS; n++) {
      const a = await this.reply(signal);
      if (!a.calls?.length) {
        if (this.waiting.length) {
          this.take();
          continue;
        }
        if (a.text?.trim()) return;
        // Small models sometimes stop in the middle without a word.
        if (++silent > 1) return this.note("warn", "The model gave no answer");
        this.msgs.push({ role: "user", text: "Go on: use a tool, or answer.", own: true });
        continue;
      }
      for (const c of a.calls) {
        const said = await this.step(c, signal),
          key = `${c.name} ${JSON.stringify(c.args)} ${said}`;
        again = key === last ? again + 1 : 1;
        last = key;
        if (again >= STUCK) return this.note("warn", "Stopped: the model repeated the same step again and again");
        if (again >= AGAIN)
          this.msgs.at(-1)!.text +=
            `\n[You have made this same call ${again} times. Its result stays the same. Do something else, or answer.]`;
      }
      this.take();
    }
    this.note("warn", `Stopped after ${STEPS} steps. Write "go on" if it should continue.`);
  }

  // ---------------------------------------------------------------- asking the model
  /** The model of this turn, found and in memory. */ private chosen: { full: string; c: Chosen; epoch: number } | null = null;
  /** The owner has said in this turn that it should be tried although something else uses the graphics card. */ private anyway = false;
  /** One answer of the model. A way that broke is opened anew once; a model that can do less is asked for less. */
  private async reply(signal: AbortSignal): Promise<Say> {
    for (let broken = 0, tight = 0; ;) {
      const full = this.model,
        t = { signal, anyway: this.anyway, say: (x: string) => this.s.status("working", x), done: () => {} };
      let w: Lease | undefined,
        off = () => {};
      try {
        off = await onCard(full, t); // a picture model of the same machine waits for so long, and this one for it
        const known = this.chosen?.full === full && this.chosen.epoch === epoch(full) ? this.chosen.c : null;
        let c = known ?? (await soon(choose(full, t), signal)); // starts what can be started, or says what is wrong
        w = await soon(reach(c.server, signal), signal, (late) => late.done());
        if (!known) {
          // Loading can take minutes, so the owner is told when it is that.
          this.s.status("working", (await inMemory(c, w)) === false ? `Loading ${c.model.name}` : "Waiting for the model");
          c = await ready(c, this.id, w);
          this.chosen = { full, c, epoch: epoch(full) };
        } else this.s.status("working", "Thinking");
        const a = await this.talk(c, w, signal);
        w.done();
        return a;
      } catch (e) {
        w?.done(e instanceof Lost && e.gone);
        off();
        if (e instanceof Taken && !signal.aborted) {
          await this.askCard(e, signal);
          continue;
        }
        const why = e instanceof Lost && !signal.aborted ? e.message : "",
          name = this.model.replace(/^.*\//, "");
        if (why && (e as Lost).gone && w && !broken++) {
          this.chosen = null;
          this.s.status("working", "Reconnecting");
        } else if (/context|too (long|large|many)|exceed/i.test(why) && /token|context|prompt|input/i.test(why) && tight++ < 3)
          this.pane.tighten();
        else if (/tool/i.test(why) && /support/i.test(why) && !this.no.tools) {
          this.no.tools = true;
          this.note("info", `${name} cannot use tools. It can only talk.`);
        } else if (/think|reasoning/i.test(why) && !this.no.think) this.no.think = true;
        else if (/image|vision|multimodal/i.test(why) && !this.no.see) this.no.see = true;
        else {
          this.unsay(true);
          throw e;
        }
        this.unsay();
      } finally {
        off();
      }
    }
  }
  /** A game or a research job has the graphics card. Baton ends nothing that it has not started. */
  private async askCard(e: Taken, signal: AbortSignal) {
    const a = await this.ask({
      tool: "Graphics card",
      title: "The graphics card of the PC is in use",
      detail: `${e.message}. A text model needs about 10 GB. Baton did not start this, so it does not end it.`,
      choices: [
        { id: "allow", label: "Try anyway", kind: "allow" },
        { id: "deny", label: "Not now", kind: "deny" },
      ],
    });
    signal.throwIfAborted();
    if (!a || a.choice === "deny") throw new Error("The graphics card of the PC is in use. Write again when it is free");
    this.anyway = true;
  }
  /** What the model may do right now. */
  private get can() {
    return this.o.readOnly ? "try" : this.access === "plan" ? "look" : "work";
  }
  /** What of an answer has been seen so far. */ private half = { id: "", text: "", wrote: 0 };
  /** An answer that broke off. `keep`: nothing better follows, so what there is stays, as part of the conversation. */
  private unsay(keep = false) {
    const { id, text, wrote } = this.half;
    this.half = { id: "", text: "", wrote: 0 };
    if (!id) return;
    const t = this.o.transcript,
      seen = (k: string) => (t.get(`${id}:${k}`) as any)?.partial;
    if (seen("think")) this.s.drop(`${id}:think`);
    if (!text.trim()) return seen("text") ? this.s.drop(`${id}:text`) : undefined;
    if (!keep) return this.s.drop(`${id}:text`);
    this.write({ t: "say", id, at: now(), wrote, model: this.model, text });
    this.msgs.push({ role: "assistant", text });
  }
  private async talk(c: Chosen, w: Lease, signal: AbortSignal): Promise<Say> {
    const ctx = windowOf(c),
      max = reserve(ctx),
      chars = (part: number) => Math.round(ctx * part * 3.2),
      K = `${Math.round(ctx / 1024)}K`,
      talks = this.alone || c.model.tools === false || this.no.tools,
      can = talks ? "talk" : this.can,
      door = talks ? [] : await this.doors(),
      tools: ToolSpec[] = talks
        ? []
        : [
            ...specs({
              edit: can === "work",
              run: this.o.private || can === "look" ? "no" : can === "try" || this.access === "auto" ? "fenced" : "asked",
            }),
            ...door.map((t) => ({
              name: t.name,
              description: clip(t.description || t.title || "", ctx < 12_000 ? 300 : 2000),
              parameters: t.inputSchema,
            })),
          ];
    this.place.max = Math.min(30_000, Math.max(1500, chars(0.18)));
    const words =
        this.o.once ??
        system({
          cwd: this.place.cwd,
          system: this.exec.system,
          can,
          short: this.pane.left > 0,
          private: !!this.o.private,
          room: Math.min(14_000, chars(0.12)),
        }),
      f = this.pane.fit(this.msgs, guess(words) + sizeOfTools(tools) + 20, ctx - max),
      blind = this.no.see || c.model.vision === false || (c.server.kind !== "openai" && !c.model.vision);
    if (f.news.squeezed) this.note("info", `The model's window (${K}) is full: it sees older results of its tools only in part`);
    if (f.news.dropped)
      this.note("warn", `The beginning of this conversation no longer fits into the model's window (${K}), so the model does not see it`);
    const msgs = f.msgs.map((m) =>
      m.role === "user" && m.images?.length && blind
        ? { ...m, images: undefined, text: `${m.text}\n[A picture is attached, but you cannot see pictures.]` }
        : m,
    );

    const id = `s${rid(12)}`,
      begun = now(),
      t = this.o.transcript,
      calls: Omit<Call, "id">[] = [];
    let text = "",
      think = "",
      wrote = 0,
      timer: Timer | null = null,
      end: { long?: boolean; in?: number; out?: number; cached?: number } = {};
    this.half = { id, text, wrote };
    const flush = () => {
        timer = null;
        const x = split(think, text);
        this.half = { id, text: x.text, wrote };
        const c = t.upsert([
          ...(x.think.trim() ? [{ k: "think" as const, id: `${id}:think`, ts: begun, text: x.think, partial: true }] : []),
          ...(x.text.trim() ? [{ k: "text" as const, id: `${id}:text`, ts: wrote, text: x.text, partial: true }] : []),
        ]);
        if (c.length) this.s.items(c);
      },
      later = () => (timer ??= setTimeout(flush, 45));
    try {
      for await (const p of chat(c.server.kind, w, {
        model: c.model.as ?? c.model.id,
        msgs: [{ role: "system", text: words }, ...msgs],
        tools,
        ctx,
        max,
        effort: this.effort,
        think: this.no.think ? undefined : c.model.think,
      })) {
        if (p.k === "think") {
          think += p.s;
          this.s.status("working", "Thinking");
          later();
        } else if (p.k === "text") {
          wrote ||= now();
          text += p.s;
          this.s.status("working", "Writing");
          later();
        } else if (p.k === "calling") this.s.status("working", `Preparing ${p.name}`);
        else if (p.k === "call") calls.push(p.call);
        else end = p;
      }
      signal.throwIfAborted();
    } finally {
      if (timer) {
        clearTimeout(timer);
        flush();
      }
    }
    const x = split(think, text);
    // Some servers do not know how their model writes a call, and pass it on as text.
    if (!calls.length && !talks) {
      const y = written(x.text, (n) => !!toolOf(n) || door.some((d) => d.name === n));
      calls.push(...y.calls);
      x.text = y.text;
    }
    this.pane.count(end.in);
    this.s.info({ ctxUsed: (end.in ?? f.size) + (end.out ?? guess(text + think)), ctxMax: ctx });
    const say: Say = {
      t: "say",
      id,
      at: now(),
      model: this.model,
      text: x.text.trim() ? x.text : undefined,
      think: x.think.trim() ? x.think : undefined,
      begun: x.think.trim() ? begun : undefined,
      wrote: x.text.trim() ? wrote : undefined,
      ms: x.think.trim() ? (wrote || now()) - begun : undefined,
      calls: calls.length ? calls.map((q) => this.named(q, door)) : undefined,
      in: end.in,
      out: end.out,
      cached: end.cached,
      ctx,
    };
    this.half = { id: "", text: "", wrote: 0 };
    if (!say.text && t.get(`${id}:text`)) this.s.drop(`${id}:text`); // it was the text of a call
    this.write(say);
    if (say.text || say.calls)
      this.msgs.push({
        role: "assistant",
        text: say.text || "",
        think: say.think,
        calls: say.calls?.map(({ id, name, args }) => ({ id, name, args })),
      });
    if (end.long && !calls.length) this.note("warn", "The answer was cut off: it was longer than the model's window allows");
    return say;
  }
  /** A call as it is kept: with a name of its own, because servers give the same one twice, and with words for the list of steps. */
  private named(c: Omit<Call, "id">, door: Tool[]): NonNullable<Say["calls"]>[number] {
    const id = `t${rid(12)}`,
      t = door.some((d) => d.name === c.name) ? null : toolOf(c.name);
    let view: ToolView;
    if (!t) view = describeTool(door.some((d) => d.name === c.name) ? `mcp__baton__${c.name}` : c.name, c.args);
    else
      try {
        view = viewOf(t, clean(t, c.args), this.place.cwd);
      } catch {
        view = { kind: "other", title: oneLine(typeof c.args === "string" ? c.args : JSON.stringify(c.args), 140) };
      }
    return { id, name: c.name, args: c.args, view };
  }
  /** Baton's own tools for this session: the owner's connected accounts, and whatever else is offered there. */
  private async doors(): Promise<Tool[]> {
    if (!this.door) return [];
    try {
      this.doorTools = await this.door.tools();
    } catch (e) {
      log("local door", (e as Error).message);
    }
    return this.doorTools;
  }

  // ---------------------------------------------------------------- the tools
  /** Runs one call and gives back what the model was told. */
  private async step(c: Call, signal: AbortSignal): Promise<string> {
    const since = now(),
      end = (text: string, status: "ok" | "err" | "denied", files?: DiffFile[]) => {
        signal.throwIfAborted(); // stopped: settle() says so
        this.result(c, text, status, since, files);
        return text;
      };
    signal.throwIfAborted();
    try {
      const t = this.doorTools.find((x) => x.name === c.name);
      if (t && !this.no.tools) return await this.use(t, c, signal, end);
      const name = toolOf(c.name);
      if (!name) throw new Wrong(`There is no tool "${c.name}".`);
      if (this.o.private && name === "run_command") throw new Wrong("Shell commands are disabled in a private session.");
      if (this.can !== "work" && (name === "write_file" || name === "edit_file" || (name === "run_command" && this.can === "look")))
        throw new Wrong("You may only look here. Say what you would change instead.");
      const s = await prepare(this.place, name, clean(name, c.args));
      this.s.status("working", clip(`${VERB[s.view.kind] || "Using"} ${s.view.title}`, 90));
      return s.kind === "run" ? await this.command(s, signal, end) : await this.file(s, signal, end);
    } catch (e) {
      if (signal.aborted) throw e;
      if (!(e instanceof Wrong)) log("local tool", (e as Error).message);
      return end(clip((e as Error).message || "That did not work", 3000), "err");
    }
  }
  private async file(s: Step, signal: AbortSignal, end: (t: string, st: "ok" | "err" | "denied", f?: DiffFile[]) => string) {
    const free = s.kind === "look" || this.access === "full" || ((this.access === "edits" || this.access === "auto") && !s.outside);
    if (!free) {
      const a = await this.ask({
        tool: s.view.kind === "write" ? "Write" : "Edit",
        title: s.view.title,
        files: s.whole,
        reason: s.outside,
        choices: [
          { id: "allow", label: "Allow", kind: "allow" },
          ...(this.access === "ask" && !s.outside ? [{ id: "edits", label: "Accept all edits", kind: "always" } as Choice] : []),
          { id: "deny", label: "Deny", kind: "deny" },
        ],
      });
      if (!a || a.choice === "deny") return end(declined(a), "denied", s.files);
      if (a.choice === "edits") this.s.info({ access: (this.access = "edits") });
    }
    const r = await s.go({ signal, box: null });
    return end(r.text, r.ok ? "ok" : "err", s.files);
  }
  private async command(s: Step, signal: AbortSignal, end: (t: string, st: "ok" | "err" | "denied") => string) {
    const auto = this.access === "auto",
      open = own([this.place.cwd, ...this.place.dirs]),
      cmd = s.command!,
      ask = (reason: string | undefined, label: string) =>
        this.ask({
          tool: "Shell",
          title: oneLine(cmd, 140),
          detail: cmd,
          reason,
          choices: [
            { id: "allow", label, kind: "allow" },
            {
              id: "always",
              label: "Always in this session",
              kind: "always",
              hint: "This very command, until the agent goes to sleep. The files that it uses may have changed by then",
            },
            { id: "deny", label: "Deny", kind: "deny" },
          ],
        }),
      /** A yes to a command that was shown without a word about the sandbox does not open the sandbox later. */
      known = () => this.always.has(cmd) && (!auto || this.always.get(cmd)),
      /** Null: the owner has said yes. */
      allowed = async (reason: string | undefined, label: string): Promise<string | null> => {
        if (this.access === "full" || known()) return null;
        const a = await ask(reason, label);
        if (!a || a.choice === "deny") return declined(a);
        if (a.choice === "always") this.always.set(cmd, auto || !!this.always.get(cmd));
        this.s.status("working", clip(`Running ${s.view.title}`, 90));
        return null;
      },
      free = async (more = "") => {
        const r = await s.go({ signal, box: null });
        return end(r.text + more, r.ok ? "ok" : "err");
      };
    const why_ = this.o.guard?.("Bash", { command: cmd });
    if (why_) return end(why_, "denied");
    if (this.o.readOnly) {
      const r = await s.go({ signal, box: { write: [], open } });
      return end(r.text + (fenced(r.ran!) ? "\n[This was stopped: here you can only look.]" : ""), r.ok ? "ok" : "err");
    }
    // On most Linux systems the fence holds everything but this. A simulation of the owner's must not end because a model has cleaned up.
    const ends = auto && !holdsSignals() && /(^|[\s;&|(`{])(p?kill|killall5?|fuser|skill|xkill)(\s|$)/.test(cmd);
    if (!auto || s.free || known() || ends) {
      const no = await allowed(
        ends && !s.free
          ? "It may end programs that are not its own, and the sandbox cannot prevent that here"
          : auto
            ? "Without the sandbox: it can use the network and write everywhere"
            : undefined,
        "Allow",
      );
      return no === null ? free() : end(no, "denied");
    }
    const r = await s.go({ signal, box: { write: [this.place.cwd], open } }),
      why = fenced(r.ran!);
    if (!why) return end(r.text, r.ok ? "ok" : "err");
    const no = await allowed(`The sandbox has stopped it: ${why}`, "Run without sandbox");
    return no === null
      ? free("\n[This time without the sandbox: the user has allowed it.]")
      : end(`${r.text}\n[The sandbox stopped this. ${no}]`, "err");
  }
  private async use(t: Tool, c: Call, signal: AbortSignal, end: (t: string, st: "ok" | "err" | "denied") => string) {
    this.s.status("working", clip(`Using ${describeTool(`mcp__baton__${t.name}`, c.args).title}`, 90));
    if (typeof c.args === "string") throw new Wrong("The arguments are not valid JSON. Send them again.");
    const r = await this.door!.run(t, c.args || {}, { signal }),
      text = (r.content || []).map((x) => x.text ?? x.resource?.text ?? `[${x.type}]`).join("\n");
    return end(squeeze(text, this.place.max) || "(nothing)", r.isError ? "err" : "ok");
  }
}
/** Stop does not wait for a machine that takes its time. `late`: what becomes of an answer that nobody waits for any more. */
const soon = <T>(p: Promise<T>, signal: AbortSignal, late: (v: T) => void = () => {}): Promise<T> =>
  new Promise((ok, no) => {
    const off = () => {
      p.then(late, () => {});
      no(signal.reason);
    };
    if (signal.aborted) return off();
    signal.addEventListener("abort", off, { once: true });
    p.then(ok, no).finally(() => signal.removeEventListener("abort", off));
  });
const declined = (a: Answer | null) =>
  a?.text?.trim() ? `The user declined this and says: ${a.text.trim()}` : a ? "The user declined this." : "Stopped by the user.";
/** A picture for the model. Only what the owner has attached, and only while it is still there. */
const picture = (i: Img): string | null => {
  if (i.data) return i.data;
  if (!i.path || (!within(i.path, `${DATA}/attachments`) && !within(i.path, `${DATA}/private`))) return null;
  try {
    return readFileSync(i.path).toString("base64");
  } catch {
    return null;
  }
};
/** Thoughts that a server passes on in the middle of the text, between the marks that most models use. */
export function split(think: string, text: string): { think: string; text: string } {
  const m = /^\s*<think(?:ing)?>/.exec(text),
    end = /<\/think(?:ing)?>\s*/.exec(text);
  if (m && !end) return { think: think + text.slice(m[0].length), text: "" };
  if (end && (m || !/<think(?:ing)?>/.test(text)))
    return { think: think + text.slice(m ? m[0].length : 0, end.index), text: text.slice(end.index + end[0].length) };
  return { think, text };
}
/** Calls that a model has written into its text, in the few ways that are common. Only for tools that exist. */
export function written(text: string, known: (name: string) => boolean): { calls: Omit<Call, "id">[]; text: string } {
  const calls: Omit<Call, "id">[] = [],
    one = (s: string): boolean => {
      let v: any;
      try {
        v = JSON.parse(s.trim());
      } catch {
        return false;
      }
      const l = (Array.isArray(v) ? v : [v]).map((x) => ({
        name: x?.name ?? x?.function?.name ?? x?.tool,
        args: x?.arguments ?? x?.parameters ?? x?.args ?? x?.function?.arguments,
      }));
      if (!l.length || !l.every((x) => typeof x.name === "string" && known(x.name) && x.args !== undefined)) return false;
      calls.push(...l.map((x) => ({ name: x.name, args: typeof x.args === "string" ? parse(x.args) : x.args })));
      return true;
    };
  let rest = text
    .replace(/<tool_call>\s*([\s\S]*?)\s*(?:<\/tool_call>|$)/g, (all, s) => (one(s) ? "" : all))
    .replace(/<\|tool_call_start\|>\s*([\s\S]*?)\s*(?:<\|tool_call_end\|>|$)/g, (all, s) => (one(s) || python(s, known, calls) ? "" : all));
  // Or the answer is nothing but the call.
  if (!calls.length) {
    const m = /^\s*(?:```(?:json|tool_call|tool)?\s*\n([\s\S]*?)\s*(?:```\s*)?|([[{][\s\S]*[\]}])\s*)$/.exec(rest); // Llama forgets the last ```
    if (m && one(m[1] ?? m[2])) rest = "";
  }
  return { calls, text: rest };
}
const parse = (s: string) => {
  try {
    return JSON.parse(s);
  } catch {
    return s;
  }
};
/** [read_file(path="a.txt"), …] as the models of Liquid write it. */
function python(s: string, known: (n: string) => boolean, calls: Omit<Call, "id">[]): boolean {
  const m = /^\[?\s*(\w+)\(([\s\S]*)\)\s*\]?$/.exec(s.trim());
  if (!m || !known(m[1])) return false;
  const args: any = {};
  for (const x of m[2].matchAll(/(\w+)\s*=\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^,()]+)/g)) {
    const v = x[2].trim();
    args[x[1]] = /^'/.test(v)
      ? v.slice(1, -1).replace(/\\'/g, "'").replace(/\\n/g, "\n")
      : /^(True|False|None)$/.test(v)
        ? v === "True"
        : parse(v);
  }
  calls.push({ name: m[1], args });
  return true;
}
