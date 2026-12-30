// Another Mac as a client: it may do everything, a phone gets none of that, and files and sign-ins reach the Mac in front of the owner. Then the
// other side: a Mac that is paired to another one leaves to that one what would otherwise happen twice.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { begin, conn, secrets } from "./connection-kit.ts";
import { startService } from "./fake-service.ts";
import { S, TOKEN, call, data, down, extra, has, home, portOf, restart, start, th, until } from "./harness.ts";
import { NAME, get, mac, network, pair, pairMac, phone, post, rang, said, setNet, tailscaleCalls } from "./phone-client.ts";

const client = join(data, "client.json"),
  head = (secret: string) => ({ "x-baton-device": secret }),
  file = (path: string, secret: string, more = "") => get(`/open-file?path=${encodeURIComponent(path)}${more}`, head(secret));
let secret = "",
  m: Awaited<ReturnType<typeof mac>>;
const svc = startService();
beforeAll(async () => {
  network({ BATON_AWAY: "1", BATON_AWAY_WAIT: "400", BATON_HOST_NAME: "Mac mini" });
  await begin();
  await call("phonesOn", { on: true });
  secret = await pairMac();
  m = await mac(secret);
}, 20000);
afterAll(async () => {
  await down();
  svc.stop();
});

test("a paired Mac gets the window of the Mac, and its page a cookie that no script can read", async () => {
  const me = await (await get("/me", head(secret))).json();
  expect(me).toMatchObject({ scope: "mac", host: "Mac mini" });
  const page = await get("/", head(secret)),
    cookie = page.headers.get("set-cookie")!;
  expect(await page.text()).not.toContain('class="phone"');
  expect(cookie).toContain(`__Host-baton=${secret};`);
  for (const w of ["Secure", "HttpOnly", "SameSite=Strict"]) expect(cookie).toContain(w);
  // The page itself comes with the cookie and gets no new one.
  const again = await get("/", { cookie: `__Host-baton=${secret}` });
  expect([again.status, again.headers.get("set-cookie")]).toEqual([200, null]);
  const b = await m.ask("boot");
  expect(b.host).toMatchObject({ name: "Mac mini", remote: true, fallback: false });
  expect((await call("boot")).host.remote).toBe(false);
});

test("it may do what the window of the Mac may do, terminals included", async () => {
  const uid = await m.ask("start", { account: "claude-1", cwd: th, prompt: "hello" });
  await has(uid, "You said hello");
  const id = await m.ask("term", { cwd: th, account: "claude-1", cols: 80, rows: 24 });
  await m.ask("termIn", { id, d: "echo $((40+2))x\r" });
  await until(() =>
    m.got
      .filter((e) => e.t === "term")
      .map((e) => e.d)
      .join("")
      .includes("42x"),
  );
  await m.ask("termEnd", { id });
  expect(await said(m.ask("toString"))).toBe("Unknown request");
});

test("a phone gets none of it, and never becomes a Mac", async () => {
  const cookie = await pair("act"),
    p = await phone(cookie),
    as = { cookie };
  for (const [q, x] of [
    ["statPath", { path: th }],
    ["browseDir", { path: home }],
    ["makeDir", { parent: th, name: "x" }],
    ["shellPresence", { atMac: true }],
    ["oauthCallback", { query: "code=1" }],
    ["term", { cwd: th, cols: 80, rows: 24 }],
    ["pairStart", { scope: "mac" }],
    ["moveCopy", {}],
  ] as const)
    expect([q, await said(p.ask(q, x))]).toEqual([q, expect.not.stringMatching(/^allowed/)]);
  expect((await get(`/open-file?path=${encodeURIComponent(join(th, "AGENTS.md"))}`, as)).status).toBe(403);
  expect((await p.ask("boot")).host).toBeUndefined();
  expect(await (await get("/", as)).text()).toContain("phone");
  // The header is for Macs only; a phone's secret in it opens nothing.
  const word = cookie.split("=")[1];
  expect(await (await get("/me", head(word))).json()).toEqual({ gone: true });
  const id = (await call("phones")).devices.find((d: any) => d.name === "Test phone").id;
  await call("phoneSet", { id, scope: "mac" });
  expect((await call("phones")).devices.find((d: any) => d.id === id).scope).toBe("act");
  p.ws.close();
});

