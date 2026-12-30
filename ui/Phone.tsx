// Baton on the owner's phone: the same views with a tab bar, after pairing with the Mac. The core decides what a phone may do
// (core/remote.ts); this file only leaves out what makes no sense here.
import { effect, signal } from "@preact/signals";
import type { ComponentChildren } from "preact";
import { useRef, useState } from "preact/hooks";
import { Badge, Btn, Notices, Seg, Toggle, useOnce, useThumb } from "./bits.tsx";
import { Gauge } from "./Capacity.tsx";
import { Day, useDay } from "./Day.tsx";
import { plural, span, usd, when } from "./format.ts";
import { Icon, Mark } from "./icons.tsx";
import { IdeaBar, selecting } from "./Ideas.tsx";
import { colour, painted } from "./look.ts";
import { Page } from "./Pages.tsx";
import { nearEnd, sections } from "./list.ts";
import { SelectBar, picking, select } from "./Select.tsx";
import { Filter, List } from "./Sidebar.tsx";
import {
  accounts,
  act,
  armedCount,
  checkNotices,
  commands,
  connect,
  drafts,
  expiring,
  go,
  ideaNews,
  isPhone,
  machines,
  mayAct,
  modal,
  needs,
  notices,
  online,
  palette,
  presence,
  quotas,
  ready,
  rpc,
  sessions,
  setNotifier,
  slow,
  systems,
  toast,
  todo,
  todoCount,
  todoLate,
  triggers,
  unread,
  view,
  type View,
  wake,
  whenRemoved,
} from "./store.ts";

interface Me {
  name?: string;
  scope?: "view" | "act";
  details?: boolean;
  push?: boolean;
  /** Public key for notifications. */ key?: string;
  /** The build of the page that the Mac has now. */ page?: string;
  version?: string;
}
export const me = signal<Me | null>(null);
const found = signal(true),
  standalone = matchMedia("(display-mode: standalone)").matches || (navigator as any).standalone === true;
const post = async (path: string, body: unknown = {}) => {
  const r = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || "The Mac did not accept this");
  return j;
};
async function know() {
  try {
    const r = await fetch("/me", { cache: "no-store", signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw 0;
    me.value = await r.json();
    mayAct.value = me.value?.scope === "act";
    found.value = true;
    return true;
  } catch {
    found.value = false;
    return false;
  }
}

// ---------------------------------------------------------------- light and dark
type Theme = "system" | "light" | "dark";
/** The phone has its own: it is often dark around it when it is light around the Mac. Only this phone knows it. */
const theme = signal<Theme>((localStorage.getItem("baton.theme") as Theme) || "system");
function dress() {
  const r = document.documentElement;
  if (theme.value === "system") delete r.dataset.theme;
  else r.dataset.theme = theme.value;
  painted();
  // The strip behind the clock has the colour of the page.
  const c = colour("--bg");
  document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((m) => (m.content = c));
}
if (isPhone) {
  dress();
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", dress);
}

// ---------------------------------------------------------------- notifications
const quiet = {
  get: () => localStorage.getItem("baton.quiet") === "1",
  set: (v: boolean) => (v ? localStorage.setItem("baton.quiet", "1") : localStorage.removeItem("baton.quiet")),
};
const bytes = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
async function subscribe(ask: boolean): Promise<string | null> {
  const m = me.value;
  if (!m?.key || !("Notification" in window) || !("PushManager" in window)) return null;
  if (ask) {
    quiet.set(false);
    await Notification.requestPermission();
  }
  if (quiet.get()) return null;
  if (Notification.permission !== "granted") return Notification.permission === "denied" ? "off" : "ask";
  const push = (await navigator.serviceWorker.ready).pushManager,
    sub = (await push.getSubscription()) || (await push.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(m.key) }));
  if (!m.push || ask) {
    await post("/push", { sub: sub.toJSON() });
    me.value = { ...me.value, push: true };
  }
  return "on";
}
async function silence() {
  quiet.set(true);
  const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
  await sub?.unsubscribe();
  await post("/push", { sub: null });
  me.value = { ...me.value, push: false };
  notices.value = null;
}
/** Notices of things that are settled by now disappear, and the icon shows what is left. */
function tidy() {
  const n = needs.value.length;
  (navigator as any).setAppBadge?.(n).catch(() => {});
  navigator.serviceWorker?.ready
    .then((r) => r.getNotifications())
    .then((l) =>
      l.forEach((x) => {
        const s = sessions.value.get(x.data?.uid);
        if (s && s.status !== "waiting" && !s.unread) x.close();
      }),
    )
    .catch(() => {});
}

