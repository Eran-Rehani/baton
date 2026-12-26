// Everything a client can ask of the core. The Mac window gets all of it; a phone gets the part that remote.ts lets through.
import { existsSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { kv } from "./db.ts";
import { account, accounts, accountEnv, loadAccounts, prefs, quotaBarApp, saveAccounts, setPrefs } from "./config.ts";
import { DOES, PATIENCE } from "./calls.ts";
import GUIDE from "../docs/USER_GUIDE.md" with { type: "text" };
import RIGHTS from "../docs/SECURITY.md" with { type: "text" };
import type { Device } from "./devices.ts";
import * as hub from "./hub.ts";
import * as connect from "./connections/connect.ts";
import { connections } from "./connections/index.ts";
import * as backups from "./backup.ts";
import * as bin from "./bin.ts";
import * as folders from "./folders.ts";
import * as research from "./lease.ts";
import * as merging from "./merge.ts";
import * as card from "./pictures/card.ts";
import * as pictures from "./pictures/index.ts";
import * as priv from "./private.ts";
import * as local from "./local/servers.ts";
import * as machines from "./machines/index.ts";
import { away as putAway, notices } from "./notices.ts";
import * as relay from "./relay.ts";
import * as recap from "./recap.ts";
import * as history from "./history.ts";
import * as suggestMod from "./suggest.ts";
import { checkDuplicates } from "./duplicate.ts";
import { carryOn } from "./anew.ts";
import * as sleep from "./sleep.ts";
import { shrinkNow } from "./spare.ts";
import { pause, runNow, schedule } from "./repeat.ts";
import * as prompts from "./prompts.ts";
import * as quota from "./quota.ts";
import * as copies from "./copies.ts";
import { changes, changesThere, findFiles, findFilesThere } from "./git.ts";
import { recheck } from "./signin.ts";
import { insights, search } from "./insights.ts";
import { check as verdict } from "./policy.ts";
import { closeTerm, openTerm, resizeTerm, termCount, writeTerm } from "./pty.ts";
import { check as sysCheck, monitors, refreshSystems } from "./systems.ts";
import { DATA, HOME, ensureDir, expand, log, now, openMode, readJson, rid, run, tilde, which, within, writeJson } from "./util.ts";
import { VERSION } from "./version.ts";

export { VERSION };
/** One start of the core. A client that finds another one after a reconnect knows that nothing in flight survived. */
export const RUN = rid();
export interface Client {
  id: string;
  kind: "ui" | "shell" | "phone";
  /** Sessions whose items this client follows. */ subs: Set<string>;
  terms: Set<string>;
  /** Set for phones only. */ device?: Device;
  send(m: unknown): void;
}
export const clients = new Set<Client>();

/** The core stays without a window: asked for at quitting, or because phones may connect. */
let staying = false;
export const stay = (v?: boolean) => (v === undefined ? staying : (staying = v));
let gateOn = () => false;
export const setGate = (f: () => boolean) => {
  gateOn = f;
};

const shq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
const noPriv = (uid: unknown) => {
  if (typeof uid === "string" && hub.isPrivate(uid))
    throw Object.assign(new Error("Not available in a private session"), { expected: true });
};
/** Opens Terminal.app with the account's own environment. Nothing is typed or sent for the user. */
async function terminal(p: { uid?: string; account?: string; cwd?: string; login?: boolean }) {
  noPriv(p.uid);
  const s = p.uid ? hub.view(p.uid) : null,
    a = account(s?.account || p.account || "")!;
  if (!a) throw new Error("Unknown account");
  if (!a.terminal) throw new Error(`${a.label} works in Baton only`);
  const cwd = s?.cwd || expand(p.cwd || "~"),
    v = verdict({ account: a.id, cwd });
  if (v.refuse) throw new Error(v.refuse);
  if (s?.place) throw new Error("This session works on another machine. Its own terminal is beside the conversation.");
  if (s && s.owner === "baton") {
    if (s.status !== "idle") throw new Error("Wait for the current turn to finish first.");
    await hub.release(s.uid);
  }
  const bin = which(a.bin) || a.terminal,
    args = !s
      ? ""
      : a.provider === "claude"
        ? ` --resume ${shq(s.id)}`
        : a.provider === "codex"
          ? ` resume ${shq(s.id)}`
          : a.history === "opencode-db"
            ? ` --session ${shq(s.id)}`
            : ` --conversation ${shq(s.id)}`;
  const env =
    a.provider === "claude"
      ? accountEnv(a).CLAUDE_CONFIG_DIR
        ? `export CLAUDE_CONFIG_DIR=${shq(accountEnv(a).CLAUDE_CONFIG_DIR!)}\n`
        : "unset CLAUDE_CONFIG_DIR\n"
      : "";
  const f = join(ensureDir(join(DATA, "run")), `${a.id}.command`);
  writeFileSync(
    f,
    `#!/bin/zsh -l\nzmodload zsh/parameter\nfor v in \${(k)parameters}; do [[ $v == (ANTHROPIC_*|CLAUDE_CODE_*|CLAUDECODE|OPENAI_*|CODEX_*|GEMINI_*|GOOGLE_API*|GOOGLE_GENAI*|DEEPSEEK_*|OPENROUTER_*|MISTRAL_*|XAI_*|AI_GATEWAY*) ]] && unset $v; done\n${env}cd ${shq(cwd)} || exit 1\nclear\nexec ${shq(bin)}${args}\n`,
    { mode: 0o700 },
  );
  const r = await run(["/usr/bin/open", "-a", "Terminal", f]);
  if (r.code) throw new Error("Terminal could not be opened");
  return true;
}
export const boot = () => ({
  version: VERSION,
  home: HOME,
  accounts: accounts.map((a) => ({ ...a, accountFile: undefined })),
  sessions: hub.list(),
  caps: Object.fromEntries(accounts.map((a) => [a.id, hub.capsOf(a.id)])),
  quotas: quota.quotas(),
  prefs,
  links: relay.links(),
  ensembles: relay.ensembles(),
  triggers: relay.triggers(),
  prompts: prompts.prompts(),
  folders: folders.folders(),
  /** There is a PC that can make pictures. */ paints: !!card.pc(),
  systems: monitors(),
  machines: machines.machines(),
  watches: machines.watched(),
  connections: connections(),
  notices: notices(),
  lease: research.lease(),
  sleep: sleep.state(),
  history: history.state(),
  suggest: suggestMod.state(),
  quotaBar: existsSync(quotaBarApp),
  indexing: !hub.indexed,
  pid: process.pid,
});
export const safePath = (p: string) => {
  const r = realpathSync(expand(p));
  if (!within(r, HOME) && !within(r, "/private/tmp") && !within(r, "/Volumes")) throw new Error("Outside your home folder");
  return r;
};

/** One session, or all that the owner has selected. */
const several = (p: any): string[] => (Array.isArray(p.uids) ? p.uids.map(String) : [String(p.uid)]);
/** The folders of the list have changed, and with them perhaps the place of some sessions. */
const toldFolders = () => hub.emit({ t: "folders", list: folders.folders() });

type H = (p: any, c: Client) => any;
export const rpc: Record<string, H> = {
  boot,
  hello: (p, c) => {
    if (c.kind !== "phone") c.kind = p.kind === "shell" ? "shell" : "ui";
    return { version: VERSION, run: RUN };
  },
  open: async (p, c) => {
    if (!c.subs.has(p.uid)) {
      c.subs.add(p.uid);
      hub.watching(p.uid, 1);
    }
    return { ...(await hub.open(p.uid, c.device?.scope === "view")), recap: recap.recapOf(p.uid) };
  },
  recap: (p) => (noPriv(p.uid), recap.summarize(String(p.uid))),
  recapClear: (p) => (noPriv(p.uid), recap.clearRecap(String(p.uid))),
  historyState: () => history.state(),
  historyList: (p) => history.allEntries().slice(0, Math.min(500, Math.max(1, Number(p?.limit) || 250))),
  historyUpdate: () => history.updateHistory({ mode: "manual" }),
  historyStop: () => history.stopUpdate(),
  historyRefreshOne: (p) => (noPriv(p.uid), history.refreshOne(String(p.uid))),
  suggestState: () => suggestMod.state(),
  suggestRun: (p) => suggestMod.suggest(p?.scope === "7d" || p?.scope === "30d" ? p.scope : "all"),
  suggestDismiss: (p) => suggestMod.dismiss(String(p?.id || "")),
  duplicateCheck: (p) =>
    checkDuplicates({
      prompt: String(p?.prompt || ""),
      cwd: String(p?.cwd || ""),
      place: p?.place ? String(p.place) : undefined,
      ideaId: p?.ideaId ? String(p.ideaId) : undefined,
      private: p?.private === true,
      limit: p?.limit != null ? Number(p.limit) : undefined,
    }),
  close: (p, c) => {
    if (c.subs.delete(p.uid)) hub.watching(p.uid, -1);
  },
  earlier: (p) => hub.earlier(p.uid, p.before, p.until),
  jobOutput: (p) => hub.jobOutput(p.uid, String(p.id)),
  jobStop: (p) => hub.stopJob(p.uid, String(p.id)),
  find: (p) => hub.find(p.uid, String(p.q || "")),
  /** The guide, and at its end who may do what, as one more chapter. */
  guide: () => `${GUIDE.trimEnd()}\n\n${RIGHTS.replace(/^#/gm, "##")}`,
  subagent: (p) => hub.subagent(p.uid, p.agent),
  context: (p) => hub.contextDetail(p.uid),
  start: (p) => hub.start({ ...p, images: hub.uploads(p.images, p.private === true) }),
  send: (p) => hub.send(p.uid, p.text, hub.uploads(p.images, hub.isPrivate(p.uid)), p.mode, p.confirm),
  privateEnd: (p) => hub.endPrivate(String(p.uid || "")),
  privateFiles: (p) => (hub.isPrivate(String(p.uid || "")) ? priv.listFiles(String(p.uid)) : []),
  privateSaveFile: (p) => {
    const uid = String(p.uid || "");
    if (!hub.isPrivate(uid)) throw Object.assign(new Error("Not a private session"), { expected: true });
    return priv.saveFile(uid, String(p.path || ""));
  },
  unqueue: (p) => hub.unqueue(p.uid, p.id),
  interrupt: (p) => hub.interrupt(p.uid),
  answer: (p) => hub.answer(p.uid, p.id, p.answer, p.confirm),
  configure: (p) => hub.configure(p.uid, p.set),
  release: (p) => hub.release(p.uid),
  branch: (p) =>
    hub.branch(p.uid, p.prompt, p.over, p.confirm).then((n) => {
      relay.link("branch", p.uid, n);
      return n;
    }),
  /** A copy that ends before one of the owner's messages; gives back that message, to be written anew. */
  backTo: (p) =>
    hub.backTo(p.uid, String(p.item), p.confirm).then((r) => {
      relay.link("branch", p.uid, r.uid);
      return r;
    }),
  rewindFiles: (p) => hub.rewindFiles(p.uid, String(p.item), p.dry !== false),
  takeover: (p) => hub.takeover(p.uid),
  tty: (p) => hub.ttyOf(p.uid),
  terminal,
  /** Opens the agent's own sign-in in Terminal, and notices when it is done. */
  signIn: async (p) => {
    const id = String(p.id);
    await terminal({ account: id, cwd: p.cwd || "~" });
    recheck(id, () => hub.refreshCaps(id, 0)).catch((e) => log("sign in", e));
    return true;
  },
  pin: (p) => hub.pin(p.uid, p.v),
  archive: (p) => several(p).forEach((u) => hub.archive(u, p.v)),
  /** Puts sessions into a folder of the list: one that is there, a new one by its name, or none. */
  folderPut: (p) => {
    const id = p.name != null ? folders.make(p.name) : p.folder ? String(p.folder) : undefined;
    if (id && !folders.isFolder(id)) throw Object.assign(new Error("This folder no longer exists"), { expected: true });
    toldFolders();
    if (p.uid || p.uids) several(p).forEach((u) => hub.lay(u, id));
    return id ?? null;
  },
  folderRename: (p) => {
    folders.rename(p.id, p.name);
    toldFolders();
  },
  /** The sessions in it stay. */
  folderRemove: (p) => {
    folders.remove(p.id);
    toldFolders();
  },
  deleteLook: (p) => bin.look(several(p)),
  delete: (p) => bin.remove(several(p)),
  bin: () => bin.list(),
  binBack: (p) => bin.back(p.id),
  binEmpty: (p) => bin.empty(p.id),
  // Pictures have a store of their own. They never stand in the conversation (pictures/index.ts).
  pictures: (p, c) => {
    if (c.device?.scope !== "view") pictures.resume(String(p.uid));
    return pictures.list(String(p.uid));
  },
  pictureMake: (p) => pictures.make(String(p.uid), { ...p, by: undefined }).n,
  pictureStart: (p) => pictures.begun({ ...p, by: undefined, private: p.private === true }),
  pictureStop: (p) => pictures.halt(String(p.uid), p.n),
  pictureRetry: (p) => pictures.retry(String(p.uid), p.n, p.anyway === true),
  pictureDrop: (p) => pictures.drop(String(p.uid), p.n),
  /** One of the owner's, that the window has laid into the attachments, upright and without what a camera writes into it. */
  pictureOwn: async (p) => {
    const uid = String(p.uid || ""),
      f = safePath(String(p.image?.path || "")),
      root = realpathSync(join(DATA, hub.isPrivate(uid) ? "private" : "attachments"));
    if (!within(f, root)) throw new Error("This picture was not attached here");
    const x = await pictures.own(uid, new Uint8Array(await Bun.file(f).arrayBuffer()), String(p.image?.name || "Picture"));
    rmSync(f, { force: true });
    return x.n;
  },
  /** For the agent of the session, by the owner's hand: it goes into the message field like any attached file. */
  pictureGive: (p) => {
    const uid = String(p.uid || ""),
      dir = (hub.isPrivate(uid) && priv.uploadsDir(uid)) || join(DATA, "attachments");
    return {
      ...{ mime: "image/png", name: `Picture ${Number(p.n)}` },
      path: pictures.copyTo(uid, p.n, dir, `${Date.now().toString(36)}-${rid(8)}.png`),
    };
  },
  pictureSave: (p) => pictures.copyTo(String(p.uid), p.n, prefs.pictures.folder || join(HOME, "Downloads")),
  /** Into the folder of the project. There its agent can look at it, as at every file. */
  pictureInto: (p) => {
    const s = hub.view(String(p.uid));
    if (!s || s.place || !existsSync(s.cwd)) throw new Error("This session has no folder on this Mac");
    return pictures.copyTo(s.uid, p.n, s.cwd);
  },
  pictureCopy: async (p) => {
    const f = pictures.fileOf(String(p.uid), Number(p.n));
    if (!f) throw new Error("The file of this picture is gone");
    const l = ["on run a", "set the clipboard to (read (POSIX file (item 1 of a)) as «class PNGf»)", "end run"],
      r = await run([process.env.BATON_OSA || "/usr/bin/osascript", ...l.flatMap((x) => ["-e", x]), f], { timeout: 20_000 });
    if (r.code) throw new Error("The picture could not be copied");
  },
  pictureServer: async (p) => {
    if (p.do === "start") await card.startNow(p.anyway === true);
    if (p.do === "stop") await card.stopAll("pictures");
    return { ...(await card.view()), ...pictures.size() };
  },
  rename: (p) => hub.rename(p.uid, p.title),
  annotate: (p) => hub.annotate(p.uid, p.note),
  read: (p) => hub.markRead(p.uid),
  unread: (p) => hub.markUnread(p.uid),
  presence: (p, c) => hub.setPresence(c.id, p, c.kind === "phone" ? 40_000 : undefined),
  result: (p) => relay.resultOf(p.uid),
  brief: (p) => (noPriv(p.uid), relay.brief(p.uid, p.account)),
  handoff: (p) => (noPriv(p.uid), relay.handoff(p.uid, p)),
  crosscheck: (p) => (noPriv(p.uid), relay.crosscheck(p.uid, p)),
  sendBack: (p) => (noPriv(p.uid), relay.sendBack(p.uid, p.confirm)),
  /** Several sessions become one: what the new one would get to read, and then that it begins. */
  mergeLook: (p) => {
    for (const u of several(p)) noPriv(u);
    return merging.look(p);
  },
  merge: (p) => merging.merge(p),
  /** Goes on in a new session, from a hand-over that costs nothing. */
  carryOn: (p) => (noPriv(p.uid), carryOn(p.uid, String(p.text || ""), { images: hub.uploads(p.images), confirm: p.confirm })),
  shrink: (p) => (noPriv(p.uid), shrinkNow(p.uid)),
  setWay: (p) => relay.setWay(p.id, p.way),
  ensemble: (p) => relay.ensemble({ ...p, images: hub.uploads(p.images) }),
  synthesize: (p) => relay.synthesize(p.id, p),
  winner: (p) => relay.pickWinner(p.id, p.uid),
  dropEnsemble: (p) => relay.deleteEnsemble(p.id),
  exportMd: async (p) => {
    noPriv(p.uid);
    const s = hub.view(p.uid)!,
      f = join(
        ensureDir(join(HOME, "Downloads")),
        `${
          s.title
            .replace(/[^\p{L}\p{N} _-]+/gu, "")
            .slice(0, 60)
            .trim() || "session"
        }.md`,
      );
    writeFileSync(f, await relay.exportMarkdown(p.uid), { mode: 0o600 });
    await run(["/usr/bin/open", "-R", f]);
    return tilde(f);
  },
  trigger: (p, c) => {
    if (p?.do?.type !== "start") noPriv(p?.do?.uid);
    if (p?.when?.type === "session") noPriv(p?.when?.uid);
    return schedule(p, c.device?.id);
  },
  cancelTrigger: (p) => relay.cancelTrigger(p.id),
  fireTrigger: (p) => runNow(p.id, p.confirm),
  pauseTrigger: (p) => pause(p.id, p.on === true, p.confirm),
  promptSave: (p) => prompts.save(p),
  promptMove: (p) => prompts.move(p.id, p.by),
  promptRemove: (p) => prompts.remove(p.id),
  rank: (p) => quota.rank(expand(p.cwd)),
  verdict: (p) => verdict({ ...p, cwd: expand(p.cwd) }),
  refreshQuota: () => quota.probe(),
  quotaHistory: (p) => quota.history(p.account, p.hours),
  caps: (p) => hub.refreshCaps(p.account, p.force ? 0 : undefined),
  search: (p) => search(p.q),
  insights: async (p) => {
    if (hub.indexed) await hub.scanUsage();
    return insights(p.days);
  },
  changes: async (p) => {
    const s = p.uid ? hub.view(p.uid)! : undefined;
    if (s?.place) return changesThere(s.place, s.cwd);
    return (await copies.copyChanges(s ? s.copy?.name : p.copy)) || changes(s ? s.cwd : expand(p.cwd || ""));
  },
  copies: () => copies.list(),
  copyLook: (p) => copies.look(p.name, p.uid),
  copyIn: (p) => copies.bringIn(p.name, p.state, p.uid),
  copyAway: (p) => copies.throwAway(p.name, p.state),
  copyAsk: (p) => copies.settle(p.name, p.uid, p.confirm),
  agentsThere: (p) => machines.agentsThere(p.id),
  files: (p) => (p.place ? findFilesThere(String(p.place), String(p.cwd), String(p.q || "")) : findFiles(expand(p.cwd), p.q)),
  systems: (p) => refreshSystems(p?.force ? 0 : undefined),
  machines: (p) => machines.refresh(p.force === true, p.id),
  machineJob: (p) => machines.jobDetail(p.id, p.job),
  machineLog: (p) => machines.jobLog(p.id, p.job),
  machineWatch: (p) => machines.watch(p),
  machineCancel: (p) => machines.jobCancel(p.id, p.job),
  machineFiles: (p) => machines.files(p.id, p.path),
  machinePreview: (p) => machines.preview(p.id, p.path),
  machineFetch: (p) => machines.fetchFile(p.id, p.path).then(tilde),
  machineScreen: (p) => machines.screen(p.id),
  machineConnected: async (p) => {
    const ok = await machines.connected(p.id);
    if (ok) {
      refreshSystems(0).catch(() => {});
      sleep.onMachineConnected(String(p.id));
    }
    return ok;
  },
  machineLoginStart: (p, c) => startLoginTerm(String(p.id || ""), c),
  machineLoginSend: (p, c) => sendLoginTerm(String(p.id || ""), String(p.text ?? ""), c),
  machineLoginCancel: (p, c) => cancelLoginTerm(String(p.id || ""), c),
  machineAdd: (p) => machines.add(p),
  machineRemove: (p) => machines.remove(p.id),
  modelServers: () => local.refresh(),
  modelServerFind: () => local.find(),
  modelServerAdd: (p) => local.add(p),
  modelServerSet: (p) => local.set(p),
  modelServerRemove: (p) => local.remove(p.id),
  modelServerStart: (p) => local.start(p.id),
  connectionAdd: (p) => connect.add(p),
  connectionLogin: (p) => connect.login(p.id, p),
  connectionCancel: (p) => connect.cancel(p.id),
  connectionSet: (p) => connect.set(p.id, p.set || {}),
  connectionRemove: (p) => connect.remove(p.id),
  connectionInfo: (p) => connect.details(p.id),
  backup: () => backups.state(),
  backupNow: () => backups.backup(),
  backupTo: (p) => {
    const r = backups.backupTo(p.path ? String(p.path) : null);
    hub.emit({ t: "prefs", prefs });
    return r;
  },
  backupRestore: (p) => {
    const r = backups.restore(String(p.name));
    folders.reread();
    toldFolders();
    return r;
  },
  leasePass: (p) => research.pass(p),
  leaseFree: (p) => research.release(p),
  leaseStop: () => research.endPassing(),
  sleepLook: () => sleep.look(),
  sleepStart: (p) => sleep.startPrepare({ quitAfter: p?.quitAfter }),
  sleepCountdown: (p) => sleep.startCountdown({ minutes: p?.minutes, leaveAt: p?.leaveAt, quitAfter: p?.quitAfter }),
  sleepCancel: () => sleep.cancel(),
  sleepStopOne: (p) => sleep.stopOne(String(p?.uid || "")),
  sleepSkipWrap: () => sleep.skipWrap(),
  sleepResumeNow: () => sleep.resumeNow(),
  sleepDismiss: () => sleep.dismiss(),
  systemEvent: (p) => (sleep.onSystemEvent(p || {}), true),
  /** Puts a message away, or all of them. */ noticeAway: (p) => putAway(p.id),
  ungrant: (p) => hub.ungrant(p.uid),
  projectAdd: (p) => connect.projectAdd(p.id, p.link, p.name),
  projectRemove: (p) => connect.projectRemove(p.id, p.project),
  check: (p) => sysCheck(p.id),
  prefs: (p) => {
    const r = setPrefs(p);
    if (p.reserve) quota.publish();
    hub.emit({ t: "prefs", prefs: r });
    return r;
  },
  account: (p) => {
    const a = account(p.id)!;
    for (const k of ["label", "badge", "color", "enabled"] as const) if (p.set[k] !== undefined) (a as any)[k] = p.set[k];
    if (p.order) accounts.sort((x, y) => p.order.indexOf(x.id) - p.order.indexOf(y.id));
    saveAccounts();
    loadAccounts();
    hub.emit({ t: "accounts", list: boot().accounts });
  },
  reveal: async (p) => {
    await run(["/usr/bin/open", "-R", safePath(p.path)]);
  },
  openPath: async (p) => {
    const f = safePath(p.path);
    await run(["/usr/bin/open", ...(openMode(f, statSync(f)) === "reveal" ? ["-R"] : []), f]);
  },
  quotabar: async () => {
    await run(["/usr/bin/open", quotaBarApp]);
  },
  folder: (p) => {
    const d = expand(p.path);
    return { ok: existsSync(d) && statSync(d).isDirectory(), git: existsSync(join(d, ".git")), path: d };
  },
  term: (p, c) => {
    const on = (i: string, d: string | null, code?: number) => c.send({ t: "term", id: i, d, code }),
      id = p.setup
        ? openTerm(HOME, undefined, p.cols, p.rows, on, machines.setupThere(p.machine, p.setup))
        : p.place
          ? openTerm(HOME, undefined, p.cols, p.rows, on, machines.shellAt(p.place, String(p.cwd)))
          : p.login
            ? openTerm(HOME, undefined, p.cols, p.rows, on, machines.loginCommand(p.login), true)
            : p.machine
              ? openTerm(HOME, undefined, p.cols, p.rows, on, machines.shell(p.machine, p.shell))
              : openTerm(expand(p.cwd), p.account, p.cols, p.rows, on);
    c.terms.add(id);
    return id;
  },
  termIn: (p, c) => c.terms.has(p.id) && writeTerm(p.id, p.d),
  termSize: (p, c) => c.terms.has(p.id) && resizeTerm(p.id, p.c, p.r),
  termEnd: (p, c) => {
    if (c.terms.delete(p.id)) closeTerm(p.id);
  },
  ui: (p) => {
    const u = { ...(kv.get("ui") || {}), ...p };
    if (Object.keys(p).length) kv.set("ui", u);
    return u;
  },
  status: () => ({
    working: hub.working().map((l) => ({ uid: l.uid, title: hub.view(l.uid)?.title })),
    armed: relay.armed().length,
    /** Agents that wait for a timer of their own, and jobs whose end is to be reported. */
    timers: hub.timed().length,
    /** Pictures that are being made on the PC. */ paints: pictures.open(),
    watches: machines.watched().length,
    live: hub.liveInfo(),
    terms: termCount(),
    phones: gateOn(),
  }),
  quit: async (p) => {
    if (p.mode === "background") {
      stay(true);
      return true;
    }
    setTimeout(async () => {
      await stop();
    }, 50);
    return true;
  },
};
const last: (() => Promise<unknown>)[] = [];
/** Something that has to be done before the core ends. */
export const beforeEnd = (f: () => Promise<unknown>) => void last.push(f);
let stopping = false;
export async function stop() {
  if (stopping) return;
  stopping = true;
  await Promise.race([Promise.allSettled([hub.shutdown(), ...last.map((f) => f())]), Bun.sleep(9000)]);
  try {
    const c = readJson(join(DATA, "core.json"));
    if (c?.pid === process.pid) writeJson(join(DATA, "core.json"), {});
  } catch {}
  process.exit(0);
}

const LOGIN_TIMEOUT = 180_000;
/** Scoped PTYs that run only a machine's preconfigured login command (never an interactive shell). */
const loginTerms = new Map<string, { client: string; timer: Timer }>();
function dropLoginTerm(id: string, c?: Client) {
  const t = loginTerms.get(id);
  if (t) {
    clearTimeout(t.timer);
    loginTerms.delete(id);
  }
  c?.terms.delete(id);
}
function startLoginTerm(machineId: string, c: Client): { id: string } {
  const cmd = machines.loginCommand(machineId);
  // At most one active login prompt per client.
  for (const [oldId, info] of [...loginTerms])
    if (info.client === c.id) {
      dropLoginTerm(oldId, c);
      closeTerm(oldId);
    }
  const id = openTerm(
    HOME,
    undefined,
    80,
    24,
    (i, d, code) => {
      if (d === null) dropLoginTerm(i, c);
      c.send({ t: "loginTerm", id: i, d, code });
    },
    cmd,
    true,
  );
  const timer = setTimeout(() => {
    if (!loginTerms.has(id)) return;
    dropLoginTerm(id, c);
    closeTerm(id);
  }, LOGIN_TIMEOUT);
  loginTerms.set(id, { client: c.id, timer });
  c.terms.add(id);
  return { id };
}
function sendLoginTerm(id: string, text: string, c: Client): boolean {
  const info = loginTerms.get(id);
  if (!info || info.client !== c.id) throw Object.assign(new Error("This login prompt has ended"), { expected: true });
  writeTerm(id, `${text.replace(/[\r\n\0]/g, "")}\r`);
  return true;
}
function cancelLoginTerm(id: string, c: Client): boolean {
  const info = loginTerms.get(id);
  if (!info || info.client !== c.id) return false;
  dropLoginTerm(id, c);
  closeTerm(id);
  return true;
}

// ---------------------------------------------------------------- clients
export function join_(c: Client) {
  clients.add(c);
}
export function leave(c: Client) {
  clients.delete(c);
  for (const u of c.subs) hub.watching(u, -1);
  for (const [id, info] of [...loginTerms]) if (info.client === c.id) dropLoginTerm(id);
  for (const t of c.terms) closeTerm(t);
  hub.setPresence(c.id, null);
}
interface Done {
  at: number;
  r: Promise<unknown>;
}
const once = new Map<string, Map<string, Done>>();
const REMEMBER = 24 * 3600_000,
  KEYS = 300;
/** Runs f at most once per key and client. The answer is kept for the case that the client never got it. */
export function onlyOnce(who: string, key: string, f: () => Promise<unknown>): Promise<unknown> {
  let m = once.get(who);
  if (!m) once.set(who, (m = new Map()));
  const had = m.get(key);
  if (had) return had.r;
  const r = f();
  m.set(key, { at: now(), r });
  // The oldest come first in a Map.
  for (const [k, v] of m)
    if (m.size > KEYS || now() - v.at > REMEMBER) m.delete(k);
    else break;
  return r;
}
/** Runs one request and answers it. */
export async function serveRequest(c: Client, raw: string, go: (m: string, p: any, key: string | null) => Promise<unknown>) {
  let m: any;
  try {
    m = JSON.parse(raw);
  } catch {
    return;
  }
  if (!m || typeof m.m !== "string") return;
  try {
    // "age": how long ago the person asked for it, by the client's own clock.
    if (DOES.has(m.m) && +m.age > PATIENCE * 2) throw Object.assign(new Error("Too old. Check whether this arrived."), { expected: true });
    const key = DOES.has(m.m) && typeof m.key === "string" && m.key.length <= 64 ? m.key : null,
      v = await go(m.m, m.p && typeof m.p === "object" ? m.p : {}, key);
    if (m.id) c.send({ id: m.id, r: v ?? null });
  } catch (e: any) {
    if (e instanceof hub.Refused) return c.send({ id: m.id, e: e.message, v: e.verdict });
    if (!e?.expected) log("rpc", m.m, e as Error);
    if (m.id) c.send({ id: m.id, e: String(e?.message || e) });
  }
}
