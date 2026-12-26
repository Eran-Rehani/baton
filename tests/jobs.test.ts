// Commands that an agent has left running in the background: seen, read and stopped one by one.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { S, call, down, has, idle, start, until, up } from "./harness.ts";
import { it, ui } from "./webkit.ts";
beforeAll(up, 15000);
afterAll(down);

test("a background command is listed, its output can be read, and it can be stopped while the agent stays", async () => {
  const u = await start("claude-1", "job ./sweep.sh");
  await has(u, "It runs");
  await until(() => S.get(u)?.jobs?.length);
  const [j] = S.get(u).jobs;
  // The one in the foreground ended with the turn, although nobody said so: otherwise the session would never sleep.
  expect(S.get(u).jobs).toHaveLength(1);
  expect(j).toMatchObject({ kind: "shell", text: "Run the sweep" });
  await Bun.sleep(300);
  const a = await call("jobOutput", { uid: u, id: j.id });
  expect(a.text).toStartWith("step 1\n");
  await Bun.sleep(200);
  expect((await call("jobOutput", { uid: u, id: j.id })).size).toBeGreaterThan(a.size);
  // Nothing but this session's own output can be read.
  const v = await start("claude-1", "other");
  await idle(v);
  for (const [uid, id] of [
    [v, j.id],
    [u, "../../x"],
    [u, "nope"],
  ])
    expect(await call("jobOutput", { uid, id })).toBeNull();
  await call("jobStop", { uid: u, id: j.id });
  await until(() => !S.get(u)?.jobs);
  expect(S.get(u).owner).toBe("baton");
  const x = await start("openai-plus", "hello").catch(() => null);
  if (x) await expect(call("jobStop", { uid: x, id: "1" })).rejects.toThrow("Stop the whole turn instead");
}, 20000);

it("in the window it stands below the conversation with its output and a stop button", async () => {
  const u = await start("claude-2", "job ./long.sh");
  await has(u, "It runs");
  const r = await ui(
    `
    baton.command("open", ${JSON.stringify(u)});
    const box = await U(() => $(".jobs"));
    R.head = txt(".jobs .team-h");
    $(".jobs .tm").click();
    await U(() => txt("pre.job-o").includes("step 2"));
    const n = txt("pre.job-o").length;
    await U(() => txt("pre.job-o").length > n);
    R.grows = true;
    $('.jobs button[title^="Stop this command"]').click();
    await U(() => !$(".jobs"));
    R.gone = true;
  `,
    "jobs",
  );
  expect(r).toMatchObject({ head: "1 commandin the background", grows: true, gone: true });
}, 30000);
