import "./focus.ts";
import { render } from "preact";
import { useRef } from "preact/hooks";
import { effect, signal } from "@preact/signals";
import { Tips, byRight } from "./bits.tsx";
import { ConnectionView, Connections } from "./Connections.tsx";
import { IdeaView, Ideas, wantIdeas } from "./Ideas.tsx";
import { Rail, SideToggle, Sidebar } from "./Sidebar.tsx";
import { Now } from "./Now.tsx";
import { finding } from "./Find.tsx";
import { SessionView } from "./Session.tsx";
import { MachineView, Systems } from "./Machines.tsx";
import { Capacity } from "./Capacity.tsx";
import { Insights } from "./Insights.tsx";
import { EnsembleView, Relay } from "./Pages.tsx";
import { Settings } from "./Settings.tsx";
import { Modals } from "./Dialogs.tsx";
import { Carried } from "./drag.tsx";
import { Palette } from "./Palette.tsx";
import { Peek } from "./Peek.tsx";
import { QuoteButton, take } from "./Quote.tsx";
import { Icon, Mark } from "./icons.tsx";
import { shut, unfolded } from "./list.ts";
import { setAccent, useLeaving } from "./look.ts";
import { Control, PhoneFrame, Sessions, ThisPhone, startPhone } from "./Phone.tsx";
import { HostStatusBar } from "./RemoteHost.tsx";
import { OverviewPage } from "./Overview.tsx";
import { Todo } from "./Todo.tsx";
import { step } from "./Transcript.tsx";
import { NEWS_OF } from "./Welcome.tsx";
import { cmd, elsewhere, letter, onMac } from "./keys.ts";
import {
  active,
  commands,
  connect,
  isNative,
  isPhone,
  look,
  modal,
  narrow,
  native,
  palette,
  prefs,
  ready,
  rpc,
  sideOpen,
  sideW,
  split,
  toasts,
  view,
  panelW,
  termAt,
  isMacApp,
} from "./store.ts";
const Body = () => {
  const v = view.value;
  switch (v.v) {
    case "now":
      return <Now />;
    case "session":
      return <SessionView uid={v.uid} second={v.beside} />;
    case "capacity":
      return <Capacity />;
    case "relay":
      return <Relay />;
    case "ensemble":
      return <EnsembleView id={v.id} />;
    case "systems":
      return <Systems />;
    case "machine":
      return <MachineView key={v.id} id={v.id} />;
    case "connections":
      return <Connections />;
    case "connection":
      return <ConnectionView key={v.id} id={v.id} />;
    case "ideas":
      return <Ideas />;
    case "todo":
      return <Todo />;
    case "overview":
      return <OverviewPage />;
    case "idea":
      return <IdeaView key={v.id} id={v.id} chat={v.chat} />;
    case "insights":
      return <Insights />;
    case "sessions":
      return <Sessions />;
    case "control":
      return <Control />;
    default:
      return isPhone ? <ThisPhone /> : <Settings />;
  }
};
function Toast({ t }: { t: (typeof toasts.value)[number] }) {
  const ref = useRef<HTMLDivElement>(null),
    off = () => (toasts.value = toasts.value.filter((x) => x !== t));
  useLeaving(ref);
  return (
    <div class={`toast ${t.level}`} ref={ref}>
      {t.level !== "info" && <Icon n="warn" s={15} />}
      <span>{t.text}</span>
      {t.act && (
        <button
          type="button"
          onClick={() => {
            t.act!.run();
            off();
          }}
        >
          {t.act.label}
        </button>
      )}
      <button type="button" title="Dismiss" onClick={off}>
        <Icon n="x" s={12} />
      </button>
    </div>
  );
}
const Over = () => (
  <>
    <Modals />
    <QuoteButton />
    {palette.value && <Palette />}
    <HostStatusBar />
    <div class="toasts" aria-live="polite">
      {toasts.value.map((t) => (
        <Toast key={t.id} t={t} />
      ))}
    </div>
    {!isPhone && <Tips />}
    {!isPhone && <Carried />}
    {!isPhone && <Peek />}
  </>
);
const LIST = { min: 216, max: 420, usual: 272 },
  /** The edge of the list follows the pointer, so nothing may glide after it. */ dragging = signal(false);
