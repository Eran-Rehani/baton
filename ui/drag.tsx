// Sessions that are carried with the pointer: from the list into a folder, out of it, to the pinned ones, or onto the page, where one opens to
// the left or right of the one that is there. A folder that is closed opens below what is held over it. Escape takes everything back, and what
// was put somewhere can be undone. On the phone the same finger scrolls, so there all of this is in the menus.
import { batch, signal } from "@preact/signals";
import { useLayoutEffect, useRef } from "preact/hooks";
import { Badge } from "./bits.tsx";
import { plural } from "./format.ts";
import { Icon } from "./icons.tsx";
import { fold, isShut } from "./list.ts";
import { SPRING, moves } from "./look.ts";
import { leave, picked, picking } from "./Select.tsx";
import { act, active, folders, go, isPhone, modal, native, roomForTwo, rpc, sessions, split, toast, view } from "./store.ts";

/** What would take it. The page says which part of it, and what happens there. */
export type Place =
  | { to: "folder"; id: string; key: string }
  | { to: "pin"; key: string }
  | { to: "out"; key: string }
  | { to: "page"; key: string; box: { left: number; top: number; width: number; height: number }; say: string; run: () => void };
export const carried = signal<string[] | null>(null),
  over = signal<Place | null>(null);
const START = 6,
  /** So long one holds something over a closed folder before it opens. */ SPRINGS = 550;
let ghost: HTMLElement | null = null;

function onPage(uids: string[], page: HTMLElement, x: number): Place | null {
  const v = view.value,
    r = page.getBoundingClientRect(),
    box = (left: number, width: number) => ({ left: left + 8, top: r.top + 8, width: width - 16, height: r.height - 16 }),
    [uid, other] = uids,
    open = (to: Parameters<typeof go>[0]) => () => (go(to), (active.value = uid));
  if (uids.length > 2) return null;
  // Who leaves a private session wipes it. That has to be a click, and never a slip of the hand.
  if (v.v === "session" && [v.uid, v.beside].some((u) => u && sessions.value.get(u)?.private)) return null;
  if (other)
    return roomForTwo()
      ? { to: "page", key: "both", box: box(r.left, r.width), say: "Open side by side", run: open({ v: "session", uid, beside: other }) }
      : null;
  if (v.v !== "session" || !roomForTwo())
    return v.v === "session" && v.uid === uid
      ? null
      : { to: "page", key: "whole", box: box(r.left, r.width), say: "Open", run: open({ v: "session", uid }) };
  if (uid === v.uid || uid === v.beside) return null;
  const cut = r.width * (v.beside ? split.value : 0.5),
    left = x < r.left + cut;
  return {
    to: "page",
    key: left ? "left" : "right",
    box: left ? box(r.left, cut) : box(r.left + cut, r.width - cut),
    say: v.beside ? "Open here" : "Open beside",
    run: open(left ? { v: "session", uid, beside: v.beside || v.uid } : { v: "session", uid: v.uid, beside: uid }),
  };
}
function placeAt(uids: string[], x: number, y: number): Place | null {
  const e = document.elementFromPoint(x, y) as HTMLElement | null,
    sec = e?.closest<HTMLElement>(".side .sec"),
    page = e?.closest<HTMLElement>(".view"),
    l = uids.flatMap((u) => sessions.value.get(u) ?? []);
  if (page) return onPage(uids, page, x);
  const to = sec?.dataset.drop;
  if (!sec || !to) return null;
  const key = sec.dataset.sec!;
  if (to === "pin") return l.some((s) => !s.pinned) ? { to, key } : null;
  if (to === "out") return l.some((s) => folders.value.some((f) => f.id === s.folder)) ? { to, key } : null;
  return l.some((s) => s.folder !== to) ? { to: "folder", id: to, key } : null;
}
/** Into this folder, or into none, with a way back for each of them. */
async function lay(uids: string[], id?: string) {
  const was = new Map<string | undefined, string[]>();
  for (const u of uids) {
    const f = sessions.value.get(u)?.folder;
    was.set(f, [...(was.get(f) || []), u]);
  }
  if ((await act(rpc("folderPut", { uids, folder: id }).then(() => true))) !== true) return;
  leave();
  toast(
    id
      ? `${plural(uids.length, "session")} moved to “${folders.value.find((f) => f.id === id)?.name}”`
      : `${plural(uids.length, "session")} taken out of ${uids.length === 1 ? "the folder" : "their folders"}`,
    "info",
    {
      label: "Undo",
      run: () =>
        act(async () => {
          for (const [folder, l] of was) await rpc("folderPut", { uids: l, folder });
        }),
    },
  );
}
function put(uids: string[], p: Place) {
  if (p.to === "page") {
    leave();
    p.run();
  } else if (p.to === "pin") {
    const l = uids.filter((u) => !sessions.value.get(u)?.pinned);
    leave();
    act(Promise.all(l.map((uid) => rpc("pin", { uid, v: true }))));
  } else lay(uids, p.to === "folder" ? p.id : undefined);
}

