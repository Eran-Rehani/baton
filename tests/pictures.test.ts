// Making pictures on the PC: the real core, a scripted ComfyUI, and a scripted PC with one graphics card.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { png, sizeOf, startComfy, type FakeComfy } from "./fake-comfy.ts";
import { pcAt } from "./fake-pc.ts";
import { fakeSsh } from "./fake-ssh.ts";
import { S, TOKEN, call, data, down, events, extra, h, has, home, idle, items, portOf, restart, start, until, up } from "./harness.ts";

let comfy: FakeComfy, u: string;
const pc = pcAt(home),
  shelf = (x = u) => join(data, "pictures", x.replace(/[^\w.-]+/g, "_"));
beforeAll(async () => {
  comfy = startComfy();
  pc.set((p) => void (p.real[8188] = comfy.port));
  Object.assign(extra, fakeSsh(home), {
    BATON_SECOND: "30",
    BATON_MINUTE: "4000",
    BATON_OSA: join(home, "osascript"),
  });
  writeFileSync(join(home, "osascript"), `#!/bin/sh\nfor a; do l="$a"; done\necho "$l" > "${home}/copied"\n`, { mode: 0o755 });
  await up();
  u = await start("claude-1", "Draw something");
  await has(u, "You said Draw something");
}, 20000);
afterAll(async () => {
  await down();
  comfy.stop();
});
beforeEach(async () => {
  pc.on();
  pc.set((p) => {
    p.top = [{ pid: 4, mb: 420, name: "dwm" }];
    p.broken = p.used = undefined;
  });
});
const list = (x = u) => call("pictures", { uid: x }) as Promise<any[]>,
  one = async (n: number, x = u) => (await list(x)).find((p) => p.n === n),
  make = (w: any, x = u) => call("pictureMake", { uid: x, ...w }) as Promise<number>,
  /** Until nothing more happens to it by itself. */ done = async (n: number, x = u, ms = 9000) => {
    const t = Date.now();
    for (;;) {
      const p = await one(n, x);
      if (p && !["wait", "work", "lost"].includes(p.state)) return p;
      if (Date.now() - t > ms) throw new Error(`picture ${n}: ${JSON.stringify(p)}`);
      await Bun.sleep(20);
    }
  },
  why = (p: Promise<any>) =>
    p.then(
      (r) => "allowed: " + JSON.stringify(r),
      (e: any) => e.message,
    ),
  get = (path: string) => fetch(`http://127.0.0.1:${portOf()}${path}`, { headers: { "x-baton-token": TOKEN } });

