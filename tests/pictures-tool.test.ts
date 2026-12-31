// Pictures for agents: what an agent hears, what only a yes of the owner gives it, and who does not get the tool at all.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { startComfy, type FakeComfy } from "./fake-comfy.ts";
import { startModels, type FakeModel, type Models } from "./fake-model.ts";
import { pcAt } from "./fake-pc.ts";
import { fakeSsh } from "./fake-ssh.ts";
import { S, call, down, extra, h, has, home, idle, items, start, th, until, up } from "./harness.ts";
import { SLOW } from "./slow.ts";

let comfy: FakeComfy, llama: Models, tick: Timer;
const pc = pcAt(home),
  there: FakeModel[] = [],
  work = join(h.wb, "projects/local");
beforeAll(async () => {
  mkdirSync(work, { recursive: true });
  comfy = startComfy();
  llama = await startModels("openai", there, { window: 32768 });
  pc.set((p) => Object.assign(p.real, { 8188: comfy.port, 8080: llama.port }));
  tick = setInterval(() => there.splice(0, there.length, ...(pc.get().procs["8080"] ? [{ id: "Qwen4-35B-IQ3_XXS.gguf" }] : [])), 15);
  Object.assign(extra, fakeSsh(home), { BATON_MODEL_PORTS: "9", BATON_SECOND: "30" });
  await up();
}, 20000);
afterAll(async () => {
  clearInterval(tick);
  await down();
  comfy.stop();
  llama.stop();
});
const on = async (agents: boolean) => call("prefs", { pictures: { ...(await call("boot")).prefs.pictures, agents } }),
  steps = async (u: string) => (await items(u)).filter((i) => i.k === "tool"),
  /** One call of a tool, and what the agent was told. */ ask = async (u: string, name: string, args: any) => {
    const n = (await steps(u)).length;
    await call("send", { uid: u, text: `mcp ${name} ${JSON.stringify(args)}` });
    const t = Date.now();
    for (;;) {
      const l = await steps(u);
      if (l.length > n && l.at(-1)!.status !== "run" && S.get(u)?.status === "idle") return l.at(-1)!;
      if (Date.now() - t > 12000 * SLOW) throw new Error(JSON.stringify(l.at(-1)));
      await Bun.sleep(25);
    }
  },
  answer = async (u: string, choice: string, text?: string) => {
    const p: any = await until(() => S.get(u)?.pending[0], 9000);
    await call("answer", { uid: u, id: p.id, answer: { choice, text } });
    return p;
  };
let u = "";

