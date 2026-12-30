// Agents on local models, wherever those are: the real core, scripted model servers, and a scripted way to another machine.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { startModels, type Models } from "./fake-model.ts";
import { fakeSsh } from "./fake-ssh.ts";
import { S, call, data, down, events, extra, h, has, home, idle, items, start, until, up } from "./harness.ts";
import { landlock } from "../core/local/sandbox.ts";

let ollama: Models, studio: Models, far: Models, small: Models;
const work = join(h.wb, "projects/local"),
  M = (m: string) => `${id}/${m}`;
let id = "";
/** Seconds that no other test sleeps, so that its processes can be told apart. */
const nap = `77.${process.pid}`;
/** A port on which nothing listens here. On the scripted Windows PC it is the one of its model server. */
const there = (() => {
  const l = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
  l.stop(true);
  return l.port;
})();
beforeAll(async () => {
  mkdirSync(work, { recursive: true });
  writeFileSync(join(work, "AGENTS.md"), "# Rules\nIn this project every file ends with a newline.\n");
  ollama = await startModels("ollama", [
    { id: "smart:latest", size: "9.7B" },
    { id: "thinker:8b", thinking: true },
    { id: "eyes:latest", vision: true },
    { id: "talker:1b", tools: false },
    { id: "liar:1b" },
    { id: "nomic-embed-text:latest", embeds: true },
    { id: "huge:480b-cloud", cloud: true },
  ]);
  studio = await startModels("lmstudio", [
    { id: "liquid/small-1b", max: 65536 },
    { id: "text-embedding-x", embeds: true },
  ]);
  far = await startModels("ollama", [{ id: "distant:7b", max: 40960 }]);
  small = await startModels("openai", [{ id: "tiny" }], { window: 4096, key: "sesame-open" });
  writeFileSync(join(home, "ports.json"), JSON.stringify({ [there]: far.port }));
  Object.assign(extra, fakeSsh(home), {
    BATON_SECRETS: join(home, "secrets.json"),
    BATON_LMS: join(home, "lms"),
    BATON_MODEL_PORTS: [there, studio.port].join(),
    BATON_TUNNEL_IDLE: "600",
  });
  await up();
}, 20000);
afterAll(async () => {
  await down();
  for (const s of [ollama, studio, far, small]) s.stop();
});
const why = (p: Promise<any>) =>
    p.then(
      (r) => "allowed: " + JSON.stringify(r),
      (e: any) => e.message,
    ),
  accounts = async () => (await call("boot")).accounts as any[],
  caps = async () => (await call("boot")).caps.local,
  local = (prompt: string, x: any = {}) =>
    start("local", prompt, { cwd: work, confirm: [`trust:${work}`], model: M("smart:latest"), ...x }) as Promise<string>,
  plan = (...steps: any[]) => "do " + JSON.stringify(steps),
  tools = async (u: string) => (await items(u)).filter((i) => i.k === "tool"),
  card = (u: string, not?: string): Promise<any> => until(() => S.get(u)?.pending.find((p: any) => p.id !== not), 9000),
  say = (u: string, p: any, choice: string, text?: string) => call("answer", { uid: u, id: p.id, answer: { choice, text } }),
  /** Ready again, after having worked. */ over = async (u: string) => {
    await Bun.sleep(150); // news about a session are sent together, up to 60 ms later
    return until(() => S.get(u)?.status === "idle" && S.get(u), 15000);
  };

