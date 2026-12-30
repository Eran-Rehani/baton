// Pictures in the real interface: the field in every session, versions in a strip, the large view, waiting and questions, the settings.
// BATON_SHOTS=<folder> keeps the pictures.
import { afterAll, beforeAll, expect } from "bun:test";
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { png, startComfy, type FakeComfy } from "./fake-comfy.ts";
import { pcAt } from "./fake-pc.ts";
import { fakeSsh } from "./fake-ssh.ts";
import { S, call, down, extra, has, home, items, start, up } from "./harness.ts";
import { it, ui } from "./webkit.ts";

let comfy: FakeComfy,
  u = "";
const pc = pcAt(home);
beforeAll(async () => {
  comfy = startComfy();
  pc.set((p) => void (p.real[8188] = comfy.port));
  writeFileSync(join(home, "osascript"), `#!/bin/sh\nfor a; do l="$a"; done\necho "$l" > "${home}/copied"\n`, { mode: 0o755 });
  Object.assign(extra, fakeSsh(home), { BATON_SECOND: "30", BATON_OSA: join(home, "osascript") });
  await up();
  u = await start("claude-1", "Write the page about lighthouses");
  await has(u, "You said Write the page about lighthouses");
}, 20000);
afterAll(async () => {
  await down();
  comfy.stop();
});
const LIB = `
  const open = async () => { baton.command("open", ${"UID"}); await U(() => $(".comp textarea")); };
  const field = () => $(".px-c textarea");
  const say = async (t) => { V(field(), t); await W(30); K(field(), "Enter"); };
  const cards = () => $$(".px");
  const made = (n) => $$(".px-p").length >= n;
  const strip = () => $$(".comp-w .px-s > button").map((b) => (b.classList.contains("nu") ? "+" : b.querySelector("i").textContent) + (b.classList.contains("on") ? "*" : ""));
`,
  lib = () => LIB.replace("UID", JSON.stringify(u));

it("a picture is asked for in the session of an agent, changed, and every version stays in sight", async () => {
  const r = await ui(
    `${lib()}
    await open();
    $('.comp-f [title^="Make a picture"]').click();
    await U(field);
    R.says = txt(".px-h");
    R.hint = field().placeholder;
    R.chips = $$(".px-c .chip").map((x) => x.textContent);
    $$(".px-c .chip")[1].click();
    (await U(() => B("Landscape", $(".px-c")))).click();
    await say("A lighthouse on a cliff");
    await U(() => $(".px-w"));
    await U(() => made(1));
    R.first = [strip(), field().placeholder, $$(".px-c .chip").map((x) => x.textContent)];
    R.asked = txt(".px .bub").trim();
    await say("Make it night");
    await U(() => made(2));
    R.second = [strip(), $$(".px-f").map((x) => x.querySelector(".px-i").textContent.replace(/, [^,]*s$/, ""))];
    // Back to the first one, by its own button.
    B("Edit", cards()[0]).click();
    await U(() => field().placeholder.includes("picture 1"));
    R.back = strip();
    B("Again", cards()[0]).click();
    await U(() => made(3));
    B("Vary", cards()[1]).click();
    await U(() => made(4));
    R.four = [strip(), $$(".px-f .px-i").map((x) => x.textContent.replace(/, [^,]*s$/, ""))];
    R.bubbles = $$(".px .bub").length;
    $(".px-s .nu").click();
    await U(() => field().placeholder === "Describe a picture");
    K(field(), "Escape");
    await U(() => !field() && $(".comp textarea").placeholder === "Message");
    R.agent = $$(".comp-f .chip").length > 1;`,
    "pictures-session",
  );
  expect(r).toEqual({
    says: "Goes to your PC. Claude 1 does not see it",
    hint: "Describe a picture",
    chips: ["Krea 2", "Square", "No style"],
    first: [["+", "1*"], "What should change in picture 1?", ["Fibo 2"]],
    asked: "A lighthouse on a cliff",
    second: [
      ["+", "1", "2*"],
      ["Krea 2", "from 1, Fibo 2"],
    ],
    back: ["+", "1*", "2"],
    four: [
      ["+", "1", "2", "3", "4*"],
      ["Krea 2", "from 1, Fibo 2", "Krea 2", "varies 2, Fibo 2"],
    ],
    bubbles: 2,
    agent: true,
  });
  expect(JSON.stringify(await items(u))).not.toContain("lighthouse on a cliff");
  expect((await call("pictures", { uid: u })).map((p: any) => [p.n, p.how, p.from, p.same, p.state])).toEqual([
    [1, "new", undefined, undefined, "ok"],
    [2, "edit", 1, undefined, "ok"],
    [3, "new", undefined, 1, "ok"],
    [4, "vary", 2, undefined, "ok"],
  ]);
}, 60000);

