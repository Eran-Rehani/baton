// Every button of the phone lies on the screen, on the narrowest iPhone and on the widest. On 25 Dec 2026 a fourth choice in the sheet for a new
// session had pushed Start off the edge, on all of them, and no test saw it: a sheet cuts off what is too wide, so the page itself never
// gets wider. This looks at each button instead. BATON_SHOTS=<folder> keeps the pictures.
import { afterAll, beforeAll, expect } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { startComfy, type FakeComfy } from "./fake-comfy.ts";
import { pcAt } from "./fake-pc.ts";
import { fakeSsh } from "./fake-ssh.ts";
import { S, call, down, extra, has, home, start, th, until, up } from "./harness.ts";
import { NAME, OWNER, PORT, network, pair } from "./phone-client.ts";
import { proxy, type Proxied } from "./phone-proxy.ts";
import { SLOW } from "./slow.ts";
import { it, ui } from "./webkit.ts";

let comfy: FakeComfy, px: Proxied;
extra.BATON_FILM_NEEDS = ""; // whatever this computer has
beforeAll(async () => {
  comfy = startComfy();
  pcAt(home).set((x) => void (x.real[8188] = comfy.port));
  network({ BATON_AWAY: "0" });
  Object.assign(extra, fakeSsh(home), { BATON_SECOND: "30" });
  await up();
  // As the owner has it: with pictures there is one more choice, and one more button under every message.
  await call("prefs", { pictures: { ...(await call("boot")).prefs.pictures, phone: true } });
  const quiet = await start("claude-1", "Something about boats and sails rigging inspection");
  await has(quiet, "You said Something about boats and sails rigging inspection");
  const asks = await start("claude-2", "question about the sails"); // waits for the answer: a tall card, and a button for stopping it
  await until(() => S.get(asks)?.pending.length);
  // And one that a safety check has stopped, with the longest labels.
  const stopped = await start("claude-work", "Everything about ropes flagme");
  await until(() => S.get(stopped)?.pending.length);
  // One that goes on working, for its card on the first page.
  const step = "do " + JSON.stringify({ name: "Bash", input: { command: "python fit.py", description: "Fits the rate" }, out: "ok" });
  writeFileSync(join(th, ".story.json"), JSON.stringify({ "Fit the rate for me": [step] }));
  const works = await start("claude-1", "Fit the rate for me");
  await until(() => S.get(works)?.status === "working");
  await call("phonesOn", { on: true });
  px = proxy(PORT, NAME, OWNER, await pair("act"));
}, 20000);
afterAll(async () => {
  px?.stop();
  await down();
  comfy?.stop();
});

/**
 * What the camera and the line at the bottom take from the screen: top, right, bottom, left. And the height that the keyboard leaves, as
 * `fit()` in Phone.tsx hears of it. A window on the Mac has none of this.
 */
