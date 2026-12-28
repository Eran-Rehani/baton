// The list of sites that conversations about ideas read without asking.
import { expect, test } from "bun:test";
import { SITES, lookups, readSites, siteOf } from "../core/sites.ts";

test("a site is a whole name, also when an address was pasted", () => {
  expect(siteOf(" https://www.Example.org:443/a/b?c=d#e ")).toBe("example.org");
  expect(siteOf("docs.example.org")).toBe("docs.example.org");
  expect(siteOf("www.org")).toBe("www.org");
});
test("what is no single site is refused: wildcards, addresses of machines, and what could end a rule", () => {
  for (const x of [
    "*",
    "*.example.com",
    "com",
    "localhost",
    "127.0.0.1",
    "[::1]",
    "a@example.com",
    "a.com,Bash",
    "a.com) Bash(b.com",
    "a b.com",
    "",
    "-a.com",
  ])
    expect([x, siteOf(x)]).toEqual([x, undefined]);
  expect(() => readSites(["arxiv.org", "*.example.com"])).toThrow("Not the name of a site: *.example.com");
  expect(() => readSites("arxiv.org")).toThrow("no list");
  expect(readSites(["arxiv.org", "", "https://arxiv.org/abs/1"])).toEqual(["arxiv.org"]);
});
test("the rules allow searching and reading pages, nothing else, and skip what somebody wrote into the file by hand", () => {
  expect(lookups(["arxiv.org", "*", "x.com,Bash(*)"])).toEqual([
    "WebSearch",
    "WebFetch(domain:arxiv.org)",
    "WebFetch(domain:www.arxiv.org)",
  ]);
});
test("the list to begin with is tidy, and holds no place where a stranger gets what is sent", () => {
  expect(readSites(SITES)).toEqual(SITES);
  const open =
    /pastebin|gist\.|bit\.ly|tinyurl|t\.co$|forms?\.|webhook|requestbin|ngrok|^ntfy\.sh|hc-ping|healthchecks|github\.io|vercel|netlify|pages\.dev|workers\.dev|herokuapp|amazonaws|blogspot/;
  expect(SITES.filter((s) => open.test(s))).toEqual([]);
});
