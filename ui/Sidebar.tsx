// The left side of the Mac's window: the rail with the places and what is left of every account, and the list of sessions. The phone shows
// the same list on a page of its own.
import { Fragment } from "preact";
import { useRef } from "preact/hooks";
import type { Session } from "../core/types.ts";
import { Badge, Btn, Empty, Marks, Menu, Ring, Since, byRight, toneOf, useThumb } from "./bits.tsx";
import { model, pctLeft, plural, project, span, statusWord } from "./format.ts";
import { Icon, Mark } from "./icons.tsx";
import { archived, away, filter, fold, group, isShut, nearEnd, sections, showAway, unfold, unfolded, type Section } from "./list.ts";
import { carried, carry, over } from "./drag.tsx";
import { Slide } from "./look.ts";
import { machineName } from "./Remote.tsx";
import { HostPill } from "./RemoteHost.tsx";
import { Behind, SelectBar, folderMenu, leave, pick, pickAll, picked, picking, putAway, select, swipes, useLongPress } from "./Select.tsx";
import { SleepChip } from "./Sleep.tsx";
import { useSwipe } from "./touch.ts";
import { cmd } from "./keys.ts";
import {
  accounts,
  act,
  active,
  armedCount,
  beside,
  commands,
  connections,
  expiring,
  go,
  ideaNews,
  indexing,
  isBusy,
  isPhone,
  keepInView,
  leadUid,
  look,
  mayAct,
  modal,
  needs,
  overview,
  palette,
  prefs,
  quotas,
  revealPathOnMac,
  rpc,
  sideOpen,
  slow,
  systems,
  team,
  todoCount,
  todoLate,
  unread,
  view,
  type View,
  isMacApp,
} from "./store.ts";

