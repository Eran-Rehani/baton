// The window says what it costs to go on with a long conversation, before it happens, and offers the cheaper way.
import { Database } from "bun:sqlite";
import { afterAll, beforeAll, expect } from "bun:test";
import { join } from "node:path";
import { S, call, data, down, has, say, start, until } from "./harness.ts";
import { MAIN, begin, limit, long } from "./long-kit.ts";
import { it, ui } from "./webkit.ts";

beforeAll(async () => {
  await begin();
  // What the account has used lately, so that there is something to estimate from: 60 % of a window for 60 dollars.
  const db = new Database(join(data, "baton.db")),
    end = Date.now() - 20 * 3600_000;
  db.run("PRAGMA busy_timeout=4000");
  // The readings of the synthetic home belong to no use at all.
  db.run("UPDATE quota_samples SET window='other' WHERE window='claude.session'");
  for (const acc of ["claude-1", "claude-2", "claude-work"]) {
    for (const [min, used] of [
      [240, 2],
      [120, 30],
      [10, 62],
    ])
      db.query("INSERT OR REPLACE INTO quota_samples VALUES(?,?,?,?,?)").run(acc, "claude.session", end - min * 60_000, used, end);
    db.query("INSERT OR REPLACE INTO spend VALUES(?,?,?,?)").run("test:" + acc, acc, Math.floor((end - 60 * 60_000) / 300_000), 60);
  }
  db.close();
}, 15_000);
afterAll(down);

it("the owner writes to an old session: the cost stands there, the message is not held up, and a new session is one click away", async () => {
  const u = await long("claude-1", MAIN);
  await say(u, "Compare the two runs");
  await call("release", { uid: u });
  await until(() => S.get(u).warm < Date.now(), 9000);
  expect(Math.round(S.get(u).reread)).toBe(7); // 888,000 tokens for 8 dollars per million, and one percent is worth one dollar
  await ui(
    `baton.command("open", ${JSON.stringify(u)}); await U(() => $(".limit.cold")); V($(".comp textarea"), "And now the figure");`,
    "cost-cold",
  );
  const r = await ui(
    `
    baton.command("open", ${JSON.stringify(u)});
    await U(() => $(".limit.cold"));
    R.hint = txt(".limit.cold span");
    R.load = txt(".load");
    R.send = !!$(".comp .go");
    V($(".comp textarea"), "And now the figure");
    await U(() => !$(".comp .go").disabled);
    [...$$(".limit.cold button")].find((b) => b.textContent.includes("New session")).click();
    await U(() => $(".rel, .links, .ses-m")?.dataset.uid !== ${JSON.stringify(u)});
    await U(() => document.body.innerText.includes("Continues"));
    R.linked = true;
    R.empty = $(".comp textarea").value;
  `,
    "cost-new",
  );
  expect(r.hint).toBe(
    "888k tokens, probably no longer in the cache. A message here reads all of it again, about 7% of a 5-hour window (estimate).",
  );
  expect(r.load).toStartWith(
    "The cache has probably expired. The next message reads all of it again, about 7% of a 5-hour window (estimate).",
  );
  expect(r).toMatchObject({ send: true, linked: true, empty: "" });
  const n = await until(() => S.get(u).next as string);
  expect((await call("open", { uid: n })).items[0].text).toEndWith("## Your task now\nAnd now the figure");
}, 40_000);

it("a planned continuation says how it goes on, and the owner can choose the other way", async () => {
  const u = await long("claude-2", MAIN, [824_110, 40_000]);
  const t = await limit(u, 3600);
  const r = await ui(
    `
    baton.command("open", ${JSON.stringify(u)});
    await U(() => txt(".limit").includes("goes on by itself"));
    R.plan = txt(".limit span");
    [...$$(".limit button")].find((b) => b.textContent.includes("Here instead")).click();
    await U(() => txt(".limit span").includes("and reads"));
    R.here = txt(".limit span");
    [...$$(".limit button")].find((b) => b.textContent.includes("New session instead")).click();
    await U(() => txt(".limit span").includes("new session"));
  `,
    "cost-plan",
  );
  expect(r.plan).toMatch(
    /^Limit reached, goes on by itself .*, in a new session with a hand-over\. Here 888k tokens would be read again, about 7% of a 5-hour window \(estimate\)$/,
  );
  expect(r.here).toMatch(/, and reads 888k tokens again, about 7% of a 5-hour window \(estimate\)$/);
  await call("cancelTrigger", { id: t.id });
}, 40_000);

it("while helpers work it shows what each holds; a message for later and the settings know the choice", async () => {
  const u = await start("claude-work", "hold 300000");
  await has(u, "You said hold 300000");
  await say(u, "helpers 824110 40000", "They work");
  const r = await ui(
    `
    baton.command("open", ${JSON.stringify(u)});
    await U(() => $$(".team .tm").length >= 2);
    R.held = [...$$(".team .tm-m")].map((x) => [x.textContent, x.classList.contains("big")]);
    $('.comp button[title="Send later"]').click();
    await U(() => $(".sheet .ck"));
    R.later = txt(".sheet .ck");
    $(".sheet .ck input").click();
    await U(() => txt(".sheet .ck").includes("is read again"));
    R.here = txt(".sheet .ck");
  `,
    "cost-later",
  );
  await ui(
    `
    baton.command("settings");
    await U(() => document.body.innerText.includes("Longest conversation"));
    [...$$(".toggle")].find((x) => x.textContent.includes("Longest conversation")).scrollIntoView({ block: "center" });
  `,
    "cost-settings",
  );
  expect(r.held).toEqual([
    ["824k", true],
    ["40k", false],
  ]);
  expect(r.later).toMatch(/In a new session, with a hand-over.*This one stays as it is and is linked\. Here, 300k tokens/);
  expect(r.here).toMatch(/This conversation is read again, 300k tokens/);
}, 40_000);
