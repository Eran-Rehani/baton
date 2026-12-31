// What somebody sees when there is a newer Baton on GitHub, and that one built from the source says nothing about it. GitHub is pretended.
import { afterAll, beforeAll, expect } from "bun:test";
import { call, down, extra, up } from "./harness.ts";
import { it, ui } from "./webkit.ts";

let version = "99.1.0",
  asked = 0;
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: (r) =>
    new URL(r.url).pathname === "/latest.json"
      ? (asked++, Response.json({ version, notes: "- **Faster** than before", files: {} }))
      : new Response("no", { status: 404 }),
});
beforeAll(async () => {
  Object.assign(extra, { BATON_RELEASES: `http://127.0.0.1:${server.port}`, BATON_RELEASE_WAIT: "3600000" });
  await up();
}, 20_000);
afterAll(async () => {
  server.stop(true);
  await down();
});

it("the first page says that there is a new version, and what is new in it", async () => {
  await call("newVersionLook");
  const r = await ui(
    `await U(() => $(".now .newv"));
    R.t = txt(".now .newv");
    B("What is new", $(".newv")).click();
    await U(() => $(".newv strong"));
    R.open = txt(".newv");`,
    "new-version",
  );
  expect(r.t).toContain("Baton 99.1.0 is out");
  expect(r.open).toContain("Faster than before");
}, 30_000);
it("a release that has nothing for this computer says so, and can be tried again", async () => {
  if (process.platform === "linux") {
    // Run from the source it counts as a package there, which only the system may replace: the command stands in the place of the button.
    const l = await ui(
      `await U(() => $(".now .newv")); R.t = txt(".newv"); R.copy = !!B("Copy the command", $(".newv")); R.up = !!B("Update", $(".newv"));`,
    );
    expect([l.t.includes("install.sh | bash"), l.copy, l.up]).toEqual([true, true, false]);
    return;
  }
  const r = await ui(
    `await U(() => $(".now .newv"));
    B("Update", $(".newv")).click();
    await U(() => B("Try again", $(".newv")));
    R.t = txt(".newv");`,
  );
  expect(r.t).toContain("This release has nothing for this computer");
}, 30_000);
it("Settings looks when it is asked, and the daily question can be switched off", async () => {
  version = "4.0.0"; // older than this one
  const before = asked;
  await call("newVersionLook");
  const r = await ui(
    `await U(() => $(".now"));
    R.none = !$(".newv");
    baton.command("settings");
    await U(() => /This is the newest version/.test(txt(".upd")));
    R.t = txt(".upd");
    B("Look now", $(".upd")).click();
    await W(300);
    const l = await U(() => $$(".toggle").find((e) => /Look for new versions/.test(e.textContent)));
    $("input", l).click();
    await W(300);`,
  );
  expect(r.none).toBe(true);
  expect(r.t).not.toContain("installer waits"); // that is for those who build it themselves
  expect(asked).toBe(before + 2);
  expect((await call("newVersion")).look).toBe(false);
}, 30_000);
