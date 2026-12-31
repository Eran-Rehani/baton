// "Make a 3b1b video" in the real interface: from the button of a conversation to the video that is played in its session.
import { afterAll, beforeAll, expect } from "bun:test";
import { copyFileSync, mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { MLX, filmFolder } from "../core/os.ts";
import { S, call, data, down, extra, home, idle, start, up } from "./harness.ts";
import { it, ui } from "./webkit.ts";

const put = (f: string, s = "x") => {
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, s);
  },
  open = (uid: string) => `baton.command("open", ${JSON.stringify(uid)}); await U(() => $$(".turn").length > 0);`,
  /** A real film, if there is one: BATON_FILM=<file.mp4>. Then it is also played. */ real = process.env.BATON_FILM;
let uid = "";
extra.BATON_FILM_NEEDS = ""; // a computer with LaTeX and ffmpeg
beforeAll(async () => {
  await up();
  await call("prefs", { reserve: {} });
  await call("caps", { account: "claude-1", force: true });
  uid = await start(
    "claude-1",
    `Why does a long pendulum swing slowly? ${"It is asked again, so that the answer is long enough. ".repeat(14)}`,
  );
  await idle(uid);
}, 20000);
afterAll(down);

it("says once what it has to fetch, and has every choice on one sheet", async () => {
  const r = await ui(
    `
    ${open(uid)}
    (await U(() => $('button[title="Make this conversation into a 3b1b video"]'))).click();
    await U(() => $(".vid-t") && $(".ag.on"));
    R.title = txt(".sheet h2");
    R.tools = txt(".vid-t");
    R.button = $$(".sheet footer button").at(-1).textContent;
    R.rows = $$(".vid-o > span").map((x) => x.textContent);
    const f = $(".sheet footer").getBoundingClientRect();
    R.fits = f.bottom <= innerHeight && $(".sheet").scrollWidth <= $(".sheet").clientWidth;
  `,
    "film-first",
  );
  expect(r).toMatchObject({ title: "Make a 3b1b video", rows: ["For", "Length", "Voice"], fits: true });
  // Which programs are missing depends on the computer that runs this test.
  expect(r.tools).toMatch(/about 3 GB in one folder|needed first/);
  expect(r.button).toBe("Set up and make");
});
it("begins from one answer, in a session of its own that shows how far the video is, and plays it", async () => {
  for (const f of ["venv/bin/python", "models/kokoro/kokoro-v1_0.pth", "models/whisper-small.en/model.bin", "bin/dvisvgm", "ready"])
    put(join(data, "film/tools", f));
  const sheet = await ui(
    `
    ${open(uid)}
    (await U(() => $('button[title="Make this answer into a 3b1b video"]'))).click();
    await U(() => $(".ag.on") && $(".vid-o"));
    R.about = $(".vid-o .seg .on").textContent;
    R.tools = !!$(".vid-t");
    V($(".sheet textarea"), "Why is a long pendulum slow?");
    B("Scientists").click(); B("1 min").click(); B("Puck").click();
    await U(() => $$(".vid-o .on").length === 4 && $$(".vid-o .on")[3].textContent === "Puck");
    await W(300);
  `,
    "film-sheet",
  );
  expect(sheet).toEqual({ about: "This answer", tools: false });
  const voices = await ui(
    `
    ${open(uid)}
    (await U(() => $('button[title="Make this conversation into a 3b1b video"]'))).click();
    await U(() => $(".ag.on") && $(".vid-o"));
    R.all = $$(".vid-o .seg").at(-1).textContent;
    R.before = $$(".sheet footer button").at(-1).textContent;
    if (B("Charlotte")) { B("Charlotte").click(); await U(() => $(".vid-t")); R.told = txt(".vid-t"); }
    R.after = $$(".sheet footer button").at(-1).textContent;
    const f = $(".sheet footer").getBoundingClientRect();
    R.fits = f.bottom <= innerHeight && $(".sheet").scrollWidth <= $(".sheet").clientWidth;
    await W(300);
  `,
    "film-voice",
  );
  expect(voices).toMatchObject({
    all: MLX ? "BellaCharlottePuckNo voice" : "BellaPuckNo voice",
    before: "Make it",
    after: MLX ? "Set up and make" : "Make it",
    fits: true,
  });
  if (MLX) expect(voices.told).toContain("about 3.5 GB more");
  const began = await ui(
    `
    ${open(uid)}
    (await U(() => $('button[title="Make this conversation into a 3b1b video"]'))).click();
    await U(() => $(".ag.on") && $(".vid-o"));
    V($(".sheet textarea"), "Why is a long pendulum slow?");
    (await U(() => { const b = B("Make it"); return b && !b.disabled && b; })).click();
    await U(() => txt(".ses-m h1").startsWith("Video: "));
    await U(() => $(".vid-b"));
    R.bar = txt(".vid-b span");
    R.links = txt(".links");
  `,
    "film-session",
  );
  expect(began.bar).toBe("Video: storyboard");
  expect(began.links).toContain("A video about");
  const nu = [...S.values()].find((s) => s.title.startsWith("Video: "))!.uid,
    out = join(filmFolder(home), "why-is-a-long-pendulum-slow/out"),
    old = Date.now() / 1000 - 60;
  put(join(out, "pendulum.srt"), "1\n00:00:00,100 --> 00:00:01,000\nA pendulum\n");
  if (real) copyFileSync(real, join(out, "pendulum.mp4"));
  else put(join(out, "pendulum.mp4"));
  utimesSync(join(out, "pendulum.mp4"), old, old);
  const seen = await ui(
    `
    ${open(nu)}
    await U(() => txt(".vid-b").includes("The video is ready"));
    B("Watch", $(".vid-b")).click();
    const v = await U(() => $("video.vid"));
    R.src = v.getAttribute("src").split("?")[0];
    R.track = v.querySelector("track").getAttribute("src").split("?")[0];
    ${real ? `v.muted = true; v.play(); await U(() => v.currentTime > 0.3); R.wide = v.videoWidth;` : ""}
    R.buttons = $$(".sheet footer button").map((b) => b.textContent.trim());
  `,
    "film-watch",
  );
  expect(seen).toMatchObject({
    src: `/film/${encodeURIComponent(nu)}/pendulum.mp4`,
    track: `/film/${encodeURIComponent(nu)}/pendulum.vtt`,
    buttons: ["Show in Finder", "Open"],
  });
  if (real) expect(seen.wide).toBeGreaterThan(300);
}, 30000);
