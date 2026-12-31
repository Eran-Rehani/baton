// Private mode: zero DB writes, excluded Work, self-cleaning folder, private uploads & PC pictures, extra-private Local confinement,
// phone access without audit rows or push notifications, and crash recovery sweep.
import { Database } from "bun:sqlite";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { png, startComfy, type FakeComfy } from "./fake-comfy.ts";
import { pcAt } from "./fake-pc.ts";
import { fakeSsh } from "./fake-ssh.ts";
import { S, TOKEN, call, data, down, events, extra, gate, has, home, items, portOf, restart, until, up } from "./harness.ts";
import { fakeTailscale, proxy, type Proxied } from "./phone-proxy.ts";
import { SLOW } from "./slow.ts";
import { app, shows } from "./webkit.ts";

const NAME = "priv.tail0.ts.net",
  WHO = "owner@example.org",
  GPORT = gate(47700, 90);
let comfy: FakeComfy,
  localSrv: ReturnType<typeof Bun.serve>,
  px: Proxied,
  phoneCookie = "";
const pc = pcAt(home);

function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isSymbolicLink()) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.isFile()) out.push(p);
  }
  return out;
}
/** With a word in it: four digits alone also stand in random ids, ports and process numbers. */
function findNeedle(root: string, needle: string): string[] {
  const hits: string[] = [];
  for (const f of walk(root)) {
    try {
      if (statSync(f).size > 30_000_000) continue;
      let buf = readFileSync(f);
      if (f.endsWith(".gz")) buf = Buffer.from(Bun.gunzipSync(new Uint8Array(buf)));
      if (buf.toString("latin1").includes(needle)) hits.push(f);
    } catch {}
  }
  return hits;
}

const why = (p: Promise<any>) =>
  p.then(
    (r) => "allowed: " + JSON.stringify(r),
    (e: any) => e.message,
  );

beforeAll(async () => {
  comfy = startComfy();
  pc.on();
  pc.set((p) => {
    p.real[8188] = comfy.port;
    p.top = [{ pid: 4, mb: 420, name: "dwm" }];
  });
  // Local OpenAI-compatible mock server that tests tool calls and plain chat.
  localSrv = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req) {
      const u = new URL(req.url).pathname;
      if (u === "/v1/models") return Response.json({ data: [{ id: "priv-local", max_model_len: 16384 }] });
      if (u === "/v1/chat/completions") {
        const b: any = await req.json();
        const msgs: any[] = b.messages || [];
        const last = msgs.at(-1);
        const tools = (b.tools || []).map((t: any) => t.function?.name);
        // After a tool result, reply with the tool output.
        if (last?.role === "tool") {
          const text = `TOOL_DONE:${last.content}`;
          const c1 = {
            id: "c",
            object: "chat.completion.chunk",
            choices: [{ index: 0, delta: { role: "assistant", content: text }, finish_reason: null }],
          };
          const c2 = {
            id: "c",
            object: "chat.completion.chunk",
            choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
            usage: { prompt_tokens: 10, completion_tokens: 10 },
          };
          return new Response(`data: ${JSON.stringify(c1)}\n\ndata: ${JSON.stringify(c2)}\n\ndata: [DONE]\n\n`, {
            headers: { "content-type": "text/event-stream" },
          });
        }
        const prompt = typeof last?.content === "string" ? last.content : (last?.content || []).map((x: any) => x.text || "").join("");
        const m = /^CALL (\S+) (\{.*\})$/m.exec(prompt);
        if (m) {
          const tc = [{ index: 0, id: "call_1", type: "function", function: { name: m[1], arguments: m[2] } }];
          const c1 = {
            id: "c",
            object: "chat.completion.chunk",
            choices: [{ index: 0, delta: { role: "assistant", tool_calls: tc }, finish_reason: null }],
          };
          const c2 = {
            id: "c",
            object: "chat.completion.chunk",
            choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
            usage: { prompt_tokens: 10, completion_tokens: 10 },
          };
          return new Response(`data: ${JSON.stringify(c1)}\n\ndata: ${JSON.stringify(c2)}\n\ndata: [DONE]\n\n`, {
            headers: { "content-type": "text/event-stream" },
          });
        }
        const reply = `LOCAL_OK(${tools.join(",")}) ${prompt}`;
        const c1 = {
          id: "c",
          object: "chat.completion.chunk",
          choices: [{ index: 0, delta: { role: "assistant", content: reply }, finish_reason: null }],
        };
        const c2 = {
          id: "c",
          object: "chat.completion.chunk",
          choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
          usage: { prompt_tokens: 10, completion_tokens: 10 },
        };
        return new Response(`data: ${JSON.stringify(c1)}\n\ndata: ${JSON.stringify(c2)}\n\ndata: [DONE]\n\n`, {
          headers: { "content-type": "text/event-stream" },
        });
      }
      return new Response("not found", { status: 404 });
    },
  });
  writeFileSync(
    join(data, "models.json"),
    JSON.stringify({
      servers: [
        {
          id: "loc",
          name: "LocalPriv",
          kind: "openai",
          place: "mac",
          port: localSrv.port,
          ctx: 16384,
          models: [{ id: "priv-local", name: "PrivLocal", ctx: 16384 }],
        },
      ],
    }),
  );
  writeFileSync(join(home, "tailscale"), fakeTailscale(process.execPath, NAME, WHO, join(home, "net.json")), { mode: 0o755 });
  Object.assign(extra, fakeSsh(home), {
    BATON_TAILSCALE: join(home, "tailscale"),
    BATON_GATE_PORT: String(GPORT),
    BATON_SECOND: "30",
    BATON_MINUTE: "4000",
    BATON_AWAY: "0",
    BATON_PRIVATE_GRACE_MS: "250",
  });
  await up();
  await call("phonesOn", { on: true });
  px = proxy(GPORT, NAME, WHO);
  const { code } = await call("pairStart", { scope: "act" });
  const r = await fetch(`${px.url}/pair`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code, name: "TestPhone" }),
  });
  expect(r.status).toBe(200);
  phoneCookie = px.cookie();
  expect(phoneCookie).toContain("__Host-baton=");
}, 20000);