const LOOK = (strips: number[], keys = 0) => `
const KEYS = ${keys}, root = document.documentElement;
if (KEYS) { root.style.setProperty("--vh", KEYS + "px"); root.classList.add("keys"); }
const IN = ${JSON.stringify(strips)}, SIDES = ["top", "right", "bottom", "left"];
const fill = (l) => { for (const r of l) {
  if (r.style?.cssText.includes("env(safe-area")) r.style.cssText = r.style.cssText.replace(/env\\(safe-area-inset-(\\w+)\\)/g, (_, s) => IN[SIDES.indexOf(s)] + "px");
  if (r.cssRules?.length) fill(r.cssRules);
} };
if (IN.some(Boolean)) for (const s of document.styleSheets) fill(s.cssRules);
Object.assign(R, { off: [], main: [], seen: 0 });
/** The clock of a hidden page soon ticks once a second only. A message to itself arrives at once. */
const mail = new MessageChannel(), hop = () => new Promise((r) => { mail.port1.onmessage = r; mail.port2.postMessage(0); });
const till = async (f) => { const t = Date.now(); for (;;) { let v; try { v = f(); } catch {} if (v) return v; if (Date.now() - t > ${9000 * SLOW}) throw new Error("timeout " + f); await hop(); } };
const nap = (ms) => { const t = Date.now() + ms; return till(() => Date.now() > t); };
/** On the Mac some things come out under the pointer. Here nobody finds them, and whoever touches them by accident does what they do. */
const unseen = (e) => { for (let p = e; p && p !== document.body; p = p.parentElement) { const s = getComputedStyle(p); if (s.visibility === "hidden" || s.pointerEvents === "none") return false; if (s.opacity === "0") return true; } return false; };
/** Looks at every button of what lies on top. A row may scroll sideways only where it is made for that. */
const look = async (where) => {
  await nap(80);
  const top = $$(".pop").at(-1) || $$(".sheet").at(-1) || $(".pal") || document.body;
  for (const e of $$("button, input:not([type=file]):not([type=checkbox]), textarea, label.btn, .chip", top)) {
    const b = e.getBoundingClientRect();
    if (!b.width || e.closest(".px-s, .mems, pre")) continue;
    R.seen++;
    const what = where + ": " + (e.title || e.textContent.trim() || e.placeholder).slice(0, 40);
    if (b.right > innerWidth - IN[1] + 1 || b.left < IN[3] - 1) R.off.push(what + " is cut off");
    if (e.matches("button") && unseen(e)) R.off.push(what + " cannot be seen");
    if (e.matches(".btn.io, .go") && b.width < 32) R.off.push(what + " is " + Math.round(b.width) + " wide");
    // The line itself is 13 points high. The bar floats a little into the strip that is kept free for it, as those of iOS do.
    const low = e.closest(".dock") ? Math.min(IN[2], 14) : IN[2];
    // What an agent asks can be long. Yes and no stay above the message field all the same, without scrolling.
    if (!KEYS && e.closest(".pend-w .pend footer") && b.bottom > $(".comp-w").getBoundingClientRect().top + 1) R.off.push(what + " is below the field");
    if (e.closest(".sheet > footer, .comp-f, .dock") && b.bottom > (KEYS || innerHeight - low) + 1) R.off.push(what + " is below the edge");
  }
  const m = $(".sheet > footer .solid");
  if (m) R.main.push(m.firstChild.data);
};
const tab = async (t) => { (await till(() => $$(".tabs button").find((b) => b.textContent.includes(t)))).click(); await till(() => $(".page")); };
/** What lies on top of Control. */
const tile = async (t) => { await tab("Control"); (await till(() => $$(".tile").find((b) => b.textContent.includes(t)))).click(); await till(() => txt(".ph h1").startsWith(t)); };
const open = async (t) => { await tab("Sessions"); (await till(() => $$(".hit-a").find((b) => b.textContent.includes(t)))).click(); await till(() => $(".comp-f")); };
/** The longest names there are. The scripted agents have short ones, and with those everything fitted. */
const long = () => ["Orchestrator (Carbon)", "Persistent", "Asks first"].forEach((t, i) => { const c = $$(".comp-c .chip")[i]; if (c) [...c.childNodes].find((n) => n.nodeType === 3).data = t; });
const back = async () => { history.back(); await till(() => $(".tabs")); };
`;
const WALK = `
for (const t of ["Now", "Sessions", "Ideas", "Control"]) { await tab(t); await look(t); }
for (const t of ["To do", "Capacity", "Machines", "Insights", "Relay", "This phone"]) { await tile(t); await look(t); }
await tab("Sessions");
$('[title="New session"]').click();
await till(() => $(".sheet .ag"));
V($(".sheet textarea"), "Something about boats and sails rigging inspection");
await till(() => !$(".sheet > footer .solid").disabled && $(".dup-box"));
for (const k of ["One", "Private", "Compare", "Picture"]) {
  B(k, $(".sheet > footer")).click();
  await till(() => $('.sheet > footer [aria-selected="true"]').textContent === k);
  await look("New session, " + k);
}
B("Cancel", $(".sheet > footer")).click();
await till(() => !$(".sheet"));
await open("Something about boats");
V($(".comp textarea"), Array(14).fill("And the sails").join(String.fromCharCode(10)));
long();
await look("A message");
// Even with 14 lines typed (and with the keyboard open), the conversation must keep substantial readable height.
const avail = KEYS || innerHeight - IN[0] - IN[2],
  chatH = $(".scroll-w")?.getBoundingClientRect().height || 0;
R.chatReadable = chatH >= Math.min(115, Math.round(avail * 0.38));
// On portrait with keyboard open, the model/permissions toggle reveals the settings row without clipping.
const tog = $(".comp-tog");
if (tog && tog.getBoundingClientRect().width) {
  tog.click();
  await till(() => $(".comp.comp-open .comp-c")?.getBoundingClientRect().height > 0);
  await look("A message, options open");
  tog.click();
}
$('.comp-f [title="Send later"]').click();
(await till(() => B("At a time", $(".sheet")))).click(); // it begins with "At reset" when little is left
await till(() => $(".whn"));
B("Weekdays", $(".sheet")).click();
await till(() => $(".dys"));
await look("Send later");
B("Cancel", $(".sheet > footer")).click();
await till(() => !$(".sheet"));
$('.bar [title="More"]').click();
(await till(() => $$(".pop button").find((b) => b.textContent.includes("3b1b video")))).click();
await till(() => $(".sheet .ag.on") && $(".vid-t"));
await look("A video");
B("Cancel", $(".sheet > footer")).click();
await till(() => !$(".sheet"));
$$(".sub button").find((b) => /Lead|Review/.test(b.textContent)).click();
await till(() => $(".sheet .pick"));
await look("Who leads");
$('.sheet > header [title="Close"]').click();
await till(() => !$(".sheet"));
await back();
await open("question about the sails");
await till(() => $(".comp-f .stop"));
long();
await look("While it works");
await back();
await open("Everything about ropes");
await till(() => $(".pend.flag"));
long();
await look("Stopped by a safety check");
await back();
await tab("Now");
$('[title="Suggestions & History"]').click();
await till(() => $(".sheet") && $(".sg-top"));
await look("Suggestions & History");
B("Close", $(".sheet > footer")).click();
await till(() => !$(".sheet"));
$('[title*="New private session"]').click();
await till(() => {
  const b = B("Open private", $(".sheet > footer"));
  return b && !b.disabled;
});
B("Open private", $(".sheet > footer")).click();
await till(() => $(".priv-s") && $(".comp-f"));
long();
await look("Private");
// Beside the button that ends it, nothing may be written under it.
R.under = $(".ttl").scrollWidth > $(".ttl").clientWidth + 1;
await back();
`;
const seen = {
  off: [],
  main: ["Start", "Start private", expect.stringMatching(/^Start \d/), "Make it", "Schedule", "Make it", expect.any(String)],
  under: false,
  chatReadable: true,
};