test("without a server there is no local agent; with one its models appear, but none that embeds or runs at a maker", async () => {
  expect((await accounts()).find((a) => a.id === "local")).toMatchObject({ installed: false, provider: "local" });
  expect(await why(local("hi"))).toContain("Add one in Settings");
  id = await call("modelServerAdd", { place: "mac", port: ollama.port });
  expect(id).toBe("mac-ollama");
  expect((await accounts()).find((a) => a.id === "local").installed).toBe(true);
  const c = await caps();
  expect(c.models.map((m: any) => m.id)).toEqual(["smart:latest", "thinker:8b", "eyes:latest", "talker:1b", "liar:1b"].map(M));
  expect(c.models[0]).toMatchObject({ name: "smart", group: "This Mac", isDefault: true });
  expect(c.models[0].desc).toMatch(/^9\.7B, (16|32)K window$/);
  expect(c.models[3].desc).toContain("no tools");
  expect(c.models[1].efforts).toEqual(["none", "default"]);
  expect(c.access).toEqual(["plan", "ask", "edits", "auto", "full"]);
  expect(await why(call("modelServerAdd", { place: "mac", port: ollama.port }))).toBe("This server is in the list already");
  expect(await why(call("modelServerAdd", { address: "https://api.example.com" }))).toContain("your own network");
  expect(await why(call("modelServerAdd", { place: "cluster", port: 11434 }))).toBe("Choose a machine");
});
test("it talks; the conversation is kept in a file of its own, found again, and goes on after sleep", async () => {
  const u = await local("good morning", { model: undefined }); // the default
  await has(u, "You said good morning");
  const c = ollama.chats.at(-1)!;
  expect(c.model).toBe("smart:latest");
  expect(c.messages[0].role).toBe("system");
  expect(c.messages[0].content).toContain("every file ends with a newline");
  expect(c.messages.at(-1)).toEqual({ role: "user", content: "good morning" });
  expect(c.ctx! % 1024).toBe(0);
  expect(c.max!).toBeLessThan(c.ctx!);
  expect(c.tools.map((t) => t.function.name)).toEqual([
    "read_file",
    "list_files",
    "search_files",
    "edit_file",
    "write_file",
    "run_command",
  ]);
  const file = join(data, "local", u.replace("local:", "") + ".jsonl");
  expect(statSync(file).mode & 0o777).toBe(0o600);
  expect(S.get(u)).toMatchObject({ title: "good morning", model: M("smart:latest"), ctxMax: c.ctx, turns: 1, cost: 0 });
  expect(S.get(u).tokIn).toBeGreaterThan(100);
  expect((await call("search", { q: "morning" })).filter((x: any) => x.uid === u)).toHaveLength(2);
  await call("release", { uid: u });
  await until(() => !S.get(u).owner);
  await call("send", { uid: u, text: "and again" });
  const it = await has(u, "You said and again");
  expect(it.filter((i) => i.k !== "note").map((i) => i.text)).toEqual([
    "good morning",
    "You said good morning",
    "and again",
    "You said and again",
  ]);
  expect(
    ollama.chats
      .at(-1)!
      .messages.slice(1)
      .map((m) => m.content),
  ).toEqual(["good morning", "You said good morning", "and again"]);
  expect(await why(call("terminal", { uid: u }))).toBe("Local works in Baton only");
});
test("its tools really read, write, edit, list and search, and the owner sees what changed", async () => {
  const u = await local(
      plan(
        {
          think: "First a file.",
          say: "I will write it.",
          tool: "write_file",
          args: { path: "src/a.py", content: "def f():\n    return 1\n" },
        },
        {
          calls: [
            { tool: "read_file", args: { path: "src/a.py" } },
            { tool: "list_files", args: { pattern: "*.py" } },
          ],
        },
        { tool: "edit_file", args: { path: "src/a.py", old_string: "return 1", new_string: "return 2" } },
        { tool: "search_files", args: { pattern: "return \\d", path: "." } },
        { say: "Done." },
      ),
      { access: "edits" },
    ),
    it = await has(u, "Done.");
  expect(readFileSync(join(work, "src/a.py"), "utf8")).toBe("def f():\n    return 2\n");
  const t = it.filter((i) => i.k === "tool");
  expect(t.map((x) => [x.kind, x.status, x.title.split("/").at(-1)])).toEqual([
    ["write", "ok", "a.py"],
    ["read", "ok", "a.py"],
    ["search", "ok", "*.py"],
    ["edit", "ok", "a.py"],
    ["search", "ok", "return \\d"],
  ]);
  expect(t[0].files[0]).toMatchObject({ add: 2, del: 0 });
  expect(t[3].files[0].diff).toBe("@@ -1 +1 @@\n def f():\n-    return 1\n+    return 2");
  expect(t[1].out).toBe("def f():\n    return 1");
  expect(t[2].out).toBe("src/a.py");
  expect(t[4].out).toBe("src/a.py:2:    return 2");
  expect(it.find((i) => i.k === "think").text).toBe("First a file.");
  // The model got every result under the call it belongs to.
  const m = ollama.chats.at(-1)!.messages;
  expect(m.filter((x) => x.role === "tool").map((x) => x.tool_name)).toEqual([
    "write_file",
    "read_file",
    "list_files",
    "edit_file",
    "search_files",
  ]);
  expect(S.get(u).tools).toBe(5);
  // Reopened, it looks the same.
  await call("release", { uid: u });
  await until(() => !S.get(u).owner);
  expect(await items(u)).toEqual(it);
});
test("ask: a card with the whole change before every edit and command; a refusal and its words reach the model", async () => {
  writeFileSync(join(work, "b.txt"), Array.from({ length: 40 }, (_, i) => `line ${i + 1}`).join("\n") + "\n");
  const u = await local(
      plan(
        { tool: "read_file", args: { path: "b.txt" } },
        { tool: "edit_file", args: { path: "b.txt", old_string: "line 7\n", new_string: "line seven\n" } },
        { tool: "run_command", args: { command: "echo hello > made.txt && cat made.txt" } },
        { tool: "write_file", args: { path: "c.txt", content: "x\n" } },
        { tool: "write_file", args: { path: "d.txt", content: "y\n" } },
        { say: "Finished." },
      ),
    ),
    a = await card(u);
  expect(a).toMatchObject({ type: "permission", tool: "Edit", files: [{ add: 1, del: 1 }] });
  expect(a.files[0].diff).toContain("-line 7\n+line seven");
  expect(a.choices.map((c: any) => c.label)).toEqual(["Allow", "Accept all edits", "Deny"]);
  expect(readFileSync(join(work, "b.txt"), "utf8")).toContain("line 7\n");
  await say(u, a, "allow");
  const b = await card(u, a.id);
  expect(b).toMatchObject({ tool: "Shell", detail: "echo hello > made.txt && cat made.txt" });
  expect(existsSync(join(work, "made.txt"))).toBe(false);
  await say(u, b, "allow");
  const c = await card(u, b.id);
  await say(u, c, "deny", "Name it e.txt instead");
  const d = await card(u, c.id);
  expect(existsSync(join(work, "c.txt"))).toBe(false);
  expect(ollama.chats.at(-1)!.messages.at(-1).content).toBe("The user declined this and says: Name it e.txt instead");
  await say(u, d, "edits");
  const t = (await has(u, "Finished.")).filter((i) => i.k === "tool");
  expect(t.map((x) => x.status)).toEqual(["ok", "ok", "ok", "denied", "ok"]);
  expect(t[2].out).toBe("hello");
  expect(readFileSync(join(work, "d.txt"), "utf8")).toBe("y\n");
  expect(S.get(u).access).toBe("edits");
});
test("a file is not overwritten unread, and what changes while a card is open is not written over", async () => {
  writeFileSync(join(work, "mine.txt"), "important\n");
  const u = await local(
    plan(
      { tool: "write_file", args: { path: "mine.txt", content: "gone\n" } },
      { tool: "read_file", args: { path: "mine.txt" } },
      { tool: "write_file", args: { path: "mine.txt", content: "changed\n" } },
      { say: "So." },
    ),
  );
  const a = await card(u);
  expect(a.files[0].diff).toBe("@@ -1 +1 @@\n-important\n+changed");
  writeFileSync(join(work, "mine.txt"), "important, and more\n");
  await say(u, a, "allow");
  const t = (await has(u, "So.")).filter((i) => i.k === "tool");
  expect(t.map((x) => x.status)).toEqual(["err", "ok", "err"]);
  expect(t[0].out).toContain("Read it first");
  expect(t[2].out).toContain("has changed meanwhile");
  expect(readFileSync(join(work, "mine.txt"), "utf8")).toBe("important, and more\n");
});
test("plan: only tools that look, also when the model tries others", async () => {
  const u = await local(
      plan(
        { tool: "write_file", args: { path: "p.txt", content: "x" } },
        { tool: "run_command", args: { command: "touch q.txt" } },
        { tool: "list_files", args: {} },
        { say: "The plan." },
      ),
      { access: "plan" },
    ),
    t = (await has(u, "The plan.")).filter((i) => i.k === "tool");
  expect(ollama.chats.at(-1)!.tools.map((x) => x.function.name)).toEqual(["read_file", "list_files", "search_files"]);
  expect(t.map((x) => x.status)).toEqual(["err", "err", "ok"]);
  expect(existsSync(join(work, "p.txt")) || existsSync(join(work, "q.txt"))).toBe(false);
});
test("edits: free inside the folder; outside, in Git and through links it asks; logins stay closed at every level", async () => {
  mkdirSync(join(work, ".git/hooks"), { recursive: true });
  mkdirSync(join(home, ".ssh"), { recursive: true });
  writeFileSync(join(home, ".ssh/id_test"), "PRIVATE");
  rmSync(join(work, "way-out"), { force: true });
  symlinkSync(home, join(work, "way-out"));
  const u = await local(
    plan(
      { tool: "write_file", args: { path: "free.txt", content: "x\n" } },
      { tool: "write_file", args: { path: "way-out/outside.txt", content: "x\n" } },
      { tool: "write_file", args: { path: ".git/hooks/pre-commit", content: "x\n" } },
      { say: "Here." },
    ),
    { access: "edits" },
  );
  const a = await card(u);
  expect(existsSync(join(work, "free.txt"))).toBe(true);
  expect(a).toMatchObject({ reason: "Outside the working folder", title: "~/outside.txt" });
  expect(a.choices.map((c: any) => c.id)).toEqual(["allow", "deny"]);
  await say(u, a, "deny");
  const b = await card(u, a.id);
  expect(b.reason).toBe("Other programs run what is written here");
  await say(u, b, "deny");
  await has(u, "Here.");
  expect(existsSync(join(home, "outside.txt")) || existsSync(join(work, ".git/hooks/pre-commit"))).toBe(false);
  const v = await local(
      plan(
        { tool: "read_file", args: { path: "~/.ssh/id_test" } },
        { tool: "read_file", args: { path: "way-out/.SSH/id_test" } },
        { tool: "write_file", args: { path: "~/.ssh/authorized_keys", content: "x" } },
        { tool: "write_file", args: { path: "way-out/outside.txt", content: "x\n" } },
        { say: "There." },
      ),
      { access: "full" },
    ),
    t = (await has(v, "There.")).filter((i) => i.k === "tool");
  expect(t.map((x) => x.status)).toEqual(["err", "err", "err", "ok"]);
  expect(JSON.stringify(t)).not.toContain("PRIVATE");
  expect(existsSync(join(home, "outside.txt"))).toBe(true);
});
const LINUX = process.platform === "linux",
  /** What a program says when the fence is in its way. */ REFUSED = LINUX ? "Permission denied" : "Operation not permitted";
