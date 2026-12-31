// Restoring Cluster's SSH master connection on the Mac from a paired iPhone: strictly login-only (no shells), act-only, zero credential
// storage or logging, and clean mobile UI over the real phone gateway.
import { Database } from "bun:sqlite";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fakeSsh } from "./fake-ssh.ts";
import { call, data, down, events, extra, home, until, up } from "./harness.ts";
import { NAME, OWNER, PORT, network, pair, phone, said } from "./phone-client.ts";
import { proxy, type Proxied } from "./phone-proxy.ts";
import { SLOW } from "./slow.ts";
import { app, shows } from "./webkit.ts";

const uiTest = shows ? test : test.skip,
  open = join(home, "master-open"),
  PASS = "correct horse phone",
  CODE = "654321";

let px: Proxied, actCookie: string, viewCookie: string;

beforeAll(async () => {
  const f = join(home, "login-phone.sh");
  writeFileSync(
    f,
    `#!/bin/bash\nprintf "someone@cluster's password: "; read -rs p; echo\nprintf "Verification code: "; read -rs c; echo\nif [ "$p" = "${PASS}" ] && [ "$c" = "${CODE}" ]; then touch "${open}"; exit 0; fi\necho "Permission denied"; exit 255\n`,
    { mode: 0o755 },
  );
  network({ BATON_AWAY: "0" });
  Object.assign(extra, fakeSsh(home), { BATON_LOGIN: f });
  rmSync(open, { force: true });
  await up();
  await call("phonesOn", { on: true });
  actCookie = await pair("act");
  viewCookie = await pair("view");
  px = proxy(PORT, NAME, OWNER, actCookie);
}, 20000);

afterAll(async () => {
  px?.stop();
  await down();
});

const machine = () =>
  events
    .filter((e) => e.t === "machines")
    .at(-1)
    ?.list.find((m: any) => m.id === "cluster");

test("view-only phones are refused; act phones get login-only access with zero credential leakage and disconnect cleanup", async () => {
  await call("machines", { force: true });
  await until(() => machine()?.state === "locked");

  const vp = await phone(viewCookie);
  const ap = await phone(actCookie);
  const ap2 = await phone(actCookie);

  // View-only phone sees no login capability and is refused every login call.
  const viewBoot = await vp.ask("boot");
  expect(viewBoot.machines.find((m: any) => m.id === "cluster")?.can.login).toBeUndefined();
  expect(viewBoot.systems.some((m: any) => m.action?.id?.startsWith("login-machine:"))).toBe(false);
  expect(await said(vp.ask("machineLoginStart", { id: "cluster" }))).toContain("only look");
  expect(await said(vp.ask("machineConnected", { id: "cluster" }))).toContain("only look");

  // Act phone sees can.login on Cluster only, still gets zero shells/files, and cannot open general terminals.
  const actBoot = await ap.ask("boot");
  const cluster = actBoot.machines.find((m: any) => m.id === "cluster");
  const win = actBoot.machines.find((m: any) => m.id === "windows");
  expect(cluster?.can).toEqual({ shells: [], files: false, login: true });
  expect(win?.can).toEqual({ shells: [], files: false });
  expect(await said(ap.ask("term", { login: "cluster", cols: 80, rows: 12 }))).toContain("Mac only");
  expect(await said(ap.ask("machineLoginStart", { id: "windows" }))).toContain("needs no login");

  // Helper to run one login exchange on `ap`, collecting all loginTerm output.
  const attempt = async (pass: string, code: string) => {
    const startIdx = ap.got.length;
    const { id } = await ap.ask("machineLoginStart", { id: "cluster" });
    // Another phone connection cannot hijack or cancel this login prompt.
    expect(await said(ap2.ask("machineLoginSend", { id, text: "hijack" }))).toContain("ended");
    expect(await ap2.ask("machineLoginCancel", { id })).toBe(false);

    const out = () =>
      ap.got
        .slice(startIdx)
        .filter((e) => e.t === "loginTerm" && e.id === id && e.d)
        .map((e) => e.d)
        .join("");
    await until(() => out().includes("password:"), 5000);
    await ap.ask("machineLoginSend", { id, text: pass });
    await until(() => out().includes("Verification code:"), 5000);
    await ap.ask("machineLoginSend", { id, text: code });
    await until(() => ap.got.slice(startIdx).some((e) => e.t === "loginTerm" && e.id === id && e.d === null), 5000);
    return out();
  };

  // Wrong code fails cleanly.
  const badOut = await attempt("wrongpass", "000000");
  expect(badOut).toContain("Permission denied");
  expect(badOut).not.toContain("wrongpass");
  expect(await ap.ask("machineConnected", { id: "cluster" })).toBe(false);

  // Right password + OTP opens the master socket on the Mac and brings Cluster online!
  const goodOut = await attempt(PASS, CODE);
  expect(goodOut).not.toContain(PASS);
  expect(goodOut).not.toContain(CODE);
  expect(await ap.ask("machineConnected", { id: "cluster" })).toBe(true);
  await until(() => machine()?.state === "on", 8000);

  // Disconnecting mid-login kills the login PTY automatically on the Mac.
  const drop = await phone(actCookie);
  await drop.ask("machineLoginStart", { id: "cluster" });
  expect((await call("status")).terms).toBeGreaterThanOrEqual(1);
  drop.ws.close();
  for (let i = 0; i < 100 && (await call("status")).terms > 0; i++) await Bun.sleep(25);
  expect((await call("status")).terms).toBe(0);

  // Zero credentials stored or logged anywhere in DATA (including audit table and logs).
  const db = new Database(join(data, "baton.db"), { readonly: true });
  const audits = db.query("SELECT action, target FROM audit").all() as { action: string; target: string }[];
  db.close();
  expect(audits.some((a) => a.action === "machineLoginSend")).toBe(false);
  const files = (readdirSync(data, { recursive: true, withFileTypes: true }) as any[]).filter((f) => f.isFile());
  for (const f of files) {
    const t = readFileSync(join(f.parentPath, f.name)).toString("latin1");
    expect(t.includes(PASS) || t.includes(CODE)).toBe(false);
  }

  vp.ws.close();
  ap.ws.close();
  ap2.ws.close();
}, 25000);

