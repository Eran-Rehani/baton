import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Link, Session } from "../core/types.ts";
import { filmed } from "../core/filmed.ts";
import type { Changes } from "../core/git.ts";
import { Badge, Btn, Empty, Marks, Menu, Ring, Seg, Skel, State, Steps, useOnce } from "./bits.tsx";
import { Composer } from "./Composer.tsx";
import { CopyActs, CopyBar, CopyGone, copyTick } from "./Copies.tsx";
import { base, model, num, project, statusWord, tilde, usd, when } from "./format.ts";
import { FilmBar } from "./Film.tsx";
import { FindBar, finding } from "./Find.tsx";
import { Icon } from "./icons.tsx";
import { Role } from "./Lease.tsx";
import { machineName } from "./Remote.tsx";
import { PendingCard } from "./Pending.tsx";
import { putAway } from "./Select.tsx";
import { Diff, OnMac, Todos, Transcript, copy } from "./Transcript.tsx";
import { Load, isLong, tokens } from "./Cost.tsx";
import { picsOf } from "./Pictures.tsx";
import { JobStrip, TeamAsks, TeamStrip, WithAgents } from "./Team.tsx";
import { Term, running } from "./Terminal.tsx";
import {
  acc,
  act,
  active,
  askRecap,
  commands,
  go,
  goBack,
  guarded,
  ideas,
  inspector,
  isNative,
  isPhone,
  isRemote,
  keepInView,
  links,
  mayAct,
  modal,
  narrow,
  nativeJson,
  openCliTerminal,
  panel,
  panelW,
  quote,
  recapOf,
  revealPathOnMac,
  rpc,
  saveDownloadOnMac,
  sessions,
  split,
  sure,
  team,
  termAt,
  termFor,
  terminal,
  toast,
  trOf,
  view,
  isMacApp,
} from "./store.ts";

