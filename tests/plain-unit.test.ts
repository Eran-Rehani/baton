// What a row or a preview shows of an answer: words, without the signs that only make sense on a whole page.
import { expect, test } from "bun:test";
import { formula, mathy } from "../core/math.ts";
import { plain } from "../core/wording.ts";
import { strip } from "../ui/plain.ts";

test("tables and code are left out, also when the text was cut in the middle of them", () => {
  expect(strip("It only acts when it has to:\n\n| Case | Limited |\n|---|---|\n| weak | 0 of 400 |\n| stro")).toBe(
    "It only acts when it has to:",
  );
  expect(strip("Before\n```python\ndt = 1\n```\nafter")).toBe("Before after");
  expect(strip("Before\n```python\ndt = min(")).toBe("Before");
  expect(strip("a | b\n--- | ---\nEnd")).toBe("a | b End");
});
test("names keep their signs, emphasis goes", () => {
  expect(strip("**Done.** I changed `test_cfl.py` and solver_run_2.py, _not_ __init__")).toBe(
    "Done. I changed test_cfl.py and solver_run_2.py, not init",
  );
  expect(strip("2 * 3 * 4 is `a*b*c`, *really*, and ~~old~~ (_new_).")).toBe("2 * 3 * 4 is a*b*c, really, and old (new).");
  expect(strip("See [the guide](docs/GUIDE.md#x) for issue #12, x<br>y")).toBe("See the guide for issue #12, x y");
  expect(strip("an unfinished `piece of code")).toBe("an unfinished piece of code");
});
test("titles and lists stay apart on one line", () => {
  expect(strip("## Result\nIt runs.\n\n- first\n- second\n  - [x] third")).toBe("Result · It runs. first · second · third");
  expect(strip("Two steps:\n* read\n* write")).toBe("Two steps: read · write");
  expect(strip("- only\n- points")).toBe("only · points");
  expect(strip("> quoted\n> twice\n\n---\n\n1. one\n2. two")).toBe("quoted twice 1. one 2. two");
  expect(strip("# Title")).toBe("Title");
  expect(strip("")).toBe("");
});
test("formulas read as in a message, and amounts of money stay", () => {
  expect(
    strip("The step is fixed at $\\Delta t = 0.04$, but particles reach $v_{\\max} \\simeq \\frac{qE}{m}\\,\\tau_s \\approx 31$."),
  ).toBe("The step is fixed at Δt = 0.04, but particles reach v_max ≃ qE/m τ_s ≈ 31.");
  expect(formula("2.1 \\times 10^{-4}")).toBe("2.1 × 10⁻⁴");
  expect(formula("\\Delta t_{\\mathrm{CFL}} = C\\,\\frac{\\Delta x}{v_{0}}")).toBe("Δt_CFL = C Δx/v₀");
  expect(formula("\\left(\\partial_t + \\nabla \\cdot \\vec{u}\\right) \\rho = 0")).toBe("(∂_t + ∇ · u) ρ = 0");
  expect(formula("x^2 + y^n \\leq 1")).toBe("x² + y^n ≤ 1");
  expect(strip("It costs $5 or $10, was $3.50 (now $4).")).toBe("It costs $5 or $10, was $3.50 (now $4).");
  expect(strip("$$E = mc^2$$")).toBe("E = mc²");
});
test("formulas in every notation that agents use, also in a notice", () => {
  expect(strip("so \\(v_0\\) is\n\n\\[ E = mc^2 \\]\n\nand `$x_1$` stays")).toBe("so v₀ is E = mc² and $x_1$ stays");
  expect(plain("**Done.** It is $\\omega_p^2 \\approx 10^{-3}$, for $5.\n\n$$\nE = mc^2\n$$")).toBe(
    "Done. It is ω_p² ≈ 10⁻³, for $5.\nE = mc²",
  );
  for (const t of ["n", "f(x)", "f(x, y)", "10", "x'", "a = b", "2 \\times 3"]) expect(mathy(t)).toBe(true);
  for (const t of ["see ${a_b}/${c_d} now", "$HOME/$USER and $HOME:$PATH", "from $5 to x = $10", "paid $5, got 3$."])
    expect(strip(t)).toBe(t);
});
test("it is quick, also for texts that look like marks and are none", () => {
  const t = performance.now();
  for (const s of ["*".repeat(4000), "_a ".repeat(2000), "$x ".repeat(2000), "[a".repeat(2000), "`".repeat(3001), "- ".repeat(2000)])
    strip(s);
  expect(performance.now() - t).toBeLessThan(400);
});
