// A local agent with the owner's connected accounts and with a paired phone: it gets no more rights than the other agents, and its
// conversations are still there after Baton was started again.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { startModels, type Models } from "./fake-model.ts";
import { startService } from "./fake-service.ts";
import { S, call, data, down, extra, h, has, home, idle, items, start, th, until, up } from "./harness.ts";
import { network, pair, phone, said } from "./phone-client.ts";

const mail = startService({ auth: "key" }),
  work = join(h.wb, "projects/local"),
  plan = (...steps: any[]) => "do " + JSON.stringify(steps),
  use = (tool: string, args: any) => ({ tool: "use_connection", args: { connection: "mail", tool, arguments: args } });
let models: Models, p: Awaited<ReturnType<typeof phone>>;
beforeAll(async () => {
  mkdirSync(work, { recursive: true });
  models = await startModels("ollama", [{ id: "smart:latest" }]);
  network({ BATON_AWAY: "0", BATON_SECRETS: join(home, "secrets.json"), BATON_LMS: join(home, "none"), BATON_BEAT: "50" });
  await up();
  await call("modelServerAdd", { place: "mac", port: models.port });
}, 20000);
afterAll(async () => {
  await down();
  mail.stop();
  models.stop();
});
const local = (prompt: string, x: any = {}) => start("local", prompt, { cwd: work, confirm: [`trust:${work}`], ...x }) as Promise<string>,
  card = (u: string, not?: string): Promise<any> => until(() => S.get(u)?.pending.find((x: any) => x.id !== not), 9000);