afterAll(async () => {
  px?.stop();
  localSrv?.stop(true);
  await down();
  comfy?.stop();
});

async function phoneRpc(m: string, p: any = {}) {
  const ws = new WebSocket(`ws://127.0.0.1:${GPORT}/ws`, {
    headers: {
      host: NAME,
      "tailscale-user-login": WHO,
      origin: `https://${NAME}`,
      cookie: phoneCookie,
    },
  } as any);
  await new Promise((ok, no) => {
    ws.onopen = ok;
    ws.onerror = no;
  });
  return await new Promise<any>((ok, no) => {
    ws.onmessage = (e) => {
      const d = JSON.parse(String(e.data));
      if (d.id === 1) {
        ws.close();
        d.e ? no(new Error(d.e)) : ok(d.r);
      }
    };
    ws.send(JSON.stringify({ id: 1, m, p }));
  });
}

describe("policy & isolation", () => {
  test("Claude Work (institutional) is refused in private mode", async () => {
    expect(await why(call("start", { account: "claude-work", cwd: "", prompt: "hello", private: true }))).toMatch(/institutional|private/i);
  });

  test("private Claude session writes zero rows to baton.db, uses private uploads, blocks persistence ops, and wipes completely", async () => {
    const phrase = "PRIV_CLAUDE_CANARY_9481";
    const upRes = await fetch(`http://127.0.0.1:${portOf()}/upload`, {
      method: "POST",
      headers: { "x-baton-token": TOKEN, "content-type": "text/plain", "x-name": "secret.txt", "x-private": "1" },
      body: `upload ${phrase}\n`,
    });
    const uploaded = await upRes.json();
    expect(uploaded.path).toContain("/private/");
    expect(existsSync(join(data, "attachments")) && readdirSync(join(data, "attachments")).some((f) => f.includes("secret"))).toBe(false);

    const uid = await call("start", { account: "claude-1", cwd: "", prompt: `Ask ${phrase}`, images: [uploaded], private: true });
    await until(() => S.get(uid)?.status === "idle" && S.get(uid)?.turns >= 1, 9000);
    const claudeItems = await items(uid);
    expect(claudeItems.some((i: any) => i.k === "text" && i.text.includes(`You said Ask ${phrase}`))).toBe(true);
    const s = S.get(uid);
    expect(s.private).toBe(true);
    expect(s.title).toBe("Private session");
    expect(s.preview).toBe("");
    expect(s.firstPrompt).toBe("");

    // Persistence-leaking operations are refused on private sessions
    for (const [m, p] of [
      ["pin", { uid, v: true }],
      ["archive", { uid, v: true }],
      ["rename", { uid, title: "leak" }],
      ["annotate", { uid, note: "leak" }],
      ["branch", { uid }],
      ["handoff", { uid, account: "claude-2", mode: "brief" }],
      ["exportMd", { uid }],
      ["recap", { uid }],
      ["release", { uid }],
      ["deleteLook", { uids: [uid] }],
    ] as const) {
      if (m === "deleteLook") {
        const res = await call(m, p);
        expect(res.list[0].no).toMatch(/private/i);
      } else {
        expect(await why(call(m, p))).toMatch(/private/i);
      }
    }

    // No notifications emitted for private session
    expect(events.some((e) => e.t === "notify" && e.uid === uid)).toBe(false);

    // Zero traces in baton.db even while open
    const db = new Database(join(data, "baton.db"), { readonly: true });
    expect(db.query("SELECT * FROM sessions WHERE uid=?").get(uid)).toBeNull();
    expect(db.query("SELECT * FROM meta WHERE uid=?").get(uid)).toBeNull();
    db.close();

    // End & wipe removes everything
    expect(await call("privateEnd", { uid })).toBe(true);
    await until(() => !S.has(uid));
    expect(findNeedle(home, phrase)).toEqual([]);
    expect(existsSync(join(data, "private"))).toBe(false);
  }, 15000);

  test("private session auto-wipes when its last viewer disconnects (watching grace)", async () => {
    const phrase = "PRIV_AUTOWIPE_DISCONNECT_3319";
    const uid = await call("start", { account: "claude-1", cwd: "", prompt: `Ask ${phrase}`, private: true });
    await until(() => S.get(uid)?.status === "idle" && S.get(uid)?.turns >= 1, 9000);

    // Open on a separate client WS (simulating a tab/window viewing it), then disconnect without calling privateEnd
    const ws = new WebSocket(`ws://127.0.0.1:${portOf()}/ws`, { headers: { "x-baton-token": TOKEN } } as any);
    await new Promise((ok) => (ws.onopen = ok));
    await new Promise<void>((ok) => {
      ws.onmessage = (e) => {
        const d = JSON.parse(String(e.data));
        if (d.id === 1) ok();
      };
      ws.send(JSON.stringify({ id: 1, m: "open", p: { uid } }));
    });
    ws.close();

    // After BATON_PRIVATE_GRACE_MS (250ms), core automatically wipes the private session and all traces
    await until(() => !S.has(uid), 5000);
    expect(findNeedle(home, phrase)).toEqual([]);
    expect(existsSync(join(data, "private"))).toBe(false);
  }, 15000);
});

