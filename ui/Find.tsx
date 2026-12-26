// Find in a conversation. The core looks through all of it, also through what the window has not loaded; the words on the screen are marked
// without touching the page (CSS highlights).
import { signal } from "@preact/signals";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Btn } from "./bits.tsx";
import { Icon } from "./icons.tsx";
import { reveal, rpc, trOf } from "./store.ts";

/** The session in which the owner is looking for something. */
export const finding = signal<string | null>(null);
interface Hit {
  item: string;
  snip: string;
}
const marks = (window as any).CSS?.highlights as Map<string, any> | undefined;
/** Marks every place on the screen, and the words of the current item more strongly. */
function mark(uid: string, q: string, at?: string) {
  marks?.delete("find");
  marks?.delete("find-at");
  const box = [...document.querySelectorAll<HTMLElement>(".ses-m")].find((x) => x.dataset.uid === uid)?.querySelector(".col"),
    H = (window as any).Highlight;
  if (!box || !H || !marks || q.trim().length < 2) return;
  const w = q.trim().toLowerCase(),
    all: Range[] = [],
    here: Range[] = [],
    walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n && all.length < 3000; n = walk.nextNode()) {
    const t = n.nodeValue!.toLowerCase();
    for (let i = t.indexOf(w); i >= 0; i = t.indexOf(w, i + w.length)) {
      const r = new Range();
      r.setStart(n, i);
      r.setEnd(n, i + w.length);
      (at && n.parentElement?.closest<HTMLElement>("[data-id]")?.dataset.id === at ? here : all).push(r);
    }
  }
  marks.set("find", new H(...all));
  marks.set("find-at", new H(...here));
}
export function FindBar({ uid }: { uid: string }) {
  const [q, set] = useState(""),
    [hits, setHits] = useState<Hit[]>([]),
    [at, setAt] = useState(0),
    [busy, setBusy] = useState(false),
    box = useRef<HTMLInputElement>(null),
    seq = useRef(0),
    items = trOf(uid)?.items,
    cur = hits[at];
  useEffect(() => {
    box.current?.focus();
    box.current?.select();
    return () => {
      marks?.delete("find");
      marks?.delete("find-at");
    };
  }, []);
  useEffect(() => {
    const n = ++seq.current;
    if (q.trim().length < 2) return setHits([]);
    setBusy(true);
    const t = setTimeout(
      () =>
        rpc<Hit[]>("find", { uid, q })
          .then((l) => {
            if (n !== seq.current) return;
            setHits(l);
            setAt(l.length - 1); // the latest first, like the conversation itself
          })
          .catch(() => {})
          .finally(() => n === seq.current && setBusy(false)),
      140,
    );
    return () => clearTimeout(t);
  }, [q]);
  useEffect(() => {
    if (cur) reveal(uid, cur.item).catch(() => {});
  }, [cur?.item]);
  // After the page has changed, the ranges have to be found again.
  useLayoutEffect(() => {
    const t = setTimeout(() => mark(uid, q, cur?.item), 60);
    return () => clearTimeout(t);
  }, [q, cur?.item, items]);
  const step = (d: number) => hits.length && setAt((at + d + hits.length) % hits.length);
  const off = () => (finding.value = null);
  return (
    <div class="find" role="search">
      <Icon n="search" s={14} />
      <input
        ref={box}
        value={q}
        dir="auto"
        placeholder="Find in this conversation"
        spellcheck={false}
        onInput={(e) => set((e.target as any).value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            off();
          } else if (e.key === "Enter" && !e.isComposing) {
            e.preventDefault();
            step(e.shiftKey ? 1 : -1);
          } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            e.preventDefault();
            step(e.key === "ArrowUp" ? -1 : 1);
          }
        }}
      />
      <span class="quiet" aria-live="polite">
        {q.trim().length < 2 ? "" : hits.length ? `${at + 1} of ${hits.length}` : busy ? "" : "Not found"}
      </span>
      <Btn sm kind="quiet" icon="up" title="Earlier (⏎)" disabled={!hits.length} onClick={() => step(-1)} />
      <Btn sm kind="quiet" icon="down" title="Later (⇧⏎)" disabled={!hits.length} onClick={() => step(1)} />
      <Btn sm kind="quiet" icon="x" title="Close (Esc)" onClick={off} />
    </div>
  );
}
