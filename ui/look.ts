// How Baton looks and moves: the accents to choose from, and the few movements that style sheets cannot do. Things move only where somebody
// sees it. A hidden window stops its frames, so there every change is made at once; and whoever has switched movement off gets none.
import { Component, type ComponentChildren, createElement } from "preact";
import { flushSync } from "preact/compat";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { signal } from "@preact/signals";

/** The colour of everything that is alive. The values stand in ui/styles/base.css under the same names. */
export const ACCENTS: [id: string, name: string][] = [
  ["lime", "Lime"],
  ["teal", "Teal"],
  ["blue", "Blue"],
  ["violet", "Violet"],
  ["rose", "Rose"],
  ["amber", "Amber"],
  ["graphite", "Graphite"],
];
const root = document.documentElement;
export function setAccent(id?: string) {
  if (id && id !== "lime" && ACCENTS.some((a) => a[0] === id)) root.dataset.accent = id;
  else delete root.dataset.accent;
  painted();
}
/** Goes up when colours have changed, for what was drawn with them. */
export const repaint = signal(0);
// Without reading it: an effect that calls this would otherwise wait for itself.
export const painted = () => (repaint.value = repaint.peek() + 1);
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", painted);
/** A colour of the style sheet as numbers, for what is drawn without one, such as a terminal. */
export function colour(name: string): string {
  const e = document.createElement("i");
  e.style.cssText = `position:absolute;visibility:hidden;color:var(${name})`;
  document.body.append(e);
  const c = getComputedStyle(e).color;
  e.remove();
  return c;
}

// ---------------------------------------------------------------- movement
const calm = matchMedia("(prefers-reduced-motion: reduce)");
export const moves = () => document.visibilityState === "visible" && !calm.matches;
/** Spring curves, the same as in base.css. */
export const SPRING =
  "linear(0, 0.043, 0.144, 0.271, 0.402, 0.526, 0.636, 0.729, 0.804, 0.864, 0.909, 0.943, 0.967, 0.984, 0.995, 1.002, 1.005, 1.007, 1.008, 1.007, 1.007, 1.006, 1.005, 1.004, 1.003, 1.002, 1)";
export const GLIDE =
  "linear(0, 0.046, 0.147, 0.269, 0.391, 0.503, 0.601, 0.684, 0.752, 0.807, 0.851, 0.885, 0.912, 0.933, 0.949, 0.962, 0.971, 0.978, 0.984, 0.988, 0.991, 0.993, 0.995, 0.996, 0.997, 0.998, 1)";
/** Changes the page in one movement: "deeper" and "back" as on a phone, "over" as a soft change of the whole. */
export function glide(way: "deeper" | "back" | "over", change: () => void) {
  const d = document as any;
  if (!moves() || !d.startViewTransition) return change();
  root.dataset.way = way;
  try {
    const t = d.startViewTransition(() => flushSync(change));
    t.finished.catch(() => {}).finally(() => delete root.dataset.way);
    t.ready.catch(() => {}); // a second one took its place
  } catch {
    delete root.dataset.way;
    change();
  }
}
/** What goes away leaves a picture of itself behind that fades. The thing itself is gone at once, so nothing has to wait for it. */
export function useLeaving(ref: { current: HTMLElement | null }, how = "out") {
  useLayoutEffect(
    () => () => {
      const e = ref.current;
      if (!e || !moves() || !e.isConnected || e.dataset.gone || e.getElementsByTagName("*").length > 2500) return;
      const box = e.getBoundingClientRect(),
        g = e.cloneNode(true) as HTMLElement;
      if (!box.width) return;
      g.classList.add(how);
      g.removeAttribute("popover"); // it would not be shown without being opened
      g.inert = true;
      g.setAttribute("aria-hidden", "true");
      if (getComputedStyle(e).position !== "fixed")
        g.style.cssText += `;position:fixed;inset:auto;left:${box.left}px;top:${box.top}px;width:${box.width}px;height:${box.height}px;margin:0;transform:none`;
      const far = [...e.querySelectorAll<HTMLElement>(".sheet-b, .pal-l")].map((x) => x.scrollTop);
      document.body.append(g);
      g.querySelectorAll<HTMLElement>(".sheet-b, .pal-l").forEach((x, i) => (x.scrollTop = far[i]));
      setTimeout(() => g.remove(), 260);
    },
    [],
  );
}
/**
 * Rows that have changed their place slide there, and new ones come in. "order" names what stands where. Only when it changes is anything
 * measured, so a list that is merely drawn again costs nothing. A row has its name in data-key.
 */
export class Slide extends Component<{
  order: string;
  class?: string;
  onScroll?: (e: Event) => void;
  onPointerDown?: (e: PointerEvent) => void;
  children?: ComponentChildren;
}> {
  private box: HTMLElement | null = null;
  private where() {
    const m = new Map<string, [HTMLElement, number]>();
    for (const r of this.box?.querySelectorAll<HTMLElement>("[data-key]") || []) m.set(r.dataset.key!, [r, r.offsetTop]);
    return m;
  }
  getSnapshotBeforeUpdate(was: { order: string }) {
    return was.order !== this.props.order && moves() ? this.where() : null;
  }
  componentDidUpdate(_p: unknown, _s: unknown, was: Map<string, [HTMLElement, number]> | null) {
    if (!was?.size || !this.box) return;
    const now = this.where(),
      top = this.box.scrollTop - 300,
      end = top + this.box.clientHeight + 600,
      news = [...now].filter(([k]) => !was.has(k));
    for (const [k, [e, y]] of now) {
      const old = was.get(k)?.[1];
      if (old === undefined || old === y || (y < top && old < top) || (y > end && old > end)) continue;
      e.animate([{ transform: `translateY(${old - y}px)` }, { transform: "none" }], { duration: 420, easing: SPRING });
    }
    // One or a few are news. A whole page of them is another list, and that is simply there.
    if (news.length < 6)
      for (const [, [e]] of news)
        e.animate(
          [
            { opacity: 0, transform: "translateY(-8px) scale(0.98)" },
            { opacity: 1, transform: "none" },
          ],
          { duration: 380, easing: SPRING },
        );
  }
  render() {
    return createElement(
      "div",
      {
        class: this.props.class,
        onScroll: this.props.onScroll,
        onPointerDown: this.props.onPointerDown,
        ref: (e: any) => (this.box = e),
      },
      this.props.children,
    );
  }
}
/** A number on its way to its value. */
export function useTween(to: number, ms = 700): number {
  const [v, set] = useState(() => (moves() ? 0 : to)),
    from = useRef(v),
    frame = useRef(0);
  useEffect(() => {
    cancelAnimationFrame(frame.current);
    if (!moves()) {
      from.current = to;
      return set(to);
    }
    const a = from.current,
      t0 = performance.now(),
      step = () => {
        const p = Math.min(1, (performance.now() - t0) / ms),
          x = a + (to - a) * (1 - (1 - p) ** 4);
        from.current = x;
        set(p < 1 ? x : to);
        if (p < 1) frame.current = requestAnimationFrame(step);
      };
    step();
    // Frames stand still as soon as the window is hidden. The value must be right even then.
    const late = setTimeout(() => ((from.current = to), set(to)), ms + 250);
    return () => {
      cancelAnimationFrame(frame.current);
      clearTimeout(late);
    };
  }, [to]);
  return moves() ? v : to;
}

// ---------------------------------------------------------------- room
/** Width of the window, for what depends on it. */
export const wide = signal(innerWidth);
addEventListener("resize", () => (wide.value = innerWidth));