const KIND: Record<string, [string, string]> = {
  handoff: ["Handed off to", "Continues from"],
  goOn: ["Went on in", "Continues"],
  check: ["Checked by", "Checks"],
  branch: ["Branched into", "Branched from"],
  move: ["Moved to", "Moved from"],
  merge: ["Merged into", "Merged from"],
  synthesis: ["Combined in", "Combines"],
  ensemble: ["Compared with", "Compared with"],
  film: ["Video made in", "A video about"],
  team: ["", "Works for"],
};
/** Between two halves of a page. */
export const Grip = ({ box }: { box: { current: HTMLElement | null } }) => (
  <div
    class="grip mid"
    title="Drag to resize"
    onPointerDown={(e) => {
      const r = box.current!.getBoundingClientRect(),
        mv = (m: PointerEvent) => (split.value = Math.max(0.3, Math.min(0.7, (m.clientX - r.left) / r.width))),
        up = () => {
          removeEventListener("pointermove", mv);
          removeEventListener("pointerup", up);
          rpc("ui", { split: split.value }).catch(() => {});
        };
      e.preventDefault();
      addEventListener("pointermove", mv);
      addEventListener("pointerup", up);
    }}
  />
);
/** One session, or two next to each other. */
export function SessionView({ uid, second }: { uid: string; second?: string }) {
  const two = !!second && !isPhone,
    wide = panel.value === "term" ? "term" : "info",
    s = sessions.value.get(uid),
    box = useRef<HTMLElement>(null);
  return (
    <main
      ref={box}
      class={`view ses ${two ? "two" : inspector.value && !isPhone ? "with-i" : ""}`}
      style={{ "--split": `${split.value * 100}%`, "--panel": `${panelW.value[wide]}px` } as any}
    >
      <Pane key={uid} uid={uid} two={two} />
      {two && (
        <>
          <Grip box={box} />
          <Pane key={second} uid={second!} two />
        </>
      )}
      {!two && inspector.value && !isPhone && s && (
        <>
          <div
            class="grip side"
            title="Drag to resize"
            onPointerDown={(e) => {
              const right = box.current!.getBoundingClientRect().right,
                most = box.current!.clientWidth - 420,
                mv = (m: PointerEvent) =>
                  (panelW.value = { ...panelW.value, [wide]: Math.round(Math.max(240, Math.min(most, right - m.clientX))) }),
                up = () => {
                  removeEventListener("pointermove", mv);
                  removeEventListener("pointerup", up);
                  rpc("ui", { panelW: panelW.value }).catch(() => {});
                };
              e.preventDefault();
              addEventListener("pointermove", mv);
              addEventListener("pointerup", up);
            }}
          />
          <Inspector s={s} />
        </>
      )}
    </main>
  );
}
/** A conversation. "head" takes the place of the usual top, where it belongs to something else, such as an idea. */
export function Pane({ uid, two, head }: { uid: string; two: boolean; head?: ComponentChildren }) {
  const s = sessions.value.get(uid),
    mine = !two || active.value === uid,
    [edit, setEdit] = useState(false);
  // An answer that came while nobody was at the Mac stays unread; the first sign of life in front of it counts as reading.
  useEffect(() => {
    if (!s?.unread) return;
    const f = () => document.hasFocus() && rpc("read", { uid });
    addEventListener("pointermove", f, { once: true });
    addEventListener("keydown", f, { once: true });
    return () => {
      removeEventListener("pointermove", f);
      removeEventListener("keydown", f);
    };
  }, [s?.unread]);
  /** The other one stays alone. */
  const shut = () => {
    const v = view.value,
      other = v.v === "session" ? (v.uid === uid ? v.beside : v.uid) : undefined;
    if (other) go({ v: "session", uid: other });
  };
  const linked = (l: Link) => {
    const o = l.from === uid ? l.to : l.from,
      x = sessions.value.get(o);
    return x ? (
      <button type="button" key={l.id} onClick={() => go({ v: "session", uid: o })}>
        <span>{KIND[l.kind][l.from === uid ? 0 : 1]}</span>
        <Badge a={x.account} />
        <b dir="auto">{x.title}</b>
        <State s={x} />
      </button>
    ) : null;
  };
  const close = two && <Btn kind="quiet" icon="x" title="Close this side" onClick={shut} />;
  if (!s)
    return (
      <div class="ses-m" data-uid={uid}>
        <div class="bar" data-drag>
          {isPhone && <Btn kind="quiet" icon="back" title="Back" onClick={goBack} />}
          <span class="sp" />
          {close}
        </div>
        <Empty icon="other" title="This session is not in the list anymore" />
      </div>
    );
  // Its own agents have a place of their own below the conversation.
  const ls = links.value.filter((l) => (l.from === uid && l.kind !== "team") || l.to === uid),
    check = ls.find((l) => l.kind === "check" && l.to === uid),
    // Those that it was merged from can be many.
    many = ls.filter((l) => l.kind === "merge" && l.to === uid && sessions.value.has(l.from)),
    // With the numbers of the brief, which stay when one of them is deleted.
    parts = (s.ideas || []).flatMap((id, k) => {
      const i = ideas.value.get(id);
      return i ? [{ i, n: k + 1 }] : [];
    }),
    busy = s.status === "working" || s.status === "waiting",
    isFilm = !!filmed(links.value, uid),
    recap = recapOf(uid);
  const openTerm = () => openCliTerminal({ uid });
  const details = () => (two || narrow.value ? (modal.value = { m: "details", uid }) : (inspector.value = !inspector.value));
  const here = () => active.value !== uid && (active.value = uid);
  const endPriv = async () => {
    const hasPics = picsOf(uid).some((p) => p.state === "ok" && !p.gone);
    if (
      hasPics &&
      !(await sure(
        "Leave and wipe this private chat?",
        "The conversation, temporary folder, and all pictures here will be wiped permanently. Save any pictures you want to keep first.",
        "End & wipe",
        true,
      ))
    )
      return;
    act(rpc("privateEnd", { uid }), "Private chat wiped");
  };
  return (
    <div class={`ses-m ${mine ? "" : "aside"} ${s.private ? "priv-s" : ""}`} data-uid={uid} onMouseDownCapture={here} onFocusCapture={here}>
      {head ?? (
        <header class="bar" data-drag>
          {isPhone && <Btn kind="quiet" icon="back" title="Back" onClick={goBack} />}
          <div class="ttl">
            {s.private && <Icon n="lock" s={15} c="priv-i" />}
            <Badge a={s.account} />
            {edit && !s.private ? (
              <input
                class="field"
                autoFocus
                defaultValue={s.title}
                dir="auto"
                onBlur={(e) => {
                  setEdit(false);
                  const v = (e.target as any).value;
                  if (v !== s.title) act(rpc("rename", { uid, title: v }));
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") (e.target as any).blur();
                  if (e.key === "Escape") {
                    e.stopPropagation();
                    (e.target as any).value = s.title;
                    setEdit(false);
                  }
                }}
              />
            ) : (
              <h1 dir="auto" title={s.title} onDblClick={() => !s.private && setEdit(true)}>
                {s.title}
              </h1>
            )}
            <div class="sub">
              {s.private ? (
                <span class="priv-tag">
                  {s.account === "local" ? "Extra private · Local only" : `${acc(s.account)?.label || ""} · Temporary folder`}
                </span>
              ) : (
                !isPhone && (
                  <button
                    type="button"
                    title={s.place ? `${s.cwd} on ${machineName(s.place)}` : `Show ${tilde(s.copy?.gone ? s.project : s.cwd)}`}
                    onClick={() => (s.place ? go({ v: "machine", id: s.place }) : revealPathOnMac(s.copy?.gone ? s.project : s.cwd))}
                  >
                    {s.place && <b class="place">{machineName(s.place)} · </b>}
                    {project(s.project)}
                    {s.copy && ", separate copy"}
                  </button>
                )
              )}
              {!s.private && <Role s={s} />}
              <Marks s={s} />
              {busy || s.status === "error" ? (
                <span class={`sw ${s.status}`}>
                  <State s={s} />
                  {isPhone ? "" : s.status === "error" ? statusWord(s) : s.status === "waiting" ? "Needs you" : ""}
                </span>
              ) : null}
            </div>
          </div>
          <div class="acts">
            {s.private && mayAct.value && (
              <Btn sm kind="stop" icon="trash" title="End this private session and wipe everything" onClick={endPriv}>
                End & wipe
              </Btn>
            )}
            {check && s.status === "idle" && !s.private && (
              <Btn
                icon="back"
                onClick={async () => {
                  const u = await act(guarded((confirm) => rpc("sendBack", { uid, confirm })));
                  if (u) go({ v: "session", uid: u });
                }}
                title="Send this review to the agent that did the work"
              >
                Send back
              </Btn>
            )}
            {mayAct.value && !s.private && (
              <Btn
                kind={`quiet ${recap ? "on" : ""}`}
                icon="spark"
                busy={recap?.state === "busy"}
                title={recap?.state === "busy" ? "Summarizing…" : "Summarize since your last message"}
                onClick={() => askRecap(uid)}
              />
            )}
            {!isPhone && !two && !s.private && (
              <>
                <Btn
                  kind="quiet"
                  icon="shield"
                  title="Cross-check with another agent"
                  onClick={() => (modal.value = { m: "check", uid })}
                />
                <Btn
                  kind="quiet"
                  icon="handoff"
                  title="Hand off to another agent or a new session"
                  onClick={() => (modal.value = { m: "handoff", uid })}
                />
                {!isFilm && (
                  <Btn
                    kind="quiet"
                    icon="film"
                    title="Make this conversation into a 3b1b video"
                    onClick={() => (modal.value = { m: "film", uid })}
                  />
                )}
              </>
            )}
            <Menu
              button={<Btn kind="quiet" icon="more" title="More" />}
              items={() =>
                s.private
                  ? [
                      (isPhone || two) && { label: "Details", icon: "info", run: details },
                      { label: "Find in this conversation", icon: "search", run: () => (finding.value = uid) },
                      mayAct.value && "-",
                      mayAct.value && { label: "End & wipe", icon: "trash", danger: true, run: endPriv },
                    ]
                  : [
                      (isPhone || two) && { label: "Details", icon: "info", run: details },
                      (isPhone || two) && { label: "Cross-check", icon: "shield", run: () => (modal.value = { m: "check", uid }) },
                      (isPhone || two) && { label: "Hand off", icon: "handoff", run: () => (modal.value = { m: "handoff", uid }) },
                      mayAct.value &&
                        !isFilm &&
                        (isPhone || two) && { label: "Make a 3b1b video", icon: "film", run: () => (modal.value = { m: "film", uid }) },
                      (isPhone || two) && "-",
                      !isPhone && !two && { label: "Show another session beside it", icon: "columns", run: () => commands.split() },
                      { label: "Find in this conversation", icon: "search", run: () => (finding.value = uid) },
                      { label: "Rename", icon: "edit", run: () => setEdit(true) },
                      { label: s.pinned ? "Unpin" : "Pin", icon: "pin", run: () => act(rpc("pin", { uid, v: !s.pinned })) },
                      isMacApp && { label: "Keep in view", icon: "pip", on: s.inView, run: () => keepInView(s) },
                      !s.lead && { label: "Move to a folder…", icon: "folder", run: () => (modal.value = { m: "folder", uids: [uid] }) },
                      !s.copy?.gone && {
                        label: "Branch into a copy",
                        icon: "branch",
                        run: async () => {
                          const n = await act(guarded((confirm) => rpc("branch", { uid, confirm })));
                          if (n) go({ v: "session", uid: n });
                        },
                      },
                      "-",
                      s.owner !== "external" &&
                        !s.place &&
                        !s.copy?.gone &&
                        !isPhone &&
                        !!acc(s.account)?.terminal && {
                          label: "Open in Terminal",
                          icon: "term",
                          off: busy,
                          run: openTerm,
                        },
                      !isPhone && !s.place && !s.copy?.gone && { label: "Show in Finder", icon: "ext", run: () => revealPathOnMac(s.cwd) },
                      !isPhone && {
                        label: "Save as Markdown",
                        icon: "read",
                        run: async () => {
                          const r = await act(rpc("exportMd", { uid }));
                          if (!r) return;
                          if (typeof r === "string") toast(`Saved ${r}`);
                          else if (r.remote && r.text != null) {
                            if (isNative) {
                              const saved = await nativeJson<{ ok?: boolean; path?: string; error?: string }>("saveTextDownload", {
                                filename: r.name,
                                text: r.text,
                              });
                              if (saved?.error) toast(saved.error, "error");
                              else if (saved?.path) toast(`Saved ${r.name} to Downloads`);
                            } else {
                              const u = URL.createObjectURL(new Blob([r.text], { type: "text/markdown;charset=utf-8" })),
                                a = document.createElement("a");
                              a.href = u;
                              a.download = r.name;
                              a.click();
                              setTimeout(() => URL.revokeObjectURL(u), 2000);
                            }
                          }
                        },
                      },
                      !isPhone && { label: "Copy session ID", icon: "copy", run: () => copy(s.id) },
                      "-",
                      s.owner === "baton" &&
                        !busy && {
                          label: "Put to sleep",
                          icon: "moon",
                          run: () => act(rpc("release", { uid })),
                        },
                      {
                        label: "Mark as unread",
                        icon: "eye",
                        run: () => {
                          act(rpc("unread", { uid }));
                          go({ v: "now" });
                        },
                      },
                      {
                        label: s.archived ? "Restore" : "Archive",
                        icon: s.archived ? "undo" : "archive",
                        run: async () => {
                          if (s.archived) return void act(rpc("archive", { uid, v: false }));
                          const at = view.value;
                          if ((await putAway([s])) && view.value === at) two ? shut() : go({ v: "now" });
                        },
                      },
                      !isPhone &&
                        !s.lead && {
                          label: "Delete…",
                          icon: "trash",
                          danger: true,
                          run: () => (modal.value = { m: "delete", uids: [uid] }),
                        },
                    ]
              }
            />
            {!isPhone && !two && <Btn icon="side" kind={`quiet ${inspector.value ? "on" : ""}`} title="Details (⌘I)" onClick={details} />}
            {close}
          </div>
        </header>
      )}
      {s.private && (
        <div class="priv-bar">
          <Icon n="lock" s={13} />
          <span>
            {s.account === "local"
              ? "Extra private · disappearing chat: local models & PC pictures only. Not in the sidebar; wiped automatically when you leave — save any pictures or files first."
              : acc(s.account)?.provider === "acp"
                ? `Disappearing private chat: not in the sidebar or Baton history. ${acc(s.account)?.label} keeps a temporary local copy until you leave — save any pictures or files first.`
                : "Disappearing private chat: not in the sidebar, no local history, search index, or backups; wiped automatically when you leave — save any pictures or files first."}
          </span>
        </div>
      )}
      {(ls.length > 0 || s.from) && (
        <div class="links">
          {parts.length > 1 ? (
            <Menu
              align="left"
              cls="folders"
              button={
                <button type="button">
                  <span>Began as</span>
                  <Icon n="ideas" s={14} />
                  <b>
                    {parts.length} of your ideas, {parts.filter(({ i }) => i.stage === "done").length} done
                  </b>
                  <Icon n="chev" s={10} c="r90" />
                </button>
              }
              items={() =>
                parts.map(({ i, n }) => ({
                  label: `${n}. ${i.title}`,
                  icon: i.stage === "done" ? "done" : "circle",
                  sub: i.stage === "done" ? "Done" : i.stage === "away" ? "Put away" : "Not finished yet",
                  run: () => go({ v: "idea", id: i.id }),
                }))
              }
            />
          ) : s.from ? (
            <button type="button" onClick={() => go({ v: "idea", id: s.from! })}>
              <span>Began as your idea</span>
              <Icon n="ideas" s={14} />
              {ideas.value.has(s.from) && <b dir="auto">{ideas.value.get(s.from)!.title}</b>}
            </button>
          ) : null}
          {many.length > 2 && (
            <Menu
              align="left"
              cls="folders"
              button={
                <button type="button">
                  <span>Merged from</span>
                  <b>{many.length} sessions</b>
                  <Icon n="chev" s={10} c="r90" />
                </button>
              }
              items={() =>
                many.map((l) => {
                  const x = sessions.value.get(l.from)!;
                  return { label: x.title, sub: acc(x.account)?.label, run: () => go({ v: "session", uid: x.uid }) };
                })
              }
            />
          )}
          {ls.filter((l) => many.length < 3 || !many.includes(l)).map(linked)}
        </div>
      )}
      {finding.value === uid && <FindBar uid={uid} />}
      <OnMac.Provider value={!s.place}>
        <Transcript s={s} />
      </OnMac.Provider>
      {(s.pending.length > 0 || team(uid).some((k) => k.pending.length)) && (
        <div class="pend-w">
          {s.pending.map((p, n) => (
            <PendingCard key={p.id} s={s} p={p} keys={mine && n === 0} />
          ))}
          <TeamAsks s={s} keys={mine} />
        </div>
      )}
      <TeamStrip s={s} />
      <JobStrip s={s} />
      <FilmBar key={"film" + uid} s={s} />
      {s.copy && !s.copy.gone && !isPhone && <CopyBar key={"copy" + uid} s={s} />}
      {s.copy?.gone ? <CopyGone s={s} /> : mayAct.value && <Composer key={uid} s={s} quiet={!mine} />}
      {terminal.value && mine && !isPhone && !head && !s.private && (
        <Term
          key={uid}
          id={uid}
          spec={{ cwd: s.cwd, account: s.account, place: s.place }}
          title={tilde(s.cwd)}
          quote={(t) => quote(uid, t)}
          move={
            two || narrow.value
              ? undefined
              : () => {
                  termAt.value = "side";
                  terminal.value = false;
                  termFor.value = uid;
                  inspector.value = true;
                  panel.value = "term";
                  rpc("ui", { termAt: "side" }).catch(() => {});
                }
          }
          hide={() => (terminal.value = false)}
        />
      )}
    </div>
  );
}
/** A shell in the folder of the session, with the session's account. It goes on running while something else is shown. */
function TermTab({ s }: { s: Session }) {
  if (!running.value.has(s.uid) && termFor.value !== s.uid)
    return (
      <Empty icon="term" title="No terminal is open here">
        <Btn sm onClick={() => (termFor.value = s.uid)}>
          Open one in {tilde(s.cwd).split("/").at(-1)}
        </Btn>
      </Empty>
    );
  return (
    <Term
      key={s.uid}
      id={s.uid}
      full
      spec={{ cwd: s.cwd, account: s.account, place: s.place }}
      title={tilde(s.cwd)}
      quote={(t) => quote(s.uid, t)}
      move={() => {
        termAt.value = "below";
        panel.value = "info";
        terminal.value = true;
        rpc("ui", { termAt: "below" }).catch(() => {});
      }}
      hide={() => {
        termFor.value = null;
        panel.value = "info";
      }}
    />
  );
}
/** The side panel of a session; a sheet where the window is too narrow for it. */
export function Inspector({ s, sheet }: { s: Session; sheet?: boolean }) {
  const tab = s.private ? "info" : panel.value,
    set = (v: typeof tab) => {
      if (v === "term") termFor.value = s.uid;
      panel.value = v;
    },
    items = trOf(s.uid)?.items || [],
    todo = [...items].reverse().find((i) => i.k === "tool" && i.todos?.length) as any,
    files = new Map<string, [number, number]>();
  for (const i of items)
    if (i.k === "tool" && i.status === "ok")
      for (const f of i.files || []) {
        const c = files.get(f.path) || [0, 0];
        files.set(f.path, [c[0] + f.add, c[1] + f.del]);
      }
  const used = s.ctxMax ? s.ctxUsed / s.ctxMax : 0,
    tok = s.tokIn + s.tokOut + s.tokCacheR + s.tokCacheW;
  return (
    <aside class="insp">
      {!s.private && (
        <div class="insp-h" data-drag>
          <Seg
            value={tab}
            options={[
              ["info", "Details"],
              ["changes", "Changes"],
              ...(sheet || isPhone ? [] : ([["term", "Terminal"]] as ["term", string][])),
            ]}
            on={set}
          />
        </div>
      )}
      {tab === "changes" ? (
        <ChangesTab s={s} />
      ) : tab === "term" && !sheet && !isPhone ? (
        <TermTab s={s} />
      ) : (
        <div class="insp-b">
          {s.ctxMax > 0 && s.ctxUsed > 0 && (
            <section class="ctx">
              <Ring v={Math.max(1, used * 100)} s={46} w={5} tone={used > 0.85 ? "low" : ""} />
              <div title={`${num(s.ctxUsed)} of ${num(s.ctxMax)} tokens`}>
                <b>{used < 0.01 ? "<1" : Math.round(used * 100)}%</b>
                <span>context{isLong(s) ? `, ${tokens(s.ctxUsed)} tokens` : ""}</span>
              </div>
            </section>
          )}
          <Load s={s} />
          {todo && (
            <section>
              <h3>
                Tasks
                <span class="num">
                  {todo.todos.filter((t: any) => t.status === "completed").length} of {todo.todos.length}
                </span>
              </h3>
              <Steps todo={[todo.todos.filter((t: any) => t.status === "completed").length, todo.todos.length]} />
              <Todos list={todo.todos} />
            </section>
          )}
          {files.size > 0 && (
            <section>
              <h3>Edited</h3>
              <ul class="fl">
                {[...files]
                  .slice(-14)
                  .reverse()
                  .map(([p, c]) => (
                    <li>
                      <button
                        type="button"
                        title={p}
                        disabled={isPhone}
                        onClick={() => !s.place && revealPathOnMac(p.startsWith("/") ? p : `${s.cwd}/${p}`)}
                      >
                        {base(p)}
                      </button>
                      <span class="pm">
                        {c[0] > 0 && <i class="a">+{c[0]}</i>}
                        {c[1] > 0 && <i class="d">−{c[1]}</i>}
                      </span>
                    </li>
                  ))}
              </ul>
            </section>
          )}
          <section>
            <dl>
              <dt>Model</dt>
              <dd>
                {model(s.model) || "–"}
                {s.effort ? `, ${s.effort}` : ""}
              </dd>
              <dt>Folder</dt>
              <dd title={s.private ? "Temporary folder, wiped on end" : tilde(s.cwd)}>
                {s.private ? "Temporary (cleans itself)" : base(s.cwd)}
              </dd>
              {s.branch && s.branch !== "HEAD" && (
                <>
                  <dt>Branch</dt>
                  <dd>{s.branch}</dd>
                </>
              )}
              <dt>Started</dt>
              <dd>{when(s.created)}</dd>
              {s.turns > 0 && (
                <>
                  <dt>Requests</dt>
                  <dd title={s.tools ? `${s.tools} tool calls` : undefined}>{s.turns}</dd>
                </>
              )}
              {tok > 0 && (
                <>
                  <dt>Tokens</dt>
                  <dd title={s.tokCacheR ? `${Math.round((s.tokCacheR / tok) * 100)}% read from cache` : undefined}>{num(tok)}</dd>
                </>
              )}
              {s.cost != null && s.cost > 0 && (
                <>
                  <dt>API price</dt>
                  <dd title="At list prices, with the helpers inside this agent. Your plan is a flat fee.">{usd(s.cost)}</dd>
                </>
              )}
              <WithAgents s={s} />
              <dt>Runs in</dt>
              <dd title={s.owner === "external" ? `Process ${s.pid}` : undefined}>
                {s.owner === "baton" ? "Baton" : s.owner === "external" ? "Terminal" : "Asleep"}
              </dd>
              {s.grants && !isPhone && (
                <>
                  <dt>Accounts</dt>
                  <dd>
                    <button
                      type="button"
                      class="tl"
                      title="Ask again before this session uses your connected accounts"
                      onClick={() => act(rpc("ungrant", { uid: s.uid }), "Baton asks again")}
                    >
                      Take back {s.grants === 1 ? "the permission" : `${s.grants} permissions`}
                    </button>
                  </dd>
                </>
              )}
            </dl>
          </section>
          {s.private ? <PrivFiles s={s} /> : <NoteBox s={s} />}
        </div>
      )}
    </aside>
  );
}
function PrivFiles({ s }: { s: Session }) {
  const [list, , refresh] = useOnce<{ path: string; size: number; at: number }[]>(
    () => rpc("privateFiles", { uid: s.uid }),
    [s.uid, s.updated, s.status === "working"],
  );
  const saveOne = async (path: string) => {
    if (isPhone || isRemote.value) {
      const url = `/private-file/${encodeURIComponent(s.uid)}/${encodeURIComponent(path)}`;
      if (isRemote.value) {
        const saved = await saveDownloadOnMac(url, base(path));
        if (saved) toast(`Saved ${base(path)} to Downloads`);
        return;
      }
      const a = document.createElement("a");
      a.href = url;
      a.download = base(path);
      a.click();
      return;
    }
    const f = await act(rpc<string>("privateSaveFile", { uid: s.uid, path }));
    if (f) toast(`Saved ${base(f)} to Downloads`, "info", { label: "Show", run: () => revealPathOnMac(f) });
  };
  return (
    <section>
      <div class="row">
        <h3>Temporary files</h3>
        <span class="sp" />
        <Btn sm kind="quiet" icon="refresh" title="Refresh" onClick={refresh} />
      </div>
      {!list?.length ? (
        <p class="quiet">Nothing written yet. Files created here are wiped when you end the session unless you save them.</p>
      ) : (
        <ul class="fl">
          {list.map((f) => (
            <li key={f.path}>
              <span title={f.path}>{f.path}</span>
              <Btn sm kind="quiet" icon="download" title={isPhone ? "Download" : "Save to Downloads"} onClick={() => saveOne(f.path)} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
function NoteBox({ s }: { s: Session }) {
  const [v, set] = useState(s.note || ""),
    t = useRef<any>();
  useEffect(() => set(s.note || ""), [s.uid]);
  return (
    <section>
      <textarea
        class="field"
        rows={2}
        dir="auto"
        placeholder="Private note"
        value={v}
        onInput={(e) => {
          const x = (e.target as any).value;
          set(x);
          clearTimeout(t.current);
          t.current = setTimeout(() => rpc("annotate", { uid: s.uid, note: x }), 600);
        }}
      />
    </section>
  );
}
function ChangesTab({ s }: { s: Session }) {
  const [c, e, again] = useOnce<Changes>(
    () => rpc("changes", { uid: s.uid }),
    [s.uid, s.status === "working", s.copy?.gone, copyTick.value],
  );
  if (e) return <Empty icon="warn" title={e} />;
  if (!c) return <Skel />;
  if (!c.repo) return <Empty icon="branch" title={s.copy?.gone || "Not a Git repository"} />;
  const add = c.files.reduce((n, f) => n + f.add, 0),
    del = c.files.reduce((n, f) => n + f.del, 0);
  return (
    <div class="insp-b chg">
      <div class="chg-h">
        <span
          title={
            c.copy
              ? `Everything that was changed since the copy was made, committed or not, in ${tilde(c.repo)}`
              : `Uncommitted changes in ${tilde(c.repo)}, whoever made them`
          }
        >
          <Icon n="branch" s={13} />
          {c.branch}
          {c.ahead ? ` ↑${c.ahead}` : ""}
          {c.behind ? ` ↓${c.behind}` : ""}
        </span>
        <span class="pm">
          {add > 0 && <i class="a">+{num(add)}</i>}
          {del > 0 && <i class="d">−{num(del)}</i>}
        </span>
        <Btn sm kind="quiet" icon="refresh" title="Refresh" onClick={again} />
      </div>
      {c.copy && !isPhone && (
        <div class="row">
          <CopyActs uid={s.uid} />
        </div>
      )}
      {!c.files.length ? (
        <Empty
          icon="check"
          title={c.copy ? (s.copy?.in ? `Everything is in ${s.copy.in}` : "Nothing changed yet") : "Nothing uncommitted"}
        />
      ) : (
        <>
          {c.cut && <p class="hint">Large change: only a part is shown</p>}
          {c.files.map((f) => (
            <Diff key={f.path} f={f} open={false} />
          ))}
          {c.more ? <p class="quiet">{c.more} more</p> : null}
        </>
      )}
    </div>
  );
}
