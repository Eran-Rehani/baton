// The real app as the owner's MacBook, and a pretend Mac mini: a core with scripted agents behind a TLS door that adds what Tailscale adds. The
// app pairs, shows the other Mac's sessions, fetches files, signs in, loses the connection, works alone and comes back. Its window stays off the
// screen, and nothing really opens. Needs dist/Baton.app. Run: bun tests/native-mac.ts
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { startService } from "./fake-service.ts";
import { S, call, down, has, home, restart, start, th, until } from "./harness.ts";
import { makeHome } from "./home.ts";
import { NAME, OWNER, PORT, network } from "./phone-client.ts";

const app = join(import.meta.dir, "../dist/Baton.app/Contents/MacOS/Baton"),
  book = join(home, "macbook"),
  bookData = join(book, "Library/Application Support/Baton"),
  dir = join(home, "drive"),
  svc = startService(),
  t0 = Date.now();
let fails = 0,
  n = 0;
const ok = (what: string, yes: unknown, more: unknown = "") => {
  if (!yes) fails++;
  console.log(
    `${yes ? "ok  " : "FAIL"} ${((Date.now() - t0) / 1000).toFixed(1).padStart(5)}s  ${what}${yes ? "" : `  ${typeof more === "string" ? more : JSON.stringify(more)}`}`,
  );
};

// ---------------------------------------------------------------- the pretend network
mkdirSync(dir, { recursive: true });
const key = join(home, "k.pem"),
  crt = join(home, "c.pem");
Bun.spawnSync(
  [
    "/usr/bin/openssl",
    "req",
    "-x509",
    "-newkey",
    "rsa:2048",
    "-nodes",
    "-days",
    "2",
    "-keyout",
    key,
    "-out",
    crt,
    "-subj",
    "/CN=localhost",
  ],
  { stderr: "ignore" },
);
const der = Buffer.from(readFileSync(crt, "utf8").replace(/-----[^-]+-----|\s/g, ""), "base64"),
  print = new Bun.CryptoHasher("sha256").update(der).digest("hex");
let door: ReturnType<typeof open> | null = null,
  port = 0,
  /** What Tailscale Serve answers while the core behind it is away. */ bad = false,
  downloads = 0;
function open() {
  const back = (s: string | null) => s?.replaceAll(`wss://${NAME}`, `wss://localhost:${port}`) ?? null;
  return Bun.serve<{ up: WebSocket; q: (string | Uint8Array)[] }>({
    hostname: "127.0.0.1",
    port,
    tls: { key: readFileSync(key, "utf8"), cert: readFileSync(crt, "utf8") },
    async fetch(req, s) {
      if (bad) return new Response("bad gateway", { status: 502 });
      const u = new URL(req.url),
        x = new Headers(req.headers);
      x.set("host", NAME);
      x.set("tailscale-user-login", OWNER);
      if (x.get("origin") === `https://localhost:${port}`) x.set("origin", `https://${NAME}`);
      if (u.pathname === "/open-file") downloads++;
      if (u.pathname === "/ws") {
        const hs: Record<string, string> = {};
        for (const k of ["host", "tailscale-user-login", "origin", "cookie", "x-baton-device"]) if (x.get(k)) hs[k] = x.get(k)!;
        const up = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, { headers: hs } as any);
        return s.upgrade(req, { data: { up, q: [] } }) ? undefined : new Response("", { status: 400 });
      }
      try {
        const r = await fetch(`http://127.0.0.1:${PORT}${u.pathname}${u.search}`, {
            method: req.method,
            headers: x,
            body: req.method === "POST" ? await req.arrayBuffer() : undefined,
            redirect: "manual",
            decompress: false,
          } as any),
          out = new Headers(r.headers);
        if (out.get("content-security-policy")) out.set("content-security-policy", back(out.get("content-security-policy"))!);
        return new Response(r.body, { status: r.status, headers: out });
      } catch {
        return new Response("bad gateway", { status: 502 });
      }
    },
    websocket: {
      open(ws) {
        const { up, q } = ws.data;
        up.onopen = () => q.splice(0).forEach((m) => up.send(m));
        up.onmessage = (e) => ws.send(String(e.data));
        up.onclose = (e) => ws.close(e.code >= 3000 ? e.code : 1000);
        up.onerror = () => ws.close(1011);
      },
      message(ws, m) {
        ws.data.up.readyState === 1 ? ws.data.up.send(String(m)) : ws.data.q.push(String(m));
      },
      close(ws) {
        ws.data.up.close();
      },
    },
  });
}
const netUp = () => {
    door ??= open();
    port = door.port!;
  },
  netDown = () => {
    door?.stop(true);
    door = null;
  };

