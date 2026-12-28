// What a session was about, beside the row on which the pointer rests: the list has room for half of a title only. The search shows the same.
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Session } from "../core/types.ts";
import { Badge, Steps } from "./bits.tsx";
import { carried } from "./drag.tsx";
import { ago, model, num, project, statusWord, strip } from "./format.ts";
import { machineName } from "./Remote.tsx";
import { modal, palette, sessions, view } from "./store.ts";

const Row = ({ k, children }: { k: string; children: ComponentChildren }) =>
  children ? (
    <>
      <dt>{k}</dt>
      <dd>{children}</dd>
    </>
  ) : null;
/** The account, the whole title, the last answer, and what one would look up in the details. */
export function Summary({ s }: { s: Session }) {
  const used = s.tokIn + s.tokOut + s.tokCacheR + s.tokCacheW;
  return (
    <>
      <Badge a={s.account} name />
      <b dir="auto">{s.title}</b>
      <p dir="auto">{strip(s.preview || s.firstPrompt).slice(0, 600)}</p>
      {s.todo && <Steps todo={s.todo} />}
      <dl>
        <Row k="State">{s.status === "idle" ? "" : statusWord(s)}</Row>
        <Row k="Folder">{[project(s.project), s.place && machineName(s.place)].filter(Boolean).join(" on ")}</Row>
        <Row k="Model">{model(s.model)}</Row>
        <Row k="Requests">{s.turns}</Row>
        <Row k="Tokens">{used > 0 && num(used)}</Row>
        <Row k="Last">{ago(s.updated)}</Row>
        <Row k="Note">{s.note}</Row>
      </dl>
    </>
  );
}
const REST = 650,
  /** Whoever looks around sees the next ones at once. */ NEXT = 70;
export function Peek() {
  const [at, set] = useState<{ uid: string; row: DOMRect; x: number } | null>(null),
    box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let wait: any = 0,
      on: HTMLElement | null = null,
      /** It was pressed, so its session is on the page now. Nothing more is said about it until the pointer has left it. */ done: HTMLElement | null =
        null,
      last = 0;
    const off = () => {
      clearTimeout(wait);
      if (on) last = Date.now();
      on = null;
      set(null);
    };
    const over = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      const t = e.target as HTMLElement,
        row = t.closest?.<HTMLElement>(".side-l .row-s") || null;
      if (row !== done) done = null;
      // Its menu has something else to say.
      if (!row || t.closest(".menu")) return void (on && off());
      if (row === on || row === done) return;
      clearTimeout(wait);
      const soon = !!on || Date.now() - last < 300;
      on = row;
      wait = setTimeout(
        () => {
          const uid = row.dataset.uid,
            v = view.value;
          if (!uid || !row.isConnected || e.buttons || carried.value || modal.value || palette.value) return;
          if (v.v === "session" && (v.uid === uid || v.beside === uid)) return;
          set({ uid, row: row.getBoundingClientRect(), x: row.closest(".side")!.getBoundingClientRect().right });
        },
        soon ? NEXT : REST,
      );
    };
    const leave = (e: PointerEvent) => !e.relatedTarget && off(),
      press = (e: PointerEvent) => {
        done = (e.target as HTMLElement).closest?.<HTMLElement>(".side-l .row-s") || null;
        off();
      };
    document.addEventListener("pointerover", over);
    addEventListener("pointerdown", press, true);
    document.addEventListener("pointerout", leave);
    for (const n of ["keydown", "wheel", "blur"]) addEventListener(n, off, { capture: true, passive: true });
    return () => {
      off();
      document.removeEventListener("pointerover", over);
      document.removeEventListener("pointerout", leave);
      removeEventListener("pointerdown", press, true);
      for (const n of ["keydown", "wheel", "blur"]) removeEventListener(n, off, true);
    };
  }, []);
  const s = at && sessions.value.get(at.uid);
  useLayoutEffect(() => {
    const e = box.current;
    if (e && at) e.style.top = `${Math.max(12, Math.min(at.row.top - 12, innerHeight - e.offsetHeight - 12))}px`;
  });
  return s && !s.private ? (
    <div class="peek" ref={box} style={{ left: `${at!.x + 6}px` }} key={at!.uid} aria-hidden="true">
      <Summary s={s} />
    </div>
  ) : null;
}