describe("extra private (Local) & temporary files", () => {
  test("Local private session writes no local/*.jsonl, removes shell, confines files to temp folder, and saves chosen output", async () => {
    const phrase = "PRIV_LOCAL_CANARY_7732";
    const uid = await call("start", { account: "local", cwd: "", model: "loc/priv-local", prompt: `Chat ${phrase}`, private: true });
    await until(() => S.get(uid)?.status === "idle" && S.get(uid)?.turns >= 1, 9000);
    const it1 = await items(uid);
    const reply1 = it1.find((i: any) => i.k === "text")?.text || "";
    expect(reply1).toContain("LOCAL_OK(");
    expect(reply1).not.toContain("run_command");
    expect(reply1).toContain("write_file");
    expect(S.get(uid)?.title).toBe("Private · Local");

    // No local/<id>.jsonl written
    expect(existsSync(join(data, "local")) ? readdirSync(join(data, "local")) : []).toEqual([]);

    // Attempt to read outside the temporary folder is refused
    await call("send", { uid, text: `CALL read_file ${JSON.stringify({ path: join(home, "workspace/simulations/AGENTS.md") })}` });
    await until(() => S.get(uid)?.status === "idle" && S.get(uid)?.turns >= 2, 9000);
    const it2 = await items(uid);
    expect(
      it2.some((i: any) => i.k === "tool" && i.status === "err" && /private session|temporary working folder/i.test(i.out || "")),
    ).toBe(true);

    // Write a file inside the temporary folder -> asks permission -> allow -> list + save to Downloads
    await call("send", { uid, text: `CALL write_file ${JSON.stringify({ path: "keepme.txt", content: `saved ${phrase}\n` })}` });
    const ask = await until(() => S.get(uid)?.pending?.[0], 9000);
    await call("answer", { uid, id: ask.id, answer: { choice: "allow" } });
    await until(() => S.get(uid)?.status === "idle" && S.get(uid)?.turns >= 3, 9000);

    const files = await call("privateFiles", { uid });
    expect(files.map((f: any) => f.path)).toEqual(["keepme.txt"]);
    // Authenticated download works on both Mac and paired iPhone, while unpaired requests are rejected
    const macDl = await fetch(`http://127.0.0.1:${portOf()}/private-file/${encodeURIComponent(uid)}/keepme.txt`, {
      headers: { "x-baton-token": TOKEN },
    });
    expect(macDl.status).toBe(200);
    expect(await macDl.text()).toBe(`saved ${phrase}\n`);
    const phoneDl = await fetch(`${px.url}/private-file/${encodeURIComponent(uid)}/keepme.txt`, {
      headers: { cookie: phoneCookie },
    });
    expect(phoneDl.status).toBe(200);
    expect(await phoneDl.text()).toBe(`saved ${phrase}\n`);
    const unauthDl = await fetch(`http://127.0.0.1:${GPORT}/private-file/${encodeURIComponent(uid)}/keepme.txt`, {
      headers: { host: NAME, "tailscale-user-login": WHO },
    });
    expect(unauthDl.status).toBe(401);
    const saved = await call("privateSaveFile", { uid, path: "keepme.txt" });
    expect(readFileSync(saved, "utf8")).toBe(`saved ${phrase}\n`);

    // End & wipe deletes temp folder while preserving the explicitly saved file
    await call("privateEnd", { uid });
    await until(() => !S.has(uid));
    expect(existsSync(saved)).toBe(true);
    expect(existsSync(join(data, "private"))).toBe(false);
    // Zero traces anywhere except the explicitly saved file
    expect(findNeedle(home, phrase)).toEqual([saved]);
    rmSync(saved, { force: true });
  }, 15000);
});

