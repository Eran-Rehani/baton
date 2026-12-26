// Every button of the phone lies on the screen, on the narrowest iPhone and on the widest. On 25 Dec 2026 a fourth choice in the sheet for a new
// session had pushed Start off the edge, on all of them, and no test saw it: a sheet cuts off what is too wide, so the page itself never
// gets wider. This looks at each button instead. BATON_SHOTS=<folder> keeps the pictures.
import { afterAll, beforeAll, expect } from "bun:test";
import { startComfy, type FakeComfy } from "./fake-comfy.ts";
import { pcAt } from "./fake-pc.ts";
import { fakeSsh } from "./fake-ssh.ts";
import { S, call, down, extra, has, home, start, until, up } from "./harness.ts";
import { NAME, OWNER, PORT, network, pair } from "./phone-client.ts";
import { proxy, type Proxied } from "./phone-proxy.ts";
import { it, ui } from "./webkit.ts";

let comfy: FakeComfy, px: Proxied;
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
const till = async (f) => { const t = Date.now(); for (;;) { let v; try { v = f(); } catch {} if (v) return v; if (Date.now() - t > 9000) throw new Error("timeout " + f); await hop(); } };
const nap = (ms) => { const t = Date.now() + ms; return till(() => Date.now() > t); };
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
    if (e.matches(".btn.io, .go") && b.width < 32) R.off.push(what + " is " + Math.round(b.width) + " wide");
    if (e.closest(".sheet > footer, .comp-f, .tabs") && b.bottom > (KEYS || innerHeight - IN[2]) + 1) R.off.push(what + " is below the edge");
  }
  const m = $(".sheet > footer .solid");
  if (m) R.main.push(m.firstChild.data);
};
const tab = async (t) => { (await till(() => $$(".tabs button").find((b) => b.textContent.includes(t)))).click(); await till(() => $(".page")); };
const open = async (t) => { await tab("Sessions"); (await till(() => $$(".hit-a").find((b) => b.textContent.includes(t)))).click(); await till(() => $(".comp-f")); };
/** The longest names there are. The scripted agents have short ones, and with those everything fitted. */
const long = () => ["Orchestrator (Carbon)", "Persistent", "Asks first"].forEach((t, i) => { const c = $$(".comp-c .chip")[i]; if (c) [...c.childNodes].find((n) => n.nodeType === 3).data = t; });
const back = async () => { history.back(); await till(() => $(".tabs")); };
`;
const WALK = `
for (const t of ["Now", "Sessions", "Ideas", "Relay", "Capacity", "Machines"]) { await tab(t); await look(t); }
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
  main: ["Start", "Start private", expect.stringMatching(/^Start \d/), "Make it", "Schedule", expect.any(String)],
  under: false,
  chatReadable: true,
};

it("upright, from the narrowest to the widest", async () => {
  const sizes = ["320x568", "375x667", "393x852", "440x956"],
    all = await Promise.all(sizes.map((size) => ui(LOOK([0, 0, 34, 0]) + WALK, { url: px.url + "/", size, name: `phone-fit-${size}` })));
  expect(Object.fromEntries(all.map(({ seen: _, ...r }, i) => [sizes[i], r]))).toEqual(Object.fromEntries(sizes.map((s) => [s, seen])));
  for (const r of all) expect(r.seen).toBeGreaterThan(150); // it has really looked
}, 60000);

it("held sideways, nothing lies under the camera; with the keyboard open, the buttons stay above it", async () => {
  const [side, keys] = await Promise.all([
    ui(LOOK([0, 59, 21, 59]) + WALK, { url: px.url + "/", size: "852x393", name: "phone-fit-sideways" }),
    ui(LOOK([0, 0, 0, 0], 275) + WALK, { url: px.url + "/", size: "320x548", name: "phone-fit-keyboard" }),
  ]);
  expect([side, keys].map(({ seen: _, ...r }) => r)).toEqual([seen, seen]);
}, 60000);