const LIB = `
const W = (ms) => new Promise((r) => setTimeout(r, ms));
const $ = (q, r = document) => r.querySelector(q);
const $$ = (q, r = document) => [...r.querySelectorAll(q)];
const U = async (f, m = 8000) => { m *= ${SLOW}; const t = Date.now(); for (;;) { let v; try { v = f(); } catch {} if (v) return v; if (Date.now() - t > m) throw new Error("timeout " + f); await W(25); } };
const V = (e, v) => { const p = e.tagName === "TEXTAREA" ? HTMLTextAreaElement : HTMLInputElement; Object.getOwnPropertyDescriptor(p.prototype, "value").set.call(e, v); e.dispatchEvent(new Event("input", { bubbles: true })); };
const B = (t, r = document) => $$("button", r).find((b) => b.textContent.trim().includes(t));
const txt = (q) => $(q)?.textContent || "";
const R = { errors: [] };
addEventListener("error", (e) => /^ResizeObserver loop/.test(e.message) || R.errors.push(e.message));
addEventListener("unhandledrejection", (e) => R.errors.push(String(e.reason)));
`;

uiTest(
  "iPhone UI: restores Cluster connection with native masked password & OTP prompts and closes sheet on success",
  async () => {
    rmSync(open, { force: true });
    // It is not asked twice within three seconds of its last answer, so it is asked until it has noticed.
    for (let i = 0; machine()?.state !== "locked" && i < 40; i++) {
      await call("machines", { force: true });
      await Bun.sleep(300);
    }
    expect(machine()?.state).toBe("locked");

    const shot = join(home, `cluster-phone-${crypto.randomUUID().slice(0, 6)}.png`),
      js = `
      await U(() => $(".tabs"));
      (await U(() => $$(".tabs button").find((b) => b.textContent.includes("Control")))).click();
      (await U(() => $$(".tile").find((b) => b.textContent.includes("Machines")))).click();
      (await U(() => $$(".mc").find((b) => b.textContent.includes("Cluster")))).click();
      (await U(() => $$(".empty button").find((b) => b.textContent.trim() === "Log in"))).click();
      await U(() => $(".sheet h2")?.textContent.includes("Log in to Cluster"));
      await U(() => $(".login-out")?.textContent.includes("password:"));
      R.passType = $(".login-f input")?.type;
      R.passAuto = $(".login-f input")?.getAttribute("autocomplete");
      // Check every button in the sheet stays inside the 390px iPhone screen
      R.cut = $$(".sheet button, .sheet input").some((e) => { const b = e.getBoundingClientRect(); return b.width && (b.right > innerWidth + 1 || b.left < -1); });
      // Wrong attempt first -> shows refusal + Try again
      V($(".login-f input"), "wrong");
      B("Send", $(".login-f")).click();
      await U(() => $(".login-out")?.textContent.includes("Verification code:"));
      R.otpMode = $(".login-f input")?.getAttribute("inputmode");
      R.otpAuto = $(".login-f input")?.getAttribute("autocomplete");
      V($(".login-f input"), "000000");
      B("Send", $(".login-f")).click();
      (await U(() => B("Try again", $(".sheet")), 10000));
      R.refused = txt(".sheet pre.out");
      B("Try again", $(".sheet")).click();
      // Right credentials -> unlocks Cluster and closes sheet automatically
      await U(() => $(".login-out")?.textContent.includes("password:"));
      V($(".login-f input"), ${JSON.stringify(PASS)});
      B("Send", $(".login-f")).click();
      await U(() => $(".login-out")?.textContent.includes("Verification code:"));
      V($(".login-f input"), ${JSON.stringify(CODE)});
      B("Send", $(".login-f")).click();
      await U(() => !$(".sheet"), 10000);
      R.toast = txt(".toast span");
      await U(() => !$$(".empty button").some((b) => b.textContent.trim() === "Log in"), 9000);
      R.unlocked = true;
      `,
      p = Bun.spawn([app, "--snapshot", px.url + "/", shot, "390x844", "light", LIB + js + "\nreturn JSON.stringify(R);", "0.05"], {
        stdout: "pipe",
        stderr: "ignore",
      });
    const out = await new Response(p.stdout).text(),
      line = out.split("\n").find((x) => x.startsWith("{"));
    if (!line) throw new Error("UI: " + out.slice(0, 500));
    const r = JSON.parse(line);
    expect(r.errors).toEqual([]);
    expect(r.passType).toBe("password");
    expect(r.passAuto).toBe("current-password");
    expect(r.otpMode).toBe("numeric");
    expect(r.otpAuto).toBe("one-time-code");
    expect(r.cut).toBe(false);
    expect(r.refused).toContain("Permission denied");
    expect(r.refused).not.toContain("wrong");
    expect(r.toast).toBe("Cluster is connected");
    expect(r.unlocked).toBe(true);
  },
  35000,
);