describe("a new picture", () => {
  test("is made from words, with what one waits for in words, and lies here without anything hidden in it", async () => {
    comfy.knobs.metadata = true; // a server that writes the request into its files
    pc.set((p) => void (p.slow = 400)); // a real one takes 15 s to start
    expect((await call("boot")).paints).toBe(true);
    await call("open", { uid: u });
    const n = await make({ text: "A lighthouse on a cliff", shape: "landscape", style: "softwatercolor" });
    expect(n).toBe(1);
    await until(() => S.get(u)?.paints === 1);
    const p = await done(1);
    expect(p).toMatchObject({
      state: "ok",
      how: "new",
      model: "krea",
      w: 1216,
      h: 832,
      style: "softwatercolor",
      text: "A lighthouse on a cliff",
    });
    expect(p.ms).toBeGreaterThan(50);
    expect(p.say).toBeUndefined();
    await until(() => !S.get(u)?.paints);
    const f = comfy.flow();
    expect(f[4].inputs.text).toBe("A lighthouse on a cliff, art deco watercolor style");
    expect(f[10].inputs).toMatchObject({ lora_name: "krea2_softwatercolor.safetensors", strength_model: 0.8 });
    // What the window heard on the way.
    const said = events.filter((e) => e.t === "pictures" && e.uid === u).flatMap((e) => e.list);
    expect([...new Set(said.map((x) => x.say).filter(Boolean))]).toEqual(
      expect.arrayContaining(["Starting the picture server, about 15 s", "Krea 2 gets ready", "Krea 2 paints"]),
    );
    expect(said.some((x) => x.step?.[1] === 8)).toBe(true);
    expect(said.some((x) => x.done?.includes("The picture server runs"))).toBe(true);
    // The file as it came had the request in it, and as from a camera a place. Nothing of that is left.
    const raw = [...comfy.disk].find(([k]) => k.startsWith("output/baton/"))![1].toString("latin1");
    expect(raw).toContain("lighthouse");
    const mine = readFileSync(join(shelf(), "1.png"));
    expect(mine.toString("latin1")).not.toMatch(/lighthouse|GPS|tEXt|eXIf/);
    expect(sizeOf(mine)).toEqual({ w: 1216, h: 832 });
    for (const x of ["", "1.png", "1.jpg", "list.json"]) expect(statSync(join(shelf(), x)).mode & 0o77).toBe(0);
    comfy.knobs.metadata = false;
    pc.set((p) => void (p.slow = 0));
  }, 15000);
  test("the server was started without the hidden text, and nothing of the picture stays on the PC", async () => {
    await until(() => pc.get().deleted.length > 0);
    const p = await one(1);
    expect(pc.get().log.slice(0, 2)).toEqual(["look", "start D:\\AI\\scripts\\comfy_start.ps1 --disable-metadata"]);
    expect(pc.get().deleted).toEqual([`D:\\AI\\output\\baton\\${p.id}_00001_.png`]);
    expect(comfy.asked.filter((x) => x.path === "/history").map((x) => x.body)).toEqual([{ delete: [p.id] }]);
  });
  test("the next one needs no new look at the PC; every choice reaches the right model", async () => {
    const before = pc.get().log.filter((x) => x !== "after 8188" && x !== "sweep").length,
      n = await make({ text: "A sign that says OPEN", model: "flux", shape: "tall", style: "retroanime" });
    expect(await done(n)).toMatchObject({ state: "ok", model: "flux", w: 768, h: 1344 });
    expect((await one(n)).style).toBeUndefined(); // the styles belong to Krea
    expect(comfy.flow()[7].inputs).toMatchObject({ steps: 15, sampler_name: "er_sde" });
    expect(pc.get().log.filter((x) => x !== "after 8188" && x !== "sweep").length).toBe(before);
    await call("prefs", { pictures: { ...(await call("boot")).prefs.pictures, large: true, helper: true, make: "flux" } });
    const a = await make({ text: "small words" }),
      b = await make({ text: "large", model: "krea", shape: "square", style: "" });
    expect(await done(a)).toMatchObject({ w: 1024, h: 1024 }); // FLUX has no large ones
    expect(await done(b)).toMatchObject({ w: 2048, h: 2048 });
    const f = comfy.asked.filter((x) => x.path === "/prompt").at(-2)!.body.prompt;
    expect(f[4].inputs.text).toEqual(["11", 0]);
    expect(f[11].inputs.prompt).toBe("TARGET CANVAS: 1:1\nsmall words");
    await call("prefs", { pictures: { ...(await call("boot")).prefs.pictures, large: false, helper: false, make: "krea" } });
  }, 15000);
  test("what makes no sense is refused before anything begins", async () => {
    expect(await why(make({ text: "  " }))).toBe("Describe the picture");
    expect(await why(make({ text: "x".repeat(4001) }))).toContain("4000 characters");
    expect(await why(make({ text: "x", model: "fibo" }))).toBe("Fibo 2 only changes pictures");
    expect(await why(make({ text: "x", how: "edit", from: 1, model: "krea" }))).toBe("Krea 2 only makes new pictures");
    expect(await why(make({ text: "x", how: "edit", from: 99 }))).toContain("not there any more");
    expect(await why(make({ text: "x" }, "claude-1:nobody"))).toBe("This session no longer exists");
  });
  test("it is shown by its number, small or whole, and only with the key of this start", async () => {
    const at = `/picture/${encodeURIComponent(u)}/1`,
      whole = await get(at),
      small = await get(at + "/s");
    expect([whole.status, whole.headers.get("content-type"), small.headers.get("content-type")]).toEqual([200, "image/png", "image/jpeg"]);
    expect((await fetch(`http://127.0.0.1:${portOf()}${at}`)).status).toBe(401);
    expect((await get(`/picture/${encodeURIComponent(u)}/77`)).status).toBe(404);
    expect((await get(`/picture/${encodeURIComponent("../../x")}/1`)).status).toBe(404);
  });
});

describe("agents hear nothing of it", () => {
  test("it stands in no conversation, no search and no hand-over", async () => {
    expect(JSON.stringify(await items(u))).not.toContain("lighthouse");
    expect(await call("find", { uid: u, q: "lighthouse" })).toEqual([]);
    expect((await call("search", { q: "lighthouse" })).filter((x: any) => x.uid === u)).toEqual([]);
    const n = await call("handoff", { uid: u, account: "claude-2", mode: "brief" });
    await idle(n);
    expect(JSON.stringify(await items(n))).not.toContain("lighthouse");
    expect(await list(n)).toEqual([]);
  }, 12000);
});

