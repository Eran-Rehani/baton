// The real window of Linux, led through its own door (`drive` in shell/linux/baton.py): it starts the core, shows the page, hears its keys, tells the owner
// something, brings back a core that has died, gives way to a newer version, and ends when it should. In a home folder of its own and with pretend
// data. Needs a build (bun scripts/linux/build.ts) or an installed Baton, a screen (scripts/test.sh has one: xvfb) and dbus-run-session.
// Run: bun tests/native-linux.ts [folder with the program, for example /usr/lib/baton] [--shot picture.png]
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { claudeSession, makeHome } from "./home.ts";

if (process.platform !== "linux") throw new Error("This is for the window of Linux");
if (!process.env.DBUS_SESSION_BUS_ADDRESS || !process.env.BATON_IN_BUS) {
  // A bus of its own, so that nothing reaches the desktop of whoever runs this.
  const p = Bun.spawnSync(["dbus-run-session", "--", process.execPath, "run", import.meta.path, ...process.argv.slice(2)], {
    env: { ...process.env, BATON_IN_BUS: "1" },
    stdout: "inherit",
    stderr: "inherit",
  });
  process.exit(p.exitCode ?? 1);
}
const arg = process.argv.slice(2),
  shot = arg.includes("--shot") ? arg[arg.indexOf("--shot") + 1] : "",
  given = arg.find((a, i) => !a.startsWith("--") && arg[i - 1] !== "--shot"),
  from = given || join(import.meta.dir, `../dist/linux/root/${process.arch}/usr/lib/baton`),
  home = mkdtempSync("/var/tmp/baton-native-"),
  prog = join(home, "program"),
  data = join(home, ".local/share/baton"),
  dir = join(home, "drive");
if (!existsSync(join(from, "baton-core"))) throw new Error(`No build in ${from}`);
cpSync(from, prog, { recursive: true });
mkdirSync(dir);
const h = makeHome(home, process.execPath, { fakeClaude: true });
cpSync(join(home, "Library/Application Support/Baton"), data, { recursive: true }); // the pretend accounts lie where a Mac has them

let bad = 0,
  n = 0,
  win: Bun.Subprocess;
const ok = (what: string, v: unknown, more: unknown = "") => {
    if (!v) bad++;
    console.log(`${v ? "✓" : "✗ FAILED"} ${what}${v ? "" : ` ${JSON.stringify(more)?.slice(0, 500)}`}`);
  },
  until = async (f: () => unknown, ms = 15_000) => {
    for (const t = Date.now(); Date.now() - t < ms; await Bun.sleep(40)) {
      const v = await f();
      if (v) return v as any;
    }
    return null;
  },
  /** One step for the window; its answer. */
  go = async (js: string): Promise<string> => {
    const i = ++n;
    writeFileSync(join(dir, `${i}.tmp`), js);
    await Bun.$`mv ${join(dir, `${i}.tmp`)} ${join(dir, `${i}.js`)}`;
    const f = join(dir, `${i}.out`);
    if (!(await until(() => existsSync(f), 25_000))) throw new Error(`no answer to: ${js.slice(0, 120)}`);
    return readFileSync(f, "utf8");
  },
  state = async () => JSON.parse(await go("native:state")),
  opened = () => (existsSync(join(dir, "opened.log")) ? readFileSync(join(dir, "opened.log"), "utf8") : ""),
  core = () => (existsSync(join(data, "core.json")) ? JSON.parse(readFileSync(join(data, "core.json"), "utf8")) : null),
  alive = (pid: number) => existsSync(`/proc/${pid}`) && !/^State:\s+Z/m.test(readFileSync(`/proc/${pid}/status`, "utf8")),
  open = (...a: string[]) => {
    for (let i = 0; i < 400; i++) for (const e of ["js", "out"]) rmSync(join(dir, `${i}.${e}`), { force: true });
    n = 0;
    win = Bun.spawn([join(prog, "baton"), ...a], {
      env: {
        ...{
          PATH: `${home}:/usr/bin:/bin`,
          HOME: home,
          USER: "someone",
          LANG: "en_US.UTF-8",
          DISPLAY: process.env.DISPLAY!,
          BATON_GRACE: "1500",
        },
        ...{ BATON_SELFTEST: `drive:${dir}`, BATON_TAILSCALE: join(home, "none"), BATON_CLAUDE_PROBE: "off", BATON_NAMES: "0" },
        ...{ BATON_SECRETS: join(home, "secrets.json"), DBUS_SESSION_BUS_ADDRESS: process.env.DBUS_SESSION_BUS_ADDRESS! },
        ...Object.fromEntries(["XDG_RUNTIME_DIR", "XAUTHORITY"].flatMap((k) => (process.env[k] ? [[k, process.env[k]!]] : []))),
        ...{ WEBKIT_DISABLE_COMPOSITING_MODE: process.env.WEBKIT_DISABLE_COMPOSITING_MODE || "" },
      },
      stdout: "ignore",
      stderr: process.env.BATON_LOUD ? "inherit" : "ignore",
    });
  },
  ready = () => until(async () => ((await state()).loaded ? true : (await Bun.sleep(100), false)), 25_000);
