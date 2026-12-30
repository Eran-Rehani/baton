// Read-only view of the automations the owner already runs. Every monitor reads a state file or a status command; none starts, stops or changes anything.
import { isOpen } from "./machines/index.ts";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { deliver } from "./away.ts";
import { account, accounts, quotaBarApp } from "./config.ts";
import { kv } from "./db.ts";
import { free, memory, power, waiting } from "./desktop.ts";
import { devices } from "./devices.ts";
import { emit } from "./hub.ts";
import { away, keep } from "./notices.ts";
import { LINUX } from "./os.ts";
import { quotas } from "./quota.ts";
import { standby } from "./standby.ts";
import type { Monitor } from "./types.ts";
import { HOME, clip, log, now, run, shared } from "./util.ts";

const WB = join(HOME, "workspace"),
  INF = join(WB, "automation");
const text = (p: string, max = 60_000) => {
  try {
    const s = readFileSync(p, "utf8");
    return s.length > max ? s.slice(-max) : s;
  } catch {
    return null;
  }
};
const mt = (p: string) => {
  try {
    return statSync(p).mtimeMs;
  } catch {
    return null;
  }
};
const mins = (t: number | null) => (t ? (now() - t) / 60_000 : Infinity);
type M = () => Promise<Monitor | Monitor[] | null>;

