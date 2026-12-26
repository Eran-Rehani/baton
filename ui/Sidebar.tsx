import { Fragment } from "preact";
import type { Session } from "../core/types.ts";
import { Badge, Btn, Marks, Menu, Since } from "./bits.tsx";
import { pctLeft, project, span } from "./format.ts";
import { Icon, Mark } from "./icons.tsx";
import { archived, away, filter, fold, group, isShut, nearEnd, sections, showAway, type Section } from "./list.ts";
import { machineName } from "./Remote.tsx";
import { SelectBar, folderMenu, leave, pick, pickAll, picked, picking, select, useLongPress } from "./Select.tsx";
import { SleepChip } from "./Sleep.tsx";
import {
  accounts,
  act,
  active,
  armedCount,
  beside,
  connections,
  expiring,
  go,
  ideaNews,
  indexing,
  isPhone,
  mayAct,
  modal,
  needs,
  palette,
  prefs,
  quotas,
  rpc,
  slow,
  systems,
  team,
  unread,
  view,
  type View,
} from "./store.ts";

const Nav = ({
  to,
  icon,
  label,
  short,
  n,
  tone,
}: {
  to: View["v"];
  icon: string;
  label: string;
  short?: string;
  n?: number;
  tone?: string;
}) => (
  <button
    type="button"
    class={`nav ${view.value.v === to || (to === "relay" && view.value.v === "ensemble") || (to === "systems" && view.value.v === "machine") || (to === "connections" && view.value.v === "connection") || (to === "ideas" && view.value.v === "idea") ? "on" : ""}`}
    title={label}
    aria-label={label}
    onClick={() => go({ v: to } as View)}
  >
    <Icon n={icon} s={17} />
    <small>{short || label}</small>
    {n ? <span class={`cnt ${tone || ""}`}>{n}</span> : null}
  </button>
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
/** A right click opens the menu that stands at the end of the row. */
const byRight = (e: MouseEvent) => {
  const m = (e.currentTarget as HTMLElement).querySelector<HTMLElement>(".menu-b");
  if (!m || isPhone || (e.target as HTMLElement).closest(".pop")) return;
  e.preventDefault();
  if (!m.parentElement!.querySelector(".pop")) m.click();
};
/** A session in the list. "sec": the section it stands in; an agent below its lead has none and cannot be selected on its own. */
export function Row({ s, sub, sec = "" }: { s: Session; sub?: boolean; sec?: string }) {
  const v = view.value,
    canSelect = !sub && !s.private,
    choose = picking.value && canSelect,
    on = choose && picked.value.has(s.uid),
    hold = useLongPress(() => select(s.uid, sec), isPhone && mayAct.value && canSelect && !picking.value);
  return (
    <div
      class={`row-s ${sub ? "sub" : ""} ${s.private ? "priv-r" : ""} ${choose ? "choose" : ""} ${on || (!choose && v.v === "session" && (v.uid === s.uid || v.beside === s.uid)) ? "on" : ""} ${s.unread ? "unread" : ""}`}
      onContextMenu={byRight}
    >
      <button
        type="button"
        class="hit-a"
        role={choose ? "checkbox" : undefined}
        aria-checked={choose ? on : undefined}
        onPointerDown={hold.onPointerDown}
        onPointerMove={hold.onPointerMove}
        onPointerUp={hold.onPointerUp}
        onPointerCancel={hold.onPointerCancel}
        onPointerLeave={hold.onPointerLeave}
        onContextMenu={(e) => isPhone && mayAct.value && canSelect && e.preventDefault()}
        onClick={(e) => {
          if (hold.swallow()) return;
          if (canSelect && !isPhone && (e.metaKey || e.shiftKey)) pick(sec, s.uid, e);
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
        <Badge a={s.account} />
        <span class="rt" dir="auto">
          {s.title}
        </span>
        <span class="rm">
          <Marks s={s} />
          <Since s={s} />
        </span>
      </button>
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
                  !sub && { label: "Move to a folder…", icon: "folder", run: () => (modal.value = { m: "folder", uids: [s.uid] }) },
                  !sub && { label: "Select (⌘ click)", icon: "check", run: () => select(s.uid, sec) },
                  "-",
                  {
                    label: "New session here",
                    icon: "plus",
                    run: () => (modal.value = { m: "new", cwd: s.copy?.gone ? s.project : s.cwd, account: s.account, place: s.place }),
                  },
                  !s.place && !s.copy?.gone && { label: "Show in Finder", icon: "ext", run: () => act(rpc("reveal", { path: s.cwd })) },
                  "-",
                  {
                    label: s.archived ? "Restore" : "Archive",
                    icon: s.archived ? "undo" : "archive",
                    run: () => act(rpc("archive", { uid: s.uid, v: !s.archived })),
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
export function Sidebar() {
  const warn = systems.value.filter((m) => m.state === "bad" || m.state === "warn").length,
    s = sections();
  return (
    <nav class="side" aria-label="Sessions">
      <div class="side-t" data-drag>
        <span class="brand">
          <Mark s={16} />
          Baton
          {indexing.value && <span class="spin" title="Reading the history of your agents" />}
        </span>
        <Btn sm kind="quiet" icon="spark" title="Suggestions & History (⇧⌘S)" onClick={() => (modal.value = { m: "suggest" })} />
        <SleepChip />
        <Btn sm kind="quiet" icon="search" title="Search (⌘K)" onClick={() => (palette.value = true)} />
        <Btn sm kind="quiet" icon="lock" title="New private session (⇧⌘N)" onClick={() => (modal.value = { m: "new", priv: true })} />
        <Btn sm kind="quiet" icon="plus" title="New session (⌘N)" onClick={() => (modal.value = { m: "new" })} />
      </div>
      <div class="navs">
        <Nav to="now" icon="now" label="Now" n={needs.value.length || unread.value.length} tone={needs.value.length ? "need" : "live"} />
        <Nav to="relay" icon="relay" label="Relay" n={armedCount.value} />
        <Nav to="capacity" icon="capacity" label="Capacity" />
        <Nav to="insights" icon="insights" label="Insights" />
        <Nav to="systems" icon="systems" label="Machines" n={warn} tone="warn" />
        <Nav
          to="connections"
          icon="connections"
          label="Connections"
          short="Connect"
          n={connections.value.filter((c) => c.on && c.state === "signin").length}
          tone="warn"
        />
        <Nav to="ideas" icon="ideas" label="Ideas" n={ideaNews.value} tone="live" />
      </div>
      <div class={`side-s ${away.value ? "arch" : ""}`}>
        {away.value ? (
          <>
            <Btn sm kind="quiet" icon="back" title="Back to the sessions" onClick={() => showAway(false)} />
            <b>Archive</b>
            <span class="sp" />
          </>
        ) : (
          <span class="side-sh">Sessions</span>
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
      <div class="side-l" onScroll={nearEnd}>
        <List s={s} head={false} />
      </div>
      {picking.value ? (
        <SelectBar />
      ) : (
        <div class="side-b">
          <button type="button" class="caps" title="Capacity" onClick={() => go({ v: "capacity" })}>
            {accounts.value
              .filter((a) => a.enabled && a.installed && quotas.value.find((q) => q.account === a.id)?.windows.length)
              .map((a) => {
                const q = quotas.value.find((x) => x.account === a.id)!,
                  w = q.windows.find((x) => x.id === q.binding),
                  v = w ? pctLeft(w.used) : null;
                return (
                  <span
                    title={
                      a.signedOut
                        ? `${a.label} is signed out`
                        : `${a.label}: ${v == null ? "unknown" : v + "% left"}${w?.resetsAt ? `, resets in ${span(w.resetsAt - slow.value)}` : ""}`
                    }
                  >
                    <i class={v != null && v <= 5 ? "bad" : v != null && v <= 20 ? "low" : ""} style={{ "--v": `${v ?? 0}%` } as any} />
                    <small class={a.signedOut ? "out" : a.id === expiring.value ? "next" : ""}>{a.badge}</small>
                  </span>
                );
              })}
          </button>
          <Btn
            sm
            kind={`quiet ${view.value.v === "settings" ? "on" : ""}`}
            icon="settings"
            title="Settings (⌘,)"
            onClick={() => go({ v: "settings" })}
          />
        </div>
      )}
    </nav>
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
    {!s.some((x) => x.n) && !indexing.value && <p class="quiet pad">{away.value ? "Nothing is archived" : "No sessions"}</p>}
  </>
);
const Sec = ({ x }: { x: Section }) => {
  const open = !isShut(x.key),
    uids = x.list.map((s) => s.uid),
    on = picking.value ? uids.filter((u) => picked.value.has(u)).length : 0,
    news = !open && x.list.some((s) => s.unread);
  return (
    <section class={`sec ${x.folder ? "fld" : ""}`}>
      <div class="sec-h" onContextMenu={byRight}>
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
            <Row s={s} sec={x.key} />
            {/* Its agents: while one of them is looked at, and always those that need the owner. */}
            {!picking.value &&
              team(s.uid)
                .filter((k) => k.status === "waiting" || within(s.uid))
                .map((k) => <Row key={k.uid} s={k} sub />)}
          </Fragment>
        ))}
      {open && x.folder && !x.list.length && <p class="quiet none">Empty</p>}
    </section>
  );
};