test("nobody gets in without a secret, from another person or from another page", async () => {
  const f = "/open-file?path=" + encodeURIComponent(join(th, "AGENTS.md"));
  expect((await get(f)).status).toBe(401);
  expect((await get(f, { ...head(secret), "tailscale-user-login": "somebody@example.org" })).status).toBe(403);
  expect((await get(f, { ...head(secret), "tailscale-funnel-request": "?1" })).status).toBe(403);
  expect((await get(f, { ...head(secret), "sec-fetch-site": "cross-site" })).status).toBe(403);
  expect((await get(f, { ...head(secret), origin: "https://evil.example" })).status).toBe(403);
});

test("files come whole, with names that need care, and only from where agents work", async () => {
  const name = "Größe & 50% +1 #2.pdf",
    f = join(th, name);
  writeFileSync(f, "%PDF-1.7 test");
  const r = await file(f, secret);
  expect([r.status, r.headers.get("content-type"), r.headers.get("x-baton-open-mode"), await r.text()]).toEqual([
    200,
    "application/pdf",
    "open",
    "%PDF-1.7 test",
  ]);
  expect(await m.ask("statPath", { path: f })).toMatchObject({ name, isDir: false, size: 13, mode: "open", mtime: expect.any(Number) });
  // A program is never opened by a click, and a page never runs here.
  writeFileSync(join(th, "run.command"), "#!/bin/sh\n", { mode: 0o755 });
  writeFileSync(join(th, "page.svg"), "<svg/>");
  expect((await m.ask("statPath", { path: join(th, "run.command") })).mode).toBe("reveal");
  expect(await m.ask("pathsThere", { paths: [f, th, join(th, "none.md"), "/etc/hosts", join(data, "core.json"), "", "x"] })).toEqual([
    f,
    th,
  ]);
  const svg = await file(join(th, "page.svg"), secret, "&inline=1");
  expect([svg.headers.get("content-disposition")!.split(";")[0], svg.headers.get("content-security-policy")]).toEqual([
    "attachment",
    "default-src 'none'",
  ]);
  // Outside the home, and what lets others in, also through a link.
  symlinkSync(join(data, "core.json"), join(th, "innocent.json"));
  expect((await file("/etc/hosts", secret)).status).toBe(404);
  expect((await file(join(data, "core.json"), secret)).status).toBe(403);
  expect((await file(join(th, "innocent.json"), secret)).status).toBe(403);
  const l = await m.ask("browseDir", { path: th });
  expect(l.entries.map((e: any) => e.name)).toContain(name);
  expect(l.entries.map((e: any) => e.name)).not.toContain("innocent.json");
  expect(await said(m.ask("browseDir", { path: "/etc" }))).toBe("Outside your home folder");
  const made = await m.ask("makeDir", { parent: th, name: "new one" });
  expect(existsSync(made.path)).toBe(true);
  expect(await said(m.ask("makeDir", { parent: th, name: "../up" }))).toBe("Enter a valid folder name");
});

test("what is saved goes to the Mac in front of the owner, not to this one", async () => {
  const uid = await start("claude-1", "save me");
  await has(uid, "You said save me");
  const r = await m.ask("exportMd", { uid });
  expect([r.remote, r.name]).toEqual([true, "save me.md"]);
  expect(r.text).toContain("save me");
  expect(existsSync(join(home, "Downloads", r.name))).toBe(false);
});

