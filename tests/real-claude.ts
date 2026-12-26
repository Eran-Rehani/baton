// The real Claude Code of this Mac in Baton, in a synthetic home and against a pretend API. It uses no login, no network and no quota, and shows
// whether Claude Code still does what Baton relies on, for example after one of its updates. Not part of test.sh, because it needs Claude Code.
// Usage: bun run tests/real-claude.ts [part of a name …]
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { startApi } from "./fake-api.ts";
import { S, call, data, down, home, items, th, until, up } from "./harness.ts";

const claude = Bun.which("claude");
if (!claude) throw new Error("Claude Code is not installed on this Mac");
const api = startApi(),
  only = process.argv.slice(2);
// Never the Keychain of this Mac: a "security" that knows nothing comes first in the path. The questions about capacity go to the scripted agent,
// because without a subscription Claude Code says that nobody is signed in.
writeFileSync(join(home, "security"), "#!/bin/sh\nexit 44\n", { mode: 0o755 });
writeFileSync(
  join(home, "fake-claude"),
  [
    "#!/bin/sh",
    `case " $* " in *" --restricted "*) ;; *" --no-session-persistence "*) exec "${process.execPath}" run "${join(import.meta.dir, "fake-claude.ts")}" "$@" ;; esac`,
    `export PATH="${home}:$PATH" ANTHROPIC_BASE_URL=${api.url} ANTHROPIC_API_KEY=sk-ant-test-not-a-key`,
    "export CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 DISABLE_TELEMETRY=1 DISABLE_ERROR_REPORTING=1 DISABLE_AUTOUPDATER=1",
    `exec "${claude}" "$@"`,
  ].join("\n") + "\n",
  { mode: 0o755 },
);

let bad = 0;
const ok = (what: string, v: unknown, more: unknown = "") => {
  if (!v) bad++;
  console.log(`  ${v ? "✓" : "✗ FAILED"} ${what}${v ? "" : ` ${JSON.stringify(more)?.slice(0, 900)}`}`);
};
const step = (tool: string, input: unknown) => `CALL ${tool} ${JSON.stringify(input)}`,
  start = (account: string, prompt: string, x: any = {}) =>
    call("start", { account, cwd: th, prompt, access: "edits", ...x }) as Promise<string>,
  free = (u: string) => until(() => S.get(u)?.status === "idle", 60_000),
  /** Waits for the end of the turn; its last words. */
  answer = async (u: string, n = 1) => {
    const said = async () => (await items(u)).filter((i) => i.k === "text" && !i.partial);
    for (const t = Date.now(); Date.now() - t < 60_000; await Bun.sleep(50))
      if ((await said()).length >= n && S.get(u)?.status === "idle") return (await said()).at(-1).text as string;
    throw new Error(`no answer: ${S.get(u)?.status}, ${JSON.stringify((await items(u)).slice(-3)).slice(0, 700)}`);
  },
  tell = async (u: string, text: string) => {
    const n = (await items(u)).filter((i) => i.k === "text").length;
    await call("send", { uid: u, text });
    return answer(u, n + 1);
  },
  tools = async (u: string) => (await items(u)).filter((i) => i.k === "tool");

