// Local models in the real interface: found and set up in Settings, chosen in the sheet, and a card that is answered.
import { afterAll, beforeAll, expect } from "bun:test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { startModels, type Models } from "./fake-model.ts";
import { fakeSsh } from "./fake-ssh.ts";
import { call, down, extra, h, home, up } from "./harness.ts";
import { it, ui } from "./webkit.ts";

const work = join(h.wb, "projects/local"),
  there = (() => {
    const l = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
    l.stop(true);
    return l.port;
  })();
let far: Models, near: Models;
beforeAll(async () => {
  mkdirSync(work, { recursive: true });
  far = await startModels("ollama", [
    { id: "distant:latest", size: "9.7B", thinking: true },
    { id: "talker:1b", size: "1B", tools: false },
  ]);
  near = await startModels("lmstudio", [{ id: "liquid/small-1b" }]);
  writeFileSync(join(home, "ports.json"), JSON.stringify({ [there]: far.port }));
  writeFileSync(join(home, "lms"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  Object.assign(extra, fakeSsh(home), {
    BATON_SECRETS: join(home, "secrets.json"),
    BATON_LMS: join(home, "lms"),
    BATON_MODEL_PORTS: String(there),
  });
  await up();
  await call("prefs", { policyOk: { [`trust:${work}`]: true } });
}, 20000);
afterAll(async () => {
  await down();
  far.stop();
  near.stop();
});

it("find, add, rename, choose a window, remove", async () => {
  const r = await ui(`
    baton.command("settings");
    const sec = await U(() => $$("section").find((s) => s.textContent.startsWith("Local models")));
    const rows = () => $$(".dev", sec).map((d) => d.querySelector("b")?.textContent + " · " + d.querySelector("small")?.textContent);
    R.none = $$(".acc").find((a) => a.textContent.includes("Local")).textContent.includes("no models yet");
    B("Find", sec).click();
    await U(() => rows().length === 2 && rows().some((x) => x.includes("not running")));
    R.found = rows();
    R.start = !!B("Start", sec); // LM Studio on this Mac, which is off
    B("Add", sec).click();
    const port = await U(() => $(".lm-add input"));
    V(port, "70000");
    await W(40);
    B("Connect", sec).click();
    R.wrong = (await U(() => $(".lm-add .need-t"))).textContent;
    V(port, "${near.port}");
    V($$(".lm-add input")[1], "Second one");
    await W(40);
    K($$(".lm-add input")[1], "Enter");
    await U(() => !$(".lm-add") && rows().length === 3);
    R.added = rows()[2];
    const more = (n) => $$(".dev", sec)[n].querySelector('[title="More"]').click();
    more(0);
    await U(() => $(".pop"));
    R.window = $$(".pop button.on").map((b) => b.textContent);
    B("64K", $(".pop")).click();
    await U(() => !$(".pop"));
    more(0);
    await U(() => $$(".pop button.on").some((b) => b.textContent === "64K"));
    B("Rename", $(".pop")).click();
    const name = await U(() => $(".dev input", sec));
    V(name, "Big one");
    K(name, "Enter");
    await U(() => rows()[0].startsWith("Big one"));
    more(2);
    await U(() => $(".pop"));
    B("Remove", $(".pop")).click();
    B("Remove", await U(() => $(".sheet footer"))).click();
    await U(() => rows().length === 2);
    R.known = !$$(".acc").find((a) => a.textContent.includes("Local")).textContent.includes("no models");`);
  expect(r).toEqual({
    none: true,
    found: ["Ollama · Windows PC, 2 models", "LM Studio · This Mac, not running"],
    start: true,
    wrong: "Enter the port of the server",
    added: "Second one · This Mac, 1 model",
    window: ["32K"],
    known: true,
  });
}, 25000);
it("start a session with it, answer its card, and what is offered for it", async () => {
  const steps = JSON.stringify([{ tool: "write_file", args: { path: "from-ui.txt", content: "hello\n" } }, { say: "It is there." }]);
  const r = await ui(`
    baton.command("link", ${JSON.stringify(`baton://new?dir=${encodeURIComponent(work)}`)});
    const t = await U(() => $(".sheet textarea"));
    await U(() => $(".ag.on"));
    const mine = $$(".ag").find((b) => b.textContent.includes("Local"));
    R.sub = mine.querySelector("small").textContent;
    R.best = mine.classList.contains("best");
    mine.click();
    await U(() => txt(".cfg .chip") === "distant");
    $(".cfg .chip").click();
    await U(() => $(".pop"));
    R.group = txt(".pop .mh");
    R.models = $$(".pop button").map((b) => [...b.querySelector(".ml").children].map((x) => x.textContent).join(" · "));
    B("distant", $(".pop")).click();
    V(t, ${JSON.stringify("do " + steps)});
    await W(60);
    K(t, "Enter");
    await U(() => $(".pend .diff .l.a"));
    R.ask = txt(".pend header b");
    R.once = !$(".pend .pt"); // the file is named once, by its diff
    $('.acts [title="More"]').click();
    await U(() => $(".pop"));
    R.terminal = !!B("Open in Terminal", $(".pop"));
    R.branch = !!B("Branch", $(".pop"));
    $('.acts [title="More"]').click();
    $(".pend footer button").click();
    await U(() => $$(".say").some((x) => x.textContent.includes("It is there.")));
    R.model = $$(".insp dd")[0].textContent.split(",")[0];
    R.chips = $$(".comp .chip").map((c) => c.textContent);`);
  expect(r).toEqual({
    sub: "On your machines",
    best: false,
    group: "Windows PC",
    models: ["distant · 9.7B, 64K window", "talker:1b · 1B, 64K window, can only talk, no tools"],
    ask: "Write this file?",
    once: true,
    terminal: false,
    branch: true,
    model: "distant",
    chips: ["distant", "Default", "Ask"],
  });
  expect(existsSync(join(work, "from-ui.txt"))).toBe(true);
}, 25000);