test("the phone stays quiet while the owner is at the other Mac", async () => {
  await call("prefs", { ring: "away" });
  const cookie = await pair("act");
  await post("/push", { sub: { endpoint: "https://web.push.apple.com/x", keys: { p256dh: "a", auth: "b" } } }, { cookie });
  /** Did the phone ring for this question? With somebody there it rings only when a question stays open. */
  const asks = async (t: string) => {
    const n = rang().length,
      u = await start("claude-2", "question " + t);
    await until(() => S.get(u)?.pending.length);
    await Bun.sleep(100);
    const yes = rang().length > n;
    await call("interrupt", { uid: u });
    await until(() => !S.get(u)?.pending.length);
    return yes;
  };
  expect(await m.ask("shellPresence", { atMac: true })).toEqual({});
  expect(await asks("one")).toBe(false);
  await m.ask("shellPresence", { atMac: false });
  expect(await asks("two")).toBe(true);
  // A Mac that is closed says nothing more. With its connection, its word is gone too.
  const second = await mac(secret);
  await second.ask("shellPresence", { atMac: true });
  expect(await asks("three")).toBe(false);
  second.ws.close();
  await Bun.sleep(200);
  expect(await asks("four")).toBe(true);
});

test("a sign-in opens in the browser of the other Mac, and its answer comes back through it", async () => {
  const callback = "http://127.0.0.1:49321/callback";
  expect(await said(m.ask("connectionAdd", { service: "other", url: svc.url, redirectUri: "http://evil.example/callback" }))).toBe(
    "Invalid local callback address",
  );
  const { id, authUrl } = await m.ask("connectionAdd", { service: "other", url: svc.url, redirectUri: callback });
  expect(new URL(authUrl).searchParams.get("redirect_uri")).toBe(callback);
  // Somebody else's request to that port neither ends the sign-in nor learns anything.
  expect(await m.ask("oauthCallback", { query: "code=x&state=wrong" })).toMatchObject({ ok: false, open: true });
  const to = (await fetch(authUrl, { redirect: "manual" })).headers.get("location")!;
  expect(to).toStartWith(callback);
  const r = await m.ask("oauthCallback", { query: new URL(to).search });
  expect(r).toMatchObject({ ok: true, title: "Connected" });
  await until(() => conn(id)?.state === "ok");
  expect(existsSync(secrets)).toBe(true);
  expect((await m.ask("oauthCallback", { query: new URL(to).search })).ok).toBe(false);
});

test("a Mac that is removed is out at once and is told so; a closed door says something else", async () => {
  const other = await pairMac("Old Mac"),
    o = await mac(other),
    id = (await call("phones")).devices.find((d: any) => d.name === "Old Mac").id;
  await call("phoneRemove", { id });
  await until(() => o.closed() === 4001);
  expect(await (await get("/me", head(other))).json()).toEqual({ gone: true });
  // The app must not forget its pairing because of these.
  setNet({ state: "Stopped" });
  expect((await get("/me", { ...head(secret), host: "other.name" })).status).toBe(421);
  setNet({ state: "Running" });
  expect(await (await get("/me", head(secret))).json()).toMatchObject({ scope: "mac" });
});

test("the copy for another Mac leaves out who may come in here", async () => {
  const { path, name } = await call("moveCopy"),
    c = JSON.parse(Buffer.from(Bun.gunzipSync(new Uint8Array(readFileSync(path)))).toString());
  expect(name).toMatch(/^baton-\d{4}-\d\d-\d\d\.json\.gz$/);
  expect(c.tables.devices).toBeUndefined();
  expect(c.tables.kv.map((r: any) => r.k)).not.toContain("phones");
  // The daily copy for this Mac itself has both.
  await call("backupNow");
  const own = JSON.parse(
    Buffer.from(
      Bun.gunzipSync(new Uint8Array(readFileSync(join(data, "backups", readdirSync(join(data, "backups")).sort().at(-1)!)))),
    ).toString(),
  );
  expect(own.tables.devices.length).toBeGreaterThan(0);
  expect(own.tables.kv.map((r: any) => r.k)).toContain("phones");
});

