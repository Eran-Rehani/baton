import { render } from "preact";
import { effect } from "@preact/signals";
import { ConnectionView, Connections } from "./Connections.tsx";
import { IdeaView, Ideas, wantIdeas } from "./Ideas.tsx";
import { Sidebar } from "./Sidebar.tsx";
import { Now } from "./Now.tsx";
import { finding } from "./Find.tsx";
import { SessionView } from "./Session.tsx";
import { MachineView, Systems } from "./Machines.tsx";
import { Capacity, EnsembleView, Insights, Relay, Settings } from "./Pages.tsx";
import { Modals } from "./Dialogs.tsx";
import { Palette } from "./Palette.tsx";
import { QuoteButton, take } from "./Quote.tsx";
import { Icon, Mark } from "./icons.tsx";
import { shut } from "./list.ts";
import { PhoneFrame, Sessions, ThisPhone, startPhone } from "./Phone.tsx";
import {
  active,
  commands,
  connect,
  isNative,
  isPhone,
  modal,
  native,
  online,
  palette,
  prefs,
  ready,
  rpc,
  sideW,
  split,
  toasts,
  view,
  panelW,
  termAt,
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
    case "idea":
      return <IdeaView key={v.id} id={v.id} chat={v.chat} />;
    case "insights":
      return <Insights />;
    case "sessions":
      return <Sessions />;
    default:
      return isPhone ? <ThisPhone /> : <Settings />;
  }
};
const Over = () => (
  <>
    <Modals />
    <QuoteButton />
    {palette.value && <Palette />}
    {ready.value && !online.value && (
      <div class="lostbar">
        <span class="spin" />
        Reconnecting
      </div>
    )}
    <div class="toasts" aria-live="polite">
      {toasts.value.map((t) => (
        <div class={`toast ${t.level}`} key={t.id}>
          {t.level !== "info" && <Icon n="warn" s={15} />}
          <span>{t.text}</span>
          {t.act && (
            <button
              type="button"
              onClick={() => {
                t.act!.run();
                toasts.value = toasts.value.filter((x) => x !== t);
              }}
            >
              {t.act.label}
            </button>
          )}
          <button type="button" title="Dismiss" onClick={() => (toasts.value = toasts.value.filter((x) => x !== t))}>
            <Icon n="x" s={12} />
          </button>
        </div>
      ))}
    </div>
  </>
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
        <Mark s={40} />
      </div>
    );
  return (
    <div class="app" style={{ "--side": `${sideW.value}px` } as any}>
      <Sidebar />
      <div
        class="grip"
        onPointerDown={(e) => {
          const x0 = e.clientX,
            w0 = sideW.value,
            mv = (m: PointerEvent) => (sideW.value = Math.max(220, Math.min(420, w0 + m.clientX - x0))),
            up = () => {
              removeEventListener("pointermove", mv);
              removeEventListener("pointerup", up);
              rpc("ui", { sideW: sideW.value }).catch(() => {});
            };
          addEventListener("pointermove", mv);
          addEventListener("pointerup", up);
        }}
      />
      <Body />
      <Over />
    </div>
  );
}
commands.quote = () => take();
commands.find = () => {
  if (!active.value) return void (palette.value = true);
  finding.value = finding.value === active.value ? null : active.value;
};
document.documentElement.classList.toggle("native", isNative);
effect(() => {
  const p = prefs.value;
  if (!p) return;
  const r = document.documentElement;
  if (isPhone) return; // the phone follows its own appearance and text size
  if (p.theme === "system") r.removeAttribute("data-theme");
  else r.setAttribute("data-theme", p.theme);
  r.style.setProperty("--fs", String(p.fontScale));
  native("theme", { theme: p.theme });
});
// In the app the menu bar owns these shortcuts; in a browser tab they are handled here.
document.addEventListener("keydown", (e) => {
  if (e.ctrlKey && e.key === "`") {
    e.preventDefault();
    return commands.terminal();
  }
  if (isNative || !e.metaKey) return;
  const k = e.key.toLowerCase(),
    m: Record<string, string> = {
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
      "[": "back",
      "]": "forward",
      "\\": "split",
      f: "find",
      p: "picture",
      "'": "quote",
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
      if (u?.sideW) sideW.value = u.sideW;
      if (u?.split) split.value = u.split;
      if (u?.panelW) panelW.value = { ...panelW.value, ...u.panelW };
      if (u?.termAt) termAt.value = u.termAt;
      if (u?.shut) shut.value = new Set(u.shut);
    })
    .catch(() => {});
}
