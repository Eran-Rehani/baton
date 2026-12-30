// Private sessions: one self-cleaning folder per session, pictures and uploads inside it, and a minimal sweep list so even a crash leaves
// nothing behind. Nothing here holds prompts, titles, or messages: only random ids and the agent's own cleanup target.
import { chmodSync, constants, copyFileSync, existsSync, mkdirSync, readdirSync, realpathSync, rmSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { acpClient } from "./acp.ts";
import { account, accountEnv } from "./config.ts";
import { TMP } from "./os.ts";
import { DATA, HOME, PRIVATE, agentEnv, alive, ensureDir, log, readJson, rid, run, which, within, writeJson } from "./util.ts";

const SWEEP = join(PRIVATE, "sweep.json"),
  STAGE = join(PRIVATE, "_stage");

export interface Track {
  /** Folder name inside PRIVATE. */ id: string;
  account: string;
  cwd: string;
  /** Native session id, for agents whose program stores a copy while open (ACP / Antigravity). */ nativeId?: string;
  pid?: number;
}
type Manifest = Record<string, Track>;

const tracks = new Map<string, Track>(),
  /** Native ids recently wiped, so delayed listings from ACP/Codex never re-index a private session into baton.db. */
  recentNatives = new Map<string, number>(),
  RECENT_MS = 600_000;
const nativeKey = (acc: string, id: string) => `${acc}:${id}`;
export function isTrackedNative(acc: string, nativeId: string): boolean {
  if (!nativeId) return false;
  for (const t of tracks.values()) if (t.account === acc && t.nativeId === nativeId) return true;
  const at = recentNatives.get(nativeKey(acc, nativeId));
  if (at && Date.now() - at < RECENT_MS) return true;
  if (at) recentNatives.delete(nativeKey(acc, nativeId));
  return false;
}
/** Writes only the minimal id map (never titles or prompts), or deletes the file when nothing is open. */
function save() {
  if (!tracks.size) return void rmSync(SWEEP, { force: true });
  writeJson(SWEEP, Object.fromEntries(tracks));
}

export const isPrivatePath = (p: string) => within(p, PRIVATE);
export const stageDir = () => ensureDir(STAGE);
export const rootOf = (uid: string) => {
  const t = tracks.get(uid);
  return t ? join(PRIVATE, t.id) : null;
};
export const workDir = (uid: string) => {
  const r = rootOf(uid);
  return r ? join(r, "work") : null;
};
export const picturesDir = (uid: string) => {
  const r = rootOf(uid);
  return r ? join(r, "pictures") : null;
};
export const uploadsDir = (uid: string) => {
  const r = rootOf(uid);
  return r ? join(r, "uploads") : null;
};

/** Allocates a fresh self-cleaning workspace for one private session. */
export function open(uid: string, acc: string): { id: string; cwd: string } {
  const id = rid(12),
    root = ensureDir(join(PRIVATE, id)),
    cwd = ensureDir(join(root, "work"));
  ensureDir(join(root, "uploads"));
  tracks.set(uid, { id, account: acc, cwd });
  save();
  return { id, cwd };
}
/** Moves a pre-allocated workspace to its final uid (for agents that choose their own session id). */
export function move(fromUid: string, toUid: string) {
  const t = tracks.get(fromUid);
  if (!t) return;
  tracks.delete(fromUid);
  tracks.set(toUid, t);
  save();
}
/** Records native id or process id for crash cleanup only. */
export function track(uid: string, x: Partial<Pick<Track, "nativeId" | "pid">>) {
  const t = tracks.get(uid);
  if (!t) return;
  let changed = false;
  if (x.nativeId && t.nativeId !== x.nativeId) {
    t.nativeId = x.nativeId;
    changed = true;
  }
  if (x.pid && t.pid !== x.pid) {
    t.pid = x.pid;
    changed = true;
  }
  if (changed) save();
}

/** Moves an uploaded staging file into a private session's own uploads folder so ending it wipes the copy. */
export function adoptUpload(uid: string, src: string): string {
  const dir = uploadsDir(uid);
  if (!dir || !existsSync(src) || !within(src, PRIVATE)) return src;
  if (within(src, dir)) return src;
  const to = join(ensureDir(dir), basename(src));
  try {
    copyFileSync(src, to, constants.COPYFILE_FICLONE);
    chmodSync(to, 0o600);
    rmSync(src, { force: true });
    return to;
  } catch {
    return src;
  }
}

/** Removes any on-disk residue an external CLI may have left for one tracked private session. */
async function scrubTrack(t: Track) {
  const a = account(t.account);
  // ACP agents without an ephemeral flag (e.g. Antigravity) keep a local copy while open; ask the agent itself to delete it.
  if (a?.provider === "acp" && t.nativeId && /^\w[\w-]{5,100}$/.test(t.nativeId)) {
    try {
      if (a.clean) {
        const bin = which(a.bin);
        if (bin) await run([bin, ...a.clean, t.nativeId], { env: agentEnv(accountEnv(a)), timeout: 30_000 });
      } else {
        const c = acpClient(a);
        if (await c.deletes().catch(() => false)) await c.remove(t.nativeId).catch(() => {});
      }
    } catch (e) {
      log("private clean", a.id, (e as Error).message);
    }
  }
  // Claude Code creates /private/tmp/claude-<uid>/<cwd-slug>/ (and task output inside it if killed mid-turn) and /tmp/cc-socks/<pid>.sock.
  if (a?.provider === "claude" && within(t.cwd, PRIVATE)) {
    const slug = t.cwd.replace(/[^a-zA-Z0-9]/g, "-");
    if (process.getuid) {
      const tmp = join(`${TMP}/claude-${process.getuid()}`, slug);
      try {
        rmSync(tmp, { recursive: true, force: true });
      } catch {}
    }
    if (t.pid && !alive(t.pid)) {
      try {
        rmSync(`/tmp/cc-socks/${t.pid}.sock`, { force: true });
      } catch {}
    }
  }
}

/** Ends and wipes all files of one private session. */
export async function wipe(uid: string) {
  const t = tracks.get(uid);
  if (!t) return;
  if (t.nativeId) recentNatives.set(nativeKey(t.account, t.nativeId), Date.now());
  tracks.delete(uid);
  save();
  await scrubTrack(t);
  rmSync(join(PRIVATE, t.id), { recursive: true, force: true });
  // When no private sessions remain, clear any unused staged uploads too.
  if (!tracks.size && existsSync(STAGE)) rmSync(STAGE, { recursive: true, force: true });
  if (!tracks.size && existsSync(PRIVATE) && !readdirSync(PRIVATE).length) rmSync(PRIVATE, { recursive: true, force: true });
}

/** Runs on startup (and before clean exit) to wipe any leftover private folders and sweep orphaned ACP sessions after a crash. */
export async function sweep() {
  const old = readJson<Manifest>(SWEEP) || {};
  for (const t of Object.values(old)) if (t?.cwd && t?.account) await scrubTrack(t);
  tracks.clear();
  rmSync(PRIVATE, { recursive: true, force: true });
}

// ---------------------------------------------------------------- files created inside the one allowed folder
export interface PrivFile {
  /** Path relative to the session's temporary folder. */ path: string;
  size: number;
  at: number;
}
/** Lists files created in the private session's temporary workspace so the owner can save what they want before wiping. */
export function listFiles(uid: string, max = 200): PrivFile[] {
  const root = workDir(uid);
  if (!root || !existsSync(root)) return [];
  const realRoot = realpathSync(root),
    out: PrivFile[] = [];
  const walk = (dir: string, depth: number) => {
    if (depth > 8 || out.length >= max) return;
    let ents;
    try {
      ents = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of ents) {
      if (out.length >= max || e.isSymbolicLink() || e.name === ".DS_Store") continue;
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p, depth + 1);
      else if (e.isFile()) {
        try {
          const s = statSync(p);
          out.push({ path: relative(realRoot, p), size: s.size, at: Math.round(s.mtimeMs) });
        } catch {}
      }
    }
  };
  walk(realRoot, 0);
  return out.sort((a, b) => b.at - a.at);
}
/** Resolves a relative file inside the session's temporary folder, refusing links or escapes. */
export function resolveFile(uid: string, rel: string): string | null {
  const root = workDir(uid);
  if (!root || !rel || rel.includes("\0") || !existsSync(root)) return null;
  const realRoot = realpathSync(root),
    p = resolve(realRoot, rel);
  if (!within(p, realRoot) || p === realRoot || !existsSync(p)) return null;
  const real = realpathSync(p);
  return within(real, realRoot) && statSync(real).isFile() ? real : null;
}
/** Copies one chosen file out of the temporary folder into ~/Downloads without overwriting existing files. */
export function saveFile(uid: string, rel: string, destDir = join(HOME, "Downloads")): string {
  const src = resolveFile(uid, rel);
  if (!src) throw Object.assign(new Error("This file is not there any more"), { expected: true });
  const name = basename(src),
    dot = name.lastIndexOf("."),
    stem = dot > 0 ? name.slice(0, dot) : name,
    ext = dot > 0 ? name.slice(dot) : "";
  mkdirSync(destDir, { recursive: true });
  for (let i = 1; ; i++) {
    const to = join(destDir, `${stem}${i > 1 ? ` (${i})` : ""}${ext}`);
    try {
      copyFileSync(src, to, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
      chmodSync(to, 0o644);
      return to;
    } catch (e: any) {
      if (e.code !== "EEXIST" || i > 999) throw e;
    }
  }
}
/** Safety check: never allow a path outside DATA/private here. */
export const ROOT = join(DATA, "private");
