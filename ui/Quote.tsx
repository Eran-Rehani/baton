// Quoting: what the owner has selected in a conversation goes above the message field, also from one session into the one beside it.
import { signal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import { Icon } from "./icons.tsx";
import { active, isPhone, mayAct, quote, sessions, view } from "./store.ts";

/** Where the button stands, and from which session the words come. */
const at = signal<{ x: number; y: number; uid: string } | null>(null);
/** The selected words as somebody would write them: formulas as TeX, code with its lines, without times, buttons and line numbers. */
export function selectedText(): string {
  const s = getSelection();
  if (!s || s.isCollapsed || !s.rangeCount) return "";
  const r = s.getRangeAt(0).cloneRange(),
    whole = (n: Node) => (n instanceof Element ? n : n.parentElement)?.closest("[data-tex]");
  // Half a formula is no formula: it is taken as a whole.
  const a = whole(r.startContainer),
    b = whole(r.endContainer);
  if (a) r.setStartBefore(a);
  if (b) r.setEndAfter(b);
  const box = document.createElement("div");
  box.className = "md quote-box";
  box.append(r.cloneContents());
  for (const k of box.querySelectorAll<HTMLElement>("[data-tex]")) {
    const t = k.dataset.tex!;
    k.replaceWith(k.classList.contains("mb") ? `\n$$${t}$$\n` : `$${t}$`);
  }
  for (const x of box.querySelectorAll("button, time, svg, .um, .say-t, .diff-b s, .code > header, .spin")) x.remove();
  document.body.append(box); // only what is laid out has line breaks
  const t = box.innerText
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  box.remove();
  return t.slice(0, 20_000);
}
/** The session in whose part of the window something is selected. */
function place(): { uid: string; rect: DOMRect } | null {
  const s = getSelection();
  if (!s || s.isCollapsed || !s.rangeCount) return null;
  const e = s.getRangeAt(0).commonAncestorContainer,
    el = e instanceof Element ? e : e.parentElement;
  if (!el || el.closest("textarea, input, .comp, .term, .pal, .sheet")) return null;
  const pane = el.closest<HTMLElement>(".ses-m"),
    uid = pane?.dataset.uid || (el.closest(".insp") ? active.value : null);
  if (!uid || !el.closest(".col, .insp, .pend-w")) return null;
  const l = [...s.getRangeAt(0).getClientRects()].filter((x) => x.width > 0);
  return l.length ? { uid, rect: l.at(-1)! } : null;
}
const other = (uid: string) => {
  const v = view.value;
  return v.v === "session" && v.beside ? (v.uid === uid ? v.beside : v.uid) : undefined;
};
/** Puts the selection above the message field of the same session, or of the one beside it. */
export function take(across = false) {
  const p = place(),
    t = selectedText();
  if (!p || !t) return;
  const to = (across && other(p.uid)) || p.uid;
  quote(to, t, to === p.uid ? undefined : sessions.value.get(p.uid)?.title);
  getSelection()?.removeAllRanges();
  at.value = null;
  active.value = to;
  requestAnimationFrame(() =>
    [...document.querySelectorAll<HTMLElement>(".ses-m")]
      .find((x) => x.dataset.uid === to)
      ?.querySelector<HTMLTextAreaElement>(".comp textarea")
      ?.focus({ preventScroll: true }),
  );
}
export function QuoteButton() {
  useEffect(() => {
    let t: any = 0;
    const look = () => {
        clearTimeout(t);
        t = setTimeout(() => {
          const p = mayAct.value ? place() : null;
          at.value = p && {
            x: Math.min(innerWidth - 150, Math.max(8, p.rect.right - 20)),
            y: Math.min(innerHeight - 50, p.rect.bottom + 7),
            uid: p.uid,
          };
        }, 160);
      },
      off = () => (at.value = null);
    document.addEventListener("selectionchange", look);
    document.addEventListener("scroll", off, true);
    return () => {
      clearTimeout(t);
      document.removeEventListener("selectionchange", look);
      document.removeEventListener("scroll", off, true);
    };
  }, []);
  const p = at.value;
  if (!p) return null;
  return (
    <div
      class="quote-b"
      style={isPhone ? undefined : { left: `${p.x}px`, top: `${p.y}px` }}
      onMouseDown={(e) => e.preventDefault()} // the selection has to stay
    >
      <button type="button" title="Quote in the message (⌘')" onClick={() => take()}>
        <Icon n="quote" s={14} />
        Quote
      </button>
      {other(p.uid) && (
        <button type="button" title="Quote in the session beside it" onClick={() => take(true)}>
          <Icon n="columns" s={14} />
        </button>
      )}
    </div>
  );
}