describe("private PC pictures & iPhone access", () => {
  test("private picture stays in DATA/private, skips auto-copy folder, wipes on end, and works from iPhone with zero audit rows", async () => {
    const autoCopyDir = join(home, "auto-pics");
    mkdirSync(autoCopyDir, { recursive: true });
    await call("prefs", { pictures: { ...(await call("boot")).prefs.pictures, folder: autoCopyDir, phone: true } });

    // Start private picture session directly from the iPhone!
    const uid = await phoneRpc("pictureStart", { text: "Secret portrait 9912", private: true });
    await until(() => S.get(uid)?.private === true, 5000);
    expect(S.get(uid)?.title).toBe("Private · Local");
    await until(() => S.get(uid)?.paints === 0 || !S.get(uid)?.paints, 9000);
    const pics = await (async () => {
      for (let i = 0; i < 300; i++) {
        const l = await phoneRpc("pictures", { uid });
        if (l[0]?.state === "ok") return l;
        await Bun.sleep(30);
      }
      throw new Error("picture 1 timeout");
    })();
    expect(pics[0]?.state).toBe("ok");

    // Auto-copy folder must NOT receive private pictures!
    expect(readdirSync(autoCopyDir)).toEqual([]);
    // DATA/pictures must NOT contain private session pictures!
    expect(existsSync(join(data, "pictures")) ? readdirSync(join(data, "pictures")) : []).toEqual([]);

    // Upload a personal photo from the iPhone with x-private: 1 and edit it on the local PC!
    const up = await fetch(`${px.url}/upload`, {
      method: "POST",
      headers: { cookie: phoneCookie, "content-type": "image/png", "x-name": "me.png", "x-private": "1" },
      body: new Uint8Array(png(64, 64)),
    });
    const img = await up.json();
    expect(img.path).toContain("/private/");
    const n2 = await phoneRpc("pictureOwn", { uid, image: img });
    expect(n2).toBe(2);
    const n3 = await phoneRpc("pictureMake", { uid, how: "edit", from: n2, text: "Private edit 9912" });
    expect(n3).toBe(3);
    const edited = await (async () => {
      for (let i = 0; i < 300; i++) {
        const l = await phoneRpc("pictures", { uid });
        const hit = l.find((p: any) => p.n === 3 && p.state === "ok");
        if (hit) return hit;
        await Bun.sleep(30);
      }
      throw new Error("picture 3 timeout");
    })();
    expect(edited?.how).toBe("edit");
    expect(edited?.from).toBe(2);

    // Chatting with the local text model inside the private picture session also leaves zero local/*.jsonl
    await phoneRpc("send", { uid, text: "Describe private portrait 9912" });
    await until(() => S.get(uid)?.status === "idle" && S.get(uid)?.turns >= 1, 9000);
    expect(existsSync(join(data, "local")) ? readdirSync(join(data, "local")) : []).toEqual([]);

    // Phone can end & wipe the private session directly
    expect(await phoneRpc("privateEnd", { uid })).toBe(true);
    await until(() => !S.has(uid));
    expect(existsSync(join(data, "private"))).toBe(false);
    for (const said of ["portrait 9912", "edit 9912"]) expect(findNeedle(home, said)).toEqual([]);

    // Phone audit log in baton.db must contain ZERO rows mentioning this private session or pictureStart/privateEnd!
    const db = new Database(join(data, "baton.db"), { readonly: true });
    const audits = db.query("SELECT action,target FROM audit").all() as { action: string; target: string }[];
    db.close();
    expect(audits.some((a) => a.target === uid || a.action === "privateEnd" || a.action === "pictureStart")).toBe(false);

    // Phone cannot start Work private session either
    expect(await why(phoneRpc("start", { account: "claude-work", prompt: "no", private: true }))).toMatch(/private|cannot/i);

    // Phone can also start and wipe a private text chat session without audit rows
    const chatUid = await phoneRpc("start", { account: "claude-1", prompt: "Phone private hello 6201", private: true });
    await until(() => S.get(chatUid)?.status === "idle" && S.get(chatUid)?.turns >= 1, 9000);
    expect(S.get(chatUid)?.private).toBe(true);
    expect(await phoneRpc("privateEnd", { uid: chatUid })).toBe(true);
    await until(() => !S.has(chatUid));
    expect(findNeedle(home, "Phone private hello 6201")).toEqual([]);
    const db2 = new Database(join(data, "baton.db"), { readonly: true });
    const audits2 = db2.query("SELECT action,target FROM audit").all() as { action: string; target: string }[];
    db2.close();
    expect(audits2.some((a) => a.target === chatUid || a.action === "privateEnd" || a.action === "start")).toBe(false);

    await call("prefs", { pictures: { ...(await call("boot")).prefs.pictures, folder: "" } });
  }, 20000);
});