test("Baton's own tools come and go with the connected accounts, and Baton asks before one is used", async () => {
  await has(await local("nothing connected"), "You said nothing connected");
  expect(models.chats.at(-1)!.tools.map((t) => t.function.name)).not.toContain("use_connection");
  await call("connectionAdd", { service: "other", name: "Mail", url: mail.url, token: mail.knobs.key });
  const u = await local(
      plan(
        { tool: "connections", args: { connection: "mail" } },
        use("search_mail", { query: "run 14" }),
        use("send_message", { to: ["a@example.org"], subject: "Hi" }),
        use("send_message", { to: ["b@example.org"], subject: "Hi" }),
        { say: "Written." },
      ),
      { access: "full" }, // also then: what others notice is asked about
    ),
    look = await card(u);
  const offered = models.chats.at(-1)!.tools.find((t) => t.function.name === "use_connection").function;
  expect(offered.parameters.required).toEqual(["connection", "tool"]);
  expect(look.id).toStartWith("bt-"); // the question is Baton's, not the agent's
  await call("answer", { uid: u, id: look.id, answer: { choice: "ok" } });
  const a = await card(u, look.id);
  expect(JSON.stringify(a.fields)).toContain("a@example.org");
  await Bun.sleep(200); // longer than the server is silent between two signs of life
  expect(mail.calls.map((c) => c.tool)).toEqual(["search_mail"]);
  await call("answer", { uid: u, id: a.id, answer: { choice: "ok" } });
  const b = await card(u, a.id);
  await call("answer", { uid: u, id: b.id, answer: { choice: "deny" } });
  const t = (await has(u, "Written.")).filter((i) => i.k === "tool");
  expect(mail.calls.filter((c) => c.tool === "send_message").map((c) => c.args.to)).toEqual([["a@example.org"]]);
  expect(t.map((x) => [x.kind, x.status])).toEqual([
    ["mcp", "ok"],
    ["mcp", "ok"],
    ["mcp", "ok"],
    ["mcp", "err"],
  ]);
  expect(t[0].out).toContain("send_message");
  // The key of the session is its own and stays with Baton.
  expect(JSON.stringify(models.chats)).not.toMatch(/Bearer|[a-z2-7]{40}/);
  // Stop also takes back a question that Baton itself has asked.
  await call("send", { uid: u, text: plan(use("send_message", { to: ["c@example.org"] }), { say: "?" }) });
  await card(u, b.id);
  await call("interrupt", { uid: u });
  await idle(u);
  expect(S.get(u).pending).toEqual([]);
  expect(mail.calls.filter((c) => c.tool === "send_message")).toHaveLength(1);
  // A reviewer has none of this.
  const c = await call("crosscheck", { uid: u, account: "local" });
  await until(() => S.get(c)?.status === "idle" && S.get(c)?.turns);
  expect(models.chats.at(-1)!.tools.map((x) => x.function.name)).not.toContain("connections");
}, 30000);
test("a phone may work with it like with the others, and changes nothing about the servers", async () => {
  await call("phonesOn", { on: true });
  p = await phone(await pair("act"));
  const b = await p.ask("boot"),
    model = b.caps.local.models[0].id;
  expect(b.accounts.find((a: any) => a.id === "local")).toMatchObject({ installed: true, bin: "", terminal: "" });
  expect(b.caps.local.access).toEqual(["plan", "ask"]);
  for (const m of ["modelServers", "modelServerFind", "modelServerAdd", "modelServerSet", "modelServerRemove", "modelServerStart"])
    expect(await said(p.ask(m, { id: "mac-ollama", place: "mac", port: 1 }))).toBe("This works on the Mac only");
  expect(await said(p.ask("start", { account: "local", cwd: work, prompt: "x", model, access: "auto" }))).toContain("on the Mac");
  expect(await said(p.ask("start", { account: "local", cwd: work, prompt: "x", model: "elsewhere/x" }))).toBe("Unknown model");
  const u = await p.ask("start", {
    account: "local",
    cwd: work,
    prompt: plan({ tool: "write_file", args: { path: "phone.txt", content: "x\n" } }, { say: "Ok." }),
    model,
  });
  await until(() => S.get(u)?.pending.length);
  const mine = S.get(u).pending[0],
    theirs = p.got
      .filter((e) => e.t === "sessions")
      .flatMap((e) => e.list)
      .findLast((s) => s.uid === u && s.pending.length).pending[0];
  expect(mine.choices.map((c: any) => c.id)).toEqual(["allow", "edits", "deny"]);
  expect(theirs.choices.map((c: any) => c.id)).toEqual(["allow", "deny"]); // no higher level from a phone
  expect(await said(p.ask("answer", { uid: u, id: mine.id, answer: { choice: "edits" } }))).toBe("Choose this on the Mac");
  await p.ask("answer", { uid: u, id: mine.id, answer: { choice: "allow" } });
  await has(u, "Ok.");
  expect(readFileSync(join(work, "phone.txt"), "utf8")).toBe("x\n");
}, 20000);
test("handing over works in both directions, and a comparison takes a local agent", async () => {
  const u = await local("the first part");
  await has(u, "You said the first part");
  const to = await call("handoff", { uid: u, account: "claude-1", mode: "brief", instruction: "carry on" });
  await until(() => S.get(to)?.status === "idle" && S.get(to)?.turns, 9000);
  const back = await call("handoff", { uid: to, account: "local", mode: "brief", instruction: "and back" });
  await until(() => S.get(back)?.status === "idle" && S.get(back)?.turns, 9000);
  const said_ = models.chats.at(-1)!.messages.at(-1).content;
  expect(said_).toContain("## Original request");
  expect(said_).toContain("and back");
  // The whole record lies in Baton's own folder. It was handed over, so it may be read; what lies beside it may not.
  const file = [...said_.matchAll(/if you need details\): (\S.*)$/gm)].at(-1)![1]; // the first is quoted from the hand-over before
  writeFileSync(join(data, "beside.txt"), "not for agents");
  await call("send", {
    uid: back,
    text: plan(
      { tool: "read_file", args: { path: file } },
      { tool: "read_file", args: { path: join(data, "beside.txt") } },
      { say: "Read." },
    ),
  });
  const t = (await has(back, "Read.")).filter((i) => i.k === "tool");
  expect(t.map((x) => [x.status, x.out.slice(0, 200)])).toEqual([
    ["ok", expect.stringContaining("· session ")],
    ["err", expect.stringContaining("is closed")],
  ]);
  const r = await call("ensemble", {
    prompt: "which is better",
    cwd: work,
    isolate: false,
    members: [{ account: "local" }, { account: "claude-2" }],
  });
  expect(r.errors).toEqual([]);
  const m = (await call("boot")).ensembles.find((e: any) => e.id === r.id).members.find((x: string) => x.startsWith("local:"));
  await until(() => S.get(m)?.status === "idle" && S.get(m)?.turns, 9000);
  expect(await call("result", { uid: m })).toBe("You said which is better");
  expect(S.get(m).readOnly).toBe(true);
}, 30000);
test("started again, Baton still knows the servers, the models and every conversation, also with a new database", async () => {
  const u = await local("remember me");
  await has(u, "You said remember me");
  const before = await items(u),
    n = models.calls.length;
  await call("quit", { mode: "stop" });
  await until(() => !JSON.parse(readFileSync(join(data, "core.json"), "utf8")).token, 9000);
  await Bun.sleep(100);
  writeFileSync(join(data, "baton.db"), ""); // lost: the index is made again from the files
  for (const x of ["-wal", "-shm"]) writeFileSync(join(data, "baton.db" + x), "");
  rmSync(join(data, "core.json")); // up() waits for the new one
  S.clear();
  await up();
  expect(S.get(u)).toMatchObject({ title: "remember me", account: "local", turns: 1, model: "mac-ollama/smart:latest" });
  // What stands in the window has its time from the hub, what comes back has it from the file: they can be a millisecond apart.
  const after = await items(u),
    bare = (l: any[]) => l.map(({ ts: _, ...x }) => x);
  expect(bare(after)).toEqual(bare(before));
  for (const [k, x] of after.entries()) expect(Math.abs(x.ts - before[k].ts)).toBeLessThan(1000);
  expect((await call("search", { q: "remember" })).some((x: any) => x.uid === u)).toBe(true);
  expect((await call("boot")).caps.local.models).toHaveLength(1);
  expect(models.calls.length).toBe(n); // nothing was asked for all this
  await call("send", { uid: u, text: "well?", confirm: [`trust:${work}`] });
  await has(u, "You said well?");
  expect(
    models.chats
      .at(-1)!
      .messages.slice(1)
      .map((m) => m.role),
  ).toEqual(["user", "assistant", "user"]);
}, 30000);

