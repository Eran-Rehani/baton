// Which braces are gaps to fill in and which belong to code or formulas, the suggested name, and finding a prompt.
import { describe, expect, test } from "bun:test";
import { MOST, find, gaps, nameFor } from "../core/prompt.ts";

const names = (t: string) => gaps(t).map((g) => g.name);
describe("gaps", () => {
  test.each([
    ["Summarise {paper} in one page", ["paper"]],
    ["{paper}", ["paper"]],
    ["Compare {first paper} with {second paper}.", ["first paper", "second paper"]],
    ["Dear {first name} {last name}, …", ["first name", "last name"]],
    ["Check chapter {chapter}, section {section} (and {appendix}).", ["chapter", "section", "appendix"]],
    ['The paper "{title}" and “{another title}”', ["title", "another title"]],
    ["Look into ~/research/{folder}/notes.md and {file}.tex", ["folder", "file"]],
    ["**{topic}**: {question}?", ["topic", "question"]],
    ["Read `{file}` and run `python3 run.py --case {case}`", ["file"]], // the second one is inside a command
    ["סכם את {מאמר} בקצרה", ["מאמר"]],
    ["{run-14} and {it's}", ["run-14", "it's"]],
    ["It costs $5 for {paper} and $6 for {book}", ["paper", "book"]], // no formula between the prices
    ["Line one\n{goal}\n- {step}\n> {quote}", ["goal", "step", "quote"]],
    ["The field is $E = {x}$ in {region}", ["region"]],
    ["Use ```js\nconst {name} = person;\n``` for {task}", ["task"]],
  ])("%p", (text, want) => {
    expect(names(text)).toEqual(want);
    for (const g of gaps(text)) expect(text.slice(g.at, g.end)).toBe(`{${g.name}}`);
  });
  test.each([
    "\\frac{ab}{cd} and \\frac {ab} {cd}, x_{max}, e^{it}, \\mathbf{vv}, \\sqrt[3]{xy}",
    "\\begin{document}\n {text} \\section {Intro}\n\\end{document}",
    "\\begin{align*} a &= {bc} \\end{align*}",
    "$$ \\int {dx} $$ and \\( {ab} \\) and \\[ {cd} \\]",
    "Cite \\cite[p. 3]{key} and \\ref{fig}, and {\\bf bold}",
    "@article{key,\n  title = {Closures for channel flow},\n  year = {2026}\n}",
    "function f(a) { return a }",
    "if (done) {finish}",
    "const {name} = person; import {thing} from 'x'; f({options}); () => {value}",
    'print(f"{name}") and ${HOME} and #{name} and %{name} and {{name}}',
    '{ "json": 1 } {} { name } {1} {a: 1} {a, b} {x}',
    "```\nany {thing} here\n```",
    "```\nnever closed {thing}",
    "`{one} and {two}`",
    "a{two}b, items{two}[0], {call}(x)",
    "{a name that is much too long to be the name of a gap}",
    "",
  ])("not a gap: %p", (text) => {
    expect(names(text)).toEqual([]);
  });
  test("a long text with many braces is quick", () => {
    const t = "$ ` \\begin{a} {gap} \\x{y} ".repeat(2000),
      at = performance.now();
    gaps(t);
    expect(performance.now() - at).toBeLessThan(1500);
  });
});
test("the name comes from the first words, and is never one that exists", () => {
  expect(nameFor("Check every citation in chapter {chapter} against the bibliography.")).toBe("Check every citation in chapter");
  expect(nameFor("\n\n## Referee report\nWrite …")).toBe("Referee report");
  expect(nameFor("- **Fix** the `build`, please.")).toBe("Fix the build, please");
  expect(nameFor("{paper}: what is new?")).toBe("what is new?");
  expect(nameFor("/review the last commit")).toBe("/review the last commit");
  expect(nameFor("   ")).toBe("Prompt");
  expect(nameFor("Check this", ["check THIS", "Check this 2"])).toBe("Check this 3");
  const long = nameFor("x".repeat(500));
  expect(long.length).toBeLessThanOrEqual(MOST.name);
  expect(nameFor("👩‍🚀".repeat(60)).isWellFormed()).toBe(true);
});
test("found by any words, the ones in the name first", () => {
  const l = [
    { id: "a", name: "Weekly report", text: "Summarise the citations" },
    { id: "b", name: "Check citations", text: "In {chapter}" },
    { id: "c", name: "Citations of a paper", text: "Who cites {paper}?" },
  ];
  const ids = (q: string) => find(l, q).map((p) => p.id);
  expect(ids("")).toEqual(["a", "b", "c"]);
  expect(ids("cit")).toEqual(["c", "b", "a"]);
  expect(ids("PAPER cit")).toEqual(["c"]);
  expect(ids("nothing")).toEqual([]);
});
