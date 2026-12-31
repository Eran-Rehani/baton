import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { words } from "../core/calendar.ts";
import type { QuotaWindow, Session } from "../core/types.ts";
import { ago, pctLeft, plural, span, when } from "./format.ts";
import { Icon } from "./icons.tsx";
import { useLeaving } from "./look.ts";
import {
  acc,
  askedIn,
  checkNotices,
  clock,
  isBusy,
  isPhone,
  native,
  notices,
  openFileOnMac,
  openNoticeSettings,
  rpc,
  slow,
  team,
  toast,
  triggers,
  isMacApp,
} from "./store.ts";
/** Which account: a small tile, with its name beside it where that is not clear from the place. */
/** "fan": it stands for a session with so many agents. Those that are put away lie below it like cards, and it shows an arrow when it is pointed at. */
export const Badge = ({ a, name, fan }: { a: string; name?: boolean; fan?: { n: number; open: boolean } }) => {
  const x = acc(a);
  if (!x) return null;
  const tile = (
    <span class={`badge k-${x.color} ${fan ? `fan ${fan.open ? "open" : ""} ${fan.n > 1 ? "" : "one"}` : ""}`} title={x.label}>
      {fan ? <span>{x.badge}</span> : x.badge}
      {fan && <Icon n="chev" s={11} c={fan.open ? "r90" : ""} />}
    </span>
  );
  return name ? (
    <span class="who">
      {tile}
      {x.label}
    </span>
  ) : (
    tile
  );
};
export const Beat = ({ title = "Working" }: { title?: string } = {}) => (
  <span class="beat" title={title}>
    <i />
    <i />
    <i />
  </span>
);
export function State({ s }: { s: Session }) {
  if (s.status === "working" || s.status === "starting") return <Beat title={s.statusText || "Working"} />;
  if (s.status === "waiting") return <span class="dot need" title="Needs you" />;
  if (s.status === "error") return <span class="dot err" title={s.statusText || "Stopped with an error"} />;
  if (s.unread) return <span class="dot new" title="New answer" />;
  if (askedIn.value.has(s.uid))
    return (
      <span class="dot-q" title="Asked you something at the end of its answer">
        ?
      </span>
    );
  return s.owner === "external" ? <span class="dot open" title="Open in a terminal" /> : null;
}
/** Commands that run in a session, and what will happen in it by itself: messages scheduled here and timers the agent has set. */
export const Marks = ({ s }: { s: Session }) => {
  const at = team(s.uid).filter(isBusy).length,
    l = [
      ...triggers.value
        .filter((t) => t.state === "armed" && t.do.type === "send" && t.do.uid === s.uid)
        .map((t) =>
          t.goOn
            ? `Goes on by itself ${when(t.dueAt!)}`
            : t.repeat
              ? `${words(t.repeat)}, next ${when(t.dueAt!)}: ${t.label}`
              : `Message ${t.dueAt ? when(t.dueAt) : t.when.type === "session" ? "after another session" : "at the next reset"}: ${t.label}`,
        ),
      ...(s.timers || []).map((t) => `Timer ${when(t.at)}${t.text ? `: ${t.text}` : ""}`),
    ];
  return (
    <>
      {at > 0 && (
        <span class="mk" title={`${plural(at, "agent")} working for it`}>
          <Icon n="agent" s={12} />
          {at}
        </span>
      )}
      {s.shells ? (
        <span class="mk" title={`${plural(s.shells, "command")} running`}>
          <Icon n="shell" s={12} />
          {s.shells}
        </span>
      ) : null}
      {s.inView && isMacApp && (
        <span class="mk" title="Kept in view above other apps">
          <Icon n="pip" s={12} />
        </span>
      )}
      {s.paints ? (
        <span class="mk" title={`${plural(s.paints, "picture")} being made on the PC`}>
          <Icon n="picture" s={12} />
          {s.paints > 1 ? s.paints : null}
        </span>
      ) : null}
      {l.length > 0 && (
        <span class="mk" title={l.join("\n")}>
          <Icon n="clock" s={12} />
          {l.length > 1 ? l.length : null}
        </span>
      )}
    </>
  );
};
/** What a list row shows at its end: the state while something happens, otherwise how long ago it was. */
export const Since = ({ s }: { s: Session }) => (
  <>
    <State s={s} />
    {s.status === "working" && s.since ? (
      <time>{span(clock.value - s.since)}</time>
    ) : s.status === "waiting" || s.unread ? null : (
      <time>{ago(s.updated)}</time>
    )}
  </>
);
export const Btn = ({
  children,
  kind = "",
  icon,
  onClick,
  title,
  disabled,
  sm,
  kbd,
  type = "button",
  busy,
}: {
  children?: ComponentChildren;
  kind?: string;
  icon?: string;
  onClick?: (e: MouseEvent) => void;
  title?: string;
  disabled?: boolean;
  sm?: boolean;
  kbd?: string;
  type?: any;
  busy?: boolean;
}) => (
  <button
    type={type}
    class={`btn ${kind} ${sm ? "sm" : ""} ${children ? "" : "io"}`}
    title={title}
    aria-label={children ? undefined : title}
    disabled={disabled || busy}
    onClick={onClick as any}
  >
    {busy ? <span class="spin" /> : icon && <Icon n={icon} s={sm ? 14 : 16} />}
    {children}
    {kbd && <kbd>{kbd}</kbd>}
  </button>
);
export function Menu({
  button,
  items,
  align = "right",
  up,
  cls = "",
}: {
  button: ComponentChildren;
  items: () => (
    | {
        label: string;
        icon?: string;
        run?: () => void;
        sub?: string;
        on?: boolean;
        danger?: boolean;
        off?: boolean;
        head?: boolean;
        note?: boolean;
      }
    | "-"
    | null
    | false
  )[];
  align?: "left" | "right";
  up?: boolean;
  cls?: string;
}) {
  const [open, set] = useState(false),
    ref = useRef<HTMLDivElement>(null),
    pop = useRef<HTMLDivElement>(null);
  // At once, so that Escape works as soon as the menu is there.
  useLayoutEffect(() => {
    if (!open) return;
    const f = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && set(false),
      k = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          set(false);
          (ref.current?.querySelector("button") as any)?.focus();
        }
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          const b = [...(pop.current?.querySelectorAll("button:not(:disabled)") || [])] as HTMLElement[],
            i = b.indexOf(document.activeElement as any);
          b[(i + (e.key === "ArrowDown" ? 1 : -1) + b.length) % b.length]?.focus();
        }
      };
    document.addEventListener("mousedown", f);
    document.addEventListener("keydown", k, true);
    return () => {
      document.removeEventListener("mousedown", f);
      document.removeEventListener("keydown", k, true);
    };
  }, [open]);
  return (
    <div class={`menu ${cls}`} ref={ref}>
      <div class="menu-b" onClick={() => set(!open)}>
        {button}
      </div>
      {open && isPhone && <div class="shade" onClick={() => set(false)} />}
      {open && <Pop at={pop} cls={`${align} ${up ? "up" : ""}`} items={items()} off={() => set(false)} />}
    </div>
  );
}
/** Where a right click has asked for a menu: the next one opens there. */
let spot: { x: number; y: number } | null = null;
/** A right click opens the menu that stands at the end of a row, where the pointer is. */
export function byRight(e: MouseEvent, row: HTMLElement) {
  const m = row.querySelector<HTMLElement>(".menu-b");
  if (!m || isPhone || (e.target as HTMLElement).closest(".pop")) return;
  e.preventDefault();
  e.stopPropagation();
  if (m.parentElement!.querySelector(".pop")) return;
  spot = { x: e.clientX, y: e.clientY };
  m.click();
}
/** The menu itself. It lies above everything, goes to where it fits, stays at its button when that is scrolled, and leaves softly. */
function Pop({ at, cls, items, off }: { at: { current: HTMLDivElement | null }; cls: string; items: any[]; off: () => void }) {
  useLeaving(at);
  useLayoutEffect(() => {
    const p = at.current,
      here = spot;
    spot = null;
    if (!p || isPhone) return; // there it is a sheet at the bottom, placed by the style sheet
    p.showPopover?.();
    const place = () => {
      const r = here ? new DOMRect(here.x, here.y, 0, 0) : p.parentElement!.getBoundingClientRect(),
        gap = here ? 1 : 6;
      p.style.maxHeight = "";
      const w = p.offsetWidth,
        h = p.offsetHeight,
        below = innerHeight - 8 - gap - r.bottom,
        above = r.top - gap - 8,
        up = /\bup\b/.test(cls) ? above >= h || above >= below : below < h && above > below;
      p.style.maxHeight = `${Math.max(90, Math.min(460, up ? above : below))}px`;
      const x = here || /\bleft\b/.test(cls) ? r.left : r.right - w;
      p.style.left = `${Math.max(8, Math.min(innerWidth - 8 - w, x))}px`;
      p.style.top = `${up ? r.top - gap - p.offsetHeight : r.bottom + gap}px`;
      p.style.transformOrigin = `${here || /\bleft\b/.test(cls) ? "0" : "100%"} ${up ? "100%" : "0"}`;
    };
    place();
    p.querySelector("button.on")?.scrollIntoView?.({ block: "nearest" });
    const moved = (e: Event) => {
      const t = e.target as Node;
      if (t === p || !t.contains(p)) return;
      here ? off() : place();
    };
    document.addEventListener("scroll", moved, true);
    addEventListener("resize", off);
    return () => {
      document.removeEventListener("scroll", moved, true);
      removeEventListener("resize", off);
    };
  }, []);
  return (
    <div class={`pop ${cls}`} ref={at} role="menu" {...(isPhone ? {} : { popover: "manual" as const })}>
      {items
        .filter(Boolean)
        .filter((x, n, l) => x !== "-" || (n > 0 && n < l.length - 1 && l[n - 1] !== "-"))
        .map((i: any, n) =>
          i === "-" ? (
            <hr key={n} />
          ) : i.note ? (
            <p key={n}>{i.label}</p>
          ) : i.head ? (
            <div class="mh" key={n}>
              {i.label}
            </div>
          ) : (
            <button
              key={n}
              role="menuitem"
              type="button"
              disabled={i.off}
              class={`${i.on ? "on" : ""} ${i.danger ? "danger" : ""}`}
              onClick={() => {
                off();
                i.run?.();
              }}
            >
              <span class="mi">{i.on ? <Icon n="check" s={14} /> : i.icon ? <Icon n={i.icon} s={15} /> : null}</span>
              <span class="ml">
                <span dir="auto">{i.label}</span>
                {i.sub && <small dir="auto">{i.sub}</small>}
              </span>
            </button>
          ),
        )}
    </div>
  );
}
/** A gauge: how much is left. "two": a second ring inside it. The number stands in the middle where there is room for one. */
export function Ring({
  v,
  two,
  s = 40,
  w = 4,
  text,
  tone = "",
  tone2 = "",
  stale,
  title,
  children,
}: {
  v: number | null;
  two?: number | null;
  s?: number;
  w?: number;
  text?: string;
  tone?: string;
  tone2?: string;
  stale?: boolean;
  title?: string;
  children?: ComponentChildren;
}) {
  const one = (x: number | null, r: number, cls: string) => {
    const c = 2 * Math.PI * r,
      p = Math.max(0, Math.min(1, (x ?? 0) / 100));
    return (
      <>
        <circle class="t" cx={s / 2} cy={s / 2} r={r} stroke-width={w} />
        {x != null && p > 0 && (
          <circle
            class={`v ${cls}`}
            cx={s / 2}
            cy={s / 2}
            r={r}
            stroke-width={w}
            stroke-dasharray={`${c} ${c}`}
            stroke-dashoffset={c * (1 - p)}
            transform={`rotate(-90 ${s / 2} ${s / 2})`}
          />
        )}
      </>
    );
  };
  return (
    <svg
      class={`ringg ${stale ? "stale" : ""}`}
      width={s}
      height={s}
      viewBox={`0 0 ${s} ${s}`}
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      {one(v, (s - w) / 2, tone)}
      {two !== undefined && one(two, (s - w) / 2 - w - 1.5, `v2 ${tone2}`)}
      {text != null && (
        <text
          x={s / 2}
          y={s / 2}
          font-size={Math.round((two === undefined ? s * 1.02 - 2 * w : s - 4 * w) * (text.length > 3 ? 0.36 : 0.42) * 10) / 10}
        >
          {text.replace("%", "")}
          {text.endsWith("%") && <tspan class="pc">%</tspan>}
        </text>
      )}
      {children}
    </svg>
  );
}
/** How far an agent has come with its own list of tasks: a piece for each of them, the one it is at in motion. */
export const Steps = ({ todo: [done, all], what = "task" }: { todo: [number, number]; what?: string }) => (
  <span class="stepb" title={`${done} of ${plural(all, what)} done`}>
    {all <= 14 ? (
      Array.from({ length: all }, (_, i) => <i class={i < done ? "done" : i === done ? "cur" : ""} />)
    ) : (
      <i class="many" style={{ "--v": `${(done / all) * 100}%` } as any} />
    )}
  </span>
);
/** How worrying it is that so little is left. */
export const toneOf = (left: number | null, keep = 0) => (left == null ? "" : left <= 5 ? "bad" : left <= 20 || left <= keep ? "low" : "");
const soon = (w: QuotaWindow) => (w.fullAt && w.fullAt > slow.value ? w.fullAt : null);
/** Everything known about a capacity window, for tooltips. */
export const tip = (w: QuotaWindow) => {
  const l = pctLeft(w.used),
    full = soon(w);
  return [
    `${w.label}: ${l == null ? "no reading since the last reset" : l + "% left"}`,
    w.resetsAt && `resets ${when(w.resetsAt)}`,
    full && `used up ${when(full)} at this pace`,
    w.stale && `read ${ago(w.at)} ago`,
  ]
    .filter(Boolean)
    .join(", ");
};
/** One capacity window on one line. The bar shows what is left, like AI Quota Bar. "first": its quota expires first of all. */
export function Meter({ w, wide, first, keep }: { w: QuotaWindow; wide?: boolean; first?: boolean; keep?: number }) {
  const l = pctLeft(w.used),
    tone = l == null ? "na" : l <= 5 ? "bad" : l <= 20 || l <= (keep || 0) ? "low" : "",
    full = soon(w),
    left = w.resetsAt ? span(w.resetsAt - slow.value) : "";
  return (
    <div
      class={`meter ${tone} ${w.stale ? "stale" : ""} ${wide ? "wide" : ""}`}
      title={[first && "Use this first, it expires soonest", tip(w), keep && `${keep}% is kept for you`].filter(Boolean).join("\n")}
    >
      <span>{wide ? w.label : w.span > 1000 ? "7d" : `${Math.round(w.span / 60)}h`}</span>
      <div class="mb-t" role="meter" aria-valuenow={l ?? undefined} aria-valuemin={0} aria-valuemax={100} aria-label={w.label + " left"}>
        <i style={{ width: `${l ?? 0}%` }} />
        {keep ? <s style={{ left: `${keep}%` }} /> : null}
      </div>
      <b>{l == null ? "–" : `${l}%`}</b>
      <em class={full ? "warn-t" : first ? "next" : ""}>{wide && full ? `full in ${span(full - slow.value)}` : left}</em>
    </div>
  );
}
export function openLink(href: string, cwd?: string) {
  if (/^(https?|mailto):/i.test(href)) {
    if ((window as any).webkit?.messageHandlers?.baton) native("openUrl", { url: href });
    else window.open(href, "_blank", "noopener");
    return;
  }
  if (isPhone) return void toast("Files open on the Mac only");
  let p = decodeURIComponent(
    href
      .replace(/^file:\/\//, "")
      .replace(/#.*$/, "")
      .replace(/:\d+(:\d+)?$/, ""),
  );
  if (!p) return;
  if (!/^[/~]/.test(p) && cwd) p = cwd + "/" + p;
  openFileOnMac(p);
}
export const Empty = ({ icon, title, children }: { icon: string; title: string; children?: ComponentChildren }) => (
  <div class="empty">
    <Icon n={icon} s={22} />
    <b>{title}</b>
    {children && <p>{children}</p>}
  </div>
);
/** Shown while macOS keeps Baton from notifying; it goes away by itself. */
export const Notices = () =>
  notices.value === "ask" || notices.value === "off" ? (
    <div class="limit">
      <Icon n="bell" s={16} />
      <span>{notices.value === "ask" ? "Know when an agent needs you" : `${isPhone ? "iOS" : "macOS"} blocks Baton's notifications`}</span>
      {(notices.value === "ask" || !isPhone) && (
        <Btn sm onClick={() => (notices.value === "ask" ? checkNotices(true) : openNoticeSettings())}>
          {notices.value === "ask" ? "Turn on" : "Open Settings"}
        </Btn>
      )}
    </div>
  ) : null;
/** An explanation that stays out of the way until someone asks for it. */
export const Info = ({ children }: { children: ComponentChildren }) => (
  <Menu
    align="left"
    cls="info"
    button={
      <button type="button" class="dots" title={typeof children === "string" ? children : "About this"}>
        <Icon n="info" s={14} />
      </button>
    }
    items={() => [{ label: children as string, note: true }]}
  />
);
/** Marks which of several children is in use, for a thumb that slides there: --x and --w, or --y. */
export function useThumb(box: { current: HTMLElement | null }) {
  useLayoutEffect(() => {
    const e = box.current;
    if (!e) return;
    const on = e.querySelector<HTMLElement>(":scope > .on");
    e.style.setProperty("--there", on ? "1" : "0");
    if (!on || !on.offsetWidth) return;
    e.style.setProperty("--x", `${on.offsetLeft}px`);
    e.style.setProperty("--y", `${on.offsetTop}px`);
    e.style.setProperty("--w", `${on.offsetWidth}px`);
    // It is there at once and moves only from the second time on.
    if (!e.classList.contains("ready")) requestAnimationFrame(() => e.classList.add("ready"));
  });
  // Another text size, or a phone that is turned.
  useEffect(() => {
    const e = box.current;
    if (!e) return;
    const o = new ResizeObserver(() => {
      const on = e.querySelector<HTMLElement>(":scope > .on");
      if (!on?.offsetWidth) return;
      e.style.setProperty("--x", `${on.offsetLeft}px`);
      e.style.setProperty("--y", `${on.offsetTop}px`);
      e.style.setProperty("--w", `${on.offsetWidth}px`);
    });
    o.observe(e);
    return () => o.disconnect();
  }, []);
}
export const Seg = <T extends string>({ value, options, on }: { value: T; options: [T, string][]; on: (v: T) => void }) => {
  const box = useRef<HTMLDivElement>(null);
  useThumb(box);
  return (
    <div class="seg" role="tablist" ref={box}>
      {options.map(([v, l]) => (
        <button type="button" role="tab" aria-selected={v === value} class={v === value ? "on" : ""} onClick={() => on(v)}>
          {l}
        </button>
      ))}
    </div>
  );
};
export const Toggle = ({
  on,
  set,
  label,
  sub,
  disabled,
}: {
  on: boolean;
  set: (v: boolean) => void;
  label: string;
  sub?: ComponentChildren;
  disabled?: boolean;
}) => (
  <label class={`toggle ${disabled ? "dis" : ""}`}>
    <span>
      <b>{label}</b>
      {sub && <small>{sub}</small>}
    </span>
    <input
      type="checkbox"
      role="switch"
      {
        ...(isPhone ? { switch: true } : {}) /* iOS gives a tick for a real switch that is really touched */
      }
      checked={on}
      disabled={disabled}
      onChange={(e) => set((e.target as HTMLInputElement).checked)}
    />
    <i />
  </label>
);
export function useOnce<T>(f: () => Promise<T>, deps: any[]): [T | null, string | null, () => void] {
  const [v, set] = useState<T | null>(null),
    [e, err] = useState<string | null>(null),
    [n, again] = useState(0);
  useEffect(() => {
    let on = true;
    err(null);
    f().then(
      (x) => on && set(x),
      (x) => on && err(x.message),
    );
    return () => {
      on = false;
    };
  }, [...deps, n]);
  return [v, e, () => again((x) => x + 1)];
}
/** Grey lines where something is on its way. */
export const Skel = () => (
  <div class="skel" role="status" aria-label="Loading">
    <i />
    <i />
    <i />
  </div>
);
/** A shortcut in brackets, as it is written on a Mac and on Linux. */
const SHORTCUT = / ?\(((?:[⌃⌥⇧⌘]+|(?:Ctrl|Alt|Shift)\+)[^\s)]*|⏎|Enter|Esc|F9|F11)\)/g;
/**
 * What a pointer rests on says what it is, with its keys as caps. The words stand in "title", as they always did, so that screen readers and
 * tests find them; the title is taken away only while the pointer is there, or the system would show its own label as well.
 */
export function Tips() {
  const [t, set] = useState<{ text: string; keys: string[]; r: DOMRect; side: boolean } | null>(null),
    box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let on: HTMLElement | null = null,
      had = "",
      wait: any = 0,
      last = 0;
    const off = () => {
      clearTimeout(wait);
      if (on && !on.hasAttribute("title")) on.setAttribute("title", had); // one that was changed meanwhile is right already
      if (on) last = Date.now();
      on = null;
      set(null);
    };
    const over = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      const x = (e.target as HTMLElement).closest?.<HTMLElement>("[title]") || null;
      if (on && on.contains(e.target as Node) && (!x || x === on)) return;
      if (on) off();
      if (!x || !x.getAttribute("title")!.trim()) return;
      on = x;
      had = x.getAttribute("title")!;
      x.removeAttribute("title");
      if (x.closest(".side-l .hit-a")) return; // a row of the list has a card of its own (Peek.tsx)
      const show = () => {
        if (!on?.isConnected) return off();
        const keys = [...had.matchAll(SHORTCUT)].map((m) => m[1]),
          text = had.replace(SHORTCUT, "").trim();
        if (on.dataset.keys) keys.push(on.dataset.keys);
        set({ text, keys, r: on.getBoundingClientRect(), side });
      };
      const side = !!x.closest(".rail, .side-l");
      // The first one takes a moment. Whoever looks around sees the next ones at once, but not beside every row of the list.
      wait = setTimeout(show, x.closest(".side-l") ? 1100 : Date.now() - last < 400 ? 60 : 620);
    };
    const leave = (e: PointerEvent) => !e.relatedTarget && off();
    document.addEventListener("pointerover", over);
    document.addEventListener("pointerout", leave);
    for (const n of ["pointerdown", "keydown", "wheel", "blur"]) addEventListener(n, off, { capture: true, passive: true });
    return () => {
      off();
      document.removeEventListener("pointerover", over);
      document.removeEventListener("pointerout", leave);
      for (const n of ["pointerdown", "keydown", "wheel", "blur"]) removeEventListener(n, off, true);
    };
  }, []);
  useLayoutEffect(() => {
    const e = box.current;
    if (!e || !t) return;
    const w = e.offsetWidth,
      h = e.offsetHeight,
      below = t.r.bottom + 7 + h < innerHeight - 6,
      x = t.side ? t.r.right + 8 : Math.max(8, Math.min(innerWidth - w - 8, t.r.left + t.r.width / 2 - w / 2)),
      y = t.side ? t.r.top + t.r.height / 2 - h / 2 : below ? t.r.bottom + 7 : t.r.top - 7 - h;
    e.style.left = `${x}px`;
    e.style.top = `${Math.max(6, y)}px`;
  }, [t]);
  return t ? (
    <div class="tipb" ref={box} role="presentation">
      <span>{t.text}</span>
      {t.keys.map((k) => (
        <kbd>{k}</kbd>
      ))}
    </div>
  ) : null;
}
