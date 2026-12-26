// The documents say what is there: their links lead somewhere, and the guide names every key of the menus.
import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

const root = join(import.meta.dir, ".."),
  read = (f: string) => readFileSync(join(root, f), "utf8"),
  GUIDE = "docs/USER_GUIDE.md",
  chapters = (s: string) => [...s.matchAll(/^#{1,4} (.+)$/gm)].map((m) => m[1]),
  /** As GitHub names a chapter in an address, and as the guide in the app looks for it. */
  slug = (t: string) =>
    t
      .toLowerCase()
      .replace(/[^\p{L}\p{N} -]/gu, "")
      .replace(/ /g, "-");

test("every link in the documents leads to a chapter or a file that exists", () => {
  for (const f of ["README.md", "AGENTS.md", GUIDE, "docs/SECURITY.md", "docs/ARCHITECTURE.md"])
    for (const [, to] of read(f).matchAll(/\]\(([^)\s]+)\)/g)) {
      if (/^https?:/.test(to)) continue;
      const [file, part] = to.split("#"),
        path = file ? join(dirname(f), file) : f;
      expect([f, to, existsSync(join(root, path))]).toEqual([f, to, true]);
      if (part) expect(chapters(read(path)).map(slug)).toContain(part);
    }
});

test("the chapters of the guide have different names, and it knows every key of the menus", () => {
  const s = read(GUIDE),
    names = [...s.matchAll(/^## (.+)$/gm)].map((m) => m[1]),
    keys = s.slice(s.indexOf("## Shortcuts"), s.indexOf("## If something is wrong"));
  expect(new Set(names).size).toBe(names.length);
  // add(v, "Terminal", "terminal", "`", .control)
  const menu = [...read("shell/main.swift").matchAll(/ add\(\w, "([^"]+)", "\w+", "(\\\\|[^"\\])"(?:, (\.control|\[[^\]]+\]))?\)/g)].map(
    ([, what, key, mod]) => ({ what, key: `${mod === ".control" ? "⌃" : mod?.includes(".shift") ? "⇧⌘" : "⌘"}${key.toUpperCase()}` }),
  );
  expect(menu.length).toBeGreaterThan(12);
  expect(menu.filter((m) => !keys.includes(m.key))).toEqual([]);
});