test("once this Mac is paired to another one, the door closes and what was planned before rests", async () => {
  const uid = await start("claude-1", "for later");
  await has(uid, "You said for later");
  const soon = Date.now() + 2500,
    old = await call("trigger", { when: { type: "time", at: soon }, do: { type: "send", uid, text: "planned before" }, label: "before" });
  await Bun.sleep(20);
  mkdirSync(join(home, "Drive"), { recursive: true });
  // As the app writes it.
  writeFileSync(
    client,
    JSON.stringify({ remote: { url: "https://mini.tail0.ts.net", name: "Mac mini", deviceId: "a" }, since: Date.now(), preferLocal: true }),
  );
  const b = await call("boot");
  expect(b.host.fallback).toBe(true);
  expect(b.triggers.map((t: any) => t.id)).not.toContain(old.id);
  expect(await said(call("phonesOn", { on: true }))).toContain("reach Baton on Mac mini");
  await call("backupTo", { path: join(home, "Drive") });
  expect(existsSync(join(home, "Drive/Baton backup"))).toBe(false);
  const nu = await call("trigger", { when: { type: "time", at: soon }, do: { type: "send", uid, text: "planned here" }, label: "after" });
  expect(nu.id).toBeTruthy();
  await has(uid, "You said planned here", 15000);
  expect(JSON.stringify((await call("open", { uid })).items)).not.toContain("planned before");
  // After a start the door does not open again, and Tailscale is not asked to show it.
  await restart();
  const calls = readFileSync(tailscaleCalls, "utf8");
  await Bun.sleep(600);
  const st = await call("phones");
  expect([st.on, st.ready]).toEqual([false, false]);
  expect(readFileSync(tailscaleCalls, "utf8").slice(calls.length)).not.toContain("--bg");
  expect((await call("status")).armed).toBe(0);
}, 30000);

test("when it is forgotten again, this Mac takes over: the door opens, and what was missed is shown", async () => {
  rmSync(client);
  await restart();
  await until(() => existsSync(tailscaleCalls));
  let st: any;
  for (let i = 0; i < 40 && !(st = await call("phones")).ready; i++) await Bun.sleep(100);
  expect(st.ready).toBe(true);
  expect((await get("/me", head(secret))).status).toBe(200);
  expect((await call("boot")).triggers.map((t: any) => t.label)).toContain("before");
}, 20000);

// Last here: the core ends. tests/native-quit.ts does the same with the real app.
test("Quit Baton when ready: the app on this Mac is told before the core ends, one that looks in from another Mac is not", async () => {
  const far = await mac(await pairMac("Looks in")),
    here = new WebSocket(`ws://127.0.0.1:${portOf()}/ws`, { headers: { "x-baton-token": TOKEN } } as any),
    told: any[] = [];
  let closed = false;
  here.onmessage = (e) => void told.push(JSON.parse(String(e.data)));
  here.onclose = () => (closed = true);
  await new Promise((ok) => (here.onopen = ok));
  here.send(JSON.stringify({ id: 1, m: "hello", p: { kind: "shell" } }));
  await far.ask("hello", { kind: "shell" });
  await until(() => told.some((x) => x.id === 1));

  // Ready without the option: nobody is told to quit, and the core goes on.
  await call("sleepStart", {});
  await until(() => told.some((x) => x.t === "notify" && x.title === "Safe to close the Mac"));
  await Bun.sleep(900);
  expect([told.some((x) => x.t === "quit"), closed]).toEqual([false, false]);
  await call("sleepResumeNow");

  await call("sleepStart", { quitAfter: true });
  await until(() => closed, 12_000);
  expect(told.some((x) => x.t === "quit")).toBe(true);
  expect(far.got.some((x) => x.t === "notify" && x.title === "Ready — quitting Baton")).toBe(true);
  expect(far.got.some((x) => x.t === "quit")).toBe(false);
}, 25000);