/** Pages that belong to a place without having one of their own. */
const HOME: Partial<Record<View["v"], View["v"]>> = { ensemble: "relay", machine: "systems", connection: "connections", idea: "ideas" };
const Nav = ({
  to,
  icon,
  label,
  short,
  keys,
  n,
  tone,
}: {
  to: View["v"];
  icon: string;
  label: string;
  short?: string;
  keys: string;
  n?: number;
  tone?: string;
}) => {
  const on = (HOME[view.value.v] ?? view.value.v) === to;
  return (
    <button
      type="button"
      class={`nav ${on ? "on" : ""}`}
      title={label}
      data-keys={keys}
      aria-label={label}
      aria-current={on ? "page" : undefined}
      onClick={() => go({ v: to } as View)}
    >
      <Icon n={icon} s={19} />
      <small>{short || label}</small>
      {n ? (
        <span class={`cnt ${tone || ""}`} key={n}>
          {n}
        </span>
      ) : null}
    </button>
  );
};
/** What is left of every account, one gauge each. */
const Caps = () => (
  <button type="button" class="caps" aria-label="Capacity" onClick={() => go({ v: "capacity" })}>
    {accounts.value
      .filter((a) => a.enabled && a.installed && quotas.value.find((q) => q.account === a.id)?.windows.length)
      .map((a) => {
        const q = quotas.value.find((x) => x.account === a.id)!,
          w = q.windows.find((x) => x.id === q.binding),
          v = w ? pctLeft(w.used) : null,
          next = a.id === expiring.value;
        return (
          <span
            key={a.id}
            class={`k-${a.color}`}
            title={
              a.signedOut
                ? `${a.label} is signed out`
                : `${a.label}: ${v == null ? "unknown" : v + "% left"}${w?.resetsAt ? `, resets in ${span(w.resetsAt - slow.value)}` : ""}${next ? "\nUse this first, it expires soonest" : ""}`
            }
          >
            <Ring v={a.signedOut ? null : v} s={31} w={3} tone={toneOf(v, prefs.value?.reserve[a.id]?.week)} stale={w?.stale} />
            <small class={a.signedOut ? "out" : next ? "next" : ""}>{a.badge}</small>
          </span>
        );
      })}
  </button>
);
/** The rail at the left edge of the window. */
export function Rail() {
  const box = useRef<HTMLDivElement>(null),
    warn = systems.value.filter((m) => m.state === "bad" || m.state === "warn").length,
    asks = needs.value.length;
  useThumb(box);
  return (
    <nav class="rail" aria-label="Places">
      <div class="rail-t" data-drag>
        <Mark s={19} />
      </div>
      <div class="navs" ref={box}>
        <Nav to="now" icon="now" label="Now" keys="⌘1" n={asks || unread.value.length} tone={asks ? "need" : "live"} />
        <Nav to="relay" icon="relay" label="Relay" keys="⌘2" n={armedCount.value} />
        <Nav to="capacity" icon="capacity" label="Capacity" keys="⌘3" />
        <Nav to="insights" icon="insights" label="Insights" keys="⌘4" />
        <Nav to="systems" icon="systems" label="Machines" keys="⌘5" n={warn} tone="warn" />
        <Nav
          to="connections"
          icon="connections"
          label="Connections"
          short="Connect"
          keys="⌘6"
          n={connections.value.filter((c) => c.on && c.state === "signin").length}
          tone="warn"
        />
        <Nav to="ideas" icon="ideas" label="Ideas" keys="⌘7" n={ideaNews.value} tone="live" />
        <Nav to="todo" icon="todo" label="To do" keys="⌘8" n={todoCount.value} tone={todoLate.value ? "need" : ""} />
      </div>
      <span class="sp" data-drag />
      <Caps />
      <div class="rail-b">
        <SleepChip />
        <Btn
          sm
          kind={`quiet ${view.value.v === "settings" ? "on" : ""}`}
          icon="settings"
          title="Settings (⌘,)"
          onClick={() => go({ v: "settings" })}
        />
      </div>
    </nav>
  );
}
/** Shows the list or puts it away. It stands beside the list and not in it, so that it is there for both. */
export const SideToggle = () => (
  <Btn
    sm
    kind="quiet side-x"
    icon="list"
    title={`${sideOpen.value ? "Hide" : "Show"} the sessions (⌃⌘S)`}
    onClick={() => commands.sidebar()}
  />
);
/** A click opens a session; with two on the screen it takes the place of the one in use. With ⌥ it opens next to it. */
export function openRow(uid: string, e?: MouseEvent) {
  const v = view.value;
  if (e?.altKey) return beside(uid);
  if (v.v !== "session" || !v.beside || isPhone) return go({ v: "session", uid });
  if (uid === v.uid || uid === v.beside) return void (active.value = uid);
  go(active.value === v.beside ? { ...v, beside: uid } : { ...v, uid });
  active.value = uid;
}
/** Is this session, or one of its agents, on the screen? */
const within = (uid: string) => {
  const v = view.value;
  return v.v === "session" && [v.uid, v.beside].some((u) => u && (u === uid || team(uid).some((k) => k.uid === u)));
};
/** The line below the title: what it does now. The phone has room for one in every row, and says where it belongs. */
function second(s: Session): [text: string, need?: boolean] | null {
  if (s.status === "waiting" || s.status === "error") return [statusWord(s), true];
  if (s.status === "working" || s.status === "starting") return [statusWord(s)];
  const at = team(s.uid).filter(isBusy).length;
  if (at) return [`${plural(at, "agent")} at work`];
  if (!isPhone) return null;
  return [[s.private ? "Private" : project(s.project), s.place ? machineName(s.place) : "", model(s.model)].filter(Boolean).join(" · ")];
}
/** A session in the list. "sec": the section it stands in; an agent below its lead has none and cannot be selected on its own. */
export function Row({
  s,
  sub,
  sec = "",
  at,
  kids,
}: {
  s: Session;
  sub?: boolean;
  sec?: string;
  /** Its name for Slide. */ at?: string;
  /** It has agents: how many, and whether all of them stand below it. */ kids?: { n: number; open: boolean };
}) {
  const v = view.value,
    line = !sub && (isPhone || look.value.rows !== "compact") ? second(s) : null,
    canSelect = !sub && !s.private,
    choose = picking.value && canSelect,
    on = choose && picked.value.has(s.uid),
    hold = useLongPress(() => select(s.uid, sec), isPhone && mayAct.value && canSelect && !picking.value),
    row = useRef<HTMLDivElement>(null),
    face = useRef<HTMLButtonElement>(null),
    swipe = isPhone && mayAct.value && canSelect && !choose;
  useSwipe(row, face, swipe, swipes(s));
  const press = {
    onPointerDown: hold.onPointerDown,
    onPointerMove: hold.onPointerMove,
    onPointerUp: hold.onPointerUp,
    onPointerCancel: hold.onPointerCancel,
    onPointerLeave: hold.onPointerLeave,
    onContextMenu: (e: MouseEvent) => isPhone && mayAct.value && canSelect && e.preventDefault(),
  };
  return (
    <div
      ref={row}
      class={`row-s ${swipe ? "swp" : ""} ${sub ? "sub" : ""} ${s.private ? "priv-r" : ""} ${choose ? "choose" : ""} ${on || (!choose && v.v === "session" && (v.uid === s.uid || v.beside === s.uid)) ? "on" : ""} ${s.unread ? "unread" : ""} ${carried.value?.includes(s.uid) ? "gone" : ""}`}
      data-key={at}
      data-uid={s.uid}
      onContextMenu={(e) => byRight(e, e.currentTarget)}
    >
      <button
        ref={face}
        type="button"
        class="hit-a"
        role={choose ? "checkbox" : undefined}
        aria-checked={choose ? on : undefined}
        {...press}
        onClick={(e) => {
          if (hold.swallow()) return;
          if (canSelect && !isPhone && (cmd(e) || e.shiftKey)) pick(sec, s.uid, e);
          else if (choose) pick(sec, s.uid, e);
          else openRow(s.uid, e);
        }}
        title={[
          s.title,
          s.private ? "Private session · wiped on end" : `${project(s.project)}${s.place ? ` on ${machineName(s.place)}` : ""}`,
          s.status === "working" || s.status === "waiting" ? s.statusText : "",
        ]
          .filter(Boolean)
          .join("\n")}
      >
        {choose && <span class="bx">{on && <Icon n="check" s={11} />}</span>}
        {s.private ? <Icon n="lock" s={14} c="priv-i" /> : null}
        <Badge a={s.account} fan={choose ? undefined : kids} />
        {s.uid === leadUid.value && (
          <span class="crown" title="Holds the research lead">
            <Icon n="lead" s={15} />
          </span>
        )}
        <span class="rb">
          <span class="rt" dir="auto">
            {s.title}
          </span>
          {line && (
            <span class={`rs ${line[1] ? "need" : ""}`} dir="auto">
              {line[0]}
            </span>
          )}
        </span>
        <span class="rm">
          <Marks s={s} />
          <Since s={s} />
        </span>
      </button>
      {swipe && <Behind s={s} />}
      {/* It lies over the badge, which shows what it does. Selecting, holding and carrying go on as on the rest of the row. */}
      {kids && !choose && (
        <button
          type="button"
          class="kids"
          aria-expanded={kids.open}
          aria-label={`${kids.open ? "Hide" : "Show"} its ${plural(kids.n, "agent")}`}
          {...press}
          onClick={(e) => {
            if (hold.swallow()) return;
            if (canSelect && !isPhone && (cmd(e) || e.shiftKey)) pick(sec, s.uid, e);
            else unfold(s.uid, !kids.open);
          }}
        />
      )}
      {!choose && (
        <Menu
          button={
            <button type="button" class="dots" title="More">
              <Icon n="more" s={14} />
            </button>
          }
          items={() =>
            s.private
              ? [
                  mayAct.value && {
                    label: "End & wipe",
                    icon: "trash",
                    danger: true,
                    run: () => act(rpc("privateEnd", { uid: s.uid }), "Private session wiped"),
                  },
                ]
              : [
                  !isPhone &&
                    v.v === "session" &&
                    v.uid !== s.uid &&
                    v.beside !== s.uid && { label: "Open beside (⌥ click)", icon: "columns", run: () => beside(s.uid) },
                  !s.archived && {
                    label: s.pinned ? "Unpin" : "Pin",
                    icon: "pin",
                    run: () => act(rpc("pin", { uid: s.uid, v: !s.pinned })),
                  },
                  isMacApp && !s.archived && { label: "Keep in view", icon: "pip", on: s.inView, run: () => keepInView(s) },
                  !sub && { label: "Move to a folder…", icon: "folder", run: () => (modal.value = { m: "folder", uids: [s.uid] }) },
                  !sub && { label: "Select (⌘ click)", icon: "check", run: () => select(s.uid, sec) },
                  "-",
                  {
                    label: "New session here",
                    icon: "plus",
                    run: () => (modal.value = { m: "new", cwd: s.copy?.gone ? s.project : s.cwd, account: s.account, place: s.place }),
                  },
                  !s.place && !s.copy?.gone && { label: "Show in Finder", icon: "ext", run: () => revealPathOnMac(s.cwd) },
                  "-",
                  {
                    label: s.archived ? "Restore" : "Archive",
                    icon: s.archived ? "undo" : "archive",
                    run: () => (s.archived ? act(rpc("archive", { uid: s.uid, v: false })) : putAway([s])),
                  },
                  !sub && { label: "Delete…", icon: "trash", danger: true, run: () => (modal.value = { m: "delete", uids: [s.uid] }) },
                ]
          }
        />
      )}
    </div>
  );
}
export const Filter = () => {
  const f = filter.value;
  return (
    <Menu
      button={<Btn sm kind={`quiet ${f ? "on" : ""}`} icon="filter" title="Filter and group" />}
      items={() => [
        mayAct.value && !isPhone && { label: "New folder…", icon: "folder", run: () => (modal.value = { m: "folder", uids: [] }) },
        away.value
          ? { label: "Back to the sessions", icon: "sessions", run: () => showAway(false) }
          : { label: `Archive (${archived.value.length})`, icon: "archive", off: !archived.value.length, run: () => showAway(true) },
        "-",
        { label: "All agents", on: !f, run: () => (filter.value = "") },
        ...accounts.value
          .filter((a) => a.enabled && a.installed)
          .map((a) => ({ label: a.label, on: f === a.id, run: () => (filter.value = f === a.id ? "" : a.id) })),
        "-",
        { label: "By date", on: group.value === "time", run: () => (group.value = "time") },
        { label: "By project", on: group.value === "project", run: () => (group.value = "project") },
        "-",
        {
          label: "Automated runs",
          on: prefs.value?.showAutomated,
          run: () => rpc("prefs", { showAutomated: !prefs.value?.showAutomated }),
        },
      ]}
    />
  );
};
/** All agents of a session stand below it: as the owner has set it, and else while it or one of them is looked at. */
const opened = (uid: string) => unfolded.value[uid] ?? within(uid);
/** Those that stand there. One that needs the owner always does. */
const below = (uid: string) => {
  const all = opened(uid);
  return team(uid).filter((k) => all || k.status === "waiting");
};
/** What stands where in the list, for the movement when it changes. */
const orderOf = (l: Section[]) =>
  l
    .map((x) => {
      if (isShut(x.key)) return `${x.key}-`;
      const rows = x.list.slice(0, x.n).map((s) => [s.uid, ...(picking.value ? [] : below(s.uid).map((k) => k.uid))]);
      return `${x.key}+${rows}`;
    })
    .join("|") + (away.value ? "~" : "");
