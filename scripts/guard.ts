// What install.sh, uninstall.sh and build.sh ask about builds and about other installers. The rules are in core/updates.ts.
//   stamp                                  what is built from here: commit, whether something is not committed, and the time
//   built <app>                            build.sh has finished this one
//   claim <pid> <app> [--older]            this installer reports; prints its name
//   take | again | release <id>            it installs now | it waits on after all | it has ended
//   approve <id> <copy>                    may this copy be put in place?
//   apart <arguments of install.sh …>      starts install.sh again on its own, outside of Baton
//   cancel | status
import { spawn, spawnSync } from "node:child_process";
import { closeSync, openSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { approve, cancel, claim, describe, installer, noteBuild, release, turn, updates } from "../core/updates.ts";
import { DATA, clock, ensureDir, sleep, tilde } from "../core/util.ts";

/** What goes into the app. */
const PARTS =
  "core ui shell skills docs/USER_GUIDE.md docs/SECURITY.md package.json bun.lock scripts/build.sh scripts/build-ui.sh scripts/sign.sh scripts/swap.sh";
const [what, a = "", b = "", ...rest] = process.argv.slice(2);
const git = (...x: string[]) => {
  const r = spawnSync("/usr/bin/git", x, { encoding: "utf8" });
  return r.status ? null : r.stdout.trim();
};
function stamp() {
  const top = git("rev-parse", "--show-toplevel"),
    // A copy without Git that lies in somebody else's repository is not a commit of that one.
    commit = top && realpathSync(top) === realpathSync(".") ? git("rev-parse", "HEAD") : null;
  return JSON.stringify({
    built: Date.now(),
    ...(commit ? { commit, dirty: git("status", "--porcelain", "--", ...PARTS.split(" ")) !== "" } : {}),
    // Only the workflow that makes the releases says so. The owner's build must never be replaced by the public one.
    ...(process.env.BATON_RELEASE === "1" ? { release: true } : {}),
  });
}
/** The end of the session in which it was started, or of Baton itself, must not end it. */
async function apart(args: string[]): Promise<number> {
  const log = join(ensureDir(join(DATA, "logs")), "install.log"),
    fd = openSync(log, "a", 0o600),
    from = statSync(log).size,
    p = spawn("/bin/bash", ["scripts/install.sh", ...args], {
      detached: true,
      stdio: ["ignore", fd, fd],
      env: { ...process.env, BATON_APART: "1" },
    });
  closeSync(fd);
  let code: number | null = null;
  p.on("exit", (c) => (code = c ?? 1));
  p.unref();
  let waits = false;
  for (const t = Date.now(); code === null && !waits && Date.now() - t < 30_000; await sleep(100))
    waits = (await installer())?.pid === p.pid;
  if (waits) await sleep(300); // what it says first
  process.stdout.write(readFileSync(log).subarray(from).toString());
  if (code !== null) return code;
  console.log(
    `It goes on by itself (process ${p.pid}), because Baton has to end for it, and with Baton this session. It installs when no agent works, this one included. Baton › Settings shows it. To give it up: scripts/install.sh --cancel. What it says: ${tilde(log)}`,
  );
  return 0;
}
async function status() {
  const u = await updates(),
    w = u.installer;
  console.log(`Installed: ${u.installed ? describe(u.installed) : "none"}`);
  console.log(`Ready:     ${u.ready ? `${describe(u.ready.build)}, ${tilde(u.ready.app)}` : "nothing newer"}`);
  console.log(
    `Installer: ${w ? `${w.state === "waiting" ? "waits" : "installs"} with ${describe(w.build)}, ${tilde(w.app)}, since ${clock(w.since).replace(/^at /, "")}, process ${w.pid}` : "none waits"}`,
  );
  for (const x of u.strangers) console.log(`Also waits, from before the guard: process ${x.pid}, ${tilde(x.folder)}`);
}

try {
  if (what === "stamp") console.log(stamp());
  else if (what === "built") await noteBuild(realpathSync(a));
  else if (what === "claim") {
    const r = await claim(+a, resolve(b), rest.includes("--older"));
    if (r.said) console.error(r.said);
    console.log(r.id);
  } else if (what === "take") await turn(a, "installing");
  else if (what === "again") await turn(a, "waiting");
  else if (what === "approve") await approve(a, b);
  else if (what === "release") await release(a);
  else if (what === "apart") process.exit(await apart(process.argv.slice(3)));
  else if (what === "cancel") {
    const w = await cancel();
    console.log(w ? `Cancelled: ${describe(w.build)}, process ${w.pid}` : "No installer waits.");
  } else if (what === "status") await status();
  else throw new Error("Unknown command");
} catch (e: any) {
  console.error(e?.message || String(e));
  process.exit(1);
}
process.exit(0);