/** The same three things on Linux. The limits are for any computer; on the owner's Mac they are the owner's. */
const linux: M = async () => {
  const m = memory(),
    left = m ? (m.total - m.used) / m.total : 1,
    slow = waiting() ?? 0,
    lv = left < 0.04 || slow > 25 ? 2 : left < 0.1 || slow > 5 ? 1 : 0,
    room = Math.floor(free(HOME) / 1e9),
    { battery, mains } = power();
  return [
    {
      id: "mem",
      group: "This Mac",
      label: "Memory",
      state: (["ok", "warn", "bad"] as const)[lv],
      value: ["Normal", "Little left", "Almost none left"][lv],
      detail: "Hibernated agents use no memory.",
    },
    {
      id: "disk",
      group: "This Mac",
      label: "Free disk",
      state: room < 5 ? "bad" : room < 15 ? "warn" : "ok",
      value: `${room} GB`,
    },
    {
      id: "power",
      group: "This Mac",
      label: "Power",
      state: mains ? "ok" : "info",
      value: mains ? (battery === null ? "Mains power" : "Adapter") : `Battery ${battery ?? "?"}%`,
    },
  ];
};
const mac: M = async () => {
  if (LINUX) return linux();
  const [df, vm, bt] = await Promise.all([
    run(["/bin/df", "-g", "/System/Volumes/Data"]),
    run(["/usr/sbin/sysctl", "-n", "kern.memorystatus_vm_pressure_level"]),
    run(["/usr/bin/pmset", "-g", "batt"]),
  ]);
  const free = +(df.out.split("\n")[1]?.trim().split(/\s+/)[3] || 0),
    lv = vm.out.trim(),
    hasBatt = /InternalBattery/i.test(bt.out),
    ac = !hasBatt || /AC Power/.test(bt.out),
    pct = bt.out.match(/(\d+)%/)?.[1];
  return [
    {
      id: "mem",
      group: "This Mac",
      label: "Memory pressure",
      state: lv === "1" ? "ok" : lv === "2" ? "warn" : "bad",
      value: lv === "1" ? "Normal" : lv === "2" ? "Elevated" : "Critical",
      detail: "Hibernated agents use no memory.",
    },
    {
      id: "disk",
      group: "This Mac",
      label: "Free disk",
      state: free < 30 ? "bad" : free < 50 ? "warn" : "ok",
      value: `${free} GB`,
      detail: "Your floors: 50 GB soft, 30 GB hard.",
    },
    {
      id: "power",
      group: "This Mac",
      label: "Power",
      state: ac ? "ok" : "info",
      value: !hasBatt ? "Mains power" : ac ? "Adapter" : `Battery ${pct ?? "?"}%`,
      detail: ac ? undefined : "The Drive backup queue waits for power.",
    },
  ];
};
const cluster: M = async () => {
  const p = join(INF, "cluster/state/cluster_keepalive.log"),
    s = text(p, 8000);
  if (!s) return null;
  const l = s.trim().split("\n").at(-1)!,
    at = Date.parse(l.split(" ")[0]) || mt(p),
    live = await isOpen("cluster"),
    up = live || /master=up/.test(l),
    jobs = [...(l.match(/jobs=\[(.*)\]/)?.[1] || "").matchAll(/(\S+?):(\S+?):([A-Z_]+):(\S+)/g)].map((m) => ({
      name: m[2],
      state: m[3],
      time: m[4],
    }));
  const r = jobs.filter((j) => j.state === "RUNNING"),
    w = jobs.filter((j) => j.state === "PENDING"),
    old = !live && mins(at) > 50;
  return [
    {
      id: "cluster",
      group: "Compute",
      label: "Cluster connection",
      state: old ? "warn" : up ? "ok" : "warn",
      value: old ? "No recent check" : up ? "Open" : "Closed",
      detail: up ? "Checked every 30 minutes by your keepalive job." : "Only you can open it, with your one-time password.",
      at,
      path: p,
      action: up ? undefined : { id: "login-machine:cluster", label: "Log in" },
    },
    {
      id: "jobs",
      group: "Compute",
      label: "Cluster jobs",
      state: up && !old ? "info" : "off",
      value: up && !old ? `${r.length} running · ${w.length} waiting` : "Unknown",
      detail: [...r, ...w].map((j) => `${j.name}  ${j.state === "RUNNING" ? j.time : "waiting"}`).join("\n") || undefined,
      at,
      path: p,
    },
  ];
};
const runs: M = async () => {
  const d = join(INF, "cluster/state"),
    p = join(d, "run_watch.log"),
    s = text(p, 8000);
  if (!s) return null;
  const l =
    s
      .trim()
      .split("\n")
      .filter((x) => !/ channel /.test(x))
      .at(-1) || "";
  const done = existsSync(join(d, "run_watch.DONE"));
  return {
    id: "runs",
    group: "Compute",
    label: "Run watcher",
    state: done ? "off" : /PROBLEM|FAIL/i.test(l) ? "warn" : "ok",
    value: done ? "Finished" : "Watching",
    detail: clip(l.replace(/^\S+\s+(EVENT )?/, ""), 220),
    at: Date.parse(l.split(" ")[0]) || mt(p),
    path: p,
  };
};
const drive: M = async () => {
  const p = join(INF, "backup/queue/STATUS.md"),
    s = text(p);
  if (!s) return null;
  const runs = /Background process: running/.test(s),
    c = s.match(/\*\*(\d+) of (\d+) archives/),
    st = s.match(/Current state: (.+?)\.?\n/)?.[1];
  const done = c && c[1] === c[2];
  return {
    id: "drive",
    group: "Backups",
    label: "Drive backup queue",
    state: done ? "ok" : runs ? "ok" : "warn",
    value: c ? `${c[1]} of ${c[2]} archives` : "Unknown",
    detail: done ? "All archives verified." : runs ? `Now: ${st}` : "Not running. After a restart it must be started again.",
    at: mt(p),
    path: p,
  };
};
const lease: M = async () => {
  const p = join(WB, "simulations/research/coordination/ACTIVE.md"),
    s = text(p);
  if (!s) return null;
  const g = (k: string) => s.match(new RegExp(`^${k}: *(.+)$`, "m"))?.[1]?.trim();
  const a = accounts.find((x) => x.id === g("account"));
  return {
    id: "lease",
    group: "Coordination",
    label: "Research lease",
    state: g("status") === "active" ? "info" : "warn",
    value: a?.label || g("holder") || "Unknown",
    detail:
      [g("holder"), g("since") && `since ${g("since")}`].filter(Boolean).join(" · ") + "\nOnly the holder changes the shared repository.",
    at: mt(p),
    path: p,
    link: g("session") && a ? `${a.id}:${g("session")}` : undefined,
  };
};
const camp: M = async () => {
  const d = join(WB, "batch/control");
  if (!existsSync(d)) return null;
  const stop = existsSync(join(d, "STOP"));
  return {
    id: "batch",
    group: "Coordination",
    label: "Agent batch",
    state: stop ? "off" : "warn",
    value: stop ? "Closed" : "Not stopped",
    detail: stop ? "The last batch is archived." : undefined,
    path: join(INF, "batch/README.md"),
  };
};
const JOBS: [string, string, string][] = [
  ["io.owner.cluster-keepalive", "Cluster keepalive", "Every 30 min"],
  ["io.owner.keep-awake", "Keep-awake", "Holds the Mac awake for the Cluster connection"],
  ["io.owner.agent-quota", "Antigravity quota poll", "Every 10 min"],
  ["io.github.muzzybear54.aiquotabar", "AI Quota Bar at login", "Menu-bar app"],
];
const jobs: M = async () =>
  (
    await Promise.all(
      JOBS.map(async ([id, label, detail]): Promise<Monitor | null> => {
        const pl = join(HOME, "Library/LaunchAgents", id + ".plist");
        if (!existsSync(pl)) return null;
        const r = await run(["/bin/launchctl", "list", id]),
          pid = r.out.match(/"PID" = (\d+)/)?.[1],
          ex = r.out.match(/"LastExitStatus" = (\d+)/)?.[1];
        return {
          id: "ld:" + id,
          group: "Background jobs",
          label,
          state: r.code ? "off" : ex && ex !== "0" ? "bad" : "ok",
          value: r.code ? "Not loaded" : pid ? "Running" : ex === "0" ? "Scheduled" : `Last run failed (${ex})`,
          detail,
          path: pl,
        };
      }),
    )
  ).filter(Boolean) as Monitor[];