export function Sidebar() {
  const s = sections();
  return (
    <aside class="side" aria-label="Sessions">
      <div class="side-t" data-drag>
        <h2>
          Sessions
          {indexing.value && <span class="spin" title="Reading the history of your agents" />}
        </h2>
        <span class="sp" />
        {mayAct.value && (
          <Btn
            sm
            kind={`quiet ${view.value.v === "overview" ? "on" : ""}`}
            icon="read"
            busy={overview.value.state === "busy"}
            title="Summary of recent sessions"
            onClick={() => commands.overview()}
          />
        )}
        <Btn sm kind="quiet" icon="spark" title="Suggestions & History (⇧⌘S)" onClick={() => (modal.value = { m: "suggest" })} />
        <Btn sm kind="quiet" icon="lock" title="New private session (⇧⌘N)" onClick={() => (modal.value = { m: "new", priv: true })} />
        <Btn sm kind="quiet" icon="plus" title="New session (⌘N)" onClick={() => (modal.value = { m: "new" })} />
      </div>
      <div class={`side-s ${away.value ? "arch" : ""}`}>
        {away.value ? (
          <>
            <Btn sm kind="quiet" icon="back" title="Back to the sessions" onClick={() => showAway(false)} />
            <b>Archive</b>
            <span class="sp" />
          </>
        ) : (
          <button type="button" class="srch" aria-label="Search" onClick={() => (palette.value = true)}>
            <Icon n="search" s={14} />
            Search
            <kbd>⌘K</kbd>
          </button>
        )}
        <Btn
          sm
          kind={`quiet ${picking.value ? "on" : ""}`}
          title={picking.value ? "Done selecting (Esc)" : "Select sessions"}
          onClick={() => (picking.value ? leave() : select())}
        >
          {picking.value ? "Done" : "Select"}
        </Btn>
        <Filter />
      </div>
      <Slide class="side-l" order={orderOf(s)} onScroll={nearEnd} onPointerDown={carry}>
        <List s={s} head={false} />
      </Slide>
      {picking.value ? (
        <SelectBar />
      ) : (
        <div class="side-b">
          <HostPill />
        </div>
      )}
    </aside>
  );
}
/** The list in its sections, or the archive. The phone shows the same one on a page. */
export const List = ({ s, head = true }: { s: Section[]; head?: boolean }) => (
  <>
    {head && away.value && (
      <div class="arch">
        <Btn sm kind="quiet" icon="back" title="Back to the sessions" onClick={() => showAway(false)} />
        <b>Archive</b>
      </div>
    )}
    {s.map((x) => (
      <Sec key={x.key} x={x} />
    ))}
    {!s.some((x) => x.n) &&
      !indexing.value &&
      (filter.value || away.value ? (
        <p class="quiet pad">{away.value ? "Nothing is archived" : "No sessions"}</p>
      ) : (
        <Empty icon="sessions" title="No sessions yet">
          {isPhone ? "Start one with +" : "Start one with ⌘N. What your agents did before appears here by itself."}
        </Empty>
      ))}
  </>
);
const Sec = ({ x }: { x: Section }) => {
  const open = !isShut(x.key),
    uids = x.list.map((s) => s.uid),
    on = picking.value ? uids.filter((u) => picked.value.has(u)).length : 0,
    news = !open && x.list.some((s) => s.unread);
  return (
    <section
      class={`sec ${x.folder ? "fld" : ""} ${over.value?.key === x.key && over.value.to !== "page" ? "take" : ""}`}
      data-sec={x.key}
      data-drop={x.folder || (x.key === "pinned" ? "pin" : !away.value && x.key.startsWith("g:") ? "out" : undefined)}
    >
      <div class="sec-h" data-key={`h:${x.key}`} onContextMenu={(e) => byRight(e, e.currentTarget)}>
        <button type="button" aria-expanded={open} onClick={() => fold(x.key)}>
          {x.folder && <Icon n="folder" s={14} />}
          <span dir="auto">{x.title}</span>
          {x.folder && <small>{x.list.length || ""}</small>}
          {news && <span class="dot new" title="New answer" />}
          <Icon n="chev" s={10} c={open ? "r90" : ""} />
        </button>
        {picking.value
          ? uids.length > 0 && (
              <button type="button" class="tl" onClick={() => pickAll(uids)}>
                {on === uids.length ? "None" : on ? `${on} of ${uids.length}` : "All"}
              </button>
            )
          : x.folder &&
            mayAct.value &&
            !isPhone && (
              <Menu
                button={
                  <button type="button" class="dots" title="Folder">
                    <Icon n="more" s={14} />
                  </button>
                }
                items={() => folderMenu(x.folder!, x.list)}
              />
            )}
      </div>
      {open &&
        x.list.slice(0, x.n).map((s) => (
          <Fragment key={s.uid}>
            {/* A folder can hold what stands above as well, so there the name of the row has the folder in it. */}
            <Row
              s={s}
              sec={x.key}
              at={x.folder ? `${x.key}:${s.uid}` : s.uid}
              kids={team(s.uid).length ? { n: team(s.uid).length, open: opened(s.uid) } : undefined}
            />
            {!picking.value && below(s.uid).map((k) => <Row key={k.uid} s={k} sub at={`${x.key}:${k.uid}`} />)}
          </Fragment>
        ))}
      {open && x.folder && !x.list.length && <p class="quiet none">Empty</p>}
    </section>
  );
};
