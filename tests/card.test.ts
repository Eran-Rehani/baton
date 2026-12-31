// One graphics card for text and pictures: Baton starts and ends the text models of the PC itself, nobody is cut off in the middle, and what
// Baton did not start stays.
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { startComfy, type FakeComfy } from "./fake-comfy.ts";
import { startModels, type FakeModel, type Models } from "./fake-model.ts";
import { pcAt } from "./fake-pc.ts";
import { fakeSsh } from "./fake-ssh.ts";
import { S, call, down, extra, h, has, home, start, until, up } from "./harness.ts";
import { SLOW } from "./slow.ts";

let comfy: FakeComfy, llama: Models, ollama: Models, tick: Timer;
const pc = pcAt(home),
  work = join(h.wb, "projects/local"),
  /** The server has the model whose script runs, under the name of its file. */ there: FakeModel[] = [],
  FILE: Record<string, string> = {
    "llama_start.ps1": "Qwen4-35B-A3B-GSQ-RCO-IQ3_XXS.gguf",
    "muse_start.ps1": "Muse-Glimmer-1.5-30B-IQ3_XXS.gguf",
  };
beforeAll(async () => {
  mkdirSync(work, { recursive: true });
  comfy = startComfy();
  llama = await startModels("openai", there, { window: 32768 });
  ollama = await startModels("ollama", [{ id: "small:7b", size: "7B" }]);
  pc.set((p) => Object.assign(p.real, { 8188: comfy.port, 8080: llama.port, 11434: ollama.port }));
  tick = setInterval(() => {
    const f = FILE[pc.get().now?.["8080"] || ""];
    there.splice(0, there.length, ...(f ? [{ id: f }] : []));
  }, 15);
  // A port on which nothing listens: the tests do not look for model servers on this Mac.
  Object.assign(extra, fakeSsh(home), { BATON_MODEL_PORTS: "9", BATON_SECOND: "30", BATON_TUNNEL_IDLE: "4000" });
  await up();
}, 20000);
afterAll(async () => {
  clearInterval(tick);
  await down();
  for (const s of [comfy, llama, ollama]) s.stop();
});
beforeEach(() => pc.set((p) => Object.assign(p, { log: [], top: [{ pid: 4, mb: 420, name: "dwm" }], used: undefined })));
const Q = "windows-models/qwen4",
  M = "windows-models/muse",
  chat = (prompt: string, model = Q) => start("local", prompt, { cwd: work, model, confirm: [`trust:${work}`] }) as Promise<string>,
  /** What has begun and ended on the PC, in order. */ log = () =>
    pc
      .get()
      .log.filter((x) => /^(start|end)/.test(x))
      .map((x) => x.replace("D:\\AI\\scripts\\", "")),
  picture = async (uid: string, text: string, state = "ok") => {
    const n = await call("pictureMake", { uid, text }),
      t = Date.now();
    for (;;) {
      const p = (await call("pictures", { uid })).find((x: any) => x.n === n);
      if (p.state === state) return p;
      if (Date.now() - t > 9000 * SLOW) throw new Error(`${text}: ${JSON.stringify(p)}`);
      await Bun.sleep(20);
    }
  };
let u = "";