// Full WebKit UI tests (Mac + iPhone) when dist/Baton.app is built.
const uiTest = shows ? test : test.skip;
const LIB = `
const W = (ms) => new Promise((r) => setTimeout(r, ms));
const $ = (q, r = document) => r.querySelector(q);
const $$ = (q, r = document) => [...r.querySelectorAll(q)];
const U = async (f, m = 8000) => { m *= ${SLOW}; const t = Date.now(); for (;;) { let v; try { v = f(); } catch {} if (v) return v; if (Date.now() - t > m) throw new Error("timeout " + f); await W(25); } };
const V = (e, v) => { const p = e.tagName === "TEXTAREA" ? HTMLTextAreaElement : HTMLInputElement; Object.getOwnPropertyDescriptor(p.prototype, "value").set.call(e, v); e.dispatchEvent(new Event("input", { bubbles: true })); };
const B = (t, r = document) => $$("button", r).find((b) => b.textContent.trim().includes(t));
const R = { errors: [] };
addEventListener("error", (e) => /^ResizeObserver loop/.test(e.message) || R.errors.push(e.message));
addEventListener("unhandledrejection", (e) => R.errors.push(String(e.reason)));
`;
async function runUi(url: string, size: string, js: string) {
  const shot = join(home, `priv-ui-${crypto.randomUUID().slice(0, 6)}.png`),
    p = Bun.spawn([app, "--snapshot", url, shot, size, "light", LIB + js + "\nreturn JSON.stringify(R);", "0.05"], {
      stdout: "pipe",
      stderr: "ignore",
    });
  const out = await new Response(p.stdout).text(),
    line = out.split("\n").find((x) => x.startsWith("{"));
  if (!line) throw new Error("UI: " + out.slice(0, 500));
  return JSON.parse(line);
}