describe("when something is in the way", () => {
  test("a game holds the card: the owner is asked, and nothing is ended", async () => {
    pc.set((p) => void (p.log = []));
    await call("pictureServer", { do: "stop" });
    expect(pc.get().procs).toEqual({});
    pc.set((p) => void p.top.push({ pid: 66, mb: 8300, name: "game" }));
    const n = await make({ text: "a red boat" }),
      p = await done(n);
    expect(p.state).toBe("ask");
    expect(p.say).toBe("game.exe holds 8.1 of 12 GB. A picture needs about 10 GB. Baton did not start this, so it does not end it.");
    expect(pc.get().log.filter((x) => /^(start|end)/.test(x))).toEqual(["end 8188"]);
    await call("pictureRetry", { uid: u, n, anyway: true });
    expect((await done(n)).state).toBe("ok");
    expect(pc.get().top.map((x) => x.name)).toContain("game");
  }, 15000);
  test("the desktop and what Windows counts wrongly are not at work; a research job in Linux is, and so is what nobody names", async () => {
    // As the real PC has said it on 25 Dec 2026: one counter of Windows gives the overlay 5.8 TB, and the desktop five times what it has.
    const desk = [
        { pid: 14048, mb: 5827594, all: 86, name: "NVIDIA Overlay" },
        { pid: 2492, mb: 2939, all: 596, name: "dwm" },
        { pid: 9, mb: 90_000, name: "sunshine" },
      ],
      go = async (set: any) => {
        await call("pictureServer", { do: "stop" });
        pc.set((p) => void Object.assign(p, { used: 645, top: desk }, set));
        return done(await make({ text: "a boat in a bottle" }));
      };
    expect((await go({})).state).toBe("ok");
    expect((await go({ top: [{ pid: 2492, mb: 1900, all: 1800, name: "dwm" }] })).state).toBe("ok");
    const linux = await go({ used: 4973, top: [...desk, { pid: 4720, mb: 4334, all: 4530, name: "vmwp" }] });
    expect([linux.state, linux.say]).toEqual([
      "ask",
      "Linux on the PC (WSL), perhaps a research job, holds 4.2 of 12 GB. A picture needs about 10 GB. Baton did not start this, so it does not end it.",
    ]);
    const nobody = await go({ used: 7000, top: [] });
    expect([nobody.state, nobody.say]).toEqual([
      "ask",
      "Another program holds 6.8 of 12 GB. A picture needs about 10 GB. Baton did not start this, so it does not end it.",
    ]);
    for (const x of [linux, nobody]) await call("pictureDrop", { uid: u, n: x.n });
  }, 25000);
  test("a server that the owner has started is used and never ended", async () => {
    await call("pictureServer", { do: "stop" });
    pc.foreign(8188, "python", 8900);
    const n = await make({ text: "a green boat" });
    expect((await done(n)).state).toBe("ok");
    expect(await call("pictureServer", { do: "look" })).toMatchObject({ state: "on", own: false, version: "0.50.0" });
    await call("pictureServer", { do: "stop" });
    expect(Object.keys(pc.get().procs)).toEqual(["8188"]);
    pc.set((p) => void (p.procs = {}));
  }, 15000);
  test("the PC is off, a script does not start, a file is missing, the memory is full: each in plain words, and it can be tried again", async () => {
    pc.off();
    const n = await make({ text: "a blue boat" });
    expect(await done(n)).toMatchObject({ state: "err", say: "Windows PC does not answer. It may be off or asleep" });
    pc.on();
    pc.set((p) => void (p.broken = true));
    await call("pictureRetry", { uid: u, n });
    expect((await done(n)).say).toContain("The picture server on the PC did not start");
    pc.set((p) => void (p.broken = undefined));
    for (const [k, v, say] of [
      ["refuse", "file", "A file that this model needs is not on the PC"],
      ["refuse", "node", "ComfyUI on the PC lacks an extension that this model needs"],
      ["fail", "oom", "The graphics card of the PC is full. Another program may be using it"],
      ["fail", "error", "ComfyUI: shapes do not match"],
    ] as const) {
      (comfy.knobs as any)[k] = v;
      await call("pictureRetry", { uid: u, n });
      expect(await done(n)).toMatchObject({ state: "err", say });
    }
    await call("pictureRetry", { uid: u, n });
    expect((await done(n)).state).toBe("ok");
  }, 25000);
  test("Stop ends this job on the PC and no other one, also while it only waits", async () => {
    comfy.knobs.pace = 150;
    const other = crypto.randomUUID(),
      a = await make({ text: "slow one" }),
      b = await make({ text: "behind it" });
    await until(() => [...comfy.jobs.values()].some((j) => j.state === "in_progress"));
    comfy.jobs.set(other, { id: other, client: "", flow: comfy.flow(), state: "pending", at: 0 });
    expect((await one(b)).state).toBe("wait");
    await call("pictureStop", { uid: u, n: b });
    await call("pictureStop", { uid: u, n: a });
    expect([(await one(a)).state, (await one(b)).state]).toEqual(["stop", "stop"]);
    await until(() => comfy.jobs.get(other)?.state === "in_progress");
    comfy.knobs.pace = 12;
    await until(() => comfy.jobs.get(other)?.state === "completed");
    expect([...comfy.jobs.values()].filter((j) => j.state === "cancelled")).toHaveLength(1);
    await until(() => !S.get(u)?.paints);
    expect(comfy.asked.some((x) => x.path === "/interrupt")).toBe(false);
  }, 15000);
});