/** Stands at the list: a row that is pulled away from its place is carried. */
export function carry(e: PointerEvent) {
  const t = e.target as HTMLElement,
    row = t.closest<HTMLElement>(".row-s:not(.sub)"),
    uid = row?.dataset.uid;
  if (isPhone || e.button !== 0 || !e.isPrimary || e.metaKey || e.shiftKey || e.ctrlKey || !uid || t.closest(".menu")) return;
  if (sessions.value.get(uid)?.private || modal.value) return;
  const x0 = e.clientX,
    y0 = e.clientY,
    list = row!.closest<HTMLElement>(".side-l");
  let x = x0,
    y = y0,
    roll: any = 0,
    wait: any = 0,
    waits = "";
  const look = () => {
      const p = placeAt(carried.value!, x, y);
      if (p?.key !== over.value?.key || p?.to !== over.value?.to) {
        if (p) native("haptic");
        over.value = p;
      }
      // Over a folder that is closed: it opens, so that one sees where the thing goes.
      const f = p?.to === "folder" && isShut(p.key) ? p.key : "";
      if (f === waits) return;
      clearTimeout(wait);
      waits = f;
      if (f) wait = setTimeout(() => isShut(f) && fold(f), SPRINGS);
    },
    begin = () => {
      carried.value = picking.value && picked.value.has(uid) ? [...picked.value] : [uid];
      document.documentElement.classList.add("carrying");
      native("haptic");
      // Near its upper or lower end the list goes on by itself.
      roll = setInterval(() => {
        const r = list?.getBoundingClientRect();
        if (!list || !r || x < r.left || x > r.right) return;
        const d = y < r.top + 34 ? y - r.top - 34 : y > r.bottom - 34 ? y - r.bottom + 34 : 0;
        if (d) ((list.scrollTop += Math.max(-14, Math.min(14, d * 0.4))), look());
      }, 16);
    },
    move = (m: PointerEvent) => {
      x = m.clientX;
      y = m.clientY;
      if (!carried.value) {
        if (Math.hypot(x - x0, y - y0) < START) return;
        begin();
      }
      if (ghost) ghost.style.transform = at(x, y);
      look();
    },
    end = (put_: boolean) => {
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", up);
      removeEventListener("pointercancel", stop);
      removeEventListener("blur", stop);
      removeEventListener("keydown", key, true);
      clearInterval(roll);
      clearTimeout(wait);
      const uids = carried.value,
        p = over.value,
        g = ghost;
      if (!uids) return;
      document.documentElement.classList.remove("carrying");
      // Letting go is not a click on the row that is below the pointer now.
      const eat = (c: Event) => (c.preventDefault(), c.stopPropagation());
      addEventListener("click", eat, { capture: true, once: true });
      setTimeout(() => removeEventListener("click", eat, true), 60);
      // It goes into its new place, or back to where it came from.
      if (g && moves()) {
        const c = g.cloneNode(true) as HTMLElement;
        document.body.append(c);
        c.animate(
          put_ && p
            ? [
                { transform: at(x, y), opacity: 1 },
                { transform: `${at(x, y)} scale(0.7)`, opacity: 0 },
              ]
            : [
                { transform: at(x, y), opacity: 1 },
                { transform: at(x0, y0), opacity: 0.2 },
              ],
          { duration: put_ && p ? 200 : 340, easing: SPRING, fill: "forwards" },
        ).finished.finally(() => c.remove());
      }
      batch(() => {
        carried.value = null;
        over.value = null;
      });
      if (put_ && p) put(uids, p);
    },
    up = () => end(true),
    stop = () => end(false),
    key = (k: KeyboardEvent) => {
      if (k.key !== "Escape" || !carried.value) return;
      k.preventDefault();
      k.stopPropagation();
      stop();
    };
  addEventListener("pointermove", move);
  addEventListener("pointerup", up);
  addEventListener("pointercancel", stop);
  addEventListener("blur", stop);
  addEventListener("keydown", key, true);
  /** The pointer holds it a little inside its left edge. */
  function at(px: number, py: number) {
    return `translate(${px - 18}px, ${py - 17}px)`;
  }
  place = () => at(x, y);
}
let place = () => "";
/** What hangs on the pointer, and the part of the page that would take it. */
export function Carried() {
  const l = carried.value,
    p = over.value,
    ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    ghost = ref.current;
    if (ghost) ghost.style.transform = place();
    return () => void (ghost = null);
  }, [l]);
  if (!l) return null;
  const s = sessions.value.get(l[0]);
  return (
    <>
      {p?.to === "page" && (
        <div
          class="dropz"
          style={{ left: `${p.box.left}px`, top: `${p.box.top}px`, width: `${p.box.width}px`, height: `${p.box.height}px` }}
        >
          <span>
            <Icon n={p.key === "whole" ? "sessions" : "columns"} s={16} />
            {p.say}
          </span>
        </div>
      )}
      <div class={`carried ${l.length > 1 ? "many" : ""}`} ref={ref} role="status">
        {s && <Badge a={s.account} />}
        <b dir="auto">{s?.title}</b>
        {l.length > 1 && <span class="cnt live">{l.length}</span>}
      </div>
    </>
  );
}