describe("Mac & iPhone UI", () => {
  uiTest(
    "Mac UI: Private chat never appears in sidebar, hides mode switcher from Lock button, and wipes automatically on leaving",
    async () => {
      const r = await runUi(
        `http://127.0.0.1:${portOf()}/?t=${TOKEN}`,
        "1280x820",
        `
      await U(() => $('button[title*="New private session"]'));
      const lock = $('button[title*="New private session"]');
      R.hasLock = !!lock;
      lock.click();
      await U(() => $(".sheet h2")?.textContent.includes("Private session"));
      // Opened directly as Private -> bottom mode switcher is hidden so clicking Picture cannot drop out of Private mode
      R.hasModeSwitcher = !!$(".sheet footer .seg");
      const agents = $$(".sheet .ag b").map((b) => b.textContent.trim());
      R.agents = agents;
      R.hasWork = agents.some((n) => /claude work/i.test(n));
      // Toggle Extra private (Local only)
      const tog = $(".sheet .priv-box button, .sheet .priv-box input, .sheet .priv-box label");
      if (tog) tog.click();
      await U(() => $(".sheet h2")?.textContent.includes("Extra-private"));
      V($(".sheet textarea"), "Mac UI private local hello 5123");
      (await U(() => { const b = B("Start private", $(".sheet")); return !b.disabled && b; })).click(); // first an agent has to be chosen
      await U(() => $(".priv-s"));
      R.title = $(".priv-s .ttl h1")?.textContent.trim();
      R.banner = $(".priv-bar")?.textContent.trim();
      // Private chat must NEVER appear in the sidebar!
      R.privGroup = !!$$(".sec-h").find((g) => g.textContent.includes("Private"));
      R.privRows = $$(".priv-r").length;
      await U(() => $$(".say").some((e) => e.textContent.includes("LOCAL_OK")));
      // Leaving the conversation (clicking Now) immediately wipes the private chat!
      baton.command("now");
      await U(() => !$(".priv-s") && $(".now"));
      R.wipedOnLeave = !$(".priv-s") && !$$(".ln").some((x) => x.textContent.includes("Private"));
      // Also verify windowClosed wipes an open private chat
      lock.click();
      await U(() => $(".sheet h2")?.textContent.includes("Private session"));
      V($(".sheet textarea"), "Mac UI window close hello 5124");
      (await U(() => { const b = B("Start private", $(".sheet")); return !b.disabled && b; })).click(); // first an agent has to be chosen
      await U(() => $(".priv-s"));
      await U(() => $$(".say").some((e) => e.textContent.includes("You said Mac UI window close hello 5124")));
      baton.command("windowClosed");
      await U(() => !$(".priv-s"));
      R.wipedOnWindowClose = !$(".priv-s");
      `,
      );
      expect(r.errors).toEqual([]);
      expect(r.hasLock).toBe(true);
      expect(r.hasModeSwitcher).toBe(false);
      expect(r.hasWork).toBe(false);
      expect(r.title).toBe("Private · Local");
      expect(r.banner).toContain("Extra private");
      expect(r.privGroup).toBe(false);
      expect(r.privRows).toBe(0);
      expect(r.wipedOnLeave).toBe(true);
      expect(r.wipedOnWindowClose).toBe(true);
      await until(() => ![...S.values()].some((s) => s.private), 5000);
      expect(findNeedle(home, "hello 5123")).toEqual([]);
      expect(findNeedle(home, "hello 5124")).toEqual([]);
    },
    25000,
  );

  uiTest(
    "iPhone UI: Private chat never appears in Sessions list and wipes automatically on Back",
    async () => {
      const r = await runUi(
        px.url + "/",
        "390x844",
        `
      await U(() => $('button[title*="New private session"]'));
      const lock = $('button[title*="New private session"]');
      R.hasLock = !!lock;
      lock.click();
      await U(() => $(".sheet h2")?.textContent.includes("Private session"));
      const agents = $$(".sheet .ag b").map((b) => b.textContent.trim());
      R.hasWork = agents.some((n) => /claude work/i.test(n));
      V($(".sheet textarea"), "Phone UI private hello 6123");
      (await U(() => { const b = B("Start private", $(".sheet")); return !b.disabled && b; })).click(); // first an agent has to be chosen
      await U(() => $(".priv-s"));
      R.title = $(".priv-s .ttl h1")?.textContent.trim();
      await U(() => $$(".say").some((e) => e.textContent.includes("You said Phone UI private hello 6123")));
      // Leaving via Back wipes the private chat immediately
      $('.priv-s button[title="Back"]').click();
      await U(() => !$(".priv-s"));
      R.wiped = !$(".priv-s");
      `,
      );
      expect(r.errors).toEqual([]);
      expect(r.hasLock).toBe(true);
      expect(r.hasWork).toBe(false);
      expect(r.title).toBe("Private session");
      expect(r.wiped).toBe(true);
      await until(() => ![...S.values()].some((s) => s.private), 5000);
      expect(findNeedle(home, "hello 6123")).toEqual([]);
    },
    20000,
  );
});