test("auto: commands run without a question inside the sandbox, and ask when they need more", async () => {
  const out = join(home, "beyond.txt"),
    u = await local(
      plan(
        { tool: "run_command", args: { command: "echo in > in.txt; cat in.txt; cat ~/.ssh/id_test; ls ~/.claude; true" } },
        { tool: "run_command", args: { command: `echo out > ${out}` } },
        { tool: "run_command", args: { command: `echo out > ${out}` } },
        { tool: "run_command", args: { command: `echo out > ${out}` } },
        { tool: "run_command", args: { command: "echo asked", outside_sandbox: true } },
        { say: "Through." },
      ),
      { access: "auto" },
    ),
    a = await card(u);
  expect(ollama.chats.at(-1)!.tools.find((x) => x.function.name === "run_command").function.description).toContain("no network");
  // The fence on Linux lets a command write nowhere but in its own temporary folder (core/local/sandbox.ts).
  expect(existsSync(join(work, "in.txt")) && readFileSync(join(work, "in.txt"), "utf8")).toBe(LINUX ? false : "in\n");
  const first = (await tools(u))[0];
  expect(first).toMatchObject({ status: "ok" });
  if (!LINUX) expect(first.out).toContain("in\n");
  expect(first.out).toContain(REFUSED);
  expect(first.out).not.toContain("PRIVATE");
  expect(a.reason).toContain("The sandbox has stopped it");
  expect(a.choices[0].label).toBe("Run without sandbox");
  await say(u, a, "deny");
  const b = await card(u, a.id);
  expect(existsSync(out)).toBe(false);
  await say(u, b, "always");
  const c = await card(u, b.id); // the third time it was not asked about
  expect(readFileSync(out, "utf8")).toBe("out\n");
  expect(c).toMatchObject({ detail: "echo asked", reason: expect.stringContaining("Without the sandbox") });
  await say(u, c, "allow");
  expect((await has(u, "Through.")).filter((i) => i.k === "tool").map((x) => x.status)).toEqual(["ok", "err", "ok", "ok", "ok"]);
});
test("a lasting yes that was given outside Auto does not open the sandbox at Auto", async () => {
  const out = join(home, "later.txt"),
    cmd = { tool: "run_command", args: { command: `echo out >> ${out}` } },
    u = await local(plan(cmd, cmd, { say: "Twice." })),
    a = await card(u);
  expect(a.choices.find((c: any) => c.id === "always").hint).toContain("files that it uses may have changed");
  await say(u, a, "always");
  await has(u, "Twice.");
  expect(readFileSync(out, "utf8")).toBe("out\nout\n");
  await call("configure", { uid: u, set: { access: "auto" } });
  await call("send", { uid: u, text: plan(cmd, cmd, { say: "Again." }) });
  const b = await card(u, a.id);
  expect(b.reason).toContain("The sandbox has stopped it");
  expect(readFileSync(out, "utf8")).toBe("out\nout\n");
  await say(u, b, "always"); // now it was said what this means
  await has(u, "Again.");
  expect(readFileSync(out, "utf8")).toBe("out\nout\nout\nout\n");
});
// Before version 6 of the kernel's fence (Linux 6.12) a command in it can still end other programs of the owner. macOS keeps it from that.
test.skipIf(!LINUX || landlock() >= 6)("auto on Linux: what ends programs is asked about", async () => {
  const other = Bun.spawn(["sleep", "61"]),
    u = await local(plan({ tool: "run_command", args: { command: `kill ${other.pid}` } }, { say: "Left alone." }), { access: "auto" }),
    a = await card(u);
  expect(a.reason).toContain("may end programs that are not its own");
  await say(u, a, "deny");
  await has(u, "Left alone.");
  expect(other.exitCode).toBeNull();
  other.kill();
});
test("a conversation that cannot be written down ends its turn and says why, and goes on when there is room again", async () => {
  const u = await local("before");
  await has(u, "You said before");
  const file = join(data, "local", u.replace("local:", "") + ".jsonl"),
    kept = readFileSync(file, "utf8");
  chmodSync(file, 0o400);
  await call("send", { uid: u, text: "in between" });
  await over(u);
  expect((await items(u)).some((i) => i.k === "note" && i.level === "error" && i.text.includes("cannot be saved"))).toBe(true);
  expect(readFileSync(file, "utf8")).toBe(kept);
  chmodSync(file, 0o600);
  await call("send", { uid: u, text: "after" });
  await has(u, "You said after");
});
test("what a server sends is not in the log, also when it cannot be read", async () => {
  const u = await local(plan({ junk: "sesame-in-the-answer" }));
  await over(u);
  expect((await items(u)).at(-1)).toMatchObject({ k: "note", level: "error", text: expect.stringContaining("cannot be read") });
  for (const f of readdirSync(join(home, "Library"), { recursive: true, withFileTypes: true }))
    if (f.isFile() && /\.log/.test(f.name)) expect(readFileSync(join(f.parentPath, f.name), "utf8")).not.toContain("sesame-in-the-answer");
});
test("a cross-check may look and try, but writes nothing", async () => {
  const u = await local("some work");
  await has(u, "You said some work");
  const seen = ollama.chats.length,
    c = await call("crosscheck", { uid: u, account: "local", model: M("smart:latest") });
  await over(c);
  const r = ollama.chats[seen];
  expect(r.tools.map((t) => t.function.name)).toEqual(["read_file", "list_files", "search_files", "run_command"]);
  expect(S.get(c)).toMatchObject({ readOnly: true, account: "local" });
  await call("send", {
    uid: c,
    text: plan({ tool: "run_command", args: { command: "touch reviewer.txt; echo $?; cat b.txt | wc -l" } }, { say: "Checked." }),
  });
  const t = (await has(c, "Checked.")).filter((i) => i.k === "tool").at(-1);
  expect(t.out).toContain(REFUSED);
  expect(t.out).toContain("40");
  expect(existsSync(join(work, "reviewer.txt"))).toBe(false);
  expect(S.get(c).pending).toEqual([]);
});
test("Stop works in every phase, and leaves a conversation that can go on", async () => {
  const stop = async (u: string) => {
      await call("interrupt", { uid: u });
      return over(u);
    },
    u = await local("slow and steady", { access: "auto" });
  await until(() => S.get(u)?.statusText === "Writing");
  await Bun.sleep(80);
  await stop(u);
  await until(() => !ollama.open()); // the server does not go on writing for nobody
  const half = (await items(u)).filter((i) => i.k === "text").at(-1);
  expect(half.text).toContain("word0");
  expect(half.partial).toBeUndefined();
  // while the model is being loaded
  await call("send", { uid: u, text: "load for a long time" });
  await until(() => ollama.open());
  await stop(u);
  // while a card is open
  await call("send", { uid: u, text: plan({ tool: "run_command", args: { command: "echo x", outside_sandbox: true } }, { say: "?" }) });
  const p = await card(u);
  await stop(u);
  expect(S.get(u).pending).toEqual([]);
  expect(await why(say(u, p, "allow"))).toBe("This request is no longer open");
  // while a command runs, with everything it has started
  await call("send", {
    uid: u,
    text: plan({ tool: "run_command", args: { command: `(sleep ${nap} & sleep ${nap}); echo never` } }, { say: "?" }),
  });
  await until(() => S.get(u)?.shells === 1);
  await Bun.sleep(150);
  await stop(u);
  expect(Bun.spawnSync(["/usr/bin/pgrep", "-f", `^sleep ${nap}`]).stdout.toString()).toBe("");
  expect((await tools(u)).map((x) => [x.status, x.out])).toEqual([
    ["denied", "Stopped by the user."],
    ["denied", "Stopped by the user."],
  ]);
  await call("send", { uid: u, text: "still there?" });
  await has(u, "You said still there?");
  const m = ollama.chats.at(-1)!.messages;
  // Every call has its result right behind it.
  for (const [i, x] of m.entries()) if (x.tool_calls) expect(m[i + 1].role).toBe("tool");
  expect(m.some((x) => x.role === "assistant" && x.content.startsWith("word0"))).toBe(true);
}, 30000);
test("a word in between reaches the running turn; one for later waits", async () => {
  const u = await local(plan({ tool: "run_command", args: { command: "sleep 0.6; echo one" } }, { say: "Not this one." }), {
    access: "auto",
  });
  await until(() => S.get(u)?.shells === 1);
  await call("send", { uid: u, text: "wait, this instead" });
  await call("send", { uid: u, text: "and this at the end", mode: "queue" });
  const it = await has(u, "You said and this at the end");
  expect(it.filter((i) => i.k === "text").map((i) => i.text)).toEqual(["You said wait, this instead", "You said and this at the end"]);
  const m = ollama.chats
    .at(-1)!
    .messages.slice(1)
    .map((x) => x.role);
  expect(m).toEqual(["user", "assistant", "tool", "user", "assistant", "user"]);
});
test("another model or level between two turns; a branch goes its own way", async () => {
  const u = await local("first");
  await has(u, "You said first");
  await call("configure", { uid: u, set: { model: M("thinker:8b"), effort: "none", access: "auto" } });
  await call("send", { uid: u, text: "second" });
  await has(u, "You said second");
  expect(ollama.chats.at(-1)).toMatchObject({ model: "thinker:8b", think: false });
  await call("configure", { uid: u, set: { effort: "default" } });
  const b = await call("branch", { uid: u, prompt: "elsewhere" });
  await has(b, "You said elsewhere");
  expect(ollama.chats.at(-1)!.think).toBeUndefined();
  await call("send", { uid: u, text: "here" });
  await has(u, "You said here");
  const said = async (x: string) => (await items(x)).filter((i) => i.k === "user").map((i) => i.text);
  expect(await said(b)).toEqual(["first", "second", "elsewhere"]);
  expect(await said(u)).toEqual(["first", "second", "here"]);
  expect(S.get(b)).toMatchObject({ title: "first (branch)", model: M("thinker:8b"), access: "auto" });
  // What was said before the branch is counted once.
  await until(() => S.get(b).tokIn > 0);
  expect(S.get(b).tokIn).toBeLessThan(S.get(u).tokIn);
});
test("a model that cannot use tools is told so, whether its server says it or it turns out", async () => {
  const u = await local("just talk", { model: M("talker:1b") });
  await has(u, "You said just talk");
  expect(ollama.chats.at(-1)!.tools).toEqual([]);
  expect(ollama.chats.at(-1)!.messages[0].content).toContain("cannot open files");
});
test("calls written as text are understood, calls that go in circles are ended, silence is asked about once", async () => {
  const u = await local(
      plan(
        { raw: '<tool_call>\n{"name": "list_files", "arguments": {"path": "src"}}\n</tool_call>' },
        { raw: '<|tool_call_start|>[read_file(path="src/a.py")]<|tool_call_end|>' },
        { raw: '```json\n{"name": "search_files", "parameters": {"pattern": "def"}}\n```' },
        { empty: true },
        { say: 'Use {"name": "list_files"} for that.' },
      ),
    ),
    it = await has(u, 'Use {"name": "list_files"} for that.');
  expect(it.filter((i) => i.k === "tool").map((x) => [x.name, x.status])).toEqual([
    ["list_files", "ok"],
    ["read_file", "ok"],
    ["search_files", "ok"],
  ]);
  expect(it.filter((i) => i.k === "text")).toHaveLength(1);
  const v = await local(plan(...Array.from({ length: 20 }, () => ({ tool: "list_files", args: { path: "src" } }))));
  await over(v);
  expect(await tools(v)).toHaveLength(6);
  expect((await items(v)).at(-1).text).toContain("repeated the same step");
  expect(ollama.chats.at(-1)!.messages.at(-1).content).toContain("5 times");
});
test("a picture goes to a model that sees, the others are told that there is one", async () => {
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"),
    port = JSON.parse(readFileSync(join(data, "core.json"), "utf8")).port,
    img = await (
      await fetch(`http://127.0.0.1:${port}/upload`, {
        method: "POST",
        headers: { "x-baton-token": "t".repeat(32), "content-type": "image/png" },
        body: png,
      })
    ).json();
  const u = await local("what is this", { model: M("eyes:latest"), images: [img] });
  await has(u, "You said what is this");
  expect(ollama.chats.at(-1)!.messages.at(-1).images).toEqual([png.toString("base64")]);
  await call("configure", { uid: u, set: { model: M("smart:latest") } });
  await call("send", { uid: u, text: "and now" });
  await has(u, "You said and now");
  const m = ollama.chats.at(-1)!.messages;
  expect(JSON.stringify(m)).not.toContain('"images"');
  expect(m[1].content).toContain("cannot see pictures");
});
test("a connection that breaks is tried once more; when it stays broken, what was said is kept and the reason shown", async () => {
  const u = await local("break once");
  await has(u, "You said break once");
  expect((await items(u)).filter((i) => i.k === "note")).toEqual([]);
  const v = await local("break always");
  await over(v);
  const it = await items(v);
  expect(it.map((i) => [i.k, i.text])).toEqual([
    ["user", "break always"],
    ["text", "Half of an ans"],
    ["note", "The connection to the model broke off"],
  ]);
  await call("send", { uid: v, text: "again?" });
  await has(v, "You said again?");
});
test("more than the window holds is never sent: old results shrink first, then the oldest turns go, and it says so", async () => {
  await call("modelServerSet", { id, ctx: 4096 });
  writeFileSync(join(work, "long.txt"), Array.from({ length: 900 }, (_, i) => `${i} some words that fill the window`).join("\n"));
  const before = ollama.chats.length,
    // Counted the way the server counts: by characters, all of it.
    size = (c: (typeof ollama.chats)[number]) => (JSON.stringify(c.messages).length + JSON.stringify(c.tools).length) / 4,
    look = (n: number) => ({ tool: "read_file", args: { path: "long.txt", offset: n * 30 + 1, limit: 30 } }),
    u = await local(plan(look(0), look(1), look(2), look(3), look(4), { say: "One." }));
  await has(u, "One.");
  for (const [n, w] of ["Two.", "Three.", "Four."].entries()) {
    await call("send", { uid: u, text: plan(look(5 * n + 5), look(5 * n + 6), look(5 * n + 7), { say: w }) });
    await has(u, w);
  }
  const mine = ollama.chats.slice(before);
  expect(mine.every((c) => c.ctx === 4096)).toBe(true);
  expect(Math.max(...mine.map(size))).toBeLessThan(4096 - mine[0].max!);
  const last = mine.at(-1)!;
  expect(last.messages[1].role).toBe("user");
  // Whole turns go, from the front; the present one stays.
  expect(JSON.stringify(last.messages)).not.toContain('say\\":\\"One.');
  expect(last.messages.some((x) => x.role === "user" && x.content.includes("Four."))).toBe(true);
  expect(last.messages[0].content).toContain("no longer fits");
  const notes = (await items(u)).filter((i) => i.k === "note").map((i) => i.text);
  expect(notes[0]).toContain("only in part");
  expect(notes.some((x) => x.includes("no longer fits into the model's window (4K)"))).toBe(true);
  expect((await items(u)).filter((i) => i.k === "user")).toHaveLength(4); // for the owner nothing is gone
  await call("modelServerSet", { id, ctx: 32768 });
}, 30000);
test("LM Studio: Baton loads the model with a useful window, once, and frees the memory when nobody needs it", async () => {
  const s = await call("modelServerAdd", { place: "mac", port: studio.port, name: "Studio" });
  expect(s).toBe("mac-lmstudio");
  const two = (await caps()).models.filter((m: any) => m.id.startsWith(s));
  expect(two).toHaveLength(1); // not the one that embeds
  expect(two[0].group).toBe("This Mac, Studio"); // two servers on one machine
  studio.knobs.load = 300;
  const model = `${s}/liquid/small-1b`,
    a = await local(
      plan(
        {
          calls: [
            { tool: "read_file", args: { path: "src/a.py" } },
            { tool: "list_files", args: { path: "src" } },
          ],
        },
        { say: "Both." },
      ),
      { model },
    );
  await until(() => S.get(a)?.statusText === "Loading small-1b");
  const b = await local("me too", { model });
  const t = (await has(a, "Both.")).filter((i) => i.k === "tool");
  await has(b, "You said me too");
  expect(t.map((x) => [x.status, x.out.split("\n")[0]])).toEqual([
    ["ok", "def f():"],
    ["ok", "a.py"],
  ]); // although the server gives both calls the same name
  expect(studio.calls.filter((c) => c.endsWith("/load"))).toHaveLength(1);
  expect(studio.loaded.get("liquid/small-1b")! % 1024).toBe(0);
  expect(S.get(a).ctxMax).toBe(studio.loaded.get("liquid/small-1b")!);
  await call("release", { uid: a });
  await Bun.sleep(80);
  expect(studio.loaded.size).toBe(1); // the other session still works with it
  await call("release", { uid: b });
  await until(() => !studio.loaded.size);
});
test("LM Studio on this Mac is started when it is off and one of its models is wanted", async () => {
  // The program's own tool, scripted: it says that it was called, and waits until the server stands.
  writeFileSync(
    join(home, "lms"),
    `#!/bin/sh\necho "$@" >> "${home}/lms.log"\nfor i in $(seq 100); do [ -e "${home}/lms-up" ] && exit 0; sleep 0.05; done; exit 1\n`,
    {
      mode: 0o755,
    },
  );
  const list = async () => (await call("modelServers")) as any[],
    s = (await list()).find((x) => x.id === "mac-lmstudio");
  expect(s).toMatchObject({ start: true, where: "This Mac", models: [{ id: "liquid/small-1b", tools: true }] });
  const port = studio.port;
  studio.stop();
  await Bun.sleep(50);
  const u = local("wake up", { model: "mac-lmstudio/liquid/small-1b" });
  await until(() => existsSync(join(home, "lms.log")));
  expect(readFileSync(join(home, "lms.log"), "utf8")).toBe(`server start --port ${port} --bind 127.0.0.1\n`);
  studio = await startModels("lmstudio", [{ id: "liquid/small-1b", max: 65536 }], { port });
  writeFileSync(join(home, "lms-up"), "");
  await has(await u, "You said wake up");
});
test("a server that wants a key gets it from the keychain, and nobody else sees it", async () => {
  expect(await why(call("modelServerAdd", { place: "mac", port: small.port }))).toBe("It wants a key");
  const s = await call("modelServerAdd", { place: "mac", port: small.port, key: "sesame-open", name: "Plain" });
  expect((await caps()).models.find((m: any) => m.id === `${s}/tiny`).desc).toBe("4K window"); // as the server says
  const u = await local("open up", { model: `${s}/tiny` });
  await has(u, "You said open up");
  for (const f of readdirSync(data, { recursive: true, withFileTypes: true }))
    if (f.isFile()) expect([f.name, readFileSync(join(f.parentPath, f.name)).includes("sesame-open")]).toEqual([f.name, false]);
  expect(JSON.stringify([events, await call("modelServers")])).not.toContain("sesame-open");
  expect(JSON.parse(readFileSync(join(home, "secrets.json"), "utf8"))[`model-${s}`]).toBeTruthy();
  await call("modelServerRemove", { id: s });
  expect(JSON.parse(readFileSync(join(home, "secrets.json"), "utf8"))[`model-${s}`]).toBeUndefined();
  await call("send", { uid: u, text: "still?" });
  await over(u);
  expect((await items(u)).at(-1)).toMatchObject({ k: "note", level: "error", text: expect.stringContaining("not in the list any more") });
});
const ssh = () =>
    (existsSync(join(home, "ssh.log")) ? readFileSync(join(home, "ssh.log"), "utf8").trim().split("\n") : []).filter((l) =>
      l.includes("forward"),
    ),
  ways = () =>
    Bun.spawnSync(["/usr/bin/pgrep", "-f", `fake-forward.ts ${home}`])
      .stdout.toString()
      .trim()
      .split("\n")
      .filter(Boolean).length;