const bar: M = async () => {
  if (!existsSync(quotaBarApp)) return null;
  const r = await run(["/usr/bin/pgrep", "-x", "AIQuotaBar"]);
  return {
    id: "quotabar",
    group: "Agents",
    label: "AI Quota Bar",
    state: r.code ? "warn" : "ok",
    value: r.code ? "Not running" : "Running",
    detail: "Adds to the capacity readings: when a sign-in ends, and the history.",
    action: { id: "quotabar", label: "Open" },
  };
};
const logins: M = async () =>
  quotas()
    .filter((q) => q.loginExpires)
    .map((q) => {
      const d = (q.loginExpires! - now()) / 86400_000,
        a = accounts.find((x) => x.id === q.account)!;
      return {
        id: "login:" + a.id,
        group: "Agents",
        label: `${a.label} sign-in`,
        state: d < 0 ? "bad" : d < 3 ? "warn" : "ok",
        value: d < 0 ? "Expired" : `${Math.floor(d)} days left`,
        detail: d < 3 ? "Open a terminal for this account and run /login." : undefined,
        action: d < 3 ? { id: "login:" + a.id, label: "Sign in" } : undefined,
      } as Monitor;
    });
/** Days before a login ends on which the phone hears of it: in good time, and once more on the last day. */
const AHEAD = [4, 1];
const tried = new Map<string, number>();
/** Says ahead of time that a login ends, by day only: it can end at three in the morning. Baton reads the date from AI Quota Bar. */
async function remind() {
  if (standby() != null) return; // the Mac that leads says it
  const h = new Date().getHours(),
    told = kv.get<Record<string, { ends: number; days: number }>>("loginTold") || {};
  for (const { account: id, loginExpires: ends } of quotas()) {
    if (!ends) continue;
    // Another date: the owner has signed in again, and the old notice is wrong now.
    if (told[id] && told[id].ends !== ends) {
      delete told[id];
      kv.set("loginTold", told);
      tried.delete(id);
      away(`k:login:${id}`);
    }
    const left = ends - now(),
      days = left > 0 ? AHEAD.findLast((d) => left <= d * 86400_000) : undefined,
      a = account(id)!;
    if (!days || h < 9 || h >= 21 || a.signedOut || told[id]?.days === days || now() - (tried.get(id) || 0) < 1800_000) continue;
    tried.set(id, now());
    const at = new Date(ends),
      day = at.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }).replace(",", ""),
      time = at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }),
      // The owner's own names for the three profiles: claude1, claude2, claudework (accounts/README.md).
      command = `${id.replace("-", "")} auth login${a.seat ? " --sso" : ""}`,
      phones = await deliver(
        keep({ title: `${a.label}: sign in before ${day}, ${time}`, body: `In Terminal on the Mac: ${command}`, key: `login:${id}` }),
      );
    // A Mac that has just woken up may have no network yet. Then it is said again in half an hour.
    if (!phones && devices().some((d) => d.push)) continue;
    told[id] = { ends, days };
    kv.set("loginTold", told);
    tried.delete(id);
  }
}
let syncState: Monitor | null = null,
  syncAt = 0;
const sync: M = async () => {
  const p = join(INF, "instructions/sync.sh");
  if (!existsSync(p)) return null;
  if (now() - syncAt > 3600_000) {
    syncAt = now();
    const r = await run(["/bin/bash", p, "--check"], { timeout: 15000 });
    syncState = {
      id: "sync",
      group: "Agents",
      label: "Shared instructions",
      state: r.code ? "warn" : "ok",
      value: r.code ? "Out of date" : "In sync",
      detail: r.code
        ? "Run instructions/sync.sh to update every agent."
        : "The compute block is current in every agent's global instructions.",
      path: join(INF, "instructions/shared.md"),
    };
  }
  return syncState;
};

let last: Monitor[] = [],
  lastAt = 0;
const busy = shared<Monitor[]>();
export const monitors = () => last;
export function refreshSystems(max = 20_000): Promise<Monitor[]> {
  if (now() - lastAt < max && last.length) return Promise.resolve(last);
  return busy(async () => {
    const r = await Promise.all(
      [mac, cluster, runs, lease, camp, drive, jobs, bar, logins, sync].map((f) =>
        f().catch((e) => {
          log("monitor", e);
          return null;
        }),
      ),
    );
    last = r.flat().filter(Boolean) as Monitor[];
    lastAt = now();
    emit({ t: "systems", list: last });
    remind().catch((e) => log("login reminder", e));
    return last;
  });
}
/** Owner scripts that only read. Run on request, output shown as is. */
export async function check(id: string) {
  const c: Record<string, string[]> = {
    compute: [join(INF, "cluster/check.sh")],
    accounts: [join(INF, "accounts/check.sh")],
    capacity: ["/usr/bin/python3", "-I", join(INF, "accounts/capacity.py"), "report"],
  };
  if (!c[id]) throw new Error("Unknown check");
  const r = await run(c[id][0].endsWith(".sh") ? ["/bin/bash", ...c[id]] : c[id], { timeout: 60000 });
  return { code: r.code, out: (r.out + (r.err ? "\n" + r.err : "")).trim() };
}
