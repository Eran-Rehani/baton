import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { isSmall, limits, nextReset, strongOf, telling, type Ranked } from "../core/advice.ts";
import type { Access, DuplicateMatch, Img, Trigger } from "../core/types.ts";
import { Badge, Btn, Menu, Seg, Toggle, tip, useOnce } from "./bits.tsx";
import { Attach, Editor, ModelPick, modelIn } from "./Composer.tsx";
import { ago, pctLeft, project, span, tilde, when } from "./format.ts";
import { Help } from "./Help.tsx";
import { MergeIdea } from "./Ideas.tsx";
import { TakesHint, wanted } from "./Takes.tsx";
import { Icon } from "./icons.tsx";
import { Choices, Large, Plain, paint, type PicDraft } from "./Pictures.tsx";
import { Connect } from "./Connections.tsx";
import { LeaseSheet } from "./Lease.tsx";
import { SleepSheet } from "./Sleep.tsx";
import { SuggestSheet } from "./History.tsx";
import { First, Report } from "./First.tsx";
import { CliTermSheet, RemoteFileBrowser, RemoteFolderPicker } from "./RemoteFiles.tsx";
import { BackTo } from "./Back.tsx";
import { Login } from "./Login.tsx";
import { CopySheet } from "./Copies.tsx";
import { AddMachine } from "./Machines.tsx";
import { FilmSheet, Watch } from "./Film.tsx";
import { MergeSheet } from "./Merge.tsx";
import { DeleteSheet } from "./Bin.tsx";
import { FolderSheet } from "./Select.tsx";
import { wayOf, whole } from "./Cost.tsx";
import { PromptSheet } from "./Prompts.tsx";
import { AgentsSheet, FolderThere, Missing, Where } from "./Remote.tsx";
import { WhenPick, asked, complete, dueOf, moment, planned, type Moment } from "./Schedules.tsx";
import { Inspector } from "./Session.tsx";
import { useLeaving } from "./look.ts";
import { useSheetDrag } from "./touch.ts";
import { Keys, Welcome } from "./Welcome.tsx";
import { AgentTranscript } from "./Transcript.tsx";
import { cmd } from "./keys.ts";
import {
  acc,
  accounts,
  act,
  asks,
  caps,
  dismissSuggestion,
  drafts,
  go,
  ideas,
  guarded,
  home,
  isNative,
  isPhone,
  isRemote,
  list,
  modal,
  commands,
  pickFolderOnMac,
  paints,
  prefs,
  quota,
  quotas,
  rpc,
  sessions,
  slow,
  toast,
  root,
} from "./store.ts";

