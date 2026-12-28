// What a finger can do on the phone besides tapping: draw a sheet away, draw a row to the side, draw a page down to refresh it. Everything
// here follows the finger directly, without the interface being drawn again, and goes on by itself when it is let go.
import { useLayoutEffect, useRef } from "preact/hooks";
import { SPRING, moves } from "./look.ts";
import { isPhone } from "./store.ts";

type Box = { current: HTMLElement | null };
/** Beyond its end a thing still follows, but less and less. */
const stretch = (d: number, over: number) => (d * over) / (d + over);
/** This edge belongs to the way back, which iOS makes itself. */
const EDGE = 24;

/** A sheet is drawn down by its head. It goes when it was drawn far or fast enough. */
export function useSheetDrag(sheet: Box, veil: Box, off: () => void) {
  const st = useRef({ y: 0, t: 0, d: 0, on: false });
  if (!isPhone) return {};
  const put = (d: number) => {
    const e = sheet.current!;
    e.style.transition = "none";
    e.style.animation = "none";
    e.style.transform = d ? `translateY(${d}px)` : "";
    veil.current!.style.backgroundColor =
      d > 0 ? `color-mix(in srgb, var(--veil) ${Math.max(0, 100 - (d / e.offsetHeight) * 100)}%, transparent)` : "";
  };
  const end = (e: PointerEvent) => {
    const s = st.current;
    if (!s.on) return;
    s.on = false;
    const v = s.d / Math.max(1, e.timeStamp - s.t);
    if (e.type !== "pointercancel" && (s.d > 130 || (s.d > 30 && v > 0.55))) return off(); // what is left of it goes on from here (useLeaving)
    const b = sheet.current!;
    b.style.transition = moves() ? `transform 0.42s ${SPRING}` : "none";
    b.style.transform = "";
    veil.current!.style.backgroundColor = "";
  };
  return {
    onPointerDown: (e: PointerEvent) => {
      if (!e.isPrimary || (e.target as HTMLElement).closest("button,input,textarea")) return;
      st.current = { y: e.clientY, t: e.timeStamp, d: 0, on: true };
      (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    },
    onPointerMove: (e: PointerEvent) => {
      const s = st.current;
      if (!s.on || !sheet.current) return;
      const d = e.clientY - s.y;
      s.d = d;
      put(d > 0 ? d : -stretch(-d, 40));
    },
    onPointerUp: end,
    onPointerCancel: end,
  };
}

/** Only one row stands open at a time. */
let shut: (() => void) | null = null;
export const closeRow = () => shut?.();
/**
 * A row that is drawn to the side. Behind it stand its buttons ("behind" is their width, and 0 for none). Drawn over more than half of its
 * width it does the outermost of them at once.
 */
export function useSwipe(row: Box, face: Box, on: boolean, o: { right: number; far: () => void; left?: () => void }) {
  const opts = useRef(o);
  opts.current = o;
  useLayoutEffect(() => {
    const e = row.current,
      f = face.current;
    if (!e || !f || !on || !isPhone) return;
    let x0 = 0,
      y0 = 0,
      t0 = 0,
      at = 0,
      from = 0,
      id = -1,
      way: "" | "x" | "y" = "",
      eat = 0;
    const put = (x: number, soft: boolean) => {
      at = x;
      f.style.transition = soft && moves() ? `transform 0.4s ${SPRING}` : "none";
      f.style.transform = x ? `translateX(${x}px)` : "";
      e.style.setProperty("--sx", `${Math.abs(x)}px`);
      e.classList.toggle("swiped", x !== 0);
      e.classList.toggle("far", x < -e.offsetWidth * 0.56);
      e.classList.toggle("lft", x > 0);
    };
    const close = () => {
      put(0, true);
      if (shut === close) shut = null;
    };
    const down = (p: PointerEvent) => {
      if (!p.isPrimary || p.button !== 0) return;
      if (shut && shut !== close) shut();
      if (p.clientX < EDGE || (p.target as HTMLElement).closest(".swp-a")) return;
      x0 = p.clientX;
      y0 = p.clientY;
      t0 = p.timeStamp;
      from = at;
      way = "";
      id = p.pointerId;
    };
    const move = (p: PointerEvent) => {
      if (p.pointerId !== id || way === "y") return;
      const dx = p.clientX - x0,
        dy = p.clientY - y0;
      if (!way) {
        if (Math.hypot(dx, dy) < 9) return;
        way = Math.abs(dx) > Math.abs(dy) * 1.2 ? "x" : "y";
        if (way === "y") return;
        f.setPointerCapture?.(id);
      }
      const { right, left } = opts.current,
        x = from + dx;
      put(x > 0 ? (left ? (x < 96 ? x : 96 + stretch(x - 96, 60)) : stretch(x, 34)) : right ? x : -stretch(-x, 34), false);
    };
    const up = (p: PointerEvent) => {
      if (p.pointerId !== id) return;
      id = -1;
      if (way !== "x") return;
      eat = Date.now() + 350;
      const { right, far, left } = opts.current,
        v = (p.clientX - x0) / Math.max(1, p.timeStamp - t0);
      if (p.type === "pointercancel") return close();
      if (left && at > 84) {
        left();
        return close();
      }
      if (right && at < -e.offsetWidth * 0.56) {
        shut = null;
        put(-e.offsetWidth, true);
        setTimeout(far, moves() ? 170 : 0);
        // One that is still at work stays, and is told so.
        return void setTimeout(() => e.isConnected && at < 0 && close(), 900);
      }
      if (right && (at < -right * 0.55 || (v < -0.35 && at < -20))) {
        put(-right, true);
        shut = close;
      } else close();
    };
    // Lifting the finger is no tap when it has drawn the row; and a tap on an open one closes it.
    const click = (c: MouseEvent) => {
      if ((c.target as HTMLElement).closest(".swp-a")) return;
      if (Date.now() < eat || at !== 0) {
        c.preventDefault();
        c.stopPropagation();
        if (Date.now() >= eat) close();
      }
    };
    e.addEventListener("pointerdown", down);
    e.addEventListener("pointermove", move);
    e.addEventListener("pointerup", up);
    e.addEventListener("pointercancel", up);
    e.addEventListener("click", click, true);
    return () => {
      if (shut === close) shut = null;
      e.removeEventListener("pointerdown", down);
      e.removeEventListener("pointermove", move);
      e.removeEventListener("pointerup", up);
      e.removeEventListener("pointercancel", up);
      e.removeEventListener("click", click, true);
      f.style.transform = f.style.transition = "";
      e.classList.remove("swiped", "far", "lft");
    };
  }, [on]);
}

/** A page that is drawn down at its top is asked for anew. "mark" is what shows how far it has come. */
export function usePull(page: Box, mark: Box, again: () => Promise<unknown>) {
  const run = useRef(again);
  run.current = again;
  useLayoutEffect(() => {
    const e = page.current,
      m = mark.current;
    if (!e || !m || !isPhone) return;
    const FAR = 74;
    let y0 = 0,
      x0 = 0,
      d = 0,
      on = false,
      busy = false;
    const put = (x: number, soft: boolean) => {
      d = x;
      m.classList.toggle("go", soft);
      m.style.opacity = String(Math.min(1, x / 40));
      m.style.transform = `translateY(${x * 0.62}px)`;
      m.querySelector<SVGElement>(".mark")?.style.setProperty("transform", `rotate(${x * 4.2 - 90}deg)`);
    };
    // Touches and not pointers: a page that can be scrolled takes the pointer away as soon as it moves.
    const start = (t: TouchEvent) => {
      on = !busy && t.touches.length === 1 && e.scrollTop <= 0 && t.touches[0].clientX > EDGE;
      y0 = t.touches[0].clientY;
      x0 = t.touches[0].clientX;
      d = 0;
    };
    const move = (t: TouchEvent) => {
      if (!on) return;
      const dy = t.touches[0].clientY - y0;
      if (!d && Math.abs(t.touches[0].clientX - x0) > Math.abs(dy)) on = false;
      if (e.scrollTop > 0 || dy <= 0) return void (d && put(0, true));
      put(stretch(dy, 150), false);
    };
    const end = async () => {
      if (!on) return;
      on = false;
      if (d < FAR * 0.7) return put(0, true);
      busy = true;
      put(56, true);
      const t = Date.now();
      await run.current().catch(() => {});
      // It must be seen that something was done, also when it took no time.
      setTimeout(
        () => {
          put(0, true);
          setTimeout(() => (busy = false), 250);
        },
        Math.max(0, 550 - (Date.now() - t)),
      );
    };
    e.addEventListener("touchstart", start, { passive: true });
    e.addEventListener("touchmove", move, { passive: true });
    e.addEventListener("touchend", end);
    e.addEventListener("touchcancel", end);
    return () => {
      e.removeEventListener("touchstart", start);
      e.removeEventListener("touchmove", move);
      e.removeEventListener("touchend", end);
      e.removeEventListener("touchcancel", end);
    };
  }, []);
}
