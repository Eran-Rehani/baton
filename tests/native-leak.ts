// What WebKit forgets to give back. On 28 Dec 2026 the window of Baton held 1 GB of pictures of conversations that nobody saw any more: when what
// scrolls grows beyond 2048 points, WebKit makes another layer for it and never lets go of the first (macOS 26). The rule beside `.page` in
// ui/styles/frame.css avoids that. Here every area that scrolls grows and shrinks, and what is left behind is counted. Nothing comes to the screen.
// Needs a fresh scripts/build-ui.sh. Run: bun tests/native-leak.ts [address of a demo that runs already]
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "baton-leak-")),
  TIMES = 6,
  /** Less than one layer that is lost. */ LIMIT = 12;
let fails = 0;
const lines = (s: ReadableStream<Uint8Array>) => {
  const r = s.getReader(),
    d = new TextDecoder();
  let rest = "";
  return async () => {
    while (!rest.includes("\n")) {
      const { value, done } = await r.read();
      if (done) throw new Error("ended: " + rest);
      rest += d.decode(value, { stream: true });
    }
    const n = rest.indexOf("\n"),
      l = rest.slice(0, n);
    rest = rest.slice(n + 1);
    return l;
  };
};

const c = Bun.spawnSync(["swiftc", "-O", join(import.meta.dir, "leak.swift"), "-o", join(dir, "leak")], { stderr: "pipe" });
if (c.exitCode) throw new Error(String(c.stderr));
const demo = process.argv[2]
    ? null
    : Bun.spawn([process.execPath, "run", join(import.meta.dir, "demo.ts"), "120"], { stdout: "pipe", stderr: "ignore" }),
  url = process.argv[2] || (await lines(demo!.stdout)()).replace("mac ", ""),
  app = Bun.spawn([join(dir, "leak"), url], { stdin: "pipe", stdout: "pipe", stderr: "ignore" }),
  read = lines(app.stdout),
  pid = await read();
const js = async (code: string) => {
  app.stdin.write(code.replace(/\s*\n\s*/g, " ") + "\n");
  app.stdin.flush();
  const r = await read();
  if (r.startsWith("js:")) throw new Error(r);
  return r;
};
/** Layers that this app still holds and that WebKit's own graphics process has given up, in MB. */
const lost = () => {
  let mb = 0;
  for (const l of String(Bun.spawnSync(["vmmap", pid]).stdout).split("\n")) {
    const m = l.startsWith("IOSurface") && l.includes("LayerBacking") && !l.includes("WebKit.GPU") && l.match(/\[ *([\d.]+)([KMG])/);
    if (m) mb += +m[1] * { K: 1 / 1024, M: 1, G: 1024 }[m[2] as "K" | "M" | "G"];
  }
  return mb;
};
const WAIT = `const W = (ms) => new Promise((r) => setTimeout(r, ms)), U = async (f) => { for (let i = 0; i < 200; i++) { const v = f(); if (v) return v; await W(25); } throw new Error("timeout " + f); };`,
  /** An answer that is being written: text, and a part that moves. */ WRITE = `const t = [...document.querySelectorAll(".scroll .turn")].at(-1), add = [];
    for (let i = 0; i < 26; i++) {
      const d = document.createElement("div"); d.className = i % 5 === 4 ? "say live" : "say";
      d.innerHTML = "<div class=md><p>" + "A line of an answer that an agent writes. ".repeat(15) + "</p></div>" + (i % 5 === 2 ? "<span class=spin></span>" : "");
      t.append(d); add.push(d); await W(12);
    }
    await W(120); add.forEach((x) => x.remove()); await W(120);`,
  first = `document.querySelector(".side-l .row-s:not(.sub)").dataset.uid`,
  grow = (q: string) => `const e = await U(() => document.querySelector(${JSON.stringify(q)}));
    for (const h of [1900, 2600]) { e.style.minHeight = h + "px"; await W(170); } e.style.minHeight = "";`;
const AREAS: [name: string, open: string, step: string][] = [
  ["a page", `baton.command("now")`, grow(".page > :not(.bar)")],
  ["the settings", `baton.command("settings")`, grow(".page > :not(.bar)")],
  ["the list of sessions", `baton.command("now")`, grow(".side-l > .sec:last-child")],
  ["a conversation", `baton.command("open", ${first})`, grow(".scroll > .col")],
  ["an answer that is written", `baton.command("open", ${first})`, WRITE],
  ["the panel beside it", `baton.command("open", ${first})`, grow(".insp-b > :last-child")],
  [
    "an idea",
    `baton.command("ideas"); (await U(() => [...document.querySelectorAll(".page button")].find((b) => b.textContent.includes("Two-temperature fit")))).click()`,
    grow(".id-b > *"),
  ],
  ["a machine", `baton.command("machine", "handheld")`, grow(".mbody > :last-child")],
];
try {
  await js(
    `${WAIT} document.documentElement.classList.add("native"); await U(() => document.querySelector(".side-l .row-s")); await W(1200); return 1`,
  );
  if ((await js("return document.visibilityState")) !== "visible") throw new Error("the page is not drawn");
  let had = lost();
  for (const [name, open, step] of AREAS) {
    await js(`${WAIT} ${open}; await W(500); return 1`);
    for (let i = 0; i < TIMES; i++) await js(`${WAIT} ${step} return 1`);
    let mb = 0;
    for (let i = 0; i < 6 && (mb = lost() - had) > LIMIT; i++) await Bun.sleep(400);
    if (mb > LIMIT) fails++;
    console.log(`${mb > LIMIT ? "FAIL" : "ok  "} ${name}: ${Math.max(0, Math.round(mb))} MB left behind`);
    had += Math.max(0, mb);
  }
} catch (e: any) {
  fails++;
  console.log("FAIL the test ran to its end  " + e.message);
}
app.kill();
demo?.kill();
await demo?.exited;
rmSync(dir, { recursive: true, force: true });
console.log(fails ? `native-leak: ${fails} FAILED` : "native-leak: pass");
process.exit(fails ? 1 : 0);