/** All at once, or one after the other where drawing a single one is work enough. */
async function each<T>(l: (() => Promise<T>)[]): Promise<T[]> {
  if (SLOW === 1) return Promise.all(l.map((f) => f()));
  const out: T[] = [];
  for (const f of l) out.push(await f());
  return out;
}
it("upright, from the narrowest to the widest", async () => {
  const sizes = ["320x568", "375x667", "393x852", "440x956"],
    all = await each(sizes.map((size) => () => ui(LOOK([0, 0, 34, 0]) + WALK, { url: px.url + "/", size, name: `phone-fit-${size}` })));
  expect(Object.fromEntries(all.map(({ seen: _, ...r }, i) => [sizes[i], r]))).toEqual(Object.fromEntries(sizes.map((s) => [s, seen])));
  for (const r of all) expect(r.seen).toBeGreaterThan(150); // it has really looked
}, 90000);

it("held sideways, nothing lies under the camera; with the keyboard open, the buttons stay above it", async () => {
  const [side, keys] = await each([
    () => ui(LOOK([0, 59, 21, 59]) + WALK, { url: px.url + "/", size: "852x393", name: "phone-fit-sideways" }),
    () => ui(LOOK([0, 0, 0, 0], 275) + WALK, { url: px.url + "/", size: "320x548", name: "phone-fit-keyboard" }),
  ]);
  expect([side, keys].map(({ seen: _, ...r }) => r)).toEqual([seen, seen]);
}, 90000);