// ---------------------------------------------------------------- start
let wanted = new URLSearchParams(location.search).get("s");
const openWanted = () => {
  if (!wanted || !ready.value) return;
  const u = wanted;
  wanted = null;
  commands.open(u);
};
/**
 * The phone can keep a page asleep for days, and Baton may have been updated since. Then the page begins anew at the same place, so that it fits
 * the Mac again: not while something is written in it, and once for each build, so that a bad connection never makes it go round in circles.
 */
function renew() {
  const now = me.value?.page,
    own = document.querySelector<HTMLScriptElement>('script[src^="/app.js"]')?.src.split("?v=")[1];
  if (!now || !own || now === own || sessionStorage.getItem("baton.page") === now) return;
  const written = [...document.querySelectorAll<HTMLInputElement>("textarea, input:not([type=checkbox])")].some((e) => e.value);
  if (written || drafts.size || modal.value) return;
  sessionStorage.setItem("baton.page", now);
  const v = view.value,
    uid = wanted || (v.v === "session" ? v.uid : "");
  location.replace(uid ? `/?s=${encodeURIComponent(uid)}` : "/");
}
export async function startPhone() {
  history.replaceState(null, "", "/");
  setNotifier((ask) =>
    subscribe(ask).catch((e) => {
      if (ask) toast(e.message || "Notifications could not be turned on", "error");
      return "ask";
    }),
  );
  const out = () => {
    ready.value = false;
    me.value = {};
  };
  whenRemoved(out, async () => {
    if ((await know()) && !me.value?.scope) out();
  });
  navigator.serviceWorker?.register("/sw.js").catch(() => {});
  navigator.serviceWorker?.addEventListener("message", (e) => {
    wanted = e.data?.open || null;
    openWanted();
  });
  const maxH = { p: 0, l: 0 };
  const fit = () => {
    const v = visualViewport!,
      r = document.documentElement,
      h = Math.round(v.height),
      k = innerWidth > innerHeight ? "l" : "p";
    if (h > maxH[k]) maxH[k] = h;
    const base = Math.max(innerHeight, maxH[k]);
    r.style.setProperty("--vh", `${h}px`);
    r.classList.toggle("keys", base - h > 100);
    if (scrollY) scrollTo(0, 0); // the keyboard pushes the page up; the layout already made room for it
  };
  visualViewport?.addEventListener("resize", fit);
  visualViewport?.addEventListener("scroll", fit);
  fit();
  document.addEventListener("visibilitychange", () => {
    presence();
    if (document.visibilityState !== "visible") return;
    if (!found.value || !me.value?.scope) return void enter();
    wake();
    checkNotices();
    know().then((there) => there && renew()); // rights may have changed on the Mac, and Baton itself
  });
  effect(() => {
    if (ready.value) openWanted();
  });
  effect(() => {
    needs.value;
    unread.value;
    if (ready.value) tidy();
  });
  await enter();
}
let again: any = 0,
  entering: Promise<void> | null = null;
/** Asks who we are and connects. Several reasons to do so at the same moment share one attempt. */
const enter = () => (entering ??= enter1().finally(() => (entering = null)));
async function enter1() {
  clearTimeout(again);
  if (!(await know())) return void (again = setTimeout(enter, 6000));
  if (me.value?.scope) {
    connect();
    checkNotices();
  }
}

