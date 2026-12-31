// Pictures on a paired phone: what it may do, what stays on the Mac, and the pages at iPhone size. BATON_SHOTS=<folder> keeps the pictures.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { startComfy, type FakeComfy } from "./fake-comfy.ts";
import { pcAt } from "./fake-pc.ts";
import { fakeSsh } from "./fake-ssh.ts";
import { call, down, extra, has, home, start, th, until, up } from "./harness.ts";
import { NAME, OWNER, PORT, network, pair, phone, said } from "./phone-client.ts";
import { proxy, type Proxied } from "./phone-proxy.ts";
import { it, ui } from "./webkit.ts";
import { SLOW } from "./slow.ts";

let comfy: FakeComfy, p: Awaited<ReturnType<typeof phone>>, eye: Awaited<ReturnType<typeof phone>>, px: Proxied, only: Proxied;
let u = "";
const pc = pcAt(home);
beforeAll(async () => {
  comfy = startComfy();
  pc.set((x) => void (x.real[8188] = comfy.port));
  network({ BATON_AWAY: "0" });
  Object.assign(extra, fakeSsh(home), { BATON_SECOND: "30" });
  await up();
  u = await start("claude-1", "Something about boats");
  await has(u, "You said Something about boats");
  await call("phonesOn", { on: true });
  const act = await pair("act"),
    view = await pair("view");
  p = await phone(act);
  eye = await phone(view);
  px = proxy(PORT, NAME, OWNER, act);
  only = proxy(PORT, NAME, OWNER, view);
}, 20000);
afterAll(async () => {
  px?.stop();
  only?.stop();
  await down();
  comfy.stop();
});
const done = async (n: number) => {
  const t = Date.now();
  for (;;) {
    const x = (await call("pictures", { uid: u })).find((y: any) => y.n === n);
    if (x?.state === "ok") return x;
    if (Date.now() - t > 9000 * SLOW) throw new Error(JSON.stringify(x));
    await Bun.sleep(25);
  }
};

test("it makes and changes pictures and hears how it goes; files, the server and deleting stay on the Mac", async () => {
  expect((await p.ask("boot")).paints).toBe(true);
  await p.ask("open", { uid: u });
  const n = await p.ask("pictureMake", { uid: u, text: "A sailing boat", shape: "tall", style: "" });
  await done(n);
  await until(() => p.got.some((e: any) => e.t === "pictures" && e.uid === u && e.list[0]?.state === "ok"));
  await done(await p.ask("pictureMake", { uid: u, how: "edit", from: n, text: "at night" }));
  for (const [m, x] of [
    ["pictureDrop", { uid: u, n }],
    ["pictureSave", { uid: u, n }],
    ["pictureInto", { uid: u, n }],
    ["pictureCopy", { uid: u, n }],
    ["pictureServer", { do: "start" }],
  ] as const)
    expect([m, await said(p.ask(m, x))]).toEqual([m, "This works on the Mac only"]);
  expect(await said(p.ask("pictureMake", { uid: u, text: "x".repeat(4001) }))).toBe("Too long: description");
  expect(await said(p.ask("pictureMake", { uid: u, how: "edit", from: "1", text: "x" }))).toBe("Choose a picture");
}, 20000);

test("one that may only look sees them and makes none; and the owner can keep the making on the Mac", async () => {
  expect((await eye.ask("pictures", { uid: u })).map((x: any) => x.state)).toEqual(["ok", "ok"]);
  expect(await said(eye.ask("pictureMake", { uid: u, text: "x" }))).toBe("This phone may only look");
  const at = `/picture/${encodeURIComponent(u)}/1/s`;
  expect((await fetch(only.url + at)).headers.get("content-type")).toBe("image/jpeg");
  const stranger = proxy(PORT, NAME, OWNER, "");
  expect((await fetch(stranger.url + at)).status).toBe(401);
  stranger.stop();
  const P = (await call("boot")).prefs.pictures;
  await call("prefs", { pictures: { ...P, phone: false } });
  expect(await said(p.ask("pictureMake", { uid: u, text: "x" }))).toContain("made on the Mac only");
  expect(await said(p.ask("pictureStart", { cwd: th, text: "x" }))).toContain("made on the Mac only");
  await call("prefs", { pictures: { ...P, phone: true } });
}, 15000);

/** To the session, by hand as on the phone. */
const TO = (n: number) => `
  for (let i = 0; i < 100 && !$$(".tabs").length; i++) await W(60);
  $$(".tabs button").find((b) => b.textContent.includes("Sessions")).click();
  (await U(() => $$(".hit-a").find((x) => x.textContent.includes("Something about boats")))).click();
  await U(() => $$(".px-p").length === ${n});
`;
it("the pages at iPhone size", async () => {
  const r = await ui(
    `${TO(2)}
    $('.comp-f [title^="Make a picture"]').click();
    const f = await U(() => $(".px-c textarea"));
    R.hint = f.placeholder;
    R.strip = $$(".comp-w .px-s > button").length;
    R.wide = $$("*").filter((e) => e.getBoundingClientRect().right > innerWidth + 1 && !e.closest(".px-s")).map((e) => e.className).slice(0, 5);
    V(f, "with two sails");
    await W(50);
    $(".px-c .go").click();
    await U(() => $$(".px-p").length === 3);
    await W(400);`,
    { url: px.url + "/", size: "390x844", name: "pictures-phone" },
  );
  expect(r).toEqual({ hint: "What should change in picture 2?", strip: 3, wide: [] });
  const r2 = await ui(
    `${TO(3)}
    $(".px-p > img").click();
    await U(() => $(".px-big .mid img")?.naturalWidth > 0);
    R.n = $$(".px-big .px-s > button").length;
    $$(".px-big .px-s > button")[2].click();
    await U(() => txt(".px-big header b") === "3");
    R.fits = $(".px-big .mid img").getBoundingClientRect().right <= innerWidth + 1;
    await W(300);`,
    { url: px.url + "/", size: "390x844", name: "pictures-phone-large" },
    "dark",
  );
  expect(r2).toEqual({ n: 3, fits: true });
}, 60000);