test("what Baton refuses every agent it refuses a local one too: cluster jobs without the lead of the research", async () => {
  const research = join(th, "research");
  mkdirSync(join(research, "coordination"), { recursive: true });
  writeFileSync(
    join(research, "coordination/ACTIVE.md"),
    "# Active research responsibility (lease)\nholder: claude-opus-5.6\ninterface: Claude Code, claude-1\naccount: claude-1\nsession: 1\nstatus: active\nsince: 2026-12-24 12:01 IST\nprevious: none\n",
  );
  for (let i = 0; i < 100 && !(await call("boot")).lease?.active; i++) await Bun.sleep(50);
  const job = (name: string) =>
      plan({ tool: "run_command", args: { command: `touch ${name} && sbatch run.sh` } }, { say: `Tried ${name}.` }),
    u = await start("local", job("first"), { cwd: research, access: "full" }),
    refused = async (name: string) => {
      await has(u, `Tried ${name}.`);
      expect((await items(u)).findLast((i) => i.k === "tool")).toMatchObject({
        status: "denied",
        out: expect.stringContaining("only the session that holds the research lease may do that"),
      });
      expect(existsSync(join(research, name))).toBe(false);
    };
  await refused("first");
  // Its agent ends and comes back: the same holds for the next one.
  await call("release", { uid: u });
  await call("send", { uid: u, text: job("second") });
  await refused("second");
  // No quota, so nothing that could expire and would have to be read again.
  expect(S.get(u).warm).toBeUndefined();
}, 25000);

test("ideas go to a model on this Mac only when the owner says so, and nothing of the question is kept", async () => {
  const kept = () => readdirSync(join(data, "local")).sort(),
    before = kept(),
    others = (await call("boot")).accounts.filter((a: any) => a.enabled && a.id !== "local").map((a: any) => a.id),
    turn = (enabled: boolean) => Promise.all(others.map((id: string) => call("account", { id, set: { enabled } })));
  await turn(false);
  expect((await call("ideas")).sorter).toEqual({ why: "None of your agents has a model for this" });
  await call("ideaModel", { account: "local" });
  await call("ideaPour", { text: "Compare the two grids with the old run" });
  let l: any[] = [];
  for (let i = 0; i < 100 && !l.length; i++) {
    await Bun.sleep(50);
    l = (await call("ideas")).list;
  }
  expect(l[0]).toMatchObject({ text: "Compare the two grids with the old run", category: "Local" });
  const q = models.chats.findLast((c) => c.messages.at(-1).content.startsWith("Sort this:"))!;
  expect([q.tools ?? [], q.messages.length]).toEqual([[], 2]);
  expect(q.messages[0].content).toStartWith("You keep the notebook of one person");
  expect(kept()).toEqual(before);
  expect([...S.values()].filter((s) => s.account === "local" && s.title.startsWith("Sort this"))).toEqual([]);
  await call("ideaModel", {});
  await turn(true);
}, 25000);
