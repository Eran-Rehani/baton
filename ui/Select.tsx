// Several sessions at once: how they are selected in the list, the bar with what can be done with them, and the owner's folders.
import { batch, effect, signal } from "@preact/signals";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Session } from "../core/types.ts";
import { Btn } from "./bits.tsx";
import { Sheet } from "./Dialogs.tsx";
import { plural } from "./format.ts";
import { Icon } from "./icons.tsx";
import { away, everyone, filter, isShut, fold, rows, showAway } from "./list.ts";
import { closeRow } from "./touch.ts";
import { act, asks, folders, go, isBusy, isPhone, list, modal, palette, rpc, sessions, sure, team, toast, view } from "./store.ts";

export const picking = signal(false),
  picked = signal<Set<string>>(new Set());
/** Where a selection with ⇧ begins: the row, because a session can stand in two sections. */
let from: [section: string, uid: string] | null = null;
/** Begins to select, perhaps with this one. */
export function select(uid?: string, section = "") {
  batch(() => {
    picking.value = true;
    picked.value = new Set(uid ? [uid] : []);
  });
  from = uid ? [section, uid] : null;
}
export function leave() {
  batch(() => {
    picking.value = false;
    picked.value = new Set();
  });
  from = null;
}
/** A click on a row. With ⇧ everything from the last one to this one; the first click with ⌘ or ⇧ adds to the session that is open, as in Mail. */
export function pick(section: string, uid: string, e?: MouseEvent) {
  const l = rows(),
    at = (r: [string, string]) => l.findIndex(([s, u]) => s === r[0] && u === r[1]);
  if (!picking.value) {
    const v = view.value,
      open = v.v === "session" ? l.find(([, u]) => u === v.uid) : undefined;
    if (!open || open[1] === uid) return select(uid, section);
    select(open[1], open[0]);
  }
  const s = new Set(picked.value),
    a = from ? at(from) : -1,
    b = at([section, uid]);
  if (e?.shiftKey && a >= 0 && b >= 0) for (const [, u] of l.slice(Math.min(a, b), Math.max(a, b) + 1)) s.add(u);
  else {
    if (!s.delete(uid)) s.add(uid);
    from = [section, uid];
  }
  picked.value = s;
}
/** All of them, or none if all are selected already. */
export function pickAll(l: string[]) {
  const s = new Set(picked.value),
    all = l.every((u) => s.has(u));
  for (const u of l) all ? s.delete(u) : s.add(u);
  picked.value = s;
}
/** Only what the list shows counts: a filter that was set meanwhile hides nothing that would be deleted all the same. */
const chosen = (): Session[] => {
  const l = new Set(isPhone && view.value.v === "now" ? list.value.map((s) => s.uid) : everyone());
  return [...picked.value].filter((u) => l.has(u)).map((u) => sessions.value.get(u)!);
};
effect(() => {
  if (!picking.value) return;
  // Before the message field sees it, where Escape stops the agent.
  const k = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || modal.value || asks.value || palette.value || document.querySelector(".pop:not(.out)")) return;
    e.preventDefault();
    e.stopPropagation();
    leave();
  };
  document.addEventListener("keydown", k, true);
  return () => document.removeEventListener("keydown", k, true);
});
effect(() => {
  if (isPhone && view.value.v !== "sessions" && view.value.v !== "now" && picking.peek()) leave();
});

const HOLD_MS = 450,
  MOVE_PX = 10;
/**
 * Touch/pointer long-press to enter selection mode on the phone.
 * Cancels on scroll or finger movement (>10 px), and swallows the trailing click so releasing the finger keeps the row selected.
 */
export function useLongPress(onHold: () => void, enabled: boolean) {
  const ref = useRef({ t: 0 as any, x: 0, y: 0, held: false, eat: 0 }),
    holdRef = useRef(onHold);
  holdRef.current = onHold;
  const stop = () => {
    if (!ref.current.t) return;
    clearTimeout(ref.current.t);
    ref.current.t = 0;
    window.removeEventListener("scroll", stop, true);
  };
  useEffect(() => stop, []);
  useEffect(() => {
    if (!enabled) stop();
  }, [enabled]);
  const end = () => {
    stop();
    if (ref.current.held) {
      ref.current.held = false;
      ref.current.eat = Date.now() + 400;
    }
  };
  return {
    onPointerDown: (e: PointerEvent) => {
      ref.current.eat = 0;
      if (!enabled || e.button !== 0 || !e.isPrimary) return;
      stop();
      ref.current.x = e.clientX;
      ref.current.y = e.clientY;
      ref.current.held = false;
      window.addEventListener("scroll", stop, { capture: true, passive: true });
      ref.current.t = setTimeout(() => {
        ref.current.t = 0;
        window.removeEventListener("scroll", stop, true);
        ref.current.held = true;
        try {
          navigator.vibrate?.(10);
        } catch {}
        holdRef.current();
      }, HOLD_MS);
    },
    onPointerMove: (e: PointerEvent) => {
      if (ref.current.t && Math.hypot(e.clientX - ref.current.x, e.clientY - ref.current.y) > MOVE_PX) stop();
    },
    onPointerUp: end,
    onPointerCancel: end,
    onPointerLeave: end,
    /** True if this click came right after a long press and should be ignored. */
    swallow: () => {
      if (!ref.current.held && Date.now() >= ref.current.eat) return false;
      ref.current.held = false;
      ref.current.eat = 0;
      return true;
    },
  };
}