it("large, the arrows flip through the versions; saving, copying, showing one to the agent", async () => {
  const r = await ui(
    `${lib()}
    await open();
    await U(() => made(4));
    $$(".px-p > img")[1].click();
    await U(() => $(".px-big"));
    const now = () => txt(".px-big header b") + ": " + txt(".px-big > p");
    R.one = now();
    K(document, "ArrowLeft");
    await U(() => now().startsWith("1"));
    R.two = now();
    K(document, "ArrowRight"); await W(40); K(document, "ArrowRight");
    await U(() => now().startsWith("3"));
    R.strip = $$(".px-big .px-s > button").length;
    await U(() => $(".px-big .mid img").complete && $(".px-big .mid img").naturalWidth > 0);
    B("Copy", $(".px-big")).click();
    await U(() => $$(".toast").some((x) => x.textContent.includes("Copied")));
    B("Save", $(".px-big")).click();
    await U(() => $$(".toast").some((x) => x.textContent.includes("Saved as")));
    K(document, "Escape");
    await U(() => !$(".px-big"));
    $('[title="More"]', cards()[0]).click();
    (await U(() => B("Show it to Claude 1"))).click();
    await U(() => $(".comp .imgs img"));
    R.given = !field();`,
    "pictures-message",
  );
  expect(r).toEqual({ one: "2: Make it night", two: "1: A lighthouse on a cliff", strip: 4, given: true });
  expect(existsSync(join(home, "copied"))).toBe(true);
  expect(readdirSync(join(home, "Downloads"))).toEqual(["A lighthouse on a cliff 3.png"]);
}, 40000);

it("waiting, Stop, and the question when something else uses the PC", async () => {
  comfy.knobs.pace = 260;
  const r = await ui(
    `${lib()}
    await open();
    baton.command("picture");
    await U(field);
    $(".px-s .nu").click();
    await say("Slowly");
    await U(() => /paints, step [2-9] of 8/.test(txt(".px-w .cur")));
    R.bar = parseFloat($(".px-w .bar-t i").style.width) > 10;
    R.mark = !!$(".side .row-s.on .mk[title*='being made']");
    B("Stop", $(".px-w")).click();
    await U(() => $$(".px .limit").some((x) => x.textContent.includes("Stopped")));
    R.stopped = true;`,
    "pictures-stopped",
  );
  expect(r).toEqual({ bar: true, mark: true, stopped: true });
  comfy.knobs.pace = 12;
  await call("pictureServer", { do: "stop" });
  pc.set((p) => void p.top.push({ pid: 66, mb: 8300, name: "game" }));
  const r2 = await ui(
    `${lib()}
    await open();
    baton.command("picture");
    await U(field);
    $(".px-s .nu").click();
    await say("While somebody plays");
    await U(() => $(".px-a"));
    R.what = txt(".px-a p").slice(0, 32);
    R.may = $$(".px-a button").map((x) => x.textContent);
    if (innerWidth > 2000) return;
    B("Try anyway", $(".px-a")).click();
    await U(() => !$(".px-a") && made(5));
    R.made = true;`,
    "pictures-asks",
  );
  expect(r2).toEqual({ what: "game.exe holds 8.1 of 12 GB. A p", may: ["Not now", "Try anyway"], made: true });
  pc.set((p) => void (p.top = []));
}, 50000);

