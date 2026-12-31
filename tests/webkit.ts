// The real interface in WebKit, driven by scripts. On a Mac it needs dist/Baton.app (scripts/build.sh), on Linux dist/ui (scripts/build-ui.sh) and a
// screen, which scripts/test.sh provides. Without them these tests are skipped.
import { test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { TOKEN, home, portOf } from "./harness.ts";
import { SLOW } from "./slow.ts";

const LINUX = process.platform === "linux",
  root = join(import.meta.dir, "..");
/** What shows a page, runs a script in it and takes a picture: `--snapshot` of the app, or the same in WebKitGTK. */
export const app = join(root, LINUX ? "shell/linux/snapshot.py" : "dist/Baton.app/Contents/MacOS/Baton");
export const shows =
  existsSync(app) && (!LINUX || (existsSync(join(root, "dist/ui/app.js")) && !!(process.env.DISPLAY || process.env.WAYLAND_DISPLAY)));
type Case = (name: string, f: () => Promise<unknown>, ms?: number) => void;
const longer =
  (t: (name: string, f: () => Promise<void>, ms: number) => void): Case =>
  (name, f, ms = 20_000) =>
    (shows ? t : test.skip)(name, f as () => Promise<void>, ms * SLOW);
/** `concurrent`: several pages at the same time, but one after the other where drawing one is work enough. */
export const it = Object.assign(longer(test), { concurrent: longer(SLOW > 1 ? test : test.concurrent) });
/** Small helpers available to every script below: find, wait, type, press. */
const LIB = `
const W = (ms) => new Promise((r) => setTimeout(r, ms));
// What goes away leaves a copy of itself behind that fades for a quarter of a second (useLeaving in ui/look.ts). Nobody can press anything in it.
const $$ = (q, r = document) => [...r.querySelectorAll(q)].filter((e) => !e.closest("[inert]"));
const $ = (q, r = document) => $$(q, r)[0] || null;
const U = async (f, m = 7000) => { m *= ${SLOW}; const t = Date.now(); for (;;) { let v; try { v = f(); } catch {} if (v) return v; if (Date.now() - t > m) throw new Error("timeout " + f); await W(20); } };
const V = (e, v) => { const p = e.tagName === "TEXTAREA" ? HTMLTextAreaElement : HTMLInputElement; Object.getOwnPropertyDescriptor(p.prototype, "value").set.call(e, v); e.setSelectionRange(v.length, v.length); e.dispatchEvent(new Event("input", { bubbles: true })); };
const K = (e, key, o = {}) => e.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...o }));
const B = (t, r = document) => $$("button", r).find((b) => b.textContent.trim().startsWith(t));
const txt = (q) => $(q)?.textContent || "";
const R = {};
`;
/**
 * Runs a script in the Mac interface. With a name and BATON_SHOTS=<folder> the picture of the end is kept there. Instead of a name: another
 * address and size, for example those of the phone behind its proxy. A page that loads itself anew runs the script once more: with "stay" it is
 * given so many seconds for that, and what the last page says counts.
 */
export async function ui(
  js: string,
  at: string | { url?: string; size?: string; name?: string; stay?: number } = {},
  mode = process.env.BATON_SHOT_MODE || "light",
  size = "1280x860",
): Promise<any> {
  const o = typeof at === "string" ? { name: at } : at,
    keep = o.name && process.env.BATON_SHOTS,
    shot = keep ? join(keep, `${o.name}.png`) : join(home, `ui-${crypto.randomUUID().slice(0, 6)}.png`),
    url = (o as { url?: string }).url || `http://127.0.0.1:${portOf()}/?t=${TOKEN}`,
    big = (o as { size?: string }).size || size,
    stay = (o as { stay?: number }).stay || 0.05;
  const p = Bun.spawn([app, "--snapshot", url, shot, big, mode, LIB + js + "\nreturn JSON.stringify(R);", `${stay}`], {
    stdout: "pipe",
    stderr: "ignore",
  });
  const out = await new Response(p.stdout).text();
  const line = out.split("\n").findLast((x) => x.startsWith("{"));
  if (!line) throw new Error("UI: " + out.slice(0, 500));
  return JSON.parse(line);
}
