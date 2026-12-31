// Files that the owner attaches, finding words in a conversation, and the guide inside the app.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { TOKEN, call, data, down, h, idle, items, last, portOf, start, until, up } from "./harness.ts";
import { it, ui } from "./webkit.ts";

beforeAll(up, 15000);
afterAll(down);
const put = async (name: string, body: string, type = "application/octet-stream") => {
  const r = await fetch(`http://127.0.0.1:${portOf()}/upload`, {
    method: "POST",
    headers: { "x-baton-token": TOKEN, "content-type": type, "x-name": encodeURIComponent(name) },
    body,
  });
  return { status: r.status, ...((await r.json()) as any) };
};
const HEAD = "Attached files, read them from there:";

test("any file can be attached; the agent finds it in a folder that belongs to its session alone", async () => {
  const pdf = await put("Paper über Drift.pdf", "%PDF-1.7 x", "application/pdf"),
    dat = await put("../../run 14.csv", "a,b\n1,2\n"),
    none = await put("empty.txt", "");
  expect([pdf.status, dat.status, none.status]).toEqual([200, 200, 400]);
  expect(dat.name).toBe("run 14.csv"); // no way out of the folder
  const u = await start("claude-1", "read these", { images: [pdf, dat] }),
    dir = join(data, "files", u.replace(":", "_"));
  await idle(u);
  const said = (await items(u)).find((i) => i.k === "user").text as string;
  expect(said).toStartWith(`read these\n\n${HEAD}\n- `);
  expect(readdirSync(dir)).toHaveLength(2);
  expect(said).toContain(`- ${join(dir, "run 14.csv")} (8 bytes)`);
  expect(readFileSync(join(dir, "run 14.csv"), "utf8")).toBe("a,b\n1,2\n");
  // Claude Code may read there without asking.
  const args = last(".claude").args;
  expect(args[args.indexOf("--add-dir") + 1]).toBe(dir);
  // The same name twice does not overwrite the first.
  const again = await put("run 14.csv", "other");
  await call("send", { uid: u, text: "", images: [again] });
  await until(() => existsSync(join(dir, "run 14 2.csv")));
  expect(readFileSync(join(dir, "run 14 2.csv"), "utf8")).toBe("other");
  // A path that was never uploaded is refused.
  await expect(call("send", { uid: u, text: "x", images: [{ path: "/etc/passwd", mime: "text/plain" }] })).rejects.toThrow(
    "no longer available",
  );
}, 20000);

test("find looks through the whole conversation, steps and outputs included", async () => {
  const u = `claude-work:${h.main}`,
    all = await call("find", { uid: u, q: "CFL" }),
    ids = (await items(u)).map((i) => i.id),
    at = all.map((x: any) => ids.indexOf(x.item));
  expect(all.length).toBeGreaterThan(1);
  expect(at).toEqual([...at].sort((a: number, b: number) => a - b));
  expect(all[0].snip.toLowerCase()).toContain("cfl");
  expect(await call("find", { uid: u, q: "x" })).toEqual([]);
  expect(await call("find", { uid: u, q: "nothing like this" })).toEqual([]);
});

it("in the window it marks the words, steps through them and opens what is folded; the guide answers questions", async () => {
  const r = await ui(
    `
    baton.command("open", ${JSON.stringify(`claude-work:${h.main}`)});
    await U(() => $(".say"));
    baton.command("find");
    const box = await U(() => $(".find input"));
    V(box, "cfl");
    await U(() => txt(".find .quiet").includes(" of "));
    R.first = txt(".find .quiet");
    await U(() => (CSS.highlights.get("find-at")?.size || 0) + (CSS.highlights.get("find")?.size || 0) > 0);
    const n = +R.first.split(" of ")[1];
    let opened = 0;
    for (let i = 0; i < n; i++) {
      K(box, "Enter");
      await W(200);
      opened = Math.max(opened, $$(".step-b").length);
    }
    R.back = txt(".find .quiet") === R.first; // once around
    R.opened = opened > 0;
    K(box, "Escape");
    await U(() => !$(".find"));
    R.clean = !CSS.highlights.has("find");
    baton.command("help");
    const q = await U(() => $(".help-q input"));
    await U(() => $$(".help section").length > 8);
    V(q, "send back");
    await U(() => $$(".help section").length < 12);
    R.guide = $$(".help section > button").map((x) => x.textContent);
    // Links in the text lead to other chapters; what a phone may do stands in the last one.
    const open = () => $$(".help section.on > button").map((x) => x.textContent),
      into = async (chapter, href) => {
        V(q, "");
        await U(() => $$(".help section").length > 8);
        if (open()[0] !== chapter) $$(".help section > button").find((x) => x.textContent === chapter).click();
        (await U(() => $('.help section.on a[href="' + href + '"]'))).click();
        await U(() => open()[0] !== chapter);
        return open();
      };
    R.copies = await into("Starting work", "#separate-copies");
    R.rights = await into("On your iPhone", "SECURITY.md");
    R.table = txt(".help section.on").includes("a paired phone may");
    R.toast = !!$(".toast");
  `,
    "find",
  );
  expect(r).toMatchObject({ back: true, opened: true, clean: true });
  expect(r.guide).toContain("Working with several agents");
  expect(r).toMatchObject({ copies: ["Separate copies"], rights: ["Who may do what"], table: true, toast: false });
}, 40000);

it("an attached file is shown as a file, not as text", async () => {
  const f = await put("table.csv", "1,2"),
    u = await start("claude-2", "look at it", { images: [f] });
  await idle(u);
  const r = await ui(
    `
    baton.command("open", ${JSON.stringify(u)});
    const c = await U(() => $(".bub .fchip"));
    R.chip = c.textContent;
    R.text = txt(".bub .ut");
    // Any file can be dropped on the message field.
    const d = new DataTransfer();
    d.items.add(new File(["x,y"], "more.csv", { type: "text/csv" }));
    $(".comp .editor").dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: d }));
    R.dropped = (await U(() => $(".comp .fchip"))).textContent;
  `,
    "file",
  );
  expect(r).toMatchObject({ chip: "table.csv3 bytes", text: "look at it", dropped: "more.csv" });
}, 30000);