// ---------------------------------------------------------------- what can be done with them
/** It, or one of its agents. */
export const atWork = (s: Session) => isBusy(s) || team(s.uid).some(isBusy);
/** Into the archive, except for those that work: they would be out of sight while they ask for something. True when something went there. */
export async function putAway(l: Session[]): Promise<boolean> {
  const go = l.filter((s) => !atWork(s)),
    uids = go.map((s) => s.uid),
    pins = go.filter((s) => s.pinned).map((s) => s.uid),
    stay = l.length - go.length;
  if (!go.length) {
    toast(stay === 1 ? "It is still at work, so it stays" : "They are still at work, so they stay", "warn");
    return false;
  }
  const done = await act(async () => {
    await rpc("archive", { uids, v: true });
    leave();
    toast(`${plural(go.length, "session")} archived${stay ? `. ${stay} still at work, not archived` : ""}`, "info", {
      label: "Undo",
      run: () =>
        act(async () => {
          await rpc("archive", { uids, v: false });
          for (const uid of pins) await rpc("pin", { uid, v: true });
        }),
    });
    return true;
  });
  return !!done;
}
/** Phone: the buttons behind a row of the list, and what is done when it is drawn far. Nothing here cannot be undone. */
export const swipes = (s: Session) => ({
  right: 156,
  far: () => void (s.archived ? act(rpc("archive", { uid: s.uid, v: false })) : putAway([s])),
  left: () => void act(rpc(s.unread ? "read" : "unread", { uid: s.uid })),
});
export const Behind = ({ s }: { s: Session }) => (
  <div class="swp-a">
    <button type="button" class="red" tabIndex={-1} onClick={swipes(s).left}>
      <Icon n={s.unread ? "check" : "eye"} s={20} />
      {s.unread ? "Read" : "Unread"}
    </button>
    <span class="sp" />
    <button
      type="button"
      class="pin"
      tabIndex={-1}
      onClick={() => {
        closeRow();
        act(rpc("pin", { uid: s.uid, v: !s.pinned }));
      }}
    >
      <Icon n="pin" s={20} />
      {s.pinned ? "Unpin" : "Pin"}
    </button>
    <button
      type="button"
      class="arc"
      tabIndex={-1}
      onClick={() => {
        closeRow();
        swipes(s).far();
      }}
    >
      <Icon n={s.archived ? "undo" : "archive"} s={20} />
      {s.archived ? "Restore" : "Archive"}
    </button>
  </div>
);
const restore = (l: Session[]) =>
  act(async () => {
    await rpc("archive", { uids: l.map((s) => s.uid), v: false });
    leave();
    toast(`${plural(l.length, "session")} restored`);
  });
