// The guide inside the app: the text of docs/USER_GUIDE.md and docs/SECURITY.md, by chapters, with a search over all of it.
import { signal } from "@preact/signals";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Sheet } from "./Dialogs.tsx";
import { Icon } from "./icons.tsx";
import { rpc } from "./store.ts";
import { Md } from "./Transcript.tsx";

export interface Chapter {
  title: string;
  text: string;
}
/** Loaded once, when it is needed first. */
export const guide = signal<Chapter[]>([]);
let asked: Promise<void> | null = null;
export const loadGuide = () =>
  (asked ??= rpc<string>("guide")
    .then((t) => {
      guide.value = t
        .split(/^## /m)
        .slice(1)
        .map((x) => ({ title: x.slice(0, x.indexOf("\n")).trim(), text: x.slice(x.indexOf("\n") + 1).trim() }));
    })
    .catch(() => void (asked = null)));
/** A link in the text names a chapter as GitHub does, "#separate-copies", or the other document, which is the last chapter here. */
const chapter = (href: string) =>
  href === "SECURITY.md"
    ? guide.value.at(-1)
    : guide.value.find(
        (c) =>
          href ===
          `#${c.title
            .toLowerCase()
            .replace(/[^\p{L}\p{N} -]/gu, "")
            .replace(/ /g, "-")}`,
      );
const words = (q: string) => q.toLowerCase().split(/\s+/).filter(Boolean);
export const inGuide = (q: string) => {
  const w = words(q);
  return guide.value.filter((c) => {
    const t = `${c.title} ${c.text}`.toLowerCase();
    return w.length > 0 && w.every((x) => t.includes(x));
  });
};
export function Help({ at }: { at?: string }) {
  const [q, set] = useState(""),
    [open, setOpen] = useState(at || ""),
    /** The chapter to which the page has to move: the one it was opened with, or that of a link. */ [to, setTo] = useState({ at }),
    box = useRef<HTMLDivElement>(null);
  useEffect(() => void loadGuide(), []);
  const l = useMemo(() => (q.trim() ? inGuide(q) : guide.value), [q, guide.value]);
  useEffect(() => {
    if (to.at) box.current?.querySelector(".on")?.scrollIntoView({ block: "start" });
  }, [guide.value.length, to]);
  const follow = (e: MouseEvent) => {
    const c = chapter((e.target as Element).closest("a")?.getAttribute("href") || "");
    if (!c) return; // an address outside, which the text itself opens
    e.preventDefault();
    e.stopPropagation();
    set("");
    setOpen(c.title);
    setTo({ at: c.title });
  };
  return (
    <Sheet wide title="Guide" sub="How things work in Baton">
      <div class="help" ref={box} onClickCapture={follow}>
        <label class="help-q">
          <Icon n="search" s={14} />
          <input autoFocus value={q} placeholder="Search, for example “cross-check”" onInput={(e) => set((e.target as any).value)} />
        </label>
        {l.map((c) => {
          const on = q.trim() ? l.length < 4 || open === c.title : open === c.title;
          return (
            <section key={c.title} class={on ? "on" : ""}>
              <button type="button" aria-expanded={on} onClick={() => setOpen(on ? "" : c.title)}>
                <Icon n="chev" s={12} c={on ? "r90" : ""} />
                {c.title}
              </button>
              {on && <Md text={c.text} />}
            </section>
          );
        })}
        {!l.length && guide.value.length > 0 && <p class="quiet">Nothing found</p>}
      </div>
    </Sheet>
  );
}
