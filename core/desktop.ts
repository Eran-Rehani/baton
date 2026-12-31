// What Baton has the system do for the owner: open a file, show it in its folder, say something, stay awake, and tell whether somebody is there.
// On macOS and on Linux, side by side. Paths and habits that need no program are in os.ts.
import { existsSync, readFileSync, readdirSync, statfsSync } from "node:fs";
import { hostname } from "node:os";
import { basename, dirname, isAbsolute, join } from "node:path";
import { pathToFileURL } from "node:url";
import { LINUX, shell } from "./os.ts";
import { HOME, agentEnv, run, sleep, which } from "./util.ts";

const text = (p: string) => {
  try {
    return readFileSync(p, "utf8").trim();
  } catch {
    return "";
  }
};
/**
 * Starts a program with a window. It is not waited for, and it does not end with Baton. The answer is its exit code when it ends within
 * `ms`, and 0 when it still runs then: some of them stay as long as their window is open, others only pass the wish on.
 */
async function launch(cmd: string[], ms = 4000): Promise<number> {
  try {
    const p = Bun.spawn(cmd, { env: agentEnv(), cwd: HOME, stdin: "ignore", stdout: "ignore", stderr: "ignore", detached: true });
    p.unref();
    return await Promise.race([p.exited, sleep(ms).then(() => 0)]);
  } catch {
    return 127;
  }
}

// ---------------------------------------------------------------- files and pages
/** Which program opens this kind of file, as the path of its description. */
async function handler(mime: string): Promise<string | null> {
  const id = (await run(["/usr/bin/xdg-mime", "query", "default", mime], { timeout: 4000 })).out.trim().split(";")[0];
  if (!/^[\w.@+-]+\.desktop$/.test(id)) return null;
  const all = [
    process.env.XDG_DATA_HOME || join(HOME, ".local/share"),
    ...(process.env.XDG_DATA_DIRS || "/usr/local/share:/usr/share").split(":"),
  ];
  return (
    [...all, "/var/lib/snapd/desktop", "/var/lib/flatpak/exports/share"]
      .filter(isAbsolute)
      .map((d) => join(d, "applications", id))
      .find((f) => existsSync(f)) || null
  );
}
/**
 * Opens a file, a folder or an address in the program that the owner uses for it. "reveal" shows a file in its folder. "text" opens it in the
 * text editor whatever it is: an editor runs nothing, while a desktop may start a script that is "opened".
 * Tests name a program of their own. It gets what macOS's `open` gets, on every system.
 */
export async function show(what: string, how: "open" | "reveal" | "text" = "open"): Promise<number> {
  const own = process.env.BATON_OPEN;
  if (own || !LINUX) return (await run([own || "/usr/bin/open", ...(how === "reveal" ? ["-R"] : how === "text" ? ["-t"] : []), what])).code;
  if (how === "reveal") {
    const r = await run(
      [
        ...["/usr/bin/gdbus", "call", "--session", "--timeout", "4", "--dest", "org.freedesktop.FileManager1"],
        ...["--object-path", "/org/freedesktop/FileManager1", "--method", "org.freedesktop.FileManager1.ShowItems"],
        ...[`['${pathToFileURL(what).href.replace(/'/g, "%27")}']`, ""],
      ],
      { timeout: 6000 },
    );
    return r.code ? launch(["/usr/bin/xdg-open", dirname(what)]) : 0;
  }
  if (how === "text") {
    const f = await handler("text/plain");
    if (!f) return show(what, "reveal");
    return launch(["/usr/bin/gio", "launch", f, what]);
  }
  // As an address: a name may hold what looks like one, and then a browser would get it.
  return launch(["/usr/bin/xdg-open", isAbsolute(what) ? pathToFileURL(what).href : what]);
}