// ---------------------------------------------------------------- the app
let shell = null as ReturnType<typeof Bun.spawn> | null;
const boot = () => {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir);
  n = 0;
  shell = Bun.spawn([app], {
    env: {
      HOME: book,
      USER: process.env.USER!,
      PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
      TMPDIR: process.env.TMPDIR!,
      BATON_DATA: bookData,
      BATON_TAILSCALE: join(home, "no-tailscale"),
      BATON_SECRETS: join(book, "secrets.json"),
      BATON_OPEN: "/usr/bin/true",
      BATON_SELFTEST: `drive:${dir}`,
      BATON_TEST_CERT: print,
      BATON_PATIENCE: "1.5",
      BATON_PROBE: "1",
    },
    stdout: "ignore",
    stderr: "ignore",
  });
};
/** One step in the app; the answer is what the page or the shell says. */
async function step(js: string, ms = 12_000): Promise<string> {
  const out = join(dir, `${++n}.out`),
    f = join(dir, `${n}.js`);
  writeFileSync(f, js);
  const t = Date.now();
  while (!existsSync(out)) {
    if (Date.now() - t > ms) throw new Error(`no answer to step ${n}: ${js.slice(0, 200)}`);
    await Bun.sleep(40);
  }
  await Bun.sleep(20);
  return readFileSync(out, "utf8");
}
const state = async () => JSON.parse(await step("native:state")),
  /** Waits until the shell is as described. */ when = async (what: string, f: (s: any) => boolean, ms = 15_000) => {
    const t = Date.now();
    let s: any;
    do {
      s = await state();
      if (f(s)) return ok(what, true);
      await Bun.sleep(150);
    } while (Date.now() - t < ms);
    ok(what, false, s);
  },
  U = `const U = async (f, m = 8000) => { const t = Date.now(); for (;;) { let v; try { v = f(); } catch {} if (v) return v; if (Date.now() - t > m) throw new Error("timeout " + f); await new Promise((r) => setTimeout(r, 30)); } };
const $ = (q) => document.querySelector(q), $$ = (q) => [...document.querySelectorAll(q)], B = (t, r = document) => [...r.querySelectorAll("button")].find((b) => b.textContent.trim().startsWith(t));
const V = (e, v) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(e, v); e.dispatchEvent(new Event("input", { bubbles: true })); };\n`,
  /** A step in the page. What goes wrong in it ends the test. */ page = async (js: string, ms?: number) => {
    const r = await step(U + js, ms);
    if (r.startsWith("js: ")) throw new Error(`${r} in ${js.slice(0, 160)}`);
    return r;
  },
  soon = async (f: () => Promise<unknown>, ms = 8000) => {
    for (const t = Date.now(); Date.now() - t < ms; await Bun.sleep(60)) if (await f()) return true;
    return false;
  },
  opened = () => (existsSync(join(dir, "opened.log")) ? readFileSync(join(dir, "opened.log"), "utf8").trim().split("\n") : []);