test("another machine: found over the owner's SSH, used through a way that closes by itself and comes back", async () => {
  expect(ssh()).toEqual([]); // nothing has asked it so far
  const r = await call("modelServerFind");
  expect(r.found).toBe(1);
  const l = ssh();
  expect(l.some((x) => x.startsWith("cluster"))).toBe(false); // never the cluster
  expect(l.filter((x) => x.startsWith("gpu-pc-lan"))[0]).toContain(`ControlPath=none| forward ${there} ${studio.port}`);
  const s = ((await call("modelServers")) as any[]).find((x) => x.place === "windows");
  expect(s).toMatchObject({ id: "windows-ollama", where: "Windows PC", state: "on" });
  expect((await caps()).models.find((m: any) => m.id === "windows-ollama/distant:7b")).toMatchObject({
    group: "Windows PC",
    desc: "1B, 32K window",
  });
  const u = await local(plan({ tool: "list_files", args: { path: "src" } }, { say: "From afar." }), { model: "windows-ollama/distant:7b" });
  await has(u, "From afar.");
  expect(far.chats.at(-1)!.ctx).toBe(32768);
  await until(() => !ways(), 5000); // unused for a moment, it is closed
  await call("send", { uid: u, text: "back again" });
  await has(u, "You said back again");
  // The connection is lost in the middle of an answer.
  await call("send", { uid: u, text: "slow and far" });
  await until(() => far.open());
  Bun.spawnSync(["/usr/bin/pkill", "-f", `fake-forward.ts ${home}`]);
  await until(() => S.get(u)?.statusText === "Reconnecting" || S.get(u)?.statusText === "Loading distant:7b" || far.chats.length > 4);
  await until(() => S.get(u)?.statusText === "Writing");
  await call("interrupt", { uid: u });
  await over(u);
  // Off: said in words, and not asked again at every look.
  rmSync(join(home, "ports.json"));
  await until(() => !ways(), 5000);
  await call("send", { uid: u, text: "nobody there" });
  await over(u);
  expect((await items(u)).at(-1)).toMatchObject({ level: "error", text: "Ollama, Windows PC: Not running" });
  await call("release", { uid: u });
  await until(() => !S.get(u).owner);
  expect(await why(call("send", { uid: u, text: "nobody there" }))).toBe("Ollama, Windows PC: Not running"); // it does not even begin
  writeFileSync(join(home, "ssh.sav"), readFileSync(join(home, "ssh")));
  writeFileSync(join(home, "ssh"), '#!/bin/sh\necho "No route to host" >&2; exit 255\n');
  expect(await why(call("send", { uid: u, text: "nobody there" }))).toBe("Ollama, Windows PC: Not reachable"); // the machine itself is off
  writeFileSync(join(home, "ssh"), readFileSync(join(home, "ssh.sav")));
  const n = ssh().length;
  for (let i = 0; i < 3; i++) await call("modelServers");
  await Bun.sleep(100);
  expect(ssh().length - n).toBeLessThan(2);
  writeFileSync(join(home, "ports.json"), JSON.stringify({ [there]: far.port }));
}, 40000);