/** Terminals, and how each of them is told what to run. The first two know which one the owner has chosen. */
const TERMINALS: Record<string, string[]> = {
  "xdg-terminal-exec": [],
  "x-terminal-emulator": ["-e"],
  "gnome-terminal": ["--"],
  ptyxis: ["--"],
  konsole: ["-e"],
  "xfce4-terminal": ["-x"],
  "mate-terminal": ["-x"],
  tilix: ["-e"],
  kitty: [],
  ghostty: ["-e"],
  alacritty: ["-e"],
  wezterm: ["start", "--"],
  foot: [],
  xterm: ["-e"],
};
/** Runs a script in a window of the owner's terminal. False: there is none, or it did not start. */
export async function inTerminal(script: string): Promise<boolean> {
  if (!LINUX) return !(await run(["/usr/bin/open", "-a", "Terminal", script])).code;
  const own = process.env.TERMINAL || "";
  for (const t of [...(own ? [own] : []), ...Object.keys(TERMINALS)]) {
    const bin = which(t);
    if (bin && !(await launch([bin, ...(TERMINALS[basename(t)] ?? ["-e"]), script], 1500))) return true;
  }
  return false;
}
/** The name that such a script needs, so that the system takes it for something to run in a terminal. */
export const scriptName = (id: string) => `${id}.${LINUX ? "sh" : "command"}`;
const KEYS =
  "ANTHROPIC_* CLAUDE_CODE_* CLAUDECODE OPENAI_* CODEX_* GEMINI_* GOOGLE_API* GOOGLE_GENAI* DEEPSEEK_* OPENROUTER_* MISTRAL_* XAI_* GROQ_* AZURE_OPENAI_* AZURE_API_KEY AI_GATEWAY*".split(
    " ",
  );
/**
 * What stands in it: the owner's shell without any API key, the folder, and the command. `env` and `command` are lines for a shell. A terminal on
 * Linux closes its window with the command, so after a fault it waits until somebody has read what was wrong.
 */
export const script = (cwd: string, env: string, command: string): string =>
  LINUX
    ? `#!/bin/bash\nfor v in $(compgen -e); do case "$v" in ${KEYS.join("|")}) unset "$v" ;; esac; done\nexport PATH=${quoted(agentEnv().PATH)}\n${env}cd ${quoted(cwd)} || exit 1\nclear\n${command}\nc=$?\n[ $c = 0 ] || read -rp "It ended with code $c. Press Enter to close this window. "\n`
    : `#!/bin/zsh -l\nzmodload zsh/parameter\nfor v in \${(k)parameters}; do [[ $v == (${KEYS.join("|")}) ]] && unset $v; done\n${env}cd ${quoted(cwd)} || exit 1\nclear\nexec ${command}\n`;
export const quoted = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** Puts a picture (PNG) on the clipboard. On Linux the window does this itself, and only a browser gets here. */
export async function copyPicture(file: string): Promise<boolean> {
  const own = process.env.BATON_OSA;
  if (own || !LINUX) {
    const l = ["on run a", "set the clipboard to (read (POSIX file (item 1 of a)) as «class PNGf»)", "end run"];
    return !(await run([own || "/usr/bin/osascript", ...l.flatMap((x) => ["-e", x]), file], { timeout: 20_000 })).code;
  }
  const bin = process.env.WAYLAND_DISPLAY && which("wl-copy");
  if (bin) return !(await run(["/bin/sh", "-c", 'exec "$0" --type image/png < "$1"', bin, file], { timeout: 20_000 })).code;
  const x = which("xclip");
  return !!x && !(await run([x, "-selection", "clipboard", "-t", "image/png", "-i", file], { timeout: 20_000 })).code;
}