describe("crash recovery sweep", () => {
  test("startup sweep wipes leftover DATA/private files and calls ACP clean after a real SIGKILL crash", async () => {
    const cleanLog = join(home, "acp-clean.log"),
      fakeAgy = join(home, "fake-agy");
    writeFileSync(fakeAgy, `#!/bin/sh\necho "$@" >> ${JSON.stringify(cleanLog)}\n`, { mode: 0o755 });
    const accFile = join(data, "accounts.json"),
      accs = JSON.parse(readFileSync(accFile, "utf8"));
    for (const a of accs) if (a.id === "gemini-antigravity") a.bin = fakeAgy;
    writeFileSync(accFile, JSON.stringify(accs));

    // Real SIGKILL crash: core exits immediately without running beforeEnd
    const pid = JSON.parse(readFileSync(join(data, "core.json"), "utf8")).pid;
    process.kill(pid, "SIGKILL");
    await until(() => {
      try {
        process.kill(pid, 0);
        return false;
      } catch {
        return true;
      }
    }, 5000);
    rmSync(join(data, "core.json"), { force: true });

    const privDir = join(data, "private"),
      fakeWork = join(privDir, "crashid12345", "work");
    mkdirSync(fakeWork, { recursive: true });
    writeFileSync(join(fakeWork, "leftover.txt"), "CRASH_LEFTOVER_SECRET_441");
    writeFileSync(
      join(privDir, "sweep.json"),
      JSON.stringify({
        "claude-1:dead": { id: "crashid12345", account: "claude-1", cwd: fakeWork },
        "gemini-antigravity:dead-acp-999": {
          id: "crashacp9999",
          account: "gemini-antigravity",
          cwd: join(privDir, "crashacp9999", "work"),
          nativeId: "dead-acp-999",
        },
      }),
    );
    await up();
    expect(existsSync(privDir)).toBe(false);
    expect(findNeedle(home, "CRASH_LEFTOVER_SECRET_441")).toEqual([]);
    expect(readFileSync(cleanLog, "utf8")).toContain("conversations clean --yes dead-acp-999");
  }, 20000);
});
