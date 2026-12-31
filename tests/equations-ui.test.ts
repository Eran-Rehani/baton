// Equations in the conversation: every notation that agents use is typeset, what only looks like one is left alone, and Claude is told that they are.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MATH_NOTE } from "../core/math.ts";
import { S, call, down, has, home, idle, start, until, up } from "./harness.ts";
import { it, ui } from "./webkit.ts";

beforeAll(up, 15000);
afterAll(down);

it("equations are typeset, in a quote too", async () => {
  const text = [
    "The swing frequency $\\omega_p$ of $n$ pendulums, with $f(x, y)$ and \\(v_0\\):",
    "$$\n\\omega_p^2 = \\frac{n \\kappa^2}{\\mu_0 m}\n$$",
    "\\[ \\pdv{f}{t} + v \\pdv{f}{x} = 0 \\label{eq:transport} \\]",
    "\\begin{align}\n\\nabla\\cdot E &= \\rho/\\varepsilon_0 \\\\\n\\nabla\\cdot B &= 0\n\\end{align}",
    "```math\nE = mc^2\n```",
    "| a | b |\n|---|---|\n| $\\lvert x\\rvert$ | $a_1$ |",
    "Costs $5 and $10, in $HOME/$USER, `$x_1$`, and $\\nosuchthing{x}$.",
  ].join("\n\n");
  const uid = await start("claude-work", text);
  await has(uid, "You said " + text);
  await call("send", { uid, text: "> it is $\\omega_p$ for $5\n\nwhy?" });
  await until(() => S.get(uid)?.status === "idle" && S.get(uid)?.preview?.includes("why?"));
  const r = await ui(
    `
    baton.command("open", ${JSON.stringify(uid)});
    const said = await U(() => $$(".say .md").find((x) => x.textContent.includes("pendulums")));
    R.tex = $$("[data-tex]", said).length;
    R.display = $$(".mb .katex-display", said).length;
    R.wrong = $$(".katex-error", said).length;
    R.red = /#cc0000|204, 0, 0/.test(said.innerHTML);
    R.numbers = $$(".eqn-num", said).length;
    R.code = $$("code", said).map((c) => c.textContent);
    R.last = said.textContent.includes("Costs $5 and $10, in $HOME/$USER");
    await document.fonts.ready;
    R.font = [...document.fonts].some((f) => /KaTeX/.test(f.family) && f.status === "loaded");
    const q = await U(() => $(".cited"));
    R.quote = [$$(".katex", q).length, q.textContent.includes("for $5")];
    said.scrollIntoView();
    await W(300);
  `,
    "equations",
  );
  expect(r).toEqual({
    tex: 11,
    display: 4,
    wrong: 0,
    red: false,
    numbers: 0,
    code: ["$x_1$"],
    last: true,
    font: true,
    quote: [1, true],
  });
}, 25000);

test("Claude is told that its answers are typeset", async () => {
  const uid = await start("claude-work", "hello");
  await idle(uid);
  const { args } = JSON.parse(readFileSync(join(home, ".claude-work/last-run.json"), "utf8"));
  expect(args[args.indexOf("--append-system-prompt") + 1]).toBe(MATH_NOTE);
}, 15000);