const parts: Record<string, () => Promise<void>> = {
  "agents that start agents": async () => {
    const u = await start(
        "claude-work",
        [
          "Let others work.",
          step("mcp__baton__agents", {}),
          step("mcp__baton__start_agent", { agent: "claude-work", task: "Part one", name: "Same subscription" }),
          step("mcp__baton__start_agent", { agent: "claude-1", task: "Part two", name: "Another one" }),
          step("mcp__baton__start_agent", { agent: "claude-1", task: "Part three", name: "Not included", model: "claude-fable-5-2" }),
          step("mcp__baton__wait_for_agents", {}),
        ].join("\n"),
      ),
      end = await answer(u),
      t = await tools(u),
      kids = [...S.values()].filter((s) => s.lead === u);
    ok("the lead is told that its own subscription can work for it", t[0]?.out?.includes("the subscription you run on yourself"), t[0]);
    ok(
      "two have worked, one of them on the lead's own account",
      kids
        .map((k) => k.account)
        .sort()
        .join() === "claude-1,claude-work",
      kids,
    );
    ok("Fable 5.2 is refused elsewhere, with the reason", t[3]?.out?.includes("only in the subscription of Claude Work"), t[3]);
    ok("both answers have come back", end.includes("Part one") && end.includes("Part two"), end);
  },
  "Fable for a helper inside Claude Code": async () => {
    const help = (model: string) =>
        step("Agent", { description: "Look", prompt: "Helper at work", subagent_type: "general-purpose", model }),
      u = await start("claude-1", `One helper.\n${help("fable")}`);
    await answer(u);
    const t = (await tools(u))[0];
    ok("refused on another account before it starts", t?.status === "denied" && t.out?.includes("Claude Work"), t);
    ok(
      "nothing of it was sent",
      !api.seen.some((x) => /fable/.test(x.model)),
      api.seen.map((x) => x.model),
    );
    const v = await start("claude-work", `One helper.\n${help("fable")}`);
    await answer(v);
    ok(
      "on Claude Work it works",
      api.seen.some((x) => /fable/.test(x.model) && x.texts.some((y) => y.includes("Helper at work"))),
      await tools(v),
    );
  },
  "going back to an earlier message": async () => {
    const f = join(th, "note.txt"),
      u = await start("claude-1", `First.\n${step("Write", { file_path: f, content: "one\n" })}`);
    await answer(u);
    await tell(u, `Second.\n${step("Edit", { file_path: f, old_string: "one", new_string: "two" })}`);
    await tell(u, `Third.\n${step("Edit", { file_path: f, old_string: "two", new_string: "three" })}`);
    ok("three turns have changed the file", readFileSync(f, "utf8") === "three\n", readFileSync(f, "utf8"));
    const second = (await items(u)).find((i) => i.k === "user" && i.text.startsWith("Second.")),
      dry = await call("rewindFiles", { uid: u, item: second.id, dry: true });
    ok(
      "it says which file would go back, and touches nothing",
      dry.can && dry.files.length === 1 && readFileSync(f, "utf8") === "three\n",
      dry,
    );
    await call("rewindFiles", { uid: u, item: second.id, dry: false });
    ok("the file is as it was before the second message", readFileSync(f, "utf8") === "one\n", readFileSync(f, "utf8"));
    const b = await call("backTo", { uid: u, item: second.id }),
      said = await tell(b.uid, "Another way."),
      last = api.seen.at(-1)!.texts.join("\n");
    ok("the message can be written anew", b.text.startsWith("Second.") && said === "Read: Another way.", [b, said]);
    ok("the copy knows the first message and nothing after it", last.includes("First.") && !/Second\.|Third\./.test(last), last);
    ok(
      "the old session is as it was",
      (await items(u)).some((i) => i.text?.startsWith("Third.")),
      "",
    );
  },
  "a command in the background": async () => {
    const u = await start(
      "claude-1",
      `Leave it running.\n${step("Bash", { command: "for i in $(seq 60); do echo tick $i; sleep 1; done", description: "Tick", run_in_background: true })}`,
      { access: "full" },
    );
    await answer(u);
    const j = await until(() => S.get(u)?.jobs?.find((x: any) => x.kind === "shell"), 9000);
    let o: any;
    for (let i = 0; i < 100 && !/tick 2/.test(o?.text || ""); i++, await Bun.sleep(100)) o = await call("jobOutput", { uid: u, id: j.id });
    ok("it is listed, and what it prints can be read", /tick 1\n/.test(o?.text || ""), [j, o]);
    await call("jobStop", { uid: u, id: j.id });
    await until(() => !S.get(u)?.jobs?.some((x: any) => x.id === j.id), 9000);
    ok("it can be stopped alone", true);
  },
  "a question before a command": async () => {
    const u = await start("claude-1", `Make a file.\n${step("Bash", { command: "touch asked.txt", description: "Make" })}`, {
        access: "ask",
      }),
      p = await until(() => S.get(u)?.pending?.[0], 30_000);
    ok("nothing has happened before the yes", !existsSync(join(th, "asked.txt")), p);
    await call("answer", { uid: u, id: p.id, answer: { choice: p.choices.find((c: any) => c.kind === "allow").id } });
    await answer(u);
    ok("after it the command has run", existsSync(join(th, "asked.txt")));
    const n = (await tools(u)).length;
    await call("send", { uid: u, text: `And another.\n${step("Bash", { command: "touch refused.txt", description: "Make" })}` });
    const q = await until(() => S.get(u)?.pending?.[0], 30_000);
    await call("answer", { uid: u, id: q.id, answer: { choice: "deny", text: "Use another name" } });
    await free(u);
    const t = (await tools(u))[n];
    ok("a no is respected, and its words reach the agent", !existsSync(join(th, "refused.txt")) && t.out?.includes("Use another name"), t);
  },
  "a hand-off to the same subscription": async () => {
    const u = await start("claude-1", "The task is to compare the grids.");
    await answer(u);
    const b = await call("brief", { uid: u, account: "claude-1" }),
      n = (await call("handoff", {
        uid: u,
        account: "claude-1",
        mode: "brief",
        text: b.text,
        file: b.file,
        instruction: "Go on",
        access: "ask",
      })) as string;
    await answer(n);
    ok("a second session goes on, with its own name", n !== u && S.get(n)?.title.endsWith("(continued)"), S.get(n)?.title);
    ok("it begins with the brief", api.seen.at(-1)!.texts.join("\n").includes("compare the grids"), api.seen.at(-1)!.texts);
  },
  "a deleted session that is put back": async () => {
    const u = await start(
      "claude-1",
      `Remember the word KESTREL.\n${step("Agent", { description: "Look", prompt: "Helper at work", subagent_type: "general-purpose" })}`,
    );
    await answer(u);
    const path = (await until(() => S.get(u)?.path, 9000)) as string,
      side = path.replace(/\.jsonl$/, "");
    ok("its helper lies in the folder of the same name", existsSync(join(side, "subagents")), path);
    const r = await call("delete", { uids: [u] });
    ok("nothing of it is left in Claude Code's folder", !existsSync(path) && !existsSync(side), r);
    await Bun.sleep(1500); // Claude Code's program has ended by now, and has written nothing anew
    ok("and nothing comes back by itself", !existsSync(path) && !S.has(u), S.get(u));
    await call("binBack", { id: r.kept });
    const said = await tell(u, "Which word was it?"),
      last = api.seen.at(-1)!.texts.join("\n");
    ok("put back, it goes on with everything that was said", said.startsWith("Read: Which word") && last.includes("KESTREL"), last);
  },
  "several sessions merged into one": async () => {
    const a = await start("claude-1", "The first word is HERON."),
      b = await start("claude-work", "The second word is OSPREY.");
    await answer(a);
    await answer(b);
    const l = await call("mergeLook", { uids: [a, b], account: "claude-1" }),
      n = (await call("merge", { draft: l.draft, account: "claude-1", cwd: th, access: "ask", archive: true })) as string;
    await answer(n);
    const got = api.seen.at(-1)!.texts.join("\n"),
      record = /^- Session 2: (\/.+\.md)$/m.exec(l.text)![1];
    ok("the new one begins with both conversations", got.includes("HERON") && got.includes("OSPREY"), got);
    const said = await tell(n, `Look it up.\n${step("Read", { file_path: record })}`);
    ok("it may read the full record without asking", said.includes("OSPREY") && !S.get(n)?.pending?.length, [said, S.get(n)?.pending]);
    ok(
      "the old ones are in the archive and lead to it",
      [a, b].every((u) => S.get(u)?.archived && S.get(u)?.next === n),
      "",
    );
  },
  "a private session leaves no trace": async () => {
    const phrase = "SILENT_CHAMELEON_" + crypto.randomUUID().slice(0, 8).toUpperCase(),
      u = await call("start", { account: "claude-1", cwd: "", prompt: `Keep ${phrase} secret.`, private: true });
    const said = await answer(u);
    ok("answers in private mode with web search and file tools only", said.includes(phrase) && S.get(u)?.private === true, [
      said,
      S.get(u),
    ]);
    const lastSeen = api.seen.at(-1)!;
    ok(
      "Bash is absent while WebSearch and WebFetch are available",
      !lastSeen.tools.includes("Bash") && lastSeen.tools.includes("WebSearch") && lastSeen.tools.includes("WebFetch"),
      lastSeen.tools,
    );
    await call("privateEnd", { uid: u });
    await Bun.sleep(400);
    const hits: string[] = [];
    const scan = (d: string) => {
      if (!existsSync(d)) return;
      for (const e of readdirSync(d, { withFileTypes: true })) {
        const p = join(d, e.name);
        if (e.isSymbolicLink()) continue;
        if (e.isDirectory()) scan(p);
        else if (e.isFile() && statSync(p).size < 20_000_000) {
          try {
            if (readFileSync(p, "latin1").includes(phrase)) hits.push(p);
          } catch {}
        }
      }
    };
    scan(home);
    ok("zero traces of the phrase remain anywhere on disk (including baton.db-wal and ~/.claude)", hits.length === 0, hits);
    ok("DATA/private is completely wiped", !existsSync(join(data, "private")), "");
  },
  "a summary by hand": async () => {
    const u = await start("claude-1", "Remember the number 41.");
    await answer(u);
    await tell(u, "And the number 42.");
    await call("shrink", { uid: u });
    await Bun.sleep(300);
    await free(u);
    await tell(u, "What is open?");
    const last = api.seen.at(-1)!.texts.join("\n");
    ok("the conversation goes on from the summary", last.includes("the grid is open") && last.includes("What is open?"), last);
  },
};
try {
  await up();
  console.log(`Claude Code ${(await Bun.$`${claude} --version`.text()).trim()}, pretend API at ${api.url}`);
  const names = Object.keys(parts).filter((n) => !only.length || only.some((o) => n.toLowerCase().includes(o.toLowerCase())));
  for (const n of names) {
    console.log(n);
    try {
      await parts[n]();
    } catch (e) {
      ok((e as Error).message, false);
    }
  }
} finally {
  await down();
  api.stop();
}
console.log(bad ? `${bad} failed` : "All of it works");
process.exit(bad ? 1 : 0);