test("Find knows the text models of the PC by their scripts, although none of them runs", async () => {
  expect((await call("modelServerFind")).found).toBe(1);
  expect(pc.get().log).toEqual(["present"]);
  const [s] = await call("modelServers");
  expect(s).toMatchObject({ id: "windows-models", name: "llama.cpp", port: 8080, auto: true });
  const c = (await call("boot")).caps.local;
  expect(c.models.map((m: any) => [m.id, m.name, m.group])).toEqual([
    [Q, "Qwen4 35B", "Windows PC"],
    [M, "Muse Glimmer 30B", "Windows PC"],
  ]);
});
test("the first message starts the model; the session is there before that and says what one waits for", async () => {
  pc.set((p) => void (p.slow = 500));
  llama.knobs.boots = Date.now() + 1500; // the port stands before the model is loaded
  const said = new Set<string>();
  u = await chat("good morning");
  const t = setInterval(() => said.add(S.get(u)?.statusText), 10);
  await has(u, "You said good morning", 12000);
  clearInterval(t);
  pc.set((p) => void (p.slow = 0));
  expect([...said]).toContain("Qwen4 35B is started, which takes about 15 s");
  expect(log()).toEqual(["start llama_start.ps1 cache"]);
  expect(llama.chats[0].model).toBe(FILE["llama_start.ps1"]);
  expect(S.get(u).model).toBe(Q);
}, 20000);
test("a picture makes the text model go, and the next message brings it back; the conversation is the same", async () => {
  const p = await picture(u, "a boat");
  expect(log()).toEqual(["end 8080", "start comfy_start.ps1 --disable-metadata"]);
  expect(p.state).toBe("ok");
  await call("send", { uid: u, text: "and now words" });
  await has(u, "You said and now words", 12000);
  expect(log().slice(2)).toEqual(["end 8188", "start llama_start.ps1 cache"]);
  expect(JSON.stringify(llama.chats.at(-1)!.messages)).toContain("good morning");
  expect(JSON.stringify(llama.chats.at(-1)!.messages)).not.toContain("a boat");
}, 25000);
test("a picture waits until the answer is finished, and does not cut it off", async () => {
  await call("send", { uid: u, text: "slow story" });
  await until(() => llama.open() > 0);
  const n = await call("pictureMake", { uid: u, text: "patience" });
  await Bun.sleep(400);
  expect((await call("pictures", { uid: u })).find((x: any) => x.n === n).say).toBe("Waiting until the text model has finished its answer");
  expect(log()).toEqual([]);
  expect(S.get(u).status).toBe("working");
  await call("interrupt", { uid: u });
  const t = Date.now();
  while ((await call("pictures", { uid: u })).find((x: any) => x.n === n).state !== "ok" && Date.now() - t < 9000) await Bun.sleep(20);
  expect(log()).toEqual(["end 8080", "start comfy_start.ps1 --disable-metadata"]);
}, 25000);
test("another model takes the place of the first one", async () => {
  await call("configure", { uid: u, set: { model: M } });
  await call("send", { uid: u, text: "who are you" });
  await has(u, "You said who are you", 12000);
  expect(log().at(-1)).toBe("start muse_start.ps1 draft");
  expect(llama.chats.at(-1)!.model).toBe(FILE["muse_start.ps1"]);
}, 20000);
test("when the session sleeps, the card is free again", async () => {
  await call("release", { uid: u });
  await until(() => log().at(-1) === "end 8080", 6000);
  expect(Object.keys(pc.get().procs)).toEqual([]);
}, 12000);
test("a game holds the card: the agent asks like for anything else, and goes on only with a yes", async () => {
  pc.set((p) => void p.top.push({ pid: 66, mb: 8300, name: "game" }));
  await call("send", { uid: u, text: "are you there" });
  const p = await until(() => S.get(u)?.pending[0], 9000).catch(async (e) => {
    throw new Error(
      `${e.message} ${JSON.stringify([log(), S.get(u).status, S.get(u).statusText, (await call("open", { uid: u })).items.slice(-3), pc.get().procs])}`,
    );
  });
  expect(p.title).toBe("The graphics card of the PC is in use");
  expect(p.detail).toBe("game.exe holds 8.1 of 12 GB. A text model needs about 10 GB. Baton did not start this, so it does not end it.");
  await call("answer", { uid: u, id: p.id, answer: { choice: "deny" } });
  await until(() => S.get(u)?.status !== "working" && !S.get(u)?.pending.length);
  expect(log()).toEqual([]);
  await call("send", { uid: u, text: "and now" });
  const q = await until(() => S.get(u)?.pending[0], 9000);
  await call("answer", { uid: u, id: q.id, answer: { choice: "allow" } });
  await has(u, "You said and now", 12000);
  expect(log()).toEqual(["start muse_start.ps1 draft"]);
}, 30000);
test("a text model that the owner has started is used and never ended; for a picture Baton asks, for another model it says so", async () => {
  await call("release", { uid: u });
  await until(() => log().at(-1) === "end 8080");
  pc.foreign(8080, "llama-server", 10100, "muse_start.ps1");
  pc.set((p) => void (p.log = []));
  await call("send", { uid: u, text: "by hand" });
  await has(u, "You said by hand", 12000);
  expect(log()).toEqual([]);
  const n = await call("pictureMake", { uid: u, text: "not now" }),
    t = Date.now();
  let p: any;
  while ((p = (await call("pictures", { uid: u })).find((x: any) => x.n === n)).state !== "ask" && Date.now() - t < 9000)
    await Bun.sleep(20);
  expect(p.say).toStartWith("A text model (llama-server) holds 9.9 of 12 GB.");
  await call("configure", { uid: u, set: { model: Q } });
  await call("send", { uid: u, text: "the other one" });
  const at = Date.now();
  let last = "";
  while (!last.includes("Baton did not start it. Choose that one, or end it there first") && Date.now() - at < 9000) {
    await Bun.sleep(30);
    last = JSON.stringify((await call("open", { uid: u })).items.at(-1));
  }
  expect(last).toContain("Another model runs on Windows PC");
  await call("release", { uid: u });
  await Bun.sleep(300);
  expect(Object.keys(pc.get().procs)).toEqual(["8080"]);
  expect(log()).toEqual([]);
  pc.set((x) => void (x.procs = {}));
}, 30000);
test("Ollama on the PC goes on, but the model that it had loaded for Baton makes room", async () => {
  pc.foreign(11434, "ollama", 300);
  const id = await call("modelServerAdd", { place: "windows", port: 11434 }),
    o = await chat("hello", `${id}/small:7b`);
  await has(o, "You said hello", 9000);
  expect([...ollama.loaded.keys()]).toEqual(["small:7b"]);
  await picture(o, "a tree");
  expect([...ollama.loaded.keys()]).toEqual([]);
  await call("send", { uid: o, text: "again" });
  await has(o, "You said again", 9000);
  expect(log()).toEqual(["start comfy_start.ps1 --disable-metadata", "end 8188"]);
  expect(Object.keys(pc.get().procs)).toEqual(["11434"]);
}, 30000);