const Act = ({ icon, label, off, title, danger, run }: any) => (
  <button type="button" class={danger ? "danger" : ""} disabled={off} title={title} onClick={run}>
    <Icon n={icon} s={isPhone ? 21 : 17} />
    <small>{label}</small>
  </button>
);
/** Stands below the list while sessions are selected. */
export function SelectBar() {
  const onNow = isPhone && view.value.v === "now",
    l = chosen(),
    uids = l.map((s) => s.uid),
    all = onNow ? [] : everyone(),
    full = all.length > 0 && all.every((u) => picked.value.has(u));
  return (
    <div class="selb" role="toolbar" aria-label="Selected sessions">
      <header>
        <b>{l.length ? `${l.length} selected` : "Select sessions"}</b>
        <span class="sp" />
        {onNow ? (
          <button
            type="button"
            class="tl"
            onClick={() => {
              showAway(false);
              filter.value = "";
              go({ v: "sessions" });
            }}
          >
            All sessions
          </button>
        ) : (
          <button type="button" class="tl" onClick={() => pickAll(all)}>
            {full ? "None" : "All"}
          </button>
        )}
        <Btn sm kind="quiet" icon="x" title={isPhone ? "Done" : "Done (Esc)"} onClick={leave} />
      </header>
      <div>
        <Act
          icon="folder"
          label="Folder"
          title="Put them into a folder of this list"
          off={!l.length}
          run={() => (modal.value = { m: "folder", uids })}
        />
        {!onNow && away.value ? (
          <Act icon="undo" label="Restore" title="Take them out of the archive" off={!l.length} run={() => restore(l)} />
        ) : (
          <Act icon="archive" label="Archive" title="Out of the list, but not deleted" off={!l.length} run={() => putAway(l)} />
        )}
        <Act
          icon="merge"
          label="Merge"
          title={l.length < 2 ? "Select at least two" : "One new session goes on with all of them"}
          off={l.length < 2}
          run={() => (modal.value = { m: "join", uids })}
        />
        {!isPhone && (
          <Act icon="trash" label="Delete" title="Delete them" danger off={!l.length} run={() => (modal.value = { m: "delete", uids })} />
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- folders
const sorted = () => [...folders.value].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
/** Puts sessions into a folder, makes one, or gives it another name. */
export function FolderSheet({ uids, id }: { uids: string[]; id?: string }) {
  const l = uids.flatMap((u) => sessions.value.get(u) ?? []),
    old = folders.value.find((f) => f.id === id),
    known = new Set(folders.value.map((f) => f.id)),
    // Where all of them lie already; undefined when they lie in different places.
    at = l.length && l.every((s) => s.folder === l[0].folder) ? l[0].folder : undefined,
    some = l.some((s) => known.has(s.folder || "")),
    [name, set] = useState(old?.name || ""),
    off = () => (modal.value = null);
  const put = async (p: { folder?: string; name?: string }) => {
    const r = await act(rpc("folderPut", { ...p, uids: uids.length ? uids : undefined }));
    if (r === undefined) return;
    off();
    leave();
    if (r && isShut(`f:${r}`)) fold(`f:${r}`);
    if (!l.length) return;
    const to = p.name?.trim() || folders.value.find((f) => f.id === r)?.name,
      n = plural(l.length, "session");
    toast(r ? `${n} moved to “${to}”` : `${n} taken out of ${l.length === 1 ? "the folder" : "their folders"}`);
  };
  const save = async () => {
    if (!name.trim()) return;
    if (!old) return put({ name });
    if ((await act(rpc("folderRename", { id, name }).then(() => true))) === true) off();
  };
  return (
    <Sheet
      title={old ? "Rename folder" : l.length ? `Move ${plural(l.length, "session")} to a folder` : "New folder"}
      sub={
        old || folders.value.length
          ? undefined
          : "Folders keep together what belongs together. They exist in this list only: nothing on the disk moves."
      }
      foot={
        <>
          <span class="sp" />
          <Btn onClick={off}>Cancel</Btn>
          <Btn kind="solid" disabled={!name.trim() || name.trim() === old?.name} onClick={save}>
            {old ? "Rename" : l.length ? "Create and move" : "Create"}
          </Btn>
        </>
      }
    >
      {l.length > 0 && (folders.value.length > 0 || some) && (
        <div class="opts fold">
          {sorted().map((f) => (
            <button type="button" key={f.id} class={`opt ${at === f.id ? "on" : ""}`} onClick={() => put({ folder: f.id })}>
              <Icon n="folder" s={16} />
              <b dir="auto">{f.name}</b>
              <small>{everyIn(f.id) || ""}</small>
            </button>
          ))}
          {some && (
            <button type="button" class="opt" onClick={() => put({})}>
              <Icon n="x" s={16} />
              <b>No folder</b>
            </button>
          )}
        </div>
      )}
      <input
        class="field"
        autoFocus={!isPhone}
        dir="auto"
        maxLength={60}
        aria-label="Name"
        placeholder={l.length && folders.value.length ? "Or a new folder" : "Name"}
        value={name}
        onInput={(e) => set((e.target as HTMLInputElement).value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.isComposing) return;
          e.preventDefault();
          save();
        }}
      />
    </Sheet>
  );
}
const everyIn = (id: string) => [...sessions.value.values()].filter((s) => s.folder === id && !s.archived).length;
/** What the menu of a folder offers. */
export const folderMenu = (id: string, l: Session[]) => [
  {
    label: "New session in it",
    icon: "plus",
    // Where the latest one of them works.
    run: () => (modal.value = { m: "new", folder: id, cwd: l.find((s) => !s.place && !s.copy)?.cwd }),
  },
  { label: "Select all", icon: "check", off: !l.length, run: () => batch(() => (select(), pickAll(l.map((s) => s.uid)))) },
  { label: "Rename", icon: "edit", run: () => (modal.value = { m: "folder", uids: [], id }) },
  {
    label: "Remove the folder",
    icon: "x",
    run: async () => {
      const f = folders.value.find((x) => x.id === id),
        // Whatever a filter hides, and those in the archive.
        n = [...sessions.value.values()].filter((s) => s.folder === id).length;
      if (!n || (await sure(`Remove “${f?.name}”?`, `The ${plural(n, "session")} in it stay and go back into the list.`, "Remove")))
        act(rpc("folderRemove", { id }));
    },
  },
];