/** The edge between the list and the page. Pushed far to the left it puts the list away, a double click gives it its usual width. */
const Grip = () => (
  <div
    class="grip"
    onDblClick={() => {
      sideW.value = LIST.usual;
      rpc("ui", { sideW: LIST.usual }).catch(() => {});
    }}
    onPointerDown={(e) => {
      const x0 = e.clientX,
        w0 = sideW.value,
        mv = (m: PointerEvent) => {
          const w = w0 + m.clientX - x0;
          sideW.value = Math.max(LIST.min, Math.min(LIST.max, w));
          if (w > LIST.min - 90) return;
          native("haptic");
          sideW.value = w0;
          up();
          commands.sidebar();
        },
        up = () => {
          dragging.value = false;
          removeEventListener("pointermove", mv);
          removeEventListener("pointerup", up);
          rpc("ui", { sideW: sideW.value }).catch(() => {});
        };
      dragging.value = true;
      addEventListener("pointermove", mv);
      addEventListener("pointerup", up);
    }}
  />
);
function App() {
  if (isPhone)
    return (
      <div class="app">
        <PhoneFrame>
          <Body />
        </PhoneFrame>
        <Over />
      </div>
    );
  if (!ready.value)
    return (
      <div class="boot" data-drag>
        <Mark s={44} />
      </div>
    );
  return (
    <div
      class={`app ${sideOpen.value ? "" : "solo"} ${dragging.value ? "drag" : ""} ${narrow.value ? "narrow" : ""} ${look.value.rows === "compact" ? "compact" : ""}`}
      style={{ "--side": `${sideW.value}px`, "--list": `${sideW.value}px` } as any}
    >
      <Rail />
      <Sidebar />
      <SideToggle />
      <Grip />
      <Body />
      <Over />
    </div>
  );
}
commands.quote = () => take();
commands.prevTurn = () => step(-1);
commands.nextTurn = () => step(1);
commands.find = () => {
  if (!active.value) return void (palette.value = true);
  finding.value = finding.value === active.value ? null : active.value;
};
document.documentElement.classList.toggle("native", isMacApp);
document.documentElement.classList.toggle("gtk", isNative && !isMacApp);
effect(() => {
  const p = prefs.value;
  if (!p) return;
  const r = document.documentElement;
  if (!isPhone) {
    // The phone follows its own appearance and text size.
    if (p.theme === "system") r.removeAttribute("data-theme");
    else r.setAttribute("data-theme", p.theme);
    r.style.setProperty("--fs", String(p.fontScale));
    native("theme", { theme: p.theme });
  }
  setAccent(look.value.accent);
});
// In the app the menu bar owns these shortcuts; in a browser tab they are handled here.
document.addEventListener("keydown", (e) => {
  if (e.ctrlKey && e.key === "`") {
    e.preventDefault();
    return commands.terminal();
  }
  const other = elsewhere(e);
  if (other) {
    e.preventDefault();
    return commands[other]();
  }
  if (onMac && e.metaKey && e.ctrlKey && e.key.toLowerCase() === "s" && !isNative) {
    e.preventDefault();
    return commands.sidebar();
  }
  if (onMac && !isNative && e.metaKey && e.ctrlKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
    e.preventDefault();
    return commands[e.key === "ArrowUp" ? "prevTurn" : "nextTurn"]();
  }
  // Ctrl with Alt writes characters on many keyboards (AltGr), so it gives no orders.
  if (isMacApp || !cmd(e) || (!onMac && e.altKey)) return;
  const k = letter(e),
    m: Record<string, string> = {
      ...(isNative ? { n: "new" } : {}), // a browser keeps this one for itself
      k: "palette",
      i: "inspector",
      ",": "settings",
      ".": "stop",
      1: "now",
      2: "relay",
      3: "capacity",
      4: "insights",
      5: "systems",
      6: "connections",
      7: "ideas",
      8: "todo",
      "[": "back",
      "]": "forward",
      "\\": "split",
      f: "find",
      p: "picture",
      "'": "quote",
      "/": "keys",
    };
  if (e.shiftKey && k === "a") {
    e.preventDefault();
    return commands.attention();
  }
  if (e.shiftKey && k === "n") {
    e.preventDefault();
    return commands.newPrivate();
  }
  if (e.shiftKey && k === "l") {
    e.preventDefault();
    return commands.sleep();
  }
  if (e.shiftKey && k === "s") {
    e.preventDefault();
    return commands.suggest();
  }
  if (m[k] && !e.shiftKey && !e.altKey) {
    e.preventDefault();
    commands[m[k]]();
  }
});
document.addEventListener("mousedown", (e) => {
  const t = e.target as HTMLElement;
  if (e.button === 0 && t.closest("[data-drag]") && !t.closest("button,input,a,textarea,label,h1,.menu"))
    native(e.detail === 2 ? "zoom" : "drag");
});
document.addEventListener("contextmenu", (e) => {
  // Whatever has a menu at its end opens it with a right click as well.
  const row = (e.target as HTMLElement).closest<HTMLElement>(".ln, .tile, .mc, .sg-card");
  if (row && !(e.target as HTMLElement).closest("input,textarea") && !getSelection()?.toString()) byRight(e, row);
  if (e.defaultPrevented) return;
  if (isNative && !(e.target as HTMLElement).closest("input,textarea,.md,.bub,pre,.diff-b") && !getSelection()?.toString())
    e.preventDefault();
});
window.addEventListener("dragover", (e) => e.preventDefault());
window.addEventListener("drop", (e) => e.preventDefault());
modal.subscribe((m) => m && (palette.value = false));
render(<App />, document.getElementById("app")!);
if (isPhone) startPhone();
else {
  connect();
  setTimeout(wantIdeas, 1500); // the number at the icon, and where a project came from
  rpc("ui")
    .then((u) => {
      if (u?.sideW) sideW.value = Math.max(LIST.min, Math.min(LIST.max, u.sideW));
      if (u?.solo) sideOpen.value = false;
      if (u?.split) split.value = u.split;
      if (u?.panelW) panelW.value = { ...panelW.value, ...u.panelW };
      if (u?.termAt) termAt.value = u.termAt;
      if (u?.shut) shut.value = new Set(u.shut);
      if (u?.unfolded) unfolded.value = u.unfolded;
      // After an update, once. Who has only just begun has nothing to compare it with.
      if (u && u.seen !== NEWS_OF) {
        rpc("ui", { seen: NEWS_OF }).catch(() => {});
        if (modal.value) return;
        if (u.first) commands.first();
        else if (Object.keys(u).length) commands.welcome();
      }
    })
    .catch(() => {});
}