try {
  makeHome(book, process.execPath, { fakeClaude: true });
  // In a terminal the pretend Claude Code of the other Mac says what it was called with, and stays.
  const agent = join(home, "fake-claude");
  writeFileSync(agent, readFileSync(agent, "utf8").replace("\n", '\nif [ -t 0 ]; then echo "in a terminal: $*"; exec cat; fi\n'), {
    mode: 0o755,
  });
  network({ BATON_HOST_NAME: "Mac mini", BATON_AWAY: "1", BATON_SECRETS: join(home, "secrets.json"), BATON_OPEN: "/usr/bin/true" });
  await (await import("./harness.ts")).up();
  await call("phonesOn", { on: true });
  netUp();
  const probe = await fetch(`https://localhost:${port}/me`, {
    headers: { "x-baton-device": "x" },
    tls: { rejectUnauthorized: false },
  } as any);
  ok("the pretend network answers", (await probe.text()) === '{"gone":true}', probe.status);
  const uid = await start("claude-1", "I live on the mini");
  await has(uid, "You said I live on the mini");
  boot();

  // ---- alone, as before
  await when("starts with the core of this Mac, and is not paired", (s) => s.loaded && !s.configured && !s.connected && s.link);
  await page(`baton.command("settings"); await U(() => $('input[aria-label="Address of the other Mac"]')); return "";`);
  const { code } = await call("pairStart", { scope: "mac" });
  const wrong = await page(
    `V($('input[aria-label="Address of the other Mac"]'), "https://localhost:${port}/"); V($('input[aria-label="Code"]'), "00000000"); await U(() => !B("Connect", $(".rh-connect")).disabled); B("Connect", $(".rh-connect")).click(); return (await U(() => $(".rh-connect .need-t"))).textContent;`,
  );
  ok("a wrong code is refused in words", wrong === "Wrong code", wrong);

  // ---- paired
  await page(
    `V($('input[aria-label="Code"]'), "${code.slice(0, 4)} ${code.slice(4)}"); await U(() => !B("Connect", $(".rh-connect")).disabled); B("Connect", $(".rh-connect")).click(); return "";`,
  );
  await when("pairs, and shows the page of the other Mac", (s) => s.connected && s.loaded && s.link && s.page === "https://localhost");
  const seen = await page(
    `await U(() => document.body.innerText.includes("I live on the mini")); return JSON.stringify([document.cookie, $(".rh-pill")?.textContent]);`,
  );
  ok("its session is in the list, its name below, and no script sees the login", seen === '["","Mac mini"]', seen);
  const cfg = JSON.parse(readFileSync(join(bookData, "client.json"), "utf8"));
  ok(
    "the file about the pairing holds no login",
    cfg.remote.name === "Mac mini" &&
      cfg.since > Date.now() - 60_000 &&
      !JSON.stringify(cfg).includes("." + "x") &&
      !/\.[\w-]{43}/.test(JSON.stringify(cfg)),
    cfg,
  );

  // ---- outside the window: the menu bar, the Dock, the field above other apps
  const asks = await start("claude-2", "question about the sails");
  await until(() => S.get(asks)?.pending.length);
  const g = JSON.parse(await step("native:glance"));
  ok(
    "the menu bar tells who needs the owner on the other Mac, what is left, and who worked when",
    g.head === "1 needs you" && g.needs.length === 1 && g.caps.includes("C1") && g.dock[0] === g.needs[0] && g.lanes > 1 && g.pictures,
    g,
  );
  // An agent is kept in view with the menu of its row. In a browser there is no such thing.
  const held = await page(
    `const row = await U(() => $$(".row-s").find((x) => x.textContent.includes("question about the sails"))); row.querySelector(".menu-b").click();
    (await U(() => $$(".pop button").find((x) => x.textContent.includes("Keep in view")))).click();
    await U(() => $('[title="Kept in view above other apps"]')); return (await U(() => $$(".toast span").find((x) => x.textContent.includes("above other apps")))).textContent;`,
  );
  const f = JSON.parse(await step("native:float"));
  ok(
    "it stands above other apps then: a click opens it, the cross lets it go, and put away it comes back when something else happens in it",
    held.includes("above other apps") &&
      S.get(asks)?.inView &&
      f.rows.length === 1 &&
      f.rows[0][0] === g.needs[0] &&
      f.rows[0][2] === "need" &&
      f.rows[0][3] === "kept" &&
      f.did.join() === [`open ${asks}`, `off ${asks}`, `open ${asks}`].join() &&
      f.left.join() === "1,0,1" &&
      f.pictures &&
      f.floats,
    [held, f],
  );
  const opened1 = await page(`return (await U(() => $(".ses .ttl h1"))).textContent;`);
  ok(
    "the panel is there only while Baton is not in front, as high as what it says, and a click in it opens the session",
    f.panel.join() === "false,true,false" && f.high > 44 && f.high < 70 && opened1 === "question about the sails",
    [f.panel, f.high, opened1],
  );
  // With the setting everything that works stands there.
  const was = (await call("boot")).prefs.look;
  await call("prefs", { look: { ...was, float: true } });
  const all = JSON.parse(await step("native:float")).rows as string[][];
  ok(
    "or everything that works, whoever needs the owner first",
    all.length > 1 && all[0][2] === "need" && all.some((x) => x[2] === "work"),
    all,
  );
  await call("prefs", { look: was });
  if (process.env.BATON_SHOTS)
    for (const f of ["glance-light", "glance-dark", "quick-dark", "float-light", "float-dark"])
      copyFileSync(join(dir, `${f}.png`), join(process.env.BATON_SHOTS, `${f}.png`));
  await step("native:start");
  const typed = await page(`const v = (await U(() => $(".sheet textarea"))).value; B("Cancel", $(".sheet")).click(); return v;`);
  ok("what is typed above other apps opens a new session, which still has to be started", typed === "Compare the two runs", typed);
  const idea = await step("native:keep");
  const ideas = JSON.stringify(await call("ideas"));
  ok("or it is kept as an idea, on the other Mac", idea === "kept" && ideas.includes("Try a finer grid near the wall"), [
    idea,
    ideas.slice(0, 300),
  ]);
  await call("interrupt", { uid: asks });
  await until(() => !S.get(asks)?.pending.length);

  // ---- files
  const pdf = join(th, "Größe & 50% +1 #2.pdf");
  writeFileSync(pdf, "%PDF-1.7 from the mini");
  const fetchIt = `const mh = webkit.messageHandlers.baton; return await new Promise((r) => { const had = baton.reply; baton.reply = (i, v) => { if (i === 990001) { baton.reply = had; r(v); } else had(i, v); }; mh.postMessage({ m: "openRemoteFile", id: 990001, path: ${JSON.stringify(pdf)}, filename: ${JSON.stringify("Größe & 50% +1 #2.pdf")}, mark: "MARK" }); });`;
  const got = JSON.parse(await page(fetchIt.replace("MARK", "1:22")));
  ok(
    "a PDF of the other Mac comes to this one and opens here",
    got.ok && readFileSync(got.path, "utf8") === "%PDF-1.7 from the mini" && opened().at(-1)?.startsWith("open file://"),
    [got, opened()],
  );
  const before = downloads;
  await page(fetchIt.replace("MARK", "1:22"));
  ok("the same one again opens at once, without the network", downloads === before && opened().length === 2, [before, downloads]);
  writeFileSync(pdf, "%PDF-1.7 a new version");
  const again = JSON.parse(await page(fetchIt.replace("MARK", "2:22")));
  ok("a new version is fetched", readFileSync(again.path, "utf8") === "%PDF-1.7 a new version", again);

  // ---- the same by hand: the files of the other Mac, its folders for a new session, and its terminal
  const look = async (name: string) => {
    if (!process.env.BATON_SHOTS) return;
    await Bun.sleep(500);
    writeFileSync(join(process.env.BATON_SHOTS, `${name}.png`), readFileSync(join(dir, await step("native:picture"))));
  };
  await page(`$(".rh-pill").click(); (await U(() => B("Files on Mac mini"))).click(); return "";`);
  for (const f of th.slice(home.length + 1).split("/"))
    await page(`(await U(() => $$(".rf-row button").find((b) => b.textContent === ${JSON.stringify(f)}))).click(); return "";`);
  await page(`(await U(() => $$(".rf-row button").find((b) => b.textContent.startsWith("Größe")))).click(); return "";`);
  await until(() => opened().length === 4, 6000);
  await look("files");
  ok("a click in its files opens one here", opened().at(-1)?.includes(".pdf"), opened());
  await page(`(await U(() => $('.rf-row button[title^="Save to Downloads"]'))).click(); return "";`);
  await until(() => opened().at(-1)?.startsWith("reveal "), 6000);
  ok(
    "one that is saved lies in the downloads of this Mac",
    opened()
      .at(-1)
      ?.startsWith(`reveal ${join(book, "Downloads")}/`),
    opened().at(-1),
  );
  await page(`baton.command("new"); await U(() => $(".sheet textarea")); return "";`);
  const picker = await page(
    `for (const b of $$(".sheet button")) { if (B("Other…")) break; if (/report|folder|~/i.test(b.textContent + b.title)) { b.click(); await new Promise((r) => setTimeout(r, 60)); } } (await U(() => B("Other…"))).click(); await U(() => $(".rf-list .rf-row")); return document.body.innerText.includes("folder on Mac mini") ? "there" : "elsewhere";`,
  );
  ok("the folder of a new session is chosen on the other Mac", picker === "there", picker);
  await look("folder");
  await page(
    `B("Choose").click(); await U(() => !$(".rf-list")); B("Cancel", $(".sheet")).click(); await U(() => !$(".sheet")); return "";`,
  );
  await page(
    `baton.command("open", ${JSON.stringify(uid)}); await U(() => document.body.innerText.includes("You said I live on the mini")); return "";`,
  );
  await page(
    `baton.command("palette"); const e = await U(() => $('input[placeholder="Search"]')); V(e, "Open in Terminal"); await new Promise((r) => setTimeout(r, 300)); e.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); await U(() => $(".rf-term .xterm")); return "";`,
  );
  await page(`await U(() => $(".rf-term").textContent.includes("in a terminal: --resume")); return "";`);
  await Bun.sleep(600);
  const terms = (await call("status")).terms;
  ok("its terminal runs there, once", terms === 1, terms);
  await look("terminal");
  await page(
    `B("Close", $(".sheet")).click(); await U(() => !$(".rf-term")); baton.command("settings"); (await U(() => $$("h2").find((x) => x.textContent.startsWith("Another Mac")))).scrollIntoView(); return "";`,
  );
  await soon(async () => (await call("status")).terms === 0);
  ok("and ends with its window", (await call("status")).terms === 0);
  await look("settings");
  const leaving = await page(
    `baton.command("now"); await U(() => B("Suggest")); return String(document.body.innerText.includes("I'm leaving"));`,
  );
  ok("nobody is asked to prepare the other Mac for sleep", leaving === "false", leaving);

  // ---- a sign-in through the browser of this Mac
  const conn = page(
    `const mh = webkit.messageHandlers.baton, ask = (m, p = {}) => new Promise((r) => { const id = 990100 + Math.floor(Math.random() * 800), had = baton.reply; baton.reply = (i, v) => { if (i === id) { baton.reply = had; r(v); } else had(i, v); }; mh.postMessage({ m, id, ...p }); });
return await ask("oauthBegin");`,
  );
  const back = JSON.parse(await conn),
    { id, authUrl } = await call("connectionAdd", {
      service: "other",
      url: svc.url,
      redirectUri: `http://127.0.0.1:${back.port}/callback`,
    });
  const stray = await (await fetch(`http://127.0.0.1:${back.port}/callback?code=1&state=wrong`)).text();
  const done = await (await fetch(authUrl)).text();
  ok("a sign-in is answered on this Mac and ends on the other", stray.includes("no longer open") && done.includes("Connected"), [
    stray.slice(-90),
    done.slice(-90),
  ]);
  await soon(async () => (await call("boot")).connections.find((c: any) => c.id === id)?.state === "ok");

  // ---- sleep and a network that goes away
  await step("native:wake");
  await when("after a wake it is still with the other Mac", (s) => s.connected && s.link);
  await page(`window.mine = 1; return "";`);
  netDown();
  await step("native:wake"); // the lid opens, and the network is not there yet
  await step("native:drop");
  await Bun.sleep(3000);
  const lost = await page(`return JSON.stringify([window.mine, (await U(() => $(".lostbar"))).textContent]);`);
  ok("without a network the page stays and offers this Mac", lost === '[1,"Reconnecting to Mac miniWork on this Mac"]', lost);
  netUp();
  await when("the connection comes back by itself", (s) => s.connected && s.link && s.hostOnline);
  const same = await page(`await U(() => !$(".lostbar")); return String(window.mine);`);
  ok("and the page was not loaded again", same === "1", same);

  // ---- the core of the other Mac starts again; meanwhile the network's door answers with an error
  bad = true;
  await restart();
  await soon(async () => (await call("phones")).ready);
  await step("native:drop");
  await Bun.sleep(700);
  bad = false;
  await when("a new start of the other core is found", (s) => s.connected && s.link && s.loaded);
  const fresh = await page(`await U(() => document.body.innerText.includes("I live on the mini")); return String(window.mine);`);
  ok("and its page is loaded anew", fresh === "undefined", fresh);

  // ---- working alone
  netDown();
  await step("native:drop");
  await page(`(await U(() => $(".lostbar") && B("Work on this Mac"))).click(); return "";`);
  await when(
    "one click, and this Mac works alone",
    (s) => !s.connected && s.loaded && s.link && s.preferLocal && s.page === "http://127.0.0.1",
  );
  const alone = await page(
    `await U(() => $(".rh-pill")); return JSON.stringify([$(".rh-pill").textContent, document.body.innerText.includes("I live on the mini")]);`,
  );
  ok("it shows its own sessions and says where it is", alone === '["This Mac",false]', alone);
  netUp();
  await Bun.sleep(500);
  await when("chosen by the owner, it stays there although the other one is back", (s) => s.hostOnline && !s.connected, 20_000);
  await Bun.sleep(1200);
  ok("also a moment later", !(await state()).connected);
  await page(`$(".rh-pill").click(); (await U(() => B("Connect to Mac mini"))).click(); return "";`);
  await when("and goes back when the owner says so", (s) => s.connected && s.loaded && !s.preferLocal);

  // ---- started while the other Mac is out of reach
  netDown();
  await step("native:quit");
  await shell!.exited;
  ok("closing the app leaves the other Mac's core alone", (await call("status")).phones === true);
  boot();
  await when(
    "started without the other Mac, it works alone",
    (s) => !s.connected && s.loaded && s.configured && !s.preferLocal && !s.hostOnline,
    20_000,
  );
  const said = await page(`return (await U(() => $(".toast"))).textContent;`);
  ok("and says so", said.includes("Mac mini cannot be reached"), said);
  netUp();
  await when("nothing was begun here, so it changes by itself when the other one is back", (s) => s.connected && s.loaded, 25_000);

  // ---- the same, but something was begun
  netDown();
  await step("native:quit");
  await shell!.exited;
  boot();
  await when("alone again", (s) => !s.connected && s.loaded && s.configured, 20_000);
  await page(
    `baton.command("new"); const e = await U(() => $(".sheet textarea")); const p = HTMLTextAreaElement.prototype; Object.getOwnPropertyDescriptor(p, "value").set.call(e, "a thought"); e.dispatchEvent(new Event("input", { bubbles: true })); return "";`,
  );
  netUp();
  await when("the other one is back", (s) => s.hostOnline, 25_000);
  await Bun.sleep(1500);
  const kept = await page(`return JSON.stringify([$(".sheet textarea")?.value, $(".lostbar")?.textContent]);`);
  ok(
    "what is being written is not lost, and the way back is offered",
    kept === '["a thought","Mac mini is backConnect"]' && !(await state()).connected,
    idea,
  );
  await page(`B("Connect", $(".lostbar")).click(); return "";`);
  await when("one click goes back", (s) => s.connected && s.loaded);

  // ---- removed on the other side
  const dev = (await call("phones")).devices.find((d: any) => d.scope === "mac");
  await call("phoneRemove", { id: dev.id });
  await when("removed there, it works alone and asks to be paired again", (s) => !s.connected && s.revoked && s.loaded, 20_000);
  await page(
    `baton.command("settings"); await U(() => $('input[aria-label="Address of the other Mac"]')); (await U(() => $('button[title="Forget"]'))).click(); (await U(() => B("Forget"))).click(); return "";`,
  );
  await when("forgotten, it is a Mac of its own", (s) => !s.configured && s.loaded && s.link);
  ok(
    "and nothing of the pairing is left",
    !existsSync(join(bookData, "client.json")) && !/\.[\w-]{43}/.test(readFileSync(join(bookData, ".test-remote-secrets.json"), "utf8")),
  );
} catch (e: any) {
  ok("the test ran to its end", false, e.message);
}
await step("native:quit").catch(() => {});
await Promise.race([shell?.exited, Bun.sleep(4000)]);
shell?.kill();
const c = existsSync(join(bookData, "core.json")) && JSON.parse(readFileSync(join(bookData, "core.json"), "utf8"));
if (c?.pid)
  try {
    process.kill(c.pid);
  } catch {}
netDown();
svc.stop();
await down();
console.log(fails ? `native-mac: ${fails} FAILED` : "native-mac: pass");
process.exit(fails ? 1 : 0);
