// Is this Mac paired to another one that holds Baton's sessions, for example a Mac mini? Then the core here only helps out while that one is out
// of reach: the phone's door, the second backup and everything that was planned before the pairing belong to the other Mac and rest here. The
// shell writes client.json when it pairs or forgets. It is looked at each time, so a core that already runs notices it too.
import { statSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import type { Trigger } from "./types.ts";
import { DATA, readJson } from "./util.ts";

const FILE = join(DATA, "client.json");
let seen = "",
  since: number | null = null,
  host = "";
function look() {
  const st = statSync(FILE, { throwIfNoEntry: false }),
    at = st ? `${st.mtimeMs}:${st.size}:${st.ino}` : "";
  if (at === seen) return;
  seen = at;
  const c = st && readJson<{ remote?: { name?: string } | null; since?: number }>(FILE);
  since = c?.remote ? Number(c.since) || st!.mtimeMs : null;
  host = c?.remote ? String(c.remote.name || "the other Mac").slice(0, 60) : "";
}
/** Since when another Mac leads; null when this one does. */
export const standby = (): number | null => {
  look();
  return since;
};
export const leader = (): string => {
  look();
  return host;
};
/** Planned before the pairing, so it went to the other Mac with the backup. Here it would run a second time. */
export const elsewhere = (t: Trigger): boolean => {
  const s = standby();
  return s != null && t.at < s && ["armed", "missed", "paused"].includes(t.state);
};

let named = "";
/** This Mac as its owner calls it, for the windows of other Macs. */
export const macName = (): string =>
  (named ||= (
    process.env.BATON_HOST_NAME ||
    Bun.spawnSync(["/usr/sbin/scutil", "--get", "ComputerName"]).stdout.toString().trim() ||
    hostname().replace(/\.local$/i, "") ||
    "Mac"
  ).slice(0, 60));
