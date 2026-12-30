// Paths in what an agent writes, full ones and those from the folder of its session: clickable when there is such a file or folder, plain text otherwise, and a click never runs anything.
import { afterAll, beforeAll, expect } from "bun:test";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { down, extra, has, home, start, th, up } from "./harness.ts";
import { it, ui } from "./webkit.ts";

const opened = join(home, "opened"),
  opener = join(home, "opener");
beforeAll(async () => {
  writeFileSync(opener, `#!/bin/sh\nprintf '%s\\n' "$*" >> '${opened}'\n`);
  chmodSync(opener, 0o755);
  extra.BATON_OPEN = opener;
  await up();
}, 15000);
afterAll(down);

it("paths that exist are links, and each opens the way it should", async () => {
  const f = (n: string, text = "x", mode = 0o644) => {
    writeFileSync(join(th, n), text);
    chmodSync(join(th, n), mode);
    return join(th, n);
  };
  const notes = f("notes.md"),
    spaced = f("50% of it #2.md"),
    script = f("run.command", "#!/bin/sh\n", 0o755),
    py = f("fit_all_runs.py", "print(1)\n"),
    prog = f("prog", "\u0000\u0001\u0002", 0o755),
    dir = join(th, "figures"),
    app = join(th, "Tool.app");
  mkdirSync(dir);
  mkdirSync(app);
  const text = [
    `Stored in \`${dir}/\`, see \`${notes}:12\` and \`${spaced}\`.`,
    `Scripts: \`${script}\`, ${py}. Programs: \`${prog}\` (${app}).`,
    `Not there: \`${th}/none.md\`, ${th}/gone.md, \`/compact\`, and/or, 1/2, https://example.org${notes}.`,
    `A link: [the \`${notes}\`](${notes}), a command: \`cat ${notes}\`.`,
  ].join("\n\n");
  const uid = await start("claude-work", text);
  await has(uid, "You said " + text);
  const r = await ui(
    `
    baton.command("open", ${JSON.stringify(uid)});
    const said = await U(() => $$(".say .md").find((x) => x.textContent.includes("You said")));
    await U(() => $$("a[data-path][href]", said).length >= 7);
    await W(200);
    R.links = $$("a[data-path][href]", said).map((a) => a.textContent);
    R.plain = $$("a[data-path]:not([href])", said).map((a) => [a.textContent, getComputedStyle(a).textDecorationLine]);
    R.nested = $$("a a", said).length;
    R.other = $$("a:not([data-path])", said).map((a) => a.textContent);
    for (const a of $$("a[data-path]", said)) { a.click(); await W(150); }
  `,
    "links",
  );
  expect(r.links).toEqual([dir + "/", notes + ":12", spaced, script, py, prog, app]);
  // Whatever else was looked up ("and/or", "1/2", a whole command) stays plain as well.
  for (const p of [th + "/none.md", th + "/gone.md", "/compact", "and/or"]) expect(r.plain).toContainEqual([p, "none"]);
  expect(r.plain.filter((x: string[]) => x[1] !== "none")).toEqual([]);
  expect(r.nested).toBe(0);
  expect(r.other).toEqual(["https://example.org" + notes, "the " + notes]);
  // Each is opened by a process of its own, so in any order.
  expect(readFileSync(opened, "utf8").trim().split("\n").sort()).toEqual(
    [dir, notes, spaced, "-t " + script, "-t " + py, "-R " + prog, "-R " + app].sort(),
  );
}, 30000);

it("paths from the folder of the session and bare names are links too, and words that only look like it are not", async () => {
  mkdirSync(join(th, "core/plots"), { recursive: true });
  for (const n of ["core/api_v2.ts", "core/plots/My figure.png", "plan.md", "__init__.py", "and", ".hidden.toml"])
    writeFileSync(join(th, n), "x");
  const text = [
    "See `core/api_v2.ts:12`, `./plan.md`, `core/plots/My figure.png`, `core/`, and `.hidden.toml`.",
    "Plain: core/api_v2.ts:40, plan.md. In core/plots/ (plan.md) and __init__.py; **plan.md** _plan.md_ and *core/plots*.",
    "Not: `gone.md`, gone.md, core/gone.ts, and/or, 1/2, 3.14, e.g. this, `and`, `core`, `cat plan.md`, `*.md`, notplan.md, plan.md_old.",
    "Others: https://example.org/plan.md, www.example.org/plan.md, me@example.org, [plan.md](https://example.org/x).",
  ].join("\n\n");
  const uid = await start("claude-work", text);
  await has(uid, "You said " + text);
  const r = await ui(`
    baton.command("open", ${JSON.stringify(uid)});
    const said = await U(() => $$(".say .md").find((x) => x.textContent.includes("You said")));
    await U(() => $$("a[data-path][href]", said).length >= 5);
    await W(300);
    R.links = $$("a[data-path][href]", said).map((a) => [a.textContent, a.title]);
    R.other = $$("a:not([data-path])", said).map((a) => a.getAttribute("href"));
    R.em = $$("em, strong", said).map((x) => x.textContent);
    R.text = said.textContent;
  `);
  const at = (t: string, p = t) => [t, join(th, p)];
  expect(r.links).toEqual([
    at("core/api_v2.ts:12", "core/api_v2.ts"),
    at("./plan.md", "plan.md"),
    at("core/plots/My figure.png"),
    [`core/`, th + "/core/"],
    at(".hidden.toml"),
    at("core/api_v2.ts:40", "core/api_v2.ts"),
    at("plan.md"),
    ["core/plots/", th + "/core/plots/"],
    at("plan.md"),
    at("__init__.py"),
    at("plan.md"),
    at("plan.md"),
    at("core/plots"),
  ]);
  expect(r.em).toEqual(["plan.md", "plan.md", "core/plots"]);
  expect(r.other).toEqual([
    "https://example.org/plan.md",
    "http://www.example.org/plan.md",
    "mailto:me@example.org",
    "https://example.org/x",
  ]);
  expect(r.text).toContain("notplan.md, plan.md_old.");
}, 30000);
