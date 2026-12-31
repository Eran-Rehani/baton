import { join } from "node:path";
import { accounts, loadAccounts, loadPrefs } from "./config.ts";
import { openDb } from "./db.ts";
import * as hub from "./hub.ts";
import { beginQuota, live } from "./quota.ts";
import { beginRelay } from "./relay.ts";
import { beginOverview } from "./overview.ts";
import { beginFilm, settingUp, stopSetup } from "./film.ts";
import { beginRecap } from "./recap.ts";
import { beginHistory } from "./history.ts";
import { beginNames } from "./names.ts";
import { beginSuggest } from "./suggest.ts";
import { beginTodo } from "./todo.ts";
import { beginDuplicate } from "./duplicate.ts";
import { beginRepeat } from "./repeat.ts";
import { VERSION, beforeEnd, clients, occupied, rpc, stop } from "./api.ts";
import { beginReleases } from "./releases.ts";
import { beginDevices } from "./devices.ts";
import { beginGateway } from "./gateway.ts";
import { beginConnections, credential } from "./connections/connect.ts";
import { beginIdeas, calls as ideaCalls } from "./ideas.ts";
import { sweepFences } from "./local/sandbox.ts";
import { beginLocal, closeAll } from "./local/servers.ts";
import { beginMachines } from "./machines/index.ts";
import { beginCard, endCard } from "./pictures/card.ts";
import { beginPictures } from "./pictures/index.ts";
import { beginGuard } from "./pictures/tool.ts";
import { keepWhile, serve } from "./server.ts";
import { beginBackup, takeUp } from "./backup.ts";
import { beginBin } from "./bin.ts";
import { lookForKeys } from "./keys.ts";
import { beginLease } from "./lease.ts";
import { beginAnew } from "./anew.ts";
import { beginSleep, keepCoreAlive, setShellConnected, setSleepQuit } from "./sleep.ts";
import { beginSpare } from "./spare.ts";
import { beginTeam } from "./team.ts";
import { sweep as sweepPrivate } from "./private.ts";
import { notifyFrom } from "./notify-cli.ts";
import { hostCli, hostCommand } from "./host-cli.ts";
import { beginNotices } from "./notices.ts";
import { LINUX, lock } from "./os.ts";
import { refreshSystems } from "./systems.ts";
import { DATA, alive, ensureDir, loadLoginPath, log, readJson, sleep } from "./util.ts";
import { BUILD } from "./version.ts";

if (process.argv.includes("--version")) {
  console.log(VERSION);
  process.exit(0);
}
if (process.argv.includes("--build")) {
  console.log(JSON.stringify(BUILD));
  process.exit(0);
}
// Git asks for the key of an Overleaf project. Nothing else happens in this process, and nothing is written down.
const cred = process.argv.indexOf("credential");
if (cred > 0) {
  process.stdout.write(await credential(process.argv[cred + 1] || "", process.argv[cred + 2] || "", await Bun.stdin.text()));
  process.exit(0);
}
ensureDir(DATA);
if (process.argv.includes("notify")) {
  loadPrefs();
  loadAccounts();
  process.exit(await notifyFrom(process.argv.slice(process.argv.indexOf("notify") + 1)));
}
// For the Mac that holds the sessions for others: "host-status", "pair-mac", "move-copy" and "take-up" (docs/MAC_MINI_SETUP.md).
if (hostCommand(process.argv)) process.exit(await hostCli(process.argv));
const there = async () => {
  const cur = readJson(join(DATA, "core.json"));
  if (!cur?.pid || cur.pid === process.pid || !alive(cur.pid)) return;
  try {
    const r = await fetch(`http://127.0.0.1:${cur.port}/index.html`, {
      headers: { "x-baton-token": cur.token },
      signal: AbortSignal.timeout(1500),
    });
    if (r.status !== 401 && r.status !== 421) {
      console.log("already running");
      process.exit(0);
    }
  } catch {}
};
if (!process.argv.includes("index")) await there();
// On Linux a second one may be started before the first has said where it is, or while an old one still says goodbye. Two would work with the same files.
if (LINUX && !process.argv.includes("index"))
  for (let i = 0; !lock(join(DATA, "core.lock")); i++) {
    if (i === 60) {
      log("another core has this folder and does not answer");
      process.exit(1);
    }
    await sleep(200);
    await there();
  }
process.on("uncaughtException", (e) => log("uncaught", e));
process.on("unhandledRejection", (e) => log("unhandled", e as Error));
for (const s of ["SIGTERM", "SIGINT"] as const) process.on(s, () => stop());
process.on("SIGHUP", () => {});
await loadLoginPath();
loadPrefs();
loadAccounts();
if (accounts.some((a) => a.ownKey)) await lookForKeys();
openDb();
await sweepPrivate();
sweepFences();
beginNotices();
hub.setLimitSink((a, l) => live(a, l));
if (!process.argv.includes("index")) beginQuota();
if (process.argv.includes("index")) {
  await hub.indexOnce();
  process.exit(0);
}
beginDevices();
if (takeUp()) {
  loadPrefs();
  loadAccounts();
}
beginConnections();
Object.assign(rpc, ideaCalls);
beforeEnd(beginIdeas());
const s = serve();
log("core", VERSION, "port", s.port, "pid", process.pid);
console.log(`ready ${s.port}`);
hub.begin().catch((e) => log("start", e));
beginMachines();
beginLocal();
beginPictures();
beginGuard();
beginCard();
beforeEnd(async () => {
  await endCard(); // over the same connections
  await closeAll();
  await sweepPrivate();
});
beginReleases(occupied);
beginRelay();
beginFilm();
keepWhile(settingUp);
beforeEnd(stopSetup);
beginRecap();
beginOverview();
beginNames();
const stopHistory = beginHistory();
beforeEnd(async () => stopHistory());
beginSuggest();
beginDuplicate();
beginRepeat();
beginBackup();
beginBin();
beginTeam();
beginLease();
beginSpare();
beginAnew();
setSleepQuit(stop);
setShellConnected(() => [...clients].some((c) => c.kind === "shell" && !c.remote));
keepWhile(keepCoreAlive);
beginSleep();
beginTodo();
beginGateway();
refreshSystems().catch(() => {});
setInterval(() => refreshSystems(50_000).catch(() => {}), 60_000);
