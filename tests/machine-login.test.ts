// The login to the cluster: ssh asks at once, and the window closes by itself when the connection stands. What is typed is kept nowhere.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fakeSsh } from "./fake-ssh.ts";
import { call, data, down, events, extra, home, until, up } from "./harness.ts";
import { it, ui } from "./webkit.ts";

const open = join(home, "master-open"),
  PASS = "correct horse",
  CODE = "123456",
  /** Accepted, but the connection does not last. */ GONE = "777777",
  seen = () =>
    events
      .filter((e) => e.t === "term" && e.d)
      .map((e) => e.d)
      .join("");
beforeAll(async () => {
  // Asks like ssh does, and goes into the background when all is right.
  const f = join(home, "login.sh");
  writeFileSync(
    f,
    `#!/bin/bash\nprintf "someone@cluster's password: "; read -rs p; echo\nprintf "Verification code: "; read -rs c; echo\nif [ "$p" = "${PASS}" ] && [ "$c" = "${CODE}" ]; then touch "${open}"; exit 0; fi\n[ "$c" = "${GONE}" ] && exit 0\necho "Permission denied"; exit 255\n`,
    { mode: 0o755 },
  );
  Object.assign(extra, fakeSsh(home), { BATON_LOGIN: f });
  rmSync(open);
  await up();
}, 20000);
afterAll(down);
const machine = () =>
  events
    .filter((e) => e.t === "machines")
    .at(-1)
    ?.list.find((m: any) => m.id === "cluster");

test("ssh asks right away; wrong words lead nowhere, the right ones open the connection and end the terminal", async () => {
  await call("machines", { force: true });
  await until(() => machine()?.state === "locked");
  const go = async (code: string) => {
    const n = events.length,
      id = await call("term", { login: "cluster", cols: 80, rows: 12 });
    await until(() => seen().endsWith("password: "));
    await call("termIn", { id, d: `${PASS}\r` });
    await until(() => seen().endsWith("code: "));
    await call("termIn", { id, d: `${code}\r` });
    await until(() => events.slice(n).some((e) => e.t === "term" && e.id === id && e.d === null));
  };
  await go("000000");
  expect(await call("machineConnected", { id: "cluster" })).toBe(false);
  events.length = 0;
  await go(CODE);
  expect(await call("machineConnected", { id: "cluster" })).toBe(true);
  await until(() => machine()?.state === "on");
  // Neither shown, nor stored, nor logged.
  expect(seen()).not.toContain(PASS);
  const files = (readdirSync(data, { recursive: true, withFileTypes: true }) as any[]).filter((f) => f.isFile());
  for (const f of files) {
    const t = readFileSync(join(f.parentPath, f.name)).toString("latin1");
    expect(t.includes(PASS) || t.includes(CODE)).toBe(false);
  }
  await expect(call("term", { login: "windows", cols: 80, rows: 12 })).rejects.toThrow("needs no login");
}, 20000);

it("in the window: one click, type, and it closes by itself", async () => {
  if (existsSync(open)) rmSync(open);
  // It is not asked twice within three seconds of its last answer, so it is asked until it has noticed.
  for (let i = 0; machine()?.state !== "locked" && i < 40; i++) {
    await call("machines", { force: true });
    await Bun.sleep(300);
  }
  expect(machine()?.state).toBe("locked");
  const r = await ui(
    `
    const type = (s) => { for (const c of s) $(".sheet .xterm-helper-textarea").dispatchEvent(new InputEvent("input", { data: c, inputType: "insertText", bubbles: true })); };
    baton.command("machine", "cluster");
    (await U(() => $$(".empty button").find((b) => b.textContent === "Log in"))).click();
    await U(() => $(".sheet .xterm"));
    R.title = txt(".sheet h2");
    const paste = (s) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData("text/plain", s);
      $(".sheet .xterm-helper-textarea").dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
    };
    const go = async (pass, code) => {
      await U(() => $(".sheet .xterm"));
      await W(1500); // longer than the terminal needs to begin, also where a hidden page counts in whole seconds
      type(pass + "\\r");
      await W(200);
      paste(code);
      type("\\r");
    };
    /** Looks at what the window says about a login without a connection, and begins again. */
    const again = async () => {
      const b = await U(() => $$(".sheet button").find((b) => b.textContent === "Try again"), 12000);
      const r = { title: txt(".sheet h2"), why: txt(".sheet-b p"), last: txt(".sheet pre.out") };
      b.click();
      return r;
    };
    await go("wrong", "1");
    R.refused = await again();
    await go(${JSON.stringify(PASS)}, "${GONE}");
    R.gone = await again();
    await go(${JSON.stringify(PASS)}, "${CODE}");
    await U(() => !$(".sheet"), 12000);
    R.toast = txt(".toast span");
    await U(() => !$$(".empty button").some((b) => b.textContent === "Log in"), 9000);
    R.open = true;
  `,
    "login",
  );
  expect(r).toMatchObject({ title: "Log in to Cluster", toast: "Cluster is connected", open: true });
  // What ssh said stays readable, without what was typed. And a right code is not called wrong when only the connection did not last.
  expect(r.refused.title).toBe("There is no connection yet");
  expect(r.refused.why).toContain("the code or the password was not accepted");
  expect(r.refused.last).toEndWith("Permission denied");
  expect(r.gone.why).toContain("were accepted, but the connection ended right afterwards");
  expect(JSON.stringify([r.refused, r.gone])).not.toMatch(new RegExp(`wrong|${PASS}|${GONE}`));
}, 45000);