// ---------------------------------------------------------------- the owner
/** Says something on the screen when Baton's window is not there to do it. False: nobody has seen it. */
export async function say(title: string, line: string, body: string): Promise<boolean> {
  if (LINUX)
    return !(await run(["/usr/bin/notify-send", "--app-name=Baton", "--icon=baton", "--", [title, line].filter(Boolean).join(" · "), body]))
      .code;
  const r = await run([
    "/usr/bin/osascript",
    "-e",
    "on run a",
    "-e",
    "display notification (item 2 of a) with title (item 1 of a) subtitle (item 3 of a)",
    "-e",
    "end run",
    title,
    body,
    line,
  ]);
  return !r.code;
}
/** Does somebody use this computer: is it unlocked, and were mouse or keyboard used within so many seconds? */
export async function inUse(within: number): Promise<boolean> {
  if (!LINUX) {
    const [lock, idle] = await Promise.all([
      run(["/usr/sbin/ioreg", "-n", "Root", "-d1"], { timeout: 3000 }),
      run(["/usr/sbin/ioreg", "-c", "IOHIDSystem", "-r", "-k", "HIDIdleTime", "-d", "1"], { timeout: 3000 }),
    ]);
    const secs = Number(idle.out.match(/"HIDIdleTime" = (\d+)/)?.[1] ?? 0) / 1e9;
    return !/"IOConsoleLocked" = Yes/.test(lock.out) && secs < within;
  }
  // The session on the screen. Who is only signed in over SSH does not see a notice.
  const id = (
    await run(["/usr/bin/loginctl", "show-user", String(process.getuid!()), "-p", "Display", "--value"], { timeout: 3000 })
  ).out.trim();
  if (!id) return false;
  const [s, idle] = await Promise.all([
      run(["/usr/bin/loginctl", "show-session", id, "-p", "Type", "-p", "Active", "-p", "LockedHint", "-p", "IdleHint"], { timeout: 3000 }),
      idleTime(),
    ]),
    is = (k: string) => new RegExp(`^${k}=yes$`, "m").test(s.out);
  if (s.code || !/^Type=(x11|wayland|mir)$/m.test(s.out) || !is("Active") || is("LockedHint")) return false;
  return idle === null ? !is("IdleHint") : idle < within;
}
/** Seconds without mouse or keyboard. Null: this desktop does not say. */
async function idleTime(): Promise<number | null> {
  const r = await run(
      [
        ...["/usr/bin/gdbus", "call", "--session", "--timeout", "3", "--dest", "org.gnome.Mutter.IdleMonitor"],
        ...["--object-path", "/org/gnome/Mutter/IdleMonitor/Core", "--method", "org.gnome.Mutter.IdleMonitor.GetIdletime"],
      ],
      { timeout: 4000 },
    ),
    m = !r.code && r.out.match(/(\d+),?\)/);
  if (m) return +m[1] / 1000;
  const x = process.env.WAYLAND_DISPLAY ? null : which("xprintidle"),
    o = x ? await run([x], { timeout: 3000 }) : null;
  return o && !o.code && /^\d+$/.test(o.out.trim()) ? +o.out / 1000 : null;
}
/** The name that the owner has given this computer. */
export function computerName(): string {
  if (!LINUX) return Bun.spawnSync(["/usr/sbin/scutil", "--get", "ComputerName"]).stdout.toString().trim();
  return text("/etc/machine-info").match(/^PRETTY_HOSTNAME="?(.*?)"?$/m)?.[1] || hostname();
}

// ---------------------------------------------------------------- power and sleep
const SUPPLY = "/sys/class/power_supply";
export interface Power {
  /** Null: this computer has no battery. */ battery: number | null;
  /** It runs from the mains. */ mains: boolean;
}
/** Read from the kernel. A laptop may have two batteries; mice and headphones have some too, and those do not count. */
export function power(dir = SUPPLY): Power {
  let l: string[] = [];
  try {
    l = readdirSync(dir);
  } catch {}
  const of = (n: string, k: string) => text(join(dir, n, k)),
    bats = l.filter((n) => of(n, "type") === "Battery" && of(n, "scope") !== "Device" && of(n, "present") !== "0"),
    lines = l.filter((n) => /^(Mains|USB)/.test(of(n, "type")) && of(n, "online") === "1");
  if (!bats.length) return { battery: null, mains: true };
  const pct = bats
    .map((n) => of(n, "capacity"))
    .filter((x) => /^\d{1,3}$/.test(x))
    .map(Number);
  return {
    battery: pct.length ? Math.round(pct.reduce((a, b) => a + b, 0) / pct.length) : null,
    mains: lines.length > 0 || !bats.some((n) => of(n, "status") === "Discharging"),
  };
}
/** macOS keeps awake only while it is on mains power (`-s`) and looks after that itself. Here Baton does. */
export const mayStayAwake = (): boolean => !LINUX || power().mains;
/** The computer does not go to sleep by itself until the answer is called, or this process ends. The screen may go dark, and whoever closes the
 * lid or chooses "Suspend" is obeyed. */