const press = (key: string, code: string, o: object = {}) =>
  `document.dispatchEvent(new KeyboardEvent("keydown", ${JSON.stringify({ key, code, bubbles: true, cancelable: true, ...o })})); await new Promise((r) => setTimeout(r, 250));`;

try {
  claudeSession(home, ".claude", h.wb, { title: "A session from before", ago: 30, turns: [{ ask: "Hello there", say: "Hello." }] });
  const t0 = Date.now();
  open();
  ok("the window starts the core and shows the page", await ready(), await state().catch(String));
  console.log(`  (${((Date.now() - t0) / 1000).toFixed(1)} s from the start to a page that works)`);
  const first = await state();
  ok("the page is that of its own core, and the line to it stands", first.ours && first.link && first.core === core().pid, first);
  ok(
    "no second core can work with the same files",
    Bun.spawnSync(["/usr/bin/flock", "-n", join(data, "core.lock"), "true"]).exitCode === 1,
    "core.lock is free",
  );
  const look = JSON.parse(
    await go(
      `return JSON.stringify({ cls: document.documentElement.className, text: document.body.innerText, titles: [...document.querySelectorAll("[title]")].map((e) => e.title).join("|"), font: getComputedStyle(document.body).fontFamily })`,
    ),
  );
  ok("it is the interface of Linux", look.cls.includes("gtk") && !look.cls.includes("native"), look.cls);
  ok(
    "it speaks of Ctrl and of this computer, not of ⌘ and a Mac",
    /Ctrl\+K/.test(look.text) && !/[⌘⌥⇧⌃]|\bMac\b|Finder/.test(look.text + look.titles),
    look.titles.match(/.{0,40}([⌘⌥⇧⌃]|\bMac\b|Finder).{0,40}/)?.[0],
  );
  ok(
    "a session from before is there",
    await until(async () => (await go(`return document.querySelector(".side").innerText`)).includes("A session from before"), 10_000),
  );

  // Keys, also with Hebrew switched on.
  // What closes leaves a copy behind that fades for a moment.
  const palette = `return String([...document.querySelectorAll(".pal")].some((e) => !e.closest("[inert]")))`,
    closed =
      press("Escape", "Escape") +
      `document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); await new Promise((r) => setTimeout(r, 200));`;
  ok("Ctrl+K searches", (await go(press("k", "KeyK", { ctrlKey: true }) + palette)) === "true");
  await go(closed);
  ok("and so it does with Hebrew switched on", (await go(press("ל", "KeyK", { ctrlKey: true }) + palette)) === "true");
  await go(closed);
  ok(
    "Escape closes it",
    (await go(palette)) === "false",
    await go(
      `const p = document.querySelector(".pal"); return [document.activeElement?.tagName, document.activeElement?.className, p?.outerHTML.slice(0, 300), document.querySelectorAll(".veil").length].join(" | ")`,
    ),
  );
  ok("AltGr is no order", (await go(press("k", "KeyK", { ctrlKey: true, altKey: true }) + palette)) === "false");
  ok("F9 puts the list away", (await go(press("F9", "F9") + `return String(!!document.querySelector(".app.solo"))`)) === "true");
  await go(press("F9", "F9"));
  ok(
    "Ctrl+5 leads to the machines",
    /This computer/.test(
      await go(
        press("5", "Digit5", { ctrlKey: true }) +
          `await new Promise((r) => setTimeout(r, 1200)); return document.querySelector(".page, .view").innerText`,
      ),
    ),
  );
  ok(
    "Ctrl+N begins a session",
    (await go(press("n", "KeyN", { ctrlKey: true }) + `return String(!!document.querySelector(".sheet textarea"))`)) === "true",
  );
  await go(closed);

  // What the page asks of the window.
  await go(
    `webkit.messageHandlers.baton.postMessage({ m: "openUrl", url: "https://example.org/a?b=c" }); webkit.messageHandlers.baton.postMessage({ m: "openUrl", url: "file:///etc/passwd" }); return ""`,
  );
  await go(`location.href = "https://example.org/away"; await new Promise((r) => setTimeout(r, 400)); return ""`);
  ok(
    "pages open in the browser, files do not, and the window stays where it is",
    opened() === "open https://example.org/a?b=c\nopen https://example.org/away\n" && (await state()).ours,
    opened(),
  );
  const call = (m: string, p = "{}") =>
    `return await new Promise((ok) => { const b = window.baton, r = b.reply; b.reply = (i, v) => { if (i === 990001) { b.reply = r; ok(String(v)); } else r(i, v); }; webkit.messageHandlers.baton.postMessage({ m: ${JSON.stringify(m)}, id: 990001, ...${p} }); })`;
  ok(
    "it answers what the page asks",
    (await go(call("diskState"))) === "on" &&
      JSON.parse(await go(call("remoteState"))).configured === false &&
      ["on", "off"].includes(await go(call("loginItem"))),
  );
  await go(`webkit.messageHandlers.baton.postMessage({ m: "theme", theme: "dark" }); return ""`);
  ok("the bar of the window follows the page into the dark", (await state()).dark === true);
  await go(`webkit.messageHandlers.baton.postMessage({ m: "theme", theme: "light" }); return ""`);

  // The core speaks to the window.
  const told = Bun.spawnSync([join(prog, "baton"), "core", "notify", "--title", "The run is done", "--body", "It converged"], {
    env: { HOME: home, PATH: "/usr/bin:/bin", USER: "someone" },
  });
  ok("a script tells the owner something", told.exitCode === 3 && (await until(() => opened().includes("notice The run is done"))), [
    told.exitCode,
    told.stderr.toString(),
    opened(),
  ]);

  // From outside the window.
  await go("native:start");
  ok(
    "quick entry begins a session with the text",
    (await go(`await new Promise((r) => setTimeout(r, 600)); return document.querySelector(".sheet textarea")?.value || ""`)) ===
      "Compare the two runs",
  );
  await go(closed);
  ok("or keeps an idea", (await go("native:keep")) === "kept");
  mkdirSync(join(home, "a folder"));
  await go(`native:open ${join(home, "a folder")}`);
  ok(
    "a folder opens a session there",
    /a folder/.test(await go(`await new Promise((r) => setTimeout(r, 700)); return document.querySelector(".sheet")?.innerText || ""`)),
  );
  await go(closed);
  if (shot) Bun.spawnSync(["import", "-window", "root", shot]);

  // The core dies: it is started again, and the page comes back.
  const was = core().pid;
  process.kill(was, "SIGKILL");
  ok(
    "a core that has died is started again",
    await until(async () => core()?.pid !== was && core() && (await state()).link && (await state()).loaded, 25_000),
    [was, core()],
  );
  // An update was installed while Baton is open. The window that opens next brings the new core.
  const old = core().pid,
    b = JSON.parse(readFileSync(join(prog, "build.json"), "utf8"));
  await go("native:close");
  ok("closed without an icon in the top bar, the window ends", (await until(() => win.exitCode !== null, 8000)) !== null);
  ok("the core goes on for a moment", alive(old));
  writeFileSync(join(prog, "build.json"), JSON.stringify({ ...b, built: b.built + 1 }));
  open();
  await ready();
  ok("after an update the old core gives way when nobody works", !alive(old) && (await state()).link, [old, core()]);
  writeFileSync(join(prog, "build.json"), JSON.stringify(b));
  const last = core().pid;
  await go("native:quit");
  ok(
    "Quit ends the window and the core",
    (await until(() => win.exitCode !== null, 9000)) !== null && (await until(() => !alive(last), 9000)),
  );
  // Without a window and without a reason nothing goes on.
  open("--background");
  const bg = await until(() => core() && alive(core().pid) && core().pid !== last && core().pid, 15_000);
  ok("in the background there is a core and no window", bg && !(await state()).seen, await state());
  win!.kill("SIGTERM");
  ok("without a window and without work the core ends by itself", await until(() => !alive(bg), 9000));
} catch (e) {
  ok((e as Error).message, false);
} finally {
  win!?.kill("SIGKILL");
  const c = core();
  if (c && alive(c.pid)) process.kill(c.pid, "SIGKILL");
  if (!process.env.BATON_KEEP_HOME) rmSync(home, { recursive: true, force: true });
}
console.log(bad ? `${bad} failed` : "All of it works");
process.exit(bad ? 1 : 0);