test("off by default; switched on, a new agent has it, but never the company's account nor an agent of an agent", async () => {
  const a = await start("claude-1", "hello");
  await has(a, "You said hello");
  expect((await ask(a, "make_picture", { description: "a boat" })).out).toContain("has not switched on pictures");
  await on(true);
  u = await start("claude-1", "hello again");
  await has(u, "You said hello again");
  const hu = await start("claude-work", "hello there"),
    kid = await start("claude-2", "part", { lead: u, nick: "a1" });
  await Promise.all([has(hu, "You said hello there"), has(kid, "You said part")]);
  for (const x of [hu, kid])
    expect((await ask(x, "make_picture", { description: "a boat" })).out).toContain("has not switched on pictures");
  expect(await call("pictures", { uid: hu })).toEqual([]);
}, 30000);
test("the agent gets a number and nothing else; the owner sees the picture and whose wish it was", async () => {
  const s = await ask(u, "make_picture", { description: "A calm sea at dawn", shape: "wide", style: "Ink wash" });
  expect(s.title).toBe("Make a picture: A calm sea at dawn");
  expect(s.out).toStartWith("Picture 1 is made (1344 × 768). The user sees it in this session. You cannot see it.");
  expect(s.out).not.toMatch(/\.png|\/|Library/);
  const [p] = await call("pictures", { uid: u });
  expect(p).toMatchObject({ by: "Claude 1", text: "A calm sea at dawn", style: "darkbrush", state: "ok" });
  const t = await ask(u, "make_picture", { description: "Add a boat", change: 1 });
  expect(t.out).toStartWith("Picture 2 is made");
  expect((await ask(u, "make_picture", { description: "x", change: 9 })).out).toContain("not there any more");
}, 30000);
test("as a file in the project, or to look at it: the owner is asked for each picture, and a no is a no", async () => {
  const put = ask(u, "use_picture", { picture: 1, as: "file", path: "art/sea" }),
    q = await answer(u, "allow");
  expect(q.title).toBe("Put picture 1 into the project?");
  expect(q.detail).toContain("As art/sea.png.");
  expect((await put).out).toBe("Picture 1 lies in art/sea.png now.");
  expect(readFileSync(join(th, "art/sea.png")).subarray(1, 4).toString()).toBe("PNG");
  const no = ask(u, "use_picture", { picture: 2, as: "file", path: "art/sea.png" });
  await answer(u, "deny", "later");
  expect((await no).out).toContain("The user declined this and says: later");
  expect(readdirSync(join(th, "art"))).toEqual(["sea.png"]);
  for (const path of ["../out.png", "/tmp/x.png", "art/../../x.png"])
    expect((await ask(u, "use_picture", { picture: 1, as: "file", path })).out).toContain("has to lie in your working folder");
  const look = ask(u, "use_picture", { picture: 2, as: "look" }),
    l = await answer(u, "allow");
  expect(l.detail).toContain("leaves your own machines and goes to the maker of Claude 1");
  expect((await look).out).toContain("Picture 2.");
  // What it has seen once it has seen; the next one is asked about again.
  expect((await ask(u, "use_picture", { picture: 2, as: "look" })).out).toContain("Picture 2.");
  expect((await call("pictures", { uid: u })).map((p: any) => [p.n, p.shown, p.put])).toEqual([
    [1, undefined, "art/sea.png"],
    [2, true, undefined],
  ]);
}, 40000);
test("the folder of the pictures is closed to its commands", async () => {
  const at = join(home, "Library/Application Support/Baton/pictures");
  expect(existsSync(at)).toBe(true);
  for (const cmd of [`ls "${at}"`, `cat ${at.replace(" ", "\\ ")}/x/1.png`, "ls ~/Library/Application\\ Support/Baton/pictures"]) {
    const said = async () => (await items(u)).filter((i) => i.text === "Refused").length,
      n = await said(),
      t = Date.now();
    await call("send", { uid: u, text: `shell ${cmd}` });
    while ((await said()) === n && Date.now() - t < 6000) await Bun.sleep(25);
    expect([cmd, await said()]).toEqual([cmd, n + 1]);
    await idle(u);
  }
}, 20000);
test("somebody plays: the agent goes on without the picture, and the owner decides", async () => {
  await call("pictureServer", { do: "stop" });
  pc.set((p) => void p.top.push({ pid: 66, mb: 8300, name: "game" }));
  const s = await ask(u, "make_picture", { description: "Later perhaps" });
  expect(s.out).toContain("is not made yet: another program uses the graphics card");
  expect((await call("pictures", { uid: u })).at(-1).state).toBe("ask");
  pc.set((p) => void (p.top = []));
}, 20000);
test("a local agent asks for one: its own model goes for that, comes back, and the same turn ends as if nothing had been", async () => {
  await call("modelServerFind");
  const v = (await start(
    "local",
    "do " + JSON.stringify([{ tool: "make_picture", args: { description: "A tree in the wind" } }, { say: "There it is." }]),
    { cwd: work, model: "windows-models/qwen4", confirm: [`trust:${work}`], access: "ask" },
  )) as string;
  await has(v, "There it is.", 20000);
  expect(
    pc
      .get()
      .log.filter((x) => /^(start|end)/.test(x))
      .slice(-5)
      .map((x) => x.replace(/D:\\AI\\scripts\\| --disable-metadata/g, "")),
  ).toEqual(["start llama_start.ps1 cache", "end 8080", "start comfy_start.ps1", "end 8188", "start llama_start.ps1 cache"]);
  const [s] = await steps(v);
  expect(s.out).toContain("Picture 1 is made");
  expect(s.out).not.toContain("shows it to you");
  expect(llama.chats.at(-1)!.messages.at(-1).content).toContain("Picture 1 is made");
  expect((await call("pictures", { uid: v }))[0]).toMatchObject({ by: "Local", state: "ok" });
}, 40000);