// ---------------------------------------------------------------- screens
const Hello = ({ title, children }: { title: string; children?: ComponentChildren }) => (
  <main class="hello">
    <Mark s={56} />
    <h1>{title}</h1>
    {children}
  </main>
);
function Pair() {
  const [code, set] = useState(""),
    [err, setErr] = useState(""),
    [busy, setBusy] = useState(false),
    [here, setHere] = useState(standalone || !/iPhone|iPad/.test(navigator.userAgent));
  const send = async (c: string) => {
    setBusy(true);
    setErr("");
    try {
      await post("/pair", {
        code: c,
        name: /iPad/.test(navigator.userAgent) ? "iPad" : /iPhone/.test(navigator.userAgent) ? "iPhone" : "Phone",
      });
      await enter();
    } catch (e: any) {
      setErr(e.message);
      set("");
    }
    setBusy(false);
  };
  if (!here)
    return (
      <Hello title="Put Baton on your Home Screen">
        <ol>
          <li>
            Tap <Icon n="share" s={18} /> Share
          </li>
          <li>Add to Home Screen</li>
          <li>Open Baton there</li>
        </ol>
        <button type="button" class="tl" onClick={() => setHere(true)}>
          Stay in the browser, without notifications
        </button>
      </Hello>
    );
  return (
    <Hello title="Enter the code from your Mac">
      <p>Baton › Settings › Devices › iPhone</p>
      <input
        class="field code"
        inputMode="numeric"
        autocomplete="one-time-code"
        aria-label="Code"
        placeholder="0000 0000"
        maxLength={9}
        value={code}
        disabled={busy}
        onInput={(e) => {
          const d = (e.target as HTMLInputElement).value.replace(/\D/g, "").slice(0, 8);
          set(d.length > 4 ? `${d.slice(0, 4)} ${d.slice(4)}` : d);
          if (d.length === 8) send(d);
        }}
      />
      {busy ? <span class="spin" /> : <p class="need-t">{err || " "}</p>}
    </Hello>
  );
}
const TABS: [View["v"], string, string][] = [
  ["now", "now", "Now"],
  ["sessions", "sessions", "Sessions"],
  ["ideas", "ideas", "Ideas"],
  ["control", "control", "Control"],
];
/** What lies on top of Control. */
const UNDER = ["todo", "relay", "capacity", "systems", "insights", "settings"];
/** The bar of glass: four places, and the button for what one does most. A second tap on a place goes to its top. */
const Dock = () => {
  const box = useRef<HTMLElement>(null),
    v = view.value.v,
    at = UNDER.includes(v) ? "control" : v,
    asks = needs.value.length,
    n: Partial<Record<View["v"], number>> = { now: asks || unread.value.length, ideas: ideaNews.value, control: troubles().length };
  useThumb(box);
  return (
    <div class="dock">
      <nav class="tabs" ref={box}>
        {TABS.map(([to, icon, label]) => (
          <button
            type="button"
            key={to}
            class={at === to ? "on" : ""}
            aria-current={at === to}
            onClick={() => (v === to ? document.querySelector(".page")?.scrollTo({ top: 0, behavior: "smooth" }) : go({ v: to } as View))}
          >
            <Icon n={icon} s={22} />
            {label}
            {n[to]! > 0 && (
              <span class={`cnt ${to === "now" && asks ? "need" : to === "control" ? "warn" : "live"}`} key={n[to]}>
                {n[to]}
              </span>
            )}
          </button>
        ))}
      </nav>
      {mayAct.value && (
        <button type="button" class="fab" title="New session" aria-label="New session" onClick={() => (modal.value = { m: "new" })}>
          <Icon n="plus" s={25} />
        </button>
      )}
    </div>
  );
};
const troubles = () => systems.value.filter((m) => m.state === "bad" || m.state === "warn");
export const Sessions = () => (
  <Page
    title="Sessions"
    onScroll={nearEnd}
    first={
      mayAct.value &&
      !picking.value && (
        <Btn kind="quiet" sm onClick={() => select()}>
          Select
        </Btn>
      )
    }
    acts={
      <>
        <span class="sp" />
        <Filter />
        <Btn kind="quiet" icon="search" title="Search" onClick={() => (palette.value = true)} />
      </>
    }
  >
    <List s={sections()} />
  </Page>
);
/** Everything that has no place in the bar, each as a tile that says already what one would look up there. */
export function Control() {
  const [week] = useOnce<any>(() => rpc("insights", { days: 7 }), [Math.floor(slow.value / 600e3)]),
    bad = troubles(),
    next = triggers.value.filter((t) => t.state === "armed" && t.dueAt).sort((a, b) => a.dueAt! - b.dueAt!)[0],
    missed = triggers.value.filter((t) => t.state === "missed").length,
    days = [...Array(7)].map((_, i) => {
      const t = new Date(slow.value),
        d = new Date(t.getFullYear(), t.getMonth(), t.getDate() - 6 + i),
        k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      return (week?.days || []).filter((x: any) => x.day === k).reduce((s: number, x: any) => s + (x.cost || x.tokens / 1e7), 0) as number;
    }),
    most = Math.max(...days, 1e-9),
    ran = useDay(12);
  return (
    <Page title="Control">
      <div class="hub">
        <button type="button" class="tile w2" onClick={() => go({ v: "capacity" })}>
          <header>
            <Icon n="capacity" s={20} />
            Capacity
          </header>
          <span class="rings">
            {quotas.value
              .filter((q) => q.windows.length && accounts.value.some((a) => a.id === q.account))
              .slice(0, 5)
              .map((q) => {
                const w = q.windows.find((x) => x.id === q.binding) || q.windows[0];
                return (
                  <span
                    class={`k-${accounts.value.find((a) => a.id === q.account)!.color} ${q.account === expiring.value ? "next" : ""}`}
                    key={q.account}
                  >
                    <Gauge q={q} s={62} w={5.5} />
                    <span>
                      <Badge a={q.account} /> {w.resetsAt ? span(w.resetsAt - slow.value).split(" ")[0] : ""}
                    </span>
                  </span>
                );
              })}
          </span>
        </button>
        <button type="button" class="tile" onClick={() => go({ v: "systems" })}>
          <header>
            <Icon n="systems" s={20} />
            Machines
          </header>
          {bad.length ? (
            <p class="warn-t">{bad.length === 1 ? `${bad[0].label}: ${bad[0].value}` : plural(bad.length, "problem")}</p>
          ) : (
            <ul>
              {machines.value.slice(0, 3).map((m) => (
                <li key={m.id}>
                  <span class={`dot ${m.state === "on" ? "up" : m.state === "locked" ? "lock" : "down"}`} />
                  <span>{m.name}</span>
                  {(m.jobs || []).some((j) => j.state === "running") && (
                    <em title="Jobs that run">{m.jobs!.filter((j) => j.state === "running").length}</em>
                  )}
                </li>
              ))}
            </ul>
          )}
        </button>
        <button type="button" class="tile" onClick={() => go({ v: "insights" })}>
          <header>
            <Icon n="insights" s={20} />
            Insights
          </header>
          <span>
            <b class="big">{week?.total ? (week.total.cost ? usd(week.total.cost) : `${Math.round(week.total.tokens / 1e6)}M`) : "–"}</b>
            <p>in 7 days</p>
          </span>
          <span class="minib" aria-hidden="true">
            {days.map((d) => (
              <i style={{ height: `${Math.max(4, (d / most) * 100)}%` }} />
            ))}
          </span>
        </button>
        <button type="button" class="tile w2" onClick={() => go({ v: "relay" })}>
          <header>
            <Icon n="relay" s={20} />
            Relay
            {armedCount.value > 0 && <span class="cnt">{armedCount.value}</span>}
          </header>
          {ran && ran.list.length > 0 && <Day d={ran} h={12} small />}
          {missed ? (
            <p class="warn-t">{plural(missed, "message")} missed</p>
          ) : next ? (
            <p class="one">
              <Icon n="clock" s={14} />
              {when(next.dueAt!)}
              <span dir="auto">{next.label}</span>
            </p>
          ) : (
            !ran?.list.length && <p>Hand-offs, comparisons, and what waits for its time</p>
          )}
        </button>
        <button type="button" class="tile flat w2" onClick={() => go({ v: "todo" })}>
          <Icon n="todo" s={21} />
          <span>
            <b>To do</b>
            <p class={todoLate.value ? "need-t" : ""} dir="auto">
              {todo.value.find((x) => !x.rough)?.text || "Nothing waits for you"}
            </p>
          </span>
          {todoCount.value > 0 && <span class={`cnt ${todoLate.value ? "need" : ""}`}>{todoCount.value}</span>}
          <Icon n="chev" s={13} />
        </button>
        <button type="button" class="tile flat w2" onClick={() => (modal.value = { m: "suggest" })}>
          <Icon n="spark" s={21} />
          <span>
            <b>Suggest</b>
            <p>What to go on with, and what was done</p>
          </span>
          <Icon n="chev" s={13} />
        </button>
        <button type="button" class="tile flat w2" onClick={() => go({ v: "settings" })}>
          <Icon n="phone" s={21} />
          <span>
            <b>This phone</b>
            <p>Notifications, light and dark</p>
          </span>
          <Icon n="chev" s={13} />
        </button>
      </div>
    </Page>
  );
}
export const ThisPhone = () => {
  const m = me.value || {};
  return (
    <Page title="This phone">
      <section class="grp">
        <Notices />
        <Toggle label="Notifications" on={!!m.push} set={(v) => act(v ? checkNotices(true) : silence())} />
        <Toggle
          label="Show message text"
          sub="Also on the lock screen"
          disabled={!m.push}
          on={!!m.details}
          set={(v) => act(post("/push", { details: v }).then(() => (me.value = { ...me.value, details: v })))}
        />
      </section>
      <section class="grp">
        <div class="toggle">
          <span>
            <b>Theme</b>
          </span>
          <Seg
            value={theme.value}
            options={[
              ["system", "Auto"],
              ["light", "Light"],
              ["dark", "Dark"],
            ]}
            on={(v) => {
              theme.value = v;
              localStorage.setItem("baton.theme", v);
              dress();
            }}
          />
        </div>
      </section>
      <section class="grp">
        <dl>
          <dt>Name</dt>
          <dd>{m.name}</dd>
          <dt>May</dt>
          <dd>{m.scope === "act" ? "Look and act" : "Look only"}</dd>
          <dt>Version</dt>
          <dd>{m.version}</dd>
        </dl>
      </section>
      <Btn
        kind="stop"
        onClick={() =>
          (modal.value = {
            m: "confirm",
            title: "Remove this phone?",
            text: "It has to be paired again to reach Baton.",
            ok: "Remove",
            danger: true,
            run: () =>
              act(
                silence()
                  .catch(() => {})
                  .then(() => post("/leave"))
                  .then(() => location.reload()),
              ),
          })
        }
      >
        Remove this phone
      </Btn>
    </Page>
  );
};
/** Everything around the current view. */
export function PhoneFrame({ children }: { children: ComponentChildren }) {
  if (!found.value)
    return (
      <Hello title="Your Mac is not reachable">
        <p>It may be asleep, or Tailscale is off on this phone.</p>
        <Btn onClick={() => enter()}>Try again</Btn>
      </Hello>
    );
  if (me.value && !me.value.scope) return <Pair />;
  if (!ready.value) return <main class="hello">{online.value || !me.value ? <Mark s={56} /> : <span class="spin" />}</main>;
  const deep = ["session", "ensemble", "machine", "idea"].includes(view.value.v);
  return (
    <>
      {children}
      {!deep && (picking.value ? <SelectBar /> : selecting.value ? <IdeaBar /> : <Dock />)}
    </>
  );
}
