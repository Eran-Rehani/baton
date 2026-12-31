// A conversation becomes a film: the skill that comes with Baton, its tools, the session that makes the film, and what is shown of it.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { filmed } from "../core/filmed.ts";
import { MLX, filmFolder } from "../core/os.ts";
import type { Film, FilmTools, Link } from "../core/types.ts";
import { S, call, data, down, events, home, idle, portOf, start, TOKEN, until, up } from "./harness.ts";

const put = (f: string, s = "x") => {
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, s);
  },
  /** What Baton looks at to know that the tools are there. */
  tools = (dir: string) => {
    for (const f of ["venv/bin/python", "models/kokoro/kokoro-v1_0.pth", "models/whisper-small.en/model.bin", "bin/dvisvgm"])
      put(join(dir, f));
    return dir;
  },
  FILMS = filmFolder(home),
  skill = join(data, "film/explainer-video");
let uid = "";
beforeAll(async () => {
  await up();
  await call("prefs", { reserve: {} });
  uid = await start("claude-1", "Why does a pendulum swing more slowly when it is long?");
  await idle(uid);
}, 20000);
afterAll(down);

test("the skill lies where agents can read it, and they are told of it", async () => {
  expect(existsSync(join(skill, "SKILL.md"))).toBe(true);
  expect(readFileSync(join(skill, "scripts/env.path"), "utf8").trim()).toBe(join(data, "film/tools"));
});
test("without its tools nothing is begun, and nothing is left behind", async () => {
  expect(((await call("filmTools")) as FilmTools).ready).toBe(false);
  expect(call("filmMake", { uid, account: "claude-1" })).rejects.toThrow("not set up");
  expect(existsSync(FILMS)).toBe(false);
});
test("the tools of a skill that is there already are used", async () => {
  const own = join(home, "elsewhere"),
    env = tools(join(own, "env"));
  put(join(own, "skill/explainer-video/SKILL.md"));
  mkdirSync(join(home, ".claude/skills"), { recursive: true });
  symlinkSync(join(own, "skill/explainer-video"), join(home, ".claude/skills/explainer-video"));
  const t: FilmTools = await call("filmTools");
  expect(t).toMatchObject({ ready: true, at: "~/elsewhere/env" });
  const nu = await call("filmMake", {
    uid,
    account: "claude-1",
    about: "Why is a long pendulum slow?",
    viewer: "all",
    length: "short",
    voice: "am_puck",
    ask: false,
  });
  await idle(nu);
  const s = S.get(nu)!,
    dir = join(FILMS, "why-is-a-long-pendulum-slow");
  expect(s).toMatchObject({ cwd: dir, title: "Video: Why is a long pendulum slow?", project: FILMS });
  expect(readFileSync(join(skill, "scripts/env.path"), "utf8").trim()).toBe(env);
  const said = (await call("open", { uid: nu })).items.find((x: any) => x.k === "user").text;
  expect(said).toStartWith("[Baton: a video about a conversation]");
  for (const x of [
    join(skill, "SKILL.md"),
    "- Question: Why is a long pendulum slow?",
    "a curious adult",
    "about one minute",
    "am_puck",
    "go ahead alone",
  ])
    expect(said).toContain(x);
  expect(said).toContain("Why does a pendulum swing more slowly when it is long?");
  expect((await call("boot")).links).toContainEqual(expect.objectContaining({ kind: "film", from: uid, to: nu, data: { dir } }));
});
test("how far it is, and the film with the parts that players ask for", async () => {
  const nu = [...S.values()].find((s) => s.title.startsWith("Video: "))!.uid,
    dir = join(FILMS, "why-is-a-long-pendulum-slow"),
    look = (): Promise<Film> => call("film", { uid: nu }),
    done = (f: string, s: string, ago: number) => {
      put(join(dir, f), s);
      utimesSync(join(dir, f), Date.now() / 1000 - ago, Date.now() / 1000 - ago);
    };
  expect(await call("film", { uid })).toBeNull(); // the conversation itself has none
  expect(await look()).toMatchObject({ dir, step: 0 });
  done("scenes.py", "", 90);
  expect((await look()).step).toBe(1);
  done("out/pendulum_preview.mp4", "draft", 60);
  done("out/pendulum_preview_silent.mp4", "draft", 50);
  expect(await look()).toMatchObject({ step: 4, film: { name: "pendulum_preview.mp4", draft: true } });
  done("out/pendulum.mp4", "0123456789", 30);
  done("out/pendulum_captions.mp4", "with words", 20);
  done("out/pendulum.srt", "1\n00:00:00,500 --> 00:00:02,000\nA pendulum\n", 20);
  expect(await look()).toMatchObject({ step: 5, film: { name: "pendulum.mp4", draft: false, size: 10, captions: true } });
  put(join(dir, "out/pendulum_new.mp4")); // just being written
  expect((await look()).film!.name).toBe("pendulum.mp4");
  const at = `http://127.0.0.1:${portOf()}/film/${encodeURIComponent(nu)}/`,
    get = (f: string, h: Record<string, string> = {}) => fetch(at + f, { headers: { "x-baton-token": TOKEN, ...h } });
  const some = await get("pendulum.mp4", { range: "bytes=2-4" });
  expect([some.status, some.headers.get("content-range"), await some.text()]).toEqual([206, "bytes 2-4/10", "234"]);
  expect(await (await get("pendulum.mp4", { range: "bytes=7-" })).text()).toBe("789");
  expect((await get("pendulum.mp4", { range: "bytes=20-" })).status).toBe(416);
  expect(await (await get("pendulum.vtt")).text()).toContain("00:00:00.500 --> 00:00:02.000");
  symlinkSync(join(home, ".claude/.credentials.json"), join(dir, "out/other.mp4"));
  for (const f of ["other.mp4", "..%2Fscenes.mp4", "nothing.mp4"]) expect((await get(f)).status).toBe(404);
});
test("one answer of a conversation is enough, and a name is not taken twice", async () => {
  const t = await call("open", { uid }),
    answer = t.items.find((x: any) => x.k === "text"),
    nu = await call("filmMake", { uid, account: "claude-1", item: answer.id, about: "Why is a long pendulum slow?" });
  await idle(nu);
  expect(S.get(nu)!.cwd).toBe(join(FILMS, "why-is-a-long-pendulum-slow-2"));
  const said = (await call("open", { uid: nu })).items.find((x: any) => x.k === "user").text;
  expect(said).toContain("### The answer that the film is about");
  expect(said).toContain("wait for the OK");
  expect(call("filmMake", { uid, account: "claude-1", item: "nothing" })).rejects.toThrow("no longer there");
});
test("a more natural voice is fetched on its own, and only where it can run", async () => {
  const t: FilmTools = await call("filmTools"),
    ask = () => call("filmMake", { uid, account: "claude-1", about: "Who speaks here?", voice: "UK_Charlotte" });
  expect(t.ready).toBe(true);
  if (!MLX) {
    expect(t.natural).toBeUndefined();
    await expect(ask()).rejects.toThrow("needs a Mac");
    return;
  }
  expect(t.natural).toBe(false);
  await expect(ask()).rejects.toThrow("not set up yet");
  expect(existsSync(join(FILMS, "who-speaks-here"))).toBe(false);
  const ming = join(data, "film/ming");
  expect(readFileSync(join(skill, "scripts/ming.path"), "utf8").trim()).toBe(ming);
  // A stand-in for the script that fetches 3.5 GB. The folder is a link that leads nowhere, and that is no reason to stop.
  const script = join(skill, "scripts/setup_ming.sh");
  symlinkSync(join(home, "gone"), ming);
  put(script, "echo '== 1/3 packages'; sleep 0.3; echo '== 2/3 model'; echo 'No space left'; exit 1");
  expect(await call("filmSetup", { voice: "UK_Charlotte" })).toMatchObject({ ready: true, natural: false, busy: { of: 3 } });
  const film = () => events.filter((e) => e.t === "film").at(-1)?.film as FilmTools;
  await until(() => film()?.error);
  expect(film()).toMatchObject({ ready: true, natural: false, error: expect.stringContaining("No space left") });
  put(
    script,
    'mkdir -p "$1/venv/bin" "$1/models/ming"; echo "== 1/3 packages"; sleep 0.3; touch "$1/venv/bin/python" "$1/models/ming/model.safetensors"; echo "== 3/3 test"',
  );
  await call("filmSetup", { voice: "UK_Charlotte" });
  await until(() => film().natural && !film().busy);
  expect(film().error).toBeUndefined();
  const nu = await ask();
  await idle(nu);
  const said = (await call("open", { uid: nu })).items.find((x: any) => x.k === "user").text;
  expect(said).toContain('with the voice "UK_Charlotte"');
  expect(said).toContain("The tools are set up.");
});
test("who goes on with the work goes on with the film", () => {
  const l = (kind: Link["kind"], from: string, to: string, data?: any): Link => ({ id: from + to, kind, from, to, at: 1, data });
  expect(filmed([l("film", "a", "b", { dir: "/f" }), l("goOn", "b", "c"), l("handoff", "c", "d")], "d")).toEqual({ dir: "/f" });
  expect(filmed([l("film", "a", "b", { dir: "/f" }), l("check", "b", "c")], "c")).toBeUndefined();
});
test("every script of the skill can be read by the bash of a Mac, and nothing in it is somebody's own", () => {
  const at = join(import.meta.dir, "../skills/explainer-video");
  for (const f of ["env.sh", "needs.sh", "setup.sh", "setup_ming.sh", "fetch_models.sh", "video"]) {
    const r = Bun.spawnSync(["/bin/bash", "-n", join(at, "scripts", f)]);
    expect([f, r.exitCode]).toEqual([f, 0]);
  }
  for (const f of readdirSync(at, { recursive: true }) as string[]) expect(f).not.toMatch(/__pycache__|DS_Store|(env|ming)\.path/);
});