describe("nothing that was begun gets lost", () => {
  test("the connection breaks off while it is made: Baton says so and fetches it", async () => {
    comfy.knobs.pace = 80;
    const n = await make({ text: "through the storm" });
    await until(() => [...comfy.jobs.values()].some((j) => j.state === "in_progress"));
    pc.off();
    const t = Date.now();
    while ((await one(n)).state !== "lost" && Date.now() - t < 5000) await Bun.sleep(20);
    expect((await one(n)).say).toContain("The PC goes on");
    pc.on();
    expect((await done(n)).state).toBe("ok");
    comfy.knobs.pace = 12;
    expect(comfy.asked.filter((x) => x.path === "/prompt" && JSON.stringify(x.body).includes("through the storm"))).toHaveLength(1);
  }, 15000);
  test("the line is cut at the very moment of sending: it goes there once more, by itself", async () => {
    comfy.knobs.lose = () => pc.cut();
    const n = await make({ text: "twice sent" });
    expect((await done(n)).state).toBe("ok");
    expect(comfy.asked.filter((x) => x.path === "/prompt" && JSON.stringify(x.body).includes("twice sent"))).toHaveLength(1);
  }, 15000);
  test("one that fails leaves nothing on the PC either, also not the picture that was to be changed", async () => {
    pc.set((p) => void (p.deleted = []));
    comfy.knobs.fail = "error";
    const n = await make({ how: "edit", from: 1, text: "make it blue" }),
      p = await done(n);
    expect(p.state).toBe("err");
    await until(() => pc.get().deleted.includes(`D:\\AI\\input\\baton\\${p.id}.png`));
  }, 15000);
  test("Baton is closed in the middle, and ComfyUI starts anew: the finished file is still found", async () => {
    comfy.knobs.pace = 80;
    const n = await make({ text: "over the restart" });
    await until(() => [...comfy.jobs.values()].some((j) => j.state === "in_progress"));
    expect((await call("status")).paints).toBe(1);
    await restart(); // it ends in the usual way, and leaves the server to its work
    expect(Object.keys(pc.get().procs)).toEqual(["8188"]);
    await until(() => [...comfy.jobs.values()].every((j) => j.state !== "in_progress"));
    comfy.knobs.pace = 12;
    comfy.forget();
    expect((await done(n)).state).toBe("ok");
    expect(existsSync(join(shelf(), `${n}.png`))).toBe(true);
  }, 20000);
});

test("after some time without a picture the server on the PC ends, and one that Baton does not know any more stays", async () => {
  await call("prefs", { pictures: { ...(await call("boot")).prefs.pictures, idle: 1 } });
  const n = await make({ text: "the last one" });
  await done(n);
  expect(Object.keys(pc.get().procs)).toEqual(["8188"]);
  await until(() => pc.get().log.at(-1) === "end 8188", 9000);
  expect(Object.keys(pc.get().procs)).toEqual([]);
  await call("prefs", { pictures: { ...(await call("boot")).prefs.pictures, idle: 5 } });
}, 20000);

test("pictures go with their session and come back with it; saving, copying and dropping", async () => {
  await call("pictureCopy", { uid: u, n: 1 });
  expect(readFileSync(join(home, "copied"), "utf8").trim()).toBe(join(shelf(), "1.png"));
  const saved = await call("pictureSave", { uid: u, n: 1 }),
    twice = await call("pictureSave", { uid: u, n: 1 });
  expect(saved).toBe(join(home, "Downloads/A lighthouse on a cliff 1.png"));
  expect(twice).toBe(join(home, "Downloads/A lighthouse on a cliff 1 (2).png"));
  expect(readFileSync(saved).toString("latin1")).not.toContain("tEXt");
  const last = (await list()).at(-1).n;
  await call("pictureDrop", { uid: u, n: last });
  expect((await list()).some((p) => p.n === last)).toBe(false);
  expect(readdirSync(shelf()).some((f) => f.startsWith(`${last}.`))).toBe(false);
  expect((await call("deleteLook", { uids: [u] })).pictures).toBe((await list()).filter((p) => p.state === "ok").length);
  const had = readdirSync(shelf()).sort(),
    r = await call("delete", { uids: [u] });
  expect(r.gone).toBe(1);
  expect(existsSync(shelf())).toBe(false);
  expect(await list()).toEqual([]);
  await call("binBack", { id: r.kept });
  await until(() => S.has(u));
  expect(readdirSync(shelf()).sort()).toEqual(had);
  expect((await list()).length).toBeGreaterThan(5);
}, 15000);
void [h, png, rmSync];