it("a photo of one's own is turned upright, cleaned, and changed; one from the conversation as well", async () => {
  // As a phone writes it: the pixels lie on their side, and a mark says how to turn them.
  const jpg = join(home, "side.jpg"),
    p = join(home, "side.png");
  writeFileSync(p, png(300, 200));
  // With what each system makes pictures with (core/pictures/index.ts).
  if (process.platform === "linux") writeFileSync(jpg, await new Bun.Image(p).jpeg().bytes());
  else Bun.spawnSync(["/usr/bin/sips", "-s", "format", "jpeg", p, "--out", jpg]);
  const raw = Buffer.from(await Bun.file(jpg).arrayBuffer()),
    exif = Buffer.from([
      ...[0xff, 0xe1, 0x00, 0x22, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8],
      ...[0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0],
    ]),
    turned = Buffer.concat([raw.subarray(0, 2), exif, raw.subarray(2)]).toString("base64");
  const r = await ui(
    `${lib()}
    await open();
    baton.command("picture");
    await U(field);
    const n = strip().length, bytes = Uint8Array.from(atob(${JSON.stringify(turned)}), (c) => c.charCodeAt(0));
    const d = new DataTransfer();
    d.items.add(new File([bytes], "IMG_1.jpg", { type: "image/jpeg" }));
    $(".px-c").dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: d }));
    await U(() => strip().length > n);
    R.hint = field().placeholder.startsWith("What should change");
    await say("Paint it blue");
    await U(() => /from \\d+, Fibo 2/.test($$(".px-f .px-i").at(-1).textContent));
    R.last = strip().at(-1).endsWith("*");`,
  );
  expect(r).toEqual({ hint: true, last: true });
  const l = await call("pictures", { uid: u }),
    own = l.find((x: any) => x.how === "own");
  expect(own).toMatchObject({ text: "IMG_1.jpg", w: 200, h: 300, state: "ok" });
  expect(l.at(-1)).toMatchObject({ how: "edit", from: own.n, text: "Paint it blue", w: 192, h: 288 });
}, 40000);

it("a new session can begin with a picture; it is a local one", async () => {
  const r = await ui(
    `${lib()}
    baton.command("new");
    (await U(() => B("Picture", $(".sheet")))).click();
    await U(() => txt(".sheet h2") === "New session with a picture");
    V($(".sheet textarea"), "A red boat in the harbour");
    await W(60);
    R.agents = !!$(".sheet .agents");
    B("Make it", $(".sheet")).click();
    await U(() => txt(".ttl h1") === "A red boat in the harbour" && made(1));
    R.field = field().placeholder;
    R.says = txt(".px-h");`,
    "pictures-new",
  );
  expect(r).toEqual({ agents: false, field: "What should change in picture 1?", says: "Goes to the picture models on your PC" });
  const s = [...S.values()].find((x) => x.title === "A red boat in the harbour")!;
  expect(s).toMatchObject({ account: "local", turns: 0, status: "idle" });
}, 40000);

it("the settings", async () => {
  const r = await ui(
    `${lib()}
    baton.command("settings");
    const s = await U(() => $$(".pg section").find((x) => x.querySelector("h2")?.textContent.startsWith("Pictures")));
    await U(() => /running/.test(s.textContent));
    R.has = ["Create with", "Edit with", "Shape and size", "Style", "Let FLUX", "End the picture server", "Keep pictures", "A copy of each", "Make pictures from the iPhone"].filter((x) => !s.textContent.includes(x));
    B("Krea 2", s).click();
    (await U(() => B("FLUX 3", s))).click();
    await U(() => B("FLUX 3", s) && !$(".pop"));
    s.scrollIntoView();`,
    "pictures-settings",
  );
  expect(r).toEqual({ has: [] });
  expect((await call("boot")).prefs.pictures.make).toBe("flux");
}, 30000);