export function stayAwake(): () => void {
  if (!LINUX) {
    const p = Bun.spawn(["/usr/bin/caffeinate", "-s", "-w", String(process.pid)], { stdout: "ignore", stderr: "ignore" });
    return () => p.kill();
  }
  const until = ["/usr/bin/tail", `--pid=${process.pid}`, "-f", "/dev/null"],
    // GNOME counts by itself how long nobody has done anything, and asks its own list. Others look at that of the system.
    gnome = ["/usr/bin/gnome-session-inhibit", "--app-id", "Baton", "--reason", "Agents are working", "--inhibit", "suspend", ...until],
    system = ["/usr/bin/systemd-inhibit", "--what=idle", "--who=Baton", "--why=Agents are working", "--mode=block", ...until];
  let over = false,
    p: ReturnType<typeof Bun.spawn> | null = null;
  const hold = (cmd: string[], or?: string[]) => {
    try {
      const q = (p = Bun.spawn(cmd, { stdin: "ignore", stdout: "ignore", stderr: "ignore", detached: true }));
      q.unref();
      // It stays as long as it holds. One that ends by itself has found nobody to ask.
      q.exited.then(() => !over && or && hold(or));
    } catch {
      if (or) hold(or);
    }
  };
  if (/gnome|unity/i.test(process.env.XDG_CURRENT_DESKTOP || "") && existsSync(gnome[0])) hold(gnome, system);
  else hold(system);
  return () => {
    over = true;
    // The program that waits is a child of the one that was started.
    if (p && p.exitCode === null)
      try {
        process.kill(-p.pid, "SIGTERM");
      } catch {}
  };
}
/** Is the lid of a laptop closed? */
export async function lidClosed(): Promise<boolean> {
  if (!LINUX) {
    const r = await run(["/usr/sbin/ioreg", "-r", "-k", "AppleClamshellState", "-d", "4"], { timeout: 2000 });
    return /"AppleClamshellState"\s*=\s*Yes\b/.test(r.out);
  }
  const o = "org.freedesktop.login1",
    r = await run(["/usr/bin/busctl", "get-property", o, "/org/freedesktop/login1", `${o}.Manager`, "LidClosed"], { timeout: 2000 });
  return r.out.trim() === "b true";
}

// ---------------------------------------------------------------- memory and disk
/** What programs need, and what there is, in bytes. "Available" counts what the kernel would give back at once. */
export function memory(meminfo = text("/proc/meminfo")): { used: number; total: number } | null {
  const n = (k: string) => +(meminfo.match(new RegExp(`^${k}:\\s+(\\d+) kB`, "m"))?.[1] || 0) * 1024,
    total = n("MemTotal");
  return total && /^MemAvailable:/m.test(meminfo) ? { used: Math.max(0, total - n("MemAvailable")), total } : null;
}
/** How much of the last minute programs had to wait for memory, in percent. Null: this kernel does not measure it. */
export const waiting = (pressure = text("/proc/pressure/memory")): number | null => {
  const m = pressure.match(/^some .*avg60=([\d.]+)/m);
  return m ? +m[1] : null;
};
/** Free room for the owner on the disk that holds a folder, in bytes. */
export const free = (dir: string): number => {
  const s = statfsSync(dir);
  return s.bavail * s.bsize;
};
export { shell };