/** Open sheets, the top one last. Only that one reacts to keys. */
const stack: object[] = [];
export function Sheet({
  title,
  sub,
  children,
  foot,
  wide,
  close,
}: {
  title: string;
  sub?: ComponentChildren;
  children: ComponentChildren;
  foot?: ComponentChildren;
  wide?: boolean;
  close?: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null),
    veil = useRef<HTMLDivElement>(null),
    off = close || (() => (modal.value = null)),
    drag = useSheetDrag(ref, veil, off);
  useLeaving(veil);
  useLayoutEffect(() => {
    const me = {};
    stack.push(me);
    const before = document.activeElement as HTMLElement;
    if (!ref.current?.contains(document.activeElement)) ref.current?.focus({ preventScroll: true });
    const k = (e: KeyboardEvent) => {
      if (stack.at(-1) !== me) return;
      if (e.key === "Escape" && !e.defaultPrevented) {
        e.preventDefault();
        off();
      }
      if (e.key === "Tab") {
        const f = [...ref.current!.querySelectorAll<HTMLElement>("button:not(:disabled),input,textarea,select,[tabindex='0']")].filter(
          (x) => x.offsetParent,
        );
        if (!f.length) return;
        const i = f.indexOf(document.activeElement as any);
        if (e.shiftKey && i <= 0) {
          e.preventDefault();
          f.at(-1)!.focus();
        } else if (!e.shiftKey && i === f.length - 1) {
          e.preventDefault();
          f[0].focus();
        }
      }
    };
    document.addEventListener("keydown", k);
    return () => {
      document.removeEventListener("keydown", k);
      stack.splice(stack.indexOf(me), 1);
      before?.focus?.();
    };
  }, []);
  return (
    <div class="veil" ref={veil} onMouseDown={(e) => e.target === e.currentTarget && off()}>
      <div class={`sheet ${wide ? "wide" : ""}`} ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title}>
        <header {...drag}>
          <div>
            <h2>{title}</h2>
            {sub && <p>{sub}</p>}
          </div>
          <Btn kind="quiet" sm icon="x" title="Close" onClick={off} />
        </header>
        <div class="sheet-b">{children}</div>
        {foot && <footer>{foot}</footer>}
      </div>
    </div>
  );
}
const useRank = (cwd: string) => {
  const [r, set] = useState<Ranked[]>([]);
  useEffect(() => {
    let on = true;
    rpc("rank", { cwd: cwd || "~" }).then((x) => on && set(x));
    return () => {
      on = false;
    };
  }, [cwd, quotas.value]);
  return r;
};
export const defs = (id: string) => prefs.value?.defaults[id] || {};
export const defModel = (id: string) => defs(id).model || caps.value[id]?.defaultModel || "";
/** For a project: the model that this account starts with, unless that is a small one. */
const strong = (id: string) => {
  const l = caps.value[id]?.models || [],
    own = l.find((m) => m.id === defs(id).model);
  return own && !isSmall(own) ? own.id : strongOf(l)?.id || defModel(id);
};
/** Agent choice with what matters for it: capacity left and whether the folder is allowed. */
export function Agents({
  rank,
  value,
  on,
  multi,
  filter,
  model = defModel,
}: {
  rank: Ranked[];
  value: string[];
  model?: (id: string) => string;
  on: (id: string) => void;
  multi?: boolean;
  filter?: (id: string) => boolean;
}) {
  const top = rank.find((r) => r.verdict === "ok" && r.state === "ok" && (!filter || filter(r.account)))?.account,
    here = accounts.value.filter((a) => a.enabled && a.installed);
  if (!here.length)
    return (
      <p class="hint">
        <Icon n="warn" s={14} />
        <span>
          No agent can be used here yet.{" "}
          <button type="button" class="tl" onClick={() => commands.first()}>
            Set one up
          </button>
        </span>
      </p>
    );
  return (
    <div class="agents">
      {here
        .filter((a) => !filter || filter(a.id))
        .map((a) => {
          const r = rank.find((x) => x.account === a.id),
            sel = value.includes(a.id),
            out = !!a.signedOut,
            no = r?.verdict === "deny" || out,
            q = quota(a.id),
            w = q && telling(limits(q, model(a.id))),
            left = w ? pctLeft(w.used) : null,
            why = [
              top === a.id && "Recommended: its quota expires first",
              a.policy?.note,
              r?.verdict === "ask" && "Asks first: this folder is not on the work list",
              ...(q ? limits(q, model(a.id)).map((x) => tip(x)) : []),
            ];
          return (
            <button
              type="button"
              class={`ag ${sel ? "on" : ""} ${no ? "no" : ""} ${top === a.id ? "best" : ""}`}
              aria-pressed={sel}
              disabled={no}
              onClick={() => on(a.id)}
              title={why.filter(Boolean).join("\n") || undefined}
            >
              <span class="ag-h">
                <Badge a={a.id} />
                <b>{a.label}</b>
                <span class={multi ? "bx" : "rd"}>{sel && <Icon n="check" s={11} />}</span>
              </span>
              <span class={`ag-q ${w?.stale ? "stale" : ""}`}>
                {left != null && !no && (
                  <i style={{ "--v": `${Math.max(2, left)}%` } as any} class={left <= 5 ? "bad" : left <= 20 ? "low" : ""} />
                )}
                <small>
                  {out
                    ? "Signed out"
                    : no
                      ? "Not for this folder"
                      : r?.state === "kept"
                        ? "Kept for you"
                        : !w
                          ? a.provider === "local"
                            ? "On your machines"
                            : "No reading"
                          : [left != null && `${left}%`, w.resetsAt && span(w.resetsAt - slow.value)].filter(Boolean).join(" · ") ||
                            "Just reset"}
                </small>
              </span>
            </button>
          );
        })}
    </div>
  );
}
/** Where a session begins unless something leads it elsewhere. A phone may only use folders in which an agent has worked before. */
const rootFolder = () => {
  const r = root.value;
  return !isPhone || list.value.some((s) => !s.place && (s.cwd === r || s.project === r)) ? r : "";
};
/** "fresh": a folder that does not exist yet and may be made. Then another new one can be typed as well. */
function Folder({ cwd, set, fresh }: { cwd: string; set: (p: string) => void; fresh?: string }) {
  const known = useMemo(() => {
      const m = new Map<string, number>();
      for (const s of list.value) {
        const p = s.project === "scratch" ? "" : s.project;
        if (p) m.set(p, Math.max(m.get(p) || 0, s.updated));
      }
      const root = rootFolder(),
        rest = [...m]
          .sort((a, b) => b[1] - a[1])
          .map((x) => x[0])
          .filter((p) => p !== root);
      return [...(root ? [root] : []), ...rest].slice(0, 14);
    }, []),
    [typed, setTyped] = useState<string | null>(null);
  const browse = async () => {
    if (!isNative && !isRemote.value) return setTyped(cwd || "~/");
    const p = await pickFolderOnMac(cwd);
    if (p) set(p);
  };
  if (typed !== null)
    return (
      <input
        class="field path"
        autoFocus
        value={typed}
        spellcheck={false}
        onInput={(e) => setTyped((e.target as any).value)}
        onKeyDown={async (e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            setTyped(null);
          }
          if (e.key === "Enter") {
            e.preventDefault();
            const r = await rpc("folder", { path: typed });
            if (r.ok || fresh) {
              set(r.path);
              setTyped(null);
            } else toast("That folder does not exist", "warn");
          }
        }}
      />
    );
  return (
    <Menu
      align="left"
      cls="folders"
      button={
        <button type="button" class="chip big" title={cwd ? tilde(cwd) : "Folder"}>
          <Icon n="folder" s={14} />
          {cwd ? project(cwd) : "Choose a folder"}
        </button>
      }
      items={() => [
        !!fresh && { label: `New folder: ${project(fresh)}`, sub: tilde(fresh), icon: "plus", on: fresh === cwd, run: () => set(fresh) },
        !!fresh && "-",
        ...known.map((p) => ({ label: project(p), sub: tilde(p), on: p === cwd, run: () => set(p) })),
        "-",
        { label: isNative || isRemote.value ? "Other…" : "Type a path…", icon: "folder", run: browse },
        !!fresh && (isNative || isRemote.value) && { label: "Another new folder…", icon: "edit", run: () => setTyped(tilde(fresh)) },
      ]}
    />
  );
}
export function NewSession({
  prompt = "",
  cwd: c0,
  account: a0,
  multi: m0,
  idea,
  place: p0,
  fill,
  later: l0,
  edit,
  folder: lies,
  paint: p1,
  priv: pr0,
  extra: ex0,
  takes,
  suggestionId,
}: {
  prompt?: string;
  cwd?: string;
  account?: string;
  multi?: boolean;
  /** It begins as a project of these ideas, mostly one, perhaps in a new folder. */ idea?: {
    ids: string[];
    fresh?: string;
  };
  /** What it takes, in the lines of takes.ts: one, or one for each idea in the order of the brief. */ takes?: (string | undefined)[];
  place?: string;
  /** The prompt is a saved one, perhaps with gaps. */ fill?: boolean;
  /** Not now, but at a time that is chosen here. */ later?: boolean;
  /** A schedule that is changed here instead of starting something. */ edit?: Trigger;
  /** The folder of the list in which it is put. */ folder?: string;
  /** It begins with a picture. */ paint?: boolean;
  /** Ephemeral private session. */ priv?: boolean;
  /** Extra private: local models only. */ extra?: boolean;
  /** Suggestion card to dismiss once this session is created. */ suggestionId?: string;
}) {
  const old = edit?.do.type === "start" ? edit.do.spec : undefined,
    last = list.value.find((s) => s.project !== "scratch" && !s.private && s.origin !== "automated"),
    root = rootFolder(),
    usual = root || last?.project || "",
    machine = old ? old.place : p0,
    folder = old ? old.cwd : c0,
    key = idea ? "push:" + idea.ids.join() : "new",
    [priv, setPriv] = useState(!!pr0 || !!ex0),
    [extra, setExtra] = useState(!!ex0),
    kept = edit || pr0 || ex0 ? undefined : drafts.get(key),
    [text, setText] = useState(old?.prompt || (idea && kept?.of === prompt ? kept.text : prompt) || kept?.text || ""),
    [images, setImages] = useState<Img[]>(kept?.images || []),
    [cwd, setCwd] = useState(machine ? usual : (folder ?? usual)),
    [exists, setExists] = useState(true),
    /** The folder to which it was led, and which is not there. */ [lost, setLost] = useState(""),
    // On another machine: a folder there, one agent, and only Claude.
    [place, setPlace] = useState(machine || ""),
    [there, setThere] = useState(machine ? folder || "~" : "~"),
    rank = useRank(place ? `${place}:${there}` : cwd),
    first = ex0 ? "local" : old?.account || a0,
    [pick, setPick] = useState<string[]>(first ? [first] : []),
    chosen = useRef(!!first), // a ref, because an effect can run after the click it must not overrule
    [multi, setMulti] = useState(!!m0),
    [cfg, setCfg] = useState<Record<string, { model?: string; effort?: string; access?: Access }>>(old ? { [old.account]: old } : {}),
    [wt, setWt] = useState(!!old?.worktree),
    [later, setLater] = useState<Moment | null>(edit || l0 ? moment(edit) : null),
    [git, setGit] = useState(!!old?.worktree),
    [busy, setBusy] = useState(false),
    /** What a picture is to be like, when the session begins with one. */
    [pic, setPic] = useState<Omit<PicDraft, "text"> | null>(p1 ? { from: null } : null),
    [dups, setDups] = useState<DuplicateMatch[]>([]),
    [dupDismissed, setDupDismissed] = useState(""),
    [dupMore, setDupMore] = useState(false),
    dupSeq = useRef(0),
    dupPrevLen = useRef(0),
    localReady = !!acc("local")?.enabled && !!acc("local")?.installed,
    canPaint = paints.value && (!isPhone || !!prefs.value?.pictures.phone);
  // Closing the sheet, also by accident, keeps the text for the next time — never in private mode.
  useEffect(() => {
    if (edit || priv) return;
    if (text || images.length) drafts.set(key, { text, images, of: prompt });
    else drafts.delete(key);
  }, [text, images, priv]);
  // Lightweight local duplicate check against active and recently open sessions — never runs for private sessions.
  useEffect(() => {
    const q = text.trim(),
      jump = Math.abs(text.length - dupPrevLen.current);
    dupPrevLen.current = text.length;
    if (priv || pic || edit || q.length < 12) {
      dupSeq.current++;
      setDups([]);
      return;
    }
    const seq = ++dupSeq.current,
      targetCwd = place ? there.trim() : cwd,
      wait = jump >= 40 ? 50 : 280;
    const t = setTimeout(() => {
      rpc<DuplicateMatch[]>("duplicateCheck", {
        prompt: q,
        cwd: targetCwd,
        place: place || undefined,
        ideaIds: idea?.ids,
        limit: 2,
      })
        .then((l) => {
          if (dupSeq.current !== seq) return;
          setDups(Array.isArray(l) ? l : []);
          setDupMore(false);
        })
        .catch(() => {
          if (dupSeq.current === seq) setDups([]);
        });
    }, wait);
    return () => clearTimeout(t);
  }, [text, cwd, place, there, priv, !!pic, !!edit, idea?.ids.join()]);
  useEffect(() => {
    if (priv && extra) {
      if (localReady) setPick(["local"]);
      return;
    }
    if (!chosen.current && rank.length) {
      const all = priv
          ? rank.filter((r) => acc(r.account)?.group !== "institutional")
          : place
            ? rank.filter((r) => acc(r.account)?.provider === "claude")
            : rank,
        ok = all.filter((r) => r.verdict === "ok"),
        l = ok.length ? ok : all.filter((r) => r.verdict !== "deny");
      if (multi) {
        const fam = new Set<string>(),
          out: string[] = [];
        for (const r of l) {
          const f = acc(r.account)?.family || "";
          if (!fam.has(f) && r.state === "ok") {
            fam.add(f);
            out.push(r.account);
          }
        }
        setPick(out.slice(0, 3));
      } else if (l[0]) setPick([l[0].account]);
    }
  }, [rank, multi, place, priv, extra, localReady]);
  useEffect(() => {
    if (!cwd || priv) return; // private sessions use their own self-cleaning temporary folder
    let on = true;
    rpc("folder", { path: cwd }).then((r) => {
      if (!on) return;
      // What it was led to is gone: it begins in the usual folder and says so. A schedule keeps its own, and an idea may make a new one.
      if (!r.ok && !edit && !idea && cwd === c0 && cwd !== usual) {
        setLost(cwd);
        return setCwd(usual);
      }
      // A Mac without the usual folder begins where the work was last.
      if (!r.ok && !edit && cwd === root && last && last.project !== root) return setCwd(last.project);
      setExists(r.ok);
      setGit(r.git);
      if (!r.git) setWt(false);
    });
    return () => {
      on = false;
    };
  }, [cwd, priv]);
  useEffect(() => {
    for (const p of pick) if (!caps.value[p]) rpc("caps", { account: p }).catch(() => {});
  }, [pick]);
  // What was suggested for this work comes before what the account usually starts with, and what is chosen here before both.
  const want = (id: string) => (priv ? {} : wanted(takes, id));
  const of = (id: string) => ({
    model: cfg[id]?.model ?? want(id).model ?? (idea ? strong(id) : defModel(id)),
    effort: cfg[id]?.effort ?? want(id).effort ?? defs(id).effort ?? "",
    access: cfg[id]?.access ?? defs(id).access ?? ("ask" as Access),
  });
  const level = pick[0] && of(pick[0]).access,
    privAccount = priv ? (extra ? "local" : pick[0]) : pick[0],
    privNote = (() => {
      const a = acc(privAccount || "");
      if (!a || a.provider === "local")
        return "Extra private: runs only on your Mac and Windows PC. Nothing leaves your machines, no web search, never shown in the sidebar, and wiped automatically when you leave this chat.";
      if (a.provider === "claude")
        return "Disappearing chat: never shown in the sidebar, no local transcript, search index, or backups, and wiped as soon as you leave. Anthropic keeps cloud chats 30 days if model improvement is off (5 years if on — check claude.ai privacy settings).";
      if (a.provider === "codex")
        return "Disappearing chat: never shown in the sidebar, ephemeral thread with no local transcript or Baton history, wiped as soon as you leave. OpenAI follows your ChatGPT data controls.";
      return `Disappearing chat: not in the sidebar or Baton history. ${a.label} keeps a temporary local copy while open and deletes it automatically when you leave (or on next launch).`;
    })(),
    open = pick.length > 0 && (!multi || pick.length > 1) && (!!text.trim() || (images.length > 0 && !later)),
    may = pic
      ? !!text.trim() && (priv || !!cwd)
      : priv
        ? !!privAccount && (!extra || localReady)
        : open && !!(place ? there.trim() : cwd) && !(later && (images.length || !complete(later)));
  const start = async () => {
    if (!may || busy) return;
    setBusy(true);
    try {
      if (pic) {
        const p = prefs.value!.pictures,
          uid = await rpc<string>("pictureStart", {
            cwd: priv ? "" : cwd,
            text: text.trim(),
            model: pic.model ?? p.make,
            shape: pic.shape ?? p.shape,
            style: pic.style ?? p.style,
            private: priv || undefined,
          });
        if (!priv) drafts.delete(key);
        dismissSuggestion(suggestionId);
        modal.value = null;
        if (lies && !priv) act(rpc("folderPut", { uids: [uid], folder: lies }));
        go({ v: "session", uid });
        paint(uid, 1);
        return;
      }
      const spec = (id: string) => {
        const o = of(id);
        return { account: id, model: o.model || undefined, effort: o.effort || undefined, access: priv ? "ask" : o.access };
      };
      if (priv) {
        const uid = await guarded((confirm) =>
          rpc("start", {
            ...spec(privAccount!),
            cwd: "",
            prompt: text.trim(),
            images: images.length ? images : undefined,
            private: true,
            confirm,
          }),
        );
        if (uid) {
          dismissSuggestion(suggestionId);
          modal.value = null;
          go({ v: "session", uid });
        }
      } else if (later) {
        const prompt = text.trim(),
          t = await guarded((confirm) =>
            rpc("trigger", {
              id: edit?.id,
              ...asked(later),
              do: {
                type: "start",
                spec: { ...spec(pick[0]), cwd: place ? there.trim() : cwd, place: place || undefined, prompt, worktree: wt && !place },
              },
              label: prompt.replace(/\s+/g, " ").slice(0, 90),
              confirm,
            }),
          );
        if (t) {
          if (!edit) drafts.delete("new");
          dismissSuggestion(suggestionId);
          modal.value = null;
          planned(t);
        }
      } else if (multi) {
        const r = await guarded((confirm) =>
          rpc("ensemble", {
            prompt: text.trim(),
            images: images.length ? images : undefined,
            cwd,
            isolate: wt,
            members: pick.map((id) => (wt ? spec(id) : { ...spec(id), access: undefined })),
            confirm,
          }),
        );
        if (r) {
          r.errors.forEach((e: string) => toast(e, "error"));
          drafts.delete("new");
          dismissSuggestion(suggestionId);
          modal.value = null;
          go({ v: "ensemble", id: r.id });
        }
      } else {
        const uid = await guarded((confirm) =>
          rpc(idea ? "ideaPush" : "start", {
            ...(idea ? { ids: idea.ids, make: !exists } : {}),
            ...spec(pick[0]),
            cwd: place ? there.trim() : cwd,
            place: place || undefined,
            prompt: text.trim(),
            images: images.length ? images : undefined,
            worktree: wt && !place,
            confirm,
          }),
        );
        if (uid) {
          drafts.delete(key);
          dismissSuggestion(suggestionId);
          modal.value = null;
          if (lies) act(rpc("folderPut", { uids: [uid], folder: lies }));
          go({ v: "session", uid });
        }
      }
    } catch (e: any) {
      toast(e.message, "error");
    }
    setBusy(false);
  };
  const visibleDups = !priv && !pic && !edit ? dups.filter((m) => sessions.value.has(m.uid)) : [],
    dupSig = visibleDups.map((m) => m.uid).join(","),
    showDups = visibleDups.length > 0 && dupDismissed !== dupSig,
    topDup = visibleDups[0],
    dupLive = topDup && (topDup.status === "working" || topDup.status === "waiting" || topDup.status === "starting"),
    openExisting = (uid: string) => {
      drafts.delete(key);
      modal.value = null;
      go({ v: "session", uid });
    },
    handoffExisting = (uid: string) => {
      const instr = text.trim();
      drafts.delete(key);
      modal.value = { m: "handoff", uid, instruction: instr || undefined, suggestionId };
    };
  return (
    <Sheet
      wide
      title={
        edit
          ? "Edit schedule"
          : priv
            ? pic
              ? "Private picture"
              : extra
                ? "Extra-private session"
                : "Private session"
            : pic
              ? "New session with a picture"
              : idea
                ? idea.ids.length > 1
                  ? `Make one project of ${idea.ids.length} ideas`
                  : "Make it a project"
                : multi
                  ? "Compare"
                  : later
                    ? "New session, later"
                    : "New session"
      }
      sub={
        multi
          ? "Several agents get the same request at the same time. You see their answers next to each other, can mark the best one, or let one agent combine them."
          : priv
            ? "Disappearing chat in a self-cleaning folder. Never shown in the sidebar, and wiped automatically as soon as you leave."
            : undefined
      }
      foot={
        <>
          {!edit && !later && !idea && !pr0 && !ex0 && (
            <Seg
              value={priv ? "pr" : pic ? "p" : multi ? "m" : "s"}
              options={[["s", "One"], ["pr", "Private"], ["m", "Compare"], ...(canPaint ? [["p", "Picture"] as ["p", string]] : [])]}
              on={(v) => {
                chosen.current = false;
                setPriv(v === "pr");
                setPic(v === "p" ? { from: null } : null);
                setMulti(v === "m");
                if (v === "pr" && pick[0] && acc(pick[0])?.group === "institutional") setPick([]);
                if (v !== "pr") setExtra(false);
                if (v === "p" || v === "pr") {
                  setPlace("");
                  setLater(null);
                  setWt(false);
                }
                if (images.length) setImages([]); // never mix normal and private upload staging folders
              }}
            />
          )}
          <span class="sp" />
          {!edit && !multi && !pic && !priv && !isPhone && !idea && (
            <Btn
              kind={later ? "on" : "quiet"}
              icon="clock"
              title={later ? "Start now instead" : "Start later or repeatedly"}
              onClick={() => setLater(later ? null : moment())}
            />
          )}
          <Btn onClick={() => (modal.value = null)}>Cancel</Btn>
          <Btn kind="solid" busy={busy} disabled={!may} onClick={start} kbd={idea ? "⌘⏎" : "⏎"}>
            {edit
              ? "Save"
              : pic
                ? "Make it"
                : priv
                  ? text.trim() || images.length
                    ? "Start private"
                    : "Open private"
                  : later
                    ? "Schedule"
                    : multi
                      ? `Start ${pick.length}`
                      : "Start"}
          </Btn>
        </>
      }
    >
      <Editor
        value={text}
        set={setText}
        images={images}
        setImages={setImages}
        account={privAccount}
        cwd={priv ? "" : place ? there : cwd}
        place={priv ? undefined : place || undefined}
        priv={priv}
        onSend={start}
        placeholder={
          pic ? "Describe a picture" : priv ? "Ask anything privately (or open empty to upload a photo)…" : "What should be done?"
        }
        autoFocus
        onKey={(e) => !!idea && e.key === "Enter" && !cmd(e)} // a brief has lines
        rows={4}
        fill={fill}
      />
      {showDups && topDup && (
        <div class={`dup-box ${topDup.confidence === "high" ? "dup-high" : ""}`} role="status">
          <div class="dup-head">
            <Icon n="warn" s={14} />
            <span>
              {topDup.confidence === "high"
                ? dupLive
                  ? "Already running a very similar task"
                  : "Very similar recent session"
                : dupLive
                  ? "Similar active session"
                  : "Similar recent session"}
            </span>
            <Btn sm kind="quiet" icon="x" title="Dismiss" onClick={() => setDupDismissed(dupSig)} />
          </div>
          {(dupMore ? visibleDups : [topDup]).map((m, i) => {
            const live = m.status === "working" || m.status === "waiting" || m.status === "starting",
              stLabel =
                m.status === "waiting"
                  ? "Waiting on you"
                  : live
                    ? "Active now"
                    : m.coldLarge
                      ? `~${Math.round(m.ctxUsed / 1000)}k cold`
                      : ago(m.updated) === "now"
                        ? "just now"
                        : `${ago(m.updated)} ago`;
            return (
              <div class="dup-item" key={m.uid}>
                <div class="dup-row">
                  <Badge a={m.account} />
                  <b dir="auto" title={m.title}>
                    {m.title}
                  </b>
                  <span class={`dup-st ${live ? "dup-live" : ""}`}>{stLabel}</span>
                </div>
                <p class="dup-why" dir="auto">
                  {m.reason}
                </p>
                <div class="dup-acts">
                  <Btn sm kind={m.recommendedAction === "open" ? "on" : ""} icon="ext" onClick={() => openExisting(m.uid)}>
                    Open session
                  </Btn>
                  <Btn sm kind={m.recommendedAction === "handoff" ? "on" : ""} icon="handoff" onClick={() => handoffExisting(m.uid)}>
                    Hand off
                  </Btn>
                  {i === 0 && (
                    <Btn sm kind="quiet" disabled={busy} onClick={() => (may ? start() : setDupDismissed(dupSig))}>
                      Start anyway
                    </Btn>
                  )}
                </div>
              </div>
            );
          })}
          {visibleDups.length > 1 && (
            <button type="button" class="dup-more" onClick={() => setDupMore(!dupMore)}>
              {dupMore ? "Hide second match" : `+ ${visibleDups.length - 1} more similar session`}
            </button>
          )}
        </div>
      )}
      {priv ? (
        <>
          <div class="priv-box">
            <Toggle
              label="Extra private (Local only)"
              sub={
                localReady
                  ? "Runs only on your Mac and Windows PC — nothing leaves your machines"
                  : "Add a local model server in Settings › Agents › Local models to chat locally (PC Pictures still work)"
              }
              disabled={!localReady && !canPaint}
              on={extra}
              set={(v) => {
                setExtra(v);
                chosen.current = v;
                if (v && localReady) setPick(["local"]);
              }}
            />
          </div>
          <div class="row wrap cfg">
            <span class="chip" title="One self-cleaning temporary folder, wiped when you end the session">
              <Icon n="folder" s={13} />
              Temporary folder · cleans itself
            </span>
            {acc(privAccount || "")?.provider !== "local" && !pic && (
              <span class="chip" title="Web search is available in this chatbot session">
                <Icon n="web" s={13} />
                Web search
              </span>
            )}
            {canPaint && (
              <Btn
                sm
                kind={pic ? "on" : "quiet"}
                icon="picture"
                title="Start this private session by making a picture on your PC"
                onClick={() => setPic(pic ? null : { from: null })}
              >
                {pic ? "Picture mode" : "Start with a picture"}
              </Btn>
            )}
            {!pic && <Attach add={(l) => setImages([...images, ...l])} priv />}
          </div>
          {pic ? (
            <div class="row wrap cfg">
              <Choices up={false} d={{ ...pic, text }} set={(x) => setPic({ ...pic, ...x })} />
            </div>
          ) : (
            <>
              {!extra && (
                <Agents
                  rank={rank}
                  value={pick}
                  filter={(id) => acc(id)?.group !== "institutional"}
                  model={(id) => of(id).model}
                  on={(id) => {
                    chosen.current = true;
                    setPick([id]);
                  }}
                />
              )}
              {privAccount && (
                <div class="cfgs">
                  <div class="row wrap cfg">
                    <ModelPick
                      up={false}
                      account={privAccount}
                      model={of(privAccount).model}
                      effort={of(privAccount).effort}
                      access="ask"
                      priv
                      set={(p) => setCfg({ ...cfg, [privAccount]: { ...cfg[privAccount], ...p } })}
                    />
                  </div>
                </div>
              )}
            </>
          )}
          <p class="hint">
            <Icon n="lock" s={14} />
            {pic
              ? "Extra private: generated on your own PC, never in the sidebar, kept only in this chat's temporary folder, and wiped automatically when you leave unless you click Save."
              : privNote}
          </p>
        </>
      ) : pic ? (
        <>
          <div class="row wrap cfg">
            <Choices up={false} d={{ ...pic, text }} set={(x) => setPic({ ...pic, ...x })} />
            <Folder cwd={cwd} set={setCwd} />
          </div>
          <p class="quiet">
            Goes to the picture models on your PC. The session is one with local models, so you can also write to a text model in it.
          </p>
        </>
      ) : (
        <>
          <div class="row wrap">
            {!multi && !isPhone && !idea && (
              <Where
                place={place}
                set={(p) => {
                  chosen.current = false;
                  setPlace(p);
                }}
              />
            )}
            {place && !multi ? (
              <FolderThere place={place} cwd={there} set={setThere} />
            ) : (
              <Folder cwd={cwd} set={setCwd} fresh={idea?.fresh} />
            )}
            {!exists && !place && (
              <span class="quiet">
                {idea ? "New, made when you start" : "This folder does not exist"}: {tilde(cwd)}
              </span>
            )}
            {lost && !place && (
              <span class="quiet lost" role="status">
                {tilde(lost)} no longer exists. {cwd === usual ? `Starts in ${tilde(cwd)} instead.` : ""}
              </span>
            )}
            <Attach add={(l) => setImages([...images, ...l])} />
            {git && !place && (
              <label class="ck" title={multi ? "Each agent gets its own Git worktree" : "A new Git worktree and branch"}>
                <input type="checkbox" checked={wt} onChange={(e) => setWt((e.target as any).checked)} />
                {multi ? "Separate copies" : "Separate copy"}
              </label>
            )}
          </div>
          {place && !multi && <Missing place={place} account={pick[0]} />}
          {takes && (
            <TakesHint
              lines={takes}
              account={pick[0] || ""}
              want={multi ? {} : want(pick[0] || "")}
              now={pick[0] ? of(pick[0]) : undefined}
              use={() => setCfg({ ...cfg, [pick[0]]: { access: cfg[pick[0]]?.access } })}
            />
          )}
          <Agents
            rank={rank}
            value={pick}
            multi={multi}
            filter={place && !multi ? (id) => acc(id)?.provider === "claude" : undefined}
            model={(id) => of(id).model}
            on={(id) => {
              chosen.current = true;
              setPick(multi ? (pick.includes(id) ? pick.filter((x) => x !== id) : [...pick, id]) : [id]);
            }}
          />
          <div class="cfgs">
            {pick.map((id) => {
              const o = of(id);
              return (
                <div class="row wrap cfg">
                  {multi && <Badge a={id} />}
                  <ModelPick
                    up={false}
                    account={id}
                    model={o.model}
                    effort={o.effort}
                    access={o.access}
                    reads={multi && !wt}
                    set={(p) => setCfg({ ...cfg, [id]: { ...cfg[id], ...p } })}
                  />
                </div>
              );
            })}
          </div>
        </>
      )}
      {later && (
        <>
          <WhenPick m={later} set={setLater} />
          {images.length > 0 ? (
            <p class="hint">
              <Icon n="info" s={14} />
              Pictures cannot be scheduled. Remove them, or name the files with @.
            </p>
          ) : level === "full" ? (
            <p class="hint">
              <Icon n="info" s={14} />
              Full access is not possible for what starts by itself. Choose a lower level.
            </p>
          ) : level === "ask" || level === "edits" ? (
            <p class="quiet">At this permission level the agent waits for you whenever it asks. “Auto” asks only when it is risky.</p>
          ) : null}
        </>
      )}
    </Sheet>
  );
}
export function Handoff({
  uid,
  instruction,
  takes,
  suggestionId,
}: {
  uid: string;
  instruction?: string;
  takes?: string;
  suggestionId?: string;
}) {
  const s = sessions.value.get(uid)!,
    from = acc(s.account)!,
    /** Where it goes on when the folder of the session is gone. Only the Mac may choose another one. */
    [seat] = useOnce<{ lost?: string; cwd: string }>(
      () => (isPhone || s.place ? Promise.resolve({ cwd: s.cwd }) : rpc("handoffSeat", { uid })),
      [uid],
    ),
    lost = seat?.lost,
    rank = useRank(s.place ? `${s.place}:${s.cwd}` : lost ? seat!.cwd : s.cwd),
    /** On another machine only Claude can go on. */ can = (id: string) => !s.place || acc(id)?.provider === "claude",
    movable = (id: string) => {
      const a = acc(id)!;
      return (
        !s.copy?.gone && // the conversation itself is bound to its folder
        !lost &&
        a.id !== from.id &&
        a.provider === "claude" &&
        from.provider === "claude" &&
        a.group === "personal" &&
        from.group === "personal"
      );
    },
    [to, setTo] = useState(""),
    [mode, setMode] = useState<"move" | "brief">("brief"),
    [brief, setBrief] = useState<{ text: string; file?: string } | null>(null),
    edited = useRef(false),
    chosen = useRef(false),
    secret = !!to && acc(to)?.group === "institutional" && from.group !== "institutional",
    [task, setTask] = useState(instruction || ""),
    [cfg, setCfg] = useState<any>({}),
    [busy, setBusy] = useState(false),
    // The same subscription goes on as the session is now, another one with its own usual settings.
    own = to === s.account,
    same = own && caps.value[to]?.access.includes(s.access as Access) ? s.access : "",
    want = wanted([takes], to),
    model = cfg.model || want.model || (own && modelIn(to, s.model)?.id) || defModel(to),
    effort = cfg.effort || want.effort || (own && s.effort) || defs(to).effort || "",
    access = cfg.access || same || defs(to).access || s.access || "ask";
  useEffect(() => {
    if (!chosen.current && !to && rank.length) {
      // Mostly another one is wanted, because this one is at its limit.
      const all = rank.filter((x) => x.verdict === "ok" && can(x.account)),
        l = [...all.filter((x) => x.account !== s.account), ...all.filter((x) => x.account === s.account)],
        r = l.find((x) => x.state === "ok" || x.state === "unknown") || l[0];
      if (r) {
        setTo(r.account);
        setMode(movable(r.account) ? "move" : "brief");
      }
    }
  }, [rank]);
  useEffect(() => {
    if (lost) setMode("brief");
  }, [lost]);
  useEffect(() => {
    if (mode === "brief" && to && !edited.current) act(rpc("brief", { uid, account: to })).then((b) => b && setBrief(b));
  }, [mode, secret, !!to]);
  const go_ = async () => {
    setBusy(true);
    try {
      const n = await guarded((confirm) =>
        rpc("handoff", {
          uid,
          account: to,
          mode,
          text: mode === "brief" ? brief?.text : undefined,
          file: brief?.file,
          instruction: task,
          root: !!lost || undefined,
          model: model || undefined,
          effort: effort || undefined,
          access,
          confirm,
        }),
      );
      if (n) {
        dismissSuggestion(suggestionId);
        modal.value = null;
        go({ v: "session", uid: n as string });
      }
    } catch (e: any) {
      toast(e.message, "error");
    }
    setBusy(false);
  };
  return (
    <Sheet
      wide
      title="Hand off"
      sub={<b dir="auto">{s.title}</b>}
      foot={
        <>
          <span class="sp" />
          <Btn onClick={() => (modal.value = null)}>Cancel</Btn>
          <Btn kind="solid" busy={busy} disabled={!to || !seat || (mode === "brief" && !brief)} onClick={go_}>
            Hand off
          </Btn>
        </>
      }
    >
      <Agents
        rank={rank}
        value={[to]}
        filter={can}
        on={(id) => {
          chosen.current = true;
          setTo(id);
          setCfg({});
          setMode(movable(id) ? mode : "brief");
        }}
      />
      {to && (
        <div class="row wrap cfg">
          <ModelPick up={false} account={to} model={model} effort={effort} access={access} set={(p) => setCfg({ ...cfg, ...p })} />
        </div>
      )}
      {takes && <TakesHint lines={[takes]} account={to} want={want} now={{ model, effort }} use={() => setCfg({ access: cfg.access })} />}
      {lost && (
        <p class="quiet lost" role="status">
          {tilde(lost)} no longer exists. The new session starts in {tilde(seat!.cwd)} instead.
        </p>
      )}
      {to && movable(to) && (
        <Seg
          value={mode}
          options={[
            ["move", "Whole conversation"],
            ["brief", "Written brief"],
          ]}
          on={setMode}
        />
      )}
      {mode === "move" ? (
        <p class="quiet">
          Moves a copy of the conversation. The first message reads about {Math.round(s.ctxUsed / 1000).toLocaleString()}K tokens again.
        </p>
      ) : (
        <>
          {secret && <p class="quiet">Only this brief is shared with the company account.</p>}
          {own && <p class="quiet">A new session with the same subscription begins with this brief. This one stays as it is.</p>}
          {brief ? (
            <textarea
              class="field brief"
              dir="auto"
              value={brief.text}
              onInput={(e) => {
                edited.current = true;
                setBrief({ ...brief, text: (e.target as any).value });
              }}
            />
          ) : (
            <div class="skel">
              <i />
              <i />
            </div>
          )}
        </>
      )}
      <input class="field" dir="auto" placeholder="Instruction (optional)" value={task} onInput={(e) => setTask((e.target as any).value)} />
    </Sheet>
  );
}
export function CrossCheck({ uid }: { uid: string }) {
  const s = sessions.value.get(uid)!,
    from = acc(s.account)!,
    rank = useRank(s.cwd),
    [to, setTo] = useState(""),
    [focus, setFocus] = useState(""),
    [cfg, setCfg] = useState<any>({}),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!to && rank.length) {
      const ok = rank.filter((x) => x.verdict === "ok" && (x.state === "ok" || x.state === "unknown")),
        r =
          ok.find((x) => ![from.family, "mixed", "local"].includes(acc(x.account)?.family || "")) || // a small model is chosen on purpose, not by itself
          ok.find((x) => x.account !== s.account) ||
          ok[0];
      if (r) setTo((t) => t || r.account);
    }
  }, [rank]);
  const run = async () => {
    setBusy(true);
    try {
      const n = await guarded((confirm) =>
        rpc("crosscheck", {
          uid,
          account: to,
          focus,
          model: cfg.model || defModel(to) || undefined,
          effort: cfg.effort || defs(to).effort,
          confirm,
        }),
      );
      if (n) {
        modal.value = null;
        go({ v: "session", uid: n as string });
      }
    } catch (e: any) {
      toast(e.message, "error");
    }
    setBusy(false);
  };
  const same = to && acc(to)?.family === from.family;
  return (
    <Sheet
      wide
      title="Cross-check"
      sub={
        <>
          <b dir="auto">{s.title}</b>
          <br />
          Another agent checks the last result on its own. It gets your request and the answer, looks into the files itself, and cannot
          change them. Then <i>Send back</i> gives its findings to the agent that did the work.
        </>
      }
      foot={
        <>
          <span class="sp" />
          <Btn onClick={() => (modal.value = null)}>Cancel</Btn>
          <Btn kind="solid" busy={busy} disabled={!to} onClick={run}>
            Check
          </Btn>
        </>
      }
    >
      <Agents
        rank={rank}
        value={[to]}
        on={(id) => {
          setTo(id);
          setCfg({});
        }}
      />
      {to && (
        <div class="row wrap cfg">
          <ModelPick
            up={false}
            account={to}
            model={cfg.model || defModel(to)}
            effort={cfg.effort || defs(to).effort || ""}
            access="ask"
            reads
            set={(p) => setCfg({ ...cfg, ...p, access: undefined })}
          />
        </div>
      )}
      {same && (
        <p class="hint">
          <Icon n="info" s={14} />
          Same model family. Another one finds different mistakes.
        </p>
      )}
      <input class="field" dir="auto" placeholder="Focus on (optional)" value={focus} onInput={(e) => setFocus((e.target as any).value)} />
    </Sheet>
  );
}
export function Schedule({ uid, text: t0 = "", edit }: { uid?: string; text?: string; edit?: Trigger }) {
  const s = uid ? sessions.value.get(uid) : undefined,
    q = s && quota(s.account),
    wins = (q?.windows || []).filter((w) => w.resetsAt && !w.scope),
    others = list.value.filter((x) => x.uid !== uid && (x.status === "working" || x.status === "waiting")),
    [text, setText] = useState(edit?.do.type === "send" ? edit.do.text : t0),
    [kind, setKind] = useState<"quota" | "time" | "session">(!edit && wins.length && (q?.headroom ?? 100) < 20 ? "quota" : "time"),
    [at, setAt] = useState(() => moment(edit)),
    [win, setWin] = useState(() => {
      const w = q && nextReset(q, s.model);
      return (wins.find((x) => x.id === w?.id) || wins[0])?.id || "";
    }),
    [other, setOther] = useState(others[0]?.uid || ""),
    [way, setWay] = useState<"here" | "new" | undefined>(edit?.way);
  if (!s) return null;
  // Long by then, and out of the cache: then it makes a difference where the message goes.
  const then = kind === "time" ? dueOf(at) : kind === "quota" ? wins.find((w) => w.id === win)?.resetsAt : null,
    goes = wayOf(s, then, way);
  const save = async () => {
    const w =
      kind === "time"
        ? asked(at)
        : { when: kind === "quota" ? { type: "quota", account: s.account, window: win } : { type: "session", uid: other } };
    const r = await act(
      guarded((confirm) =>
        rpc("trigger", {
          id: edit?.id,
          ...w,
          do: { type: "send", uid: s.uid, text: text.trim() },
          label: text.trim().slice(0, 90),
          way: goes ? way : undefined,
          confirm,
        }),
      ),
    );
    if (!r) return;
    modal.value = null;
    kind === "session" ? toast("Scheduled") : planned(r);
  };
  return (
    <Sheet
      title={edit ? "Edit schedule" : "Send later"}
      sub={<b dir="auto">{s.title}</b>}
      foot={
        <>
          <span class="sp" />
          <Btn onClick={() => (modal.value = null)}>Cancel</Btn>
          <Btn kind="solid" disabled={!text.trim() || (kind === "session" && !other) || (kind === "time" && !complete(at))} onClick={save}>
            {edit ? "Save" : "Schedule"}
          </Btn>
        </>
      }
    >
      <textarea
        class="field"
        rows={4}
        autoFocus
        dir="auto"
        value={text}
        placeholder="Message"
        onInput={(e) => setText((e.target as any).value)}
      />
      {!edit && (
        <Seg
          value={kind}
          options={[
            ...(wins.length ? [["quota", "At reset"] as ["quota", string]] : []),
            ["time", "At a time"],
            ...(others.length ? [["session", "After a session"] as ["session", string]] : []),
          ]}
          on={setKind}
        />
      )}
      {kind === "time" && <WhenPick m={at} set={setAt} />}
      {kind === "quota" && (
        <div class="opts">
          {wins.map((w) => (
            <button type="button" class={`opt ${win === w.id ? "on" : ""}`} onClick={() => setWin(w.id)}>
              <span class="rd">{win === w.id && <Icon n="check" s={11} />}</span>
              <span>
                <b>{w.label}</b>
                <small>{when(w.resetsAt!)}</small>
              </span>
            </button>
          ))}
        </div>
      )}
      {goes && (
        <label class="ck">
          <input type="checkbox" checked={goes === "new"} onChange={(e) => setWay((e.target as any).checked ? "new" : "here")} />
          <span>
            In a new session, with a hand-over
            <small>
              {goes === "new"
                ? `This one stays as it is and is linked. Here, ${whole(s)} would be read again.`
                : `This conversation is read again, ${whole(s)}.`}
            </small>
          </span>
        </label>
      )}
      {kind === "session" && (
        <div class="opts">
          {others.map((x) => (
            <button type="button" class={`opt ${other === x.uid ? "on" : ""}`} onClick={() => setOther(x.uid)}>
              <span class="rd">{other === x.uid && <Icon n="check" s={11} />}</span>
              <span>
                <b dir="auto">{x.title}</b>
                <small>{acc(x.account)?.label}</small>
              </span>
            </button>
          ))}
        </div>
      )}
    </Sheet>
  );
}
export function Synth({ id }: { id: string }) {
  const rank = useRank(home.value),
    [to, setTo] = useState(""),
    [cfg, setCfg] = useState<any>({}),
    [x, setX] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    if (rank[0]) setTo((t) => t || rank.find((r) => r.verdict === "ok")?.account || rank[0].account);
  }, [rank]);
  const run = async () => {
    setBusy(true);
    try {
      const n = await guarded((confirm) =>
        rpc("synthesize", {
          id,
          account: to,
          model: cfg.model || defModel(to) || undefined,
          effort: cfg.effort || defs(to).effort,
          instruction: x,
          confirm,
        }),
      );
      if (n) {
        modal.value = null;
        go({ v: "session", uid: n as string });
      }
    } catch (e: any) {
      toast(e.message, "error");
    }
    setBusy(false);
  };
  return (
    <Sheet
      wide
      title="Combine"
      sub="One agent settles the disagreements and writes a single answer"
      foot={
        <>
          <span class="sp" />
          <Btn onClick={() => (modal.value = null)}>Cancel</Btn>
          <Btn kind="solid" busy={busy} disabled={!to} onClick={run}>
            Combine
          </Btn>
        </>
      }
    >
      <Agents
        rank={rank}
        value={[to]}
        on={(i) => {
          setTo(i);
          setCfg({});
        }}
      />
      {to && (
        <div class="row wrap cfg">
          <ModelPick
            up={false}
            account={to}
            model={cfg.model || defModel(to)}
            effort={cfg.effort || defs(to).effort || ""}
            access="ask"
            reads
            set={(p) => setCfg({ ...cfg, ...p })}
          />
        </div>
      )}
      <input class="field" dir="auto" placeholder="Instruction (optional)" value={x} onInput={(e) => setX((e.target as any).value)} />
    </Sheet>
  );
}
/** A project out of an idea, or of several: the sheet for a new session, filled in. The brief is put together without a model. */
function Push({ ids, takes, suggestionId }: { ids: string[]; takes?: string; suggestionId?: string }) {
  const [b, e] = useOnce(() => rpc("ideaBrief", { ids }), [ids.join()]);
  return b ? (
    <NewSession
      prompt={b.text}
      cwd={b.near || rootFolder()}
      idea={{
        ids,
        fresh: b.fresh,
      }}
      // With the numbers of the brief: the model has to be right for the hardest of them.
      takes={takes ? [takes] : ids.map((id) => ideas.value.get(id)?.setup)}
      suggestionId={suggestionId}
    />
  ) : (
    <Sheet title={ids.length > 1 ? "Make one project" : "Make it a project"}>{e ? <p>{e}</p> : <span class="spin" />}</Sheet>
  );
}
export function Modals() {
  const m = modal.value,
    q = asks.value;
  return (
    <>
      {m?.m === "new" && <NewSession key={m.edit?.id} {...m} takes={m.takes ? [m.takes] : undefined} />}
      {m?.m === "push" && <Push key={m.ids.join()} ids={m.ids} takes={m.takes} suggestionId={m.suggestionId} />}
      {m?.m === "merge" && <MergeIdea id={m.id} />}
      {m?.m === "handoff" && <Handoff uid={m.uid} instruction={m.instruction} takes={m.takes} suggestionId={m.suggestionId} />}
      {m?.m === "join" && <MergeSheet uids={m.uids} instruction={m.instruction} takes={m.takes} suggestionId={m.suggestionId} />}
      {m?.m === "delete" && <DeleteSheet uids={m.uids} />}
      {m?.m === "folder" && <FolderSheet key={m.id} uids={m.uids} id={m.id} />}
      {m?.m === "check" && <CrossCheck uid={m.uid} />}
      {m?.m === "film" && <FilmSheet key={m.uid + (m.item || "")} uid={m.uid} item={m.item} />}
      {m?.m === "watch" && <Watch key={m.uid} uid={m.uid} />}
      {m?.m === "details" && sessions.value.get(m.uid) && (
        <Sheet title={sessions.value.get(m.uid)!.title}>
          <Inspector s={sessions.value.get(m.uid)!} sheet />
        </Sheet>
      )}
      {m?.m === "schedule" && <Schedule {...m} />}
      {m?.m === "synth" && <Synth id={m.id} />}
      {m?.m === "copy" && <CopySheet key={m.name + m.act} {...m} />}
      {m?.m === "machine" && <AddMachine />}
      {m?.m === "login" && <Login id={m.id} />}
      {m?.m === "agents" && <AgentsSheet id={m.id} />}
      {m?.m === "help" && <Help at={m.at} />}
      {m?.m === "keys" && <Keys />}
      {m?.m === "welcome" && <Welcome />}
      {m?.m === "first" && <First />}
      {m?.m === "report" && <Report />}
      {m?.m === "back" && <BackTo {...m} />}
      {m?.m === "lease" && <LeaseSheet to={m.to} />}
      {m?.m === "sleep" && <SleepSheet />}
      {m?.m === "suggest" && <SuggestSheet key={m.tab || "suggest"} tab={m.tab} />}
      {m?.m === "connect" && <Connect {...m} />}
      {m?.m === "browse" && <RemoteFileBrowser key={m.path} path={m.path} highlight={m.highlight} />}
      {m?.m === "cliTerm" && <CliTermSheet uid={m.uid} account={m.account} cwd={m.cwd} title={m.title} />}
      {m?.m === "agent" && (
        <Sheet wide title={m.title || "Subagent"}>
          <AgentTranscript uid={m.uid} agent={m.agent} />
        </Sheet>
      )}
      {m?.m === "image" && <Plain at={m.src} uid={m.uid} />}
      {m?.m === "picture" && <Large uid={m.uid} n={m.n} />}
      {m?.m === "confirm" && (
        <Sheet
          title={m.title}
          foot={
            <>
              <span class="sp" />
              <Btn onClick={() => (modal.value = null)}>Cancel</Btn>
              <Btn
                kind={m.danger ? "danger" : "solid"}
                onClick={() => {
                  modal.value = null;
                  m.run();
                }}
              >
                {m.ok}
              </Btn>
            </>
          }
        >
          <p>{m.text}</p>
        </Sheet>
      )}
      <PromptSheet />
      <RemoteFolderPicker />
      {q && (
        <Sheet
          title={q.items.length === 1 ? q.items[0].title : "Please confirm"}
          close={() => {
            asks.value = null;
            q.done(false);
          }}
          foot={
            <>
              <span class="sp" />
              <Btn
                onClick={() => {
                  asks.value = null;
                  q.done(false);
                }}
              >
                Cancel
              </Btn>
              <Btn
                kind={q.danger ? "danger" : "solid"}
                onClick={() => {
                  asks.value = null;
                  q.done(true);
                }}
              >
                {q.ok || "Continue"}
              </Btn>
            </>
          }
        >
          {q.items.map((i) => (
            <div>
              {q.items.length > 1 && <b>{i.title}</b>}
              <p>{i.text}</p>
            </div>
          ))}
        </Sheet>
      )}
    </>
  );
}
