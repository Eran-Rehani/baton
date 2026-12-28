import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import { signal } from "@preact/signals";
import { useEffect, useRef, useState } from "preact/hooks";
import { Btn } from "./bits.tsx";
import { colour, repaint } from "./look.ts";
import { onLost, rpc, termSink, toast } from "./store.ts";

/** Where a terminal runs: a session's folder with its account, a shell on a machine, a CLI resume/sign-in, or a login. */
export type TermSpec =
  | { cwd: string; account: string; place?: string }
  | { machine: string; shell?: string }
  | { machine: string; setup: string }
  | { login: string }
  | { resume: string }
  | { signIn: string; cwd?: string };
interface Open {
  t: Terminal;
  fit: FitAddon;
  el: HTMLDivElement;
  id: string;
}
/** How a terminal ended: what stood there last, and the exit code. */
export interface Ended {
  said: string;
  code?: number;
}
/** The last lines that are not empty, as they were read, without the breaks that only the width of the terminal has made. */
function lastLines(t: Terminal, n = 5): string {
  const b = t.buffer.active,
    all: string[] = [];
  for (let i = 0; i < b.length; i++) {
    const l = b.getLine(i)!,
      s = l.translateToString(!b.getLine(i + 1)?.isWrapped); // a space at the break belongs to the line
    if (l.isWrapped && all.length) all[all.length - 1] += s;
    else all.push(s);
  }
  return all
    .filter((l) => l.trim())
    .slice(-n)
    .join("\n");
}
/** Terminals outlive the view that shows them: changing the session must not end a build that runs in one. */
const open = new Map<string, Open>();
export const running = signal<ReadonlySet<string>>(new Set());
const changed = () => (running.value = new Set(open.keys()));

/** After the next frame, or a moment later where frames stand still because the window is hidden. */
const soon = (f: () => void) => {
  let done = false;
  const once = () => {
    if (!done) f();
    done = true;
  };
  requestAnimationFrame(once);
  setTimeout(once, 150);
};
const colours = () => ({
  background: colour("--term"),
  foreground: colour("--ink"),
  cursor: colour("--accent"),
  selectionBackground: colour("--sel"),
});
// Another appearance: those that are open change with it.
repaint.subscribe(() => {
  if (open.size) for (const o of open.values()) o.t.options.theme = colours();
});
function start(key: string, spec: TermSpec, gone: (e?: Ended) => void): Open {
  const t = new Terminal({
    fontFamily: "ui-monospace, Menlo, monospace",
    fontSize: 12,
    lineHeight: 1.25,
    cursorBlink: true,
    scrollback: 8000,
    theme: colours(),
  });
  const o: Open = { t, fit: new FitAddon(), el: document.createElement("div"), id: "" };
  o.el.className = "term-x";
  t.loadAddon(o.fit);
  t.open(o.el);
  open.set(key, o);
  changed();
  t.onData((d) => o.id && rpc("termIn", { id: o.id, d }).catch(() => {}));
  soon(() => {
    o.fit.fit();
    rpc("term", { ...spec, cols: t.cols, rows: t.rows }).then(
      (id: string) => {
        if (!open.has(key)) return void rpc("termEnd", { id });
        o.id = id;
        termSink.set(id, (d, code) => {
          if (d !== null) return t.write(d);
          // What came last is not on the screen yet: the terminal takes it in after a moment.
          t.write("", () => {
            if (open.get(key) !== o) return;
            const said = lastLines(t);
            end(key);
            gone({ said, code });
          });
        });
      },
      (e) => {
        toast(e.message, "error");
        end(key);
        gone();
      },
    );
  });
  return o;
}
export function end(key: string) {
  const o = open.get(key);
  if (!o) return;
  open.delete(key);
  if (o.id) {
    termSink.delete(o.id);
    rpc("termEnd", { id: o.id }).catch(() => {});
  }
  o.t.dispose();
  o.el.remove();
  changed();
}
// The core ends its shells when the window disconnects, so a terminal that still looks alive would be a lie.
onLost(() => {
  if (open.size) toast("The connection was interrupted. Open terminals have ended.", "warn");
  [...open.keys()].forEach(end);
});

/** full: fills its page instead of sitting below a conversation. */
export function Term({
  id,
  spec,
  title,
  hide,
  full,
  move,
  quote,
}: {
  id: string;
  spec: TermSpec;
  title: string;
  /** Also called when the terminal has ended, and then with how. */ hide: (e?: Ended) => void;
  full?: boolean;
  /** Puts it beside or below the conversation. */ move?: () => void;
  /** Takes what is selected into the message. */ quote?: (text: string) => void;
}) {
  const box = useRef<HTMLDivElement>(null),
    [sel, setSel] = useState("");
  useEffect(() => {
    const o = open.get(id) || start(id, spec, hide),
      marked = o.t.onSelectionChange(() => setSel(o.t.getSelection().trim()));
    box.current!.append(o.el);
    let frame = 0;
    const size = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (!o.el.isConnected) return;
        o.fit.fit();
        if (o.id) rpc("termSize", { id: o.id, c: o.t.cols, r: o.t.rows }).catch(() => {});
      });
    };
    const watch = new ResizeObserver(size);
    watch.observe(box.current!);
    size();
    o.t.focus();
    return () => {
      marked.dispose();
      watch.disconnect();
      cancelAnimationFrame(frame);
      o.el.remove();
    };
  }, [id]);
  return (
    <div class={`term ${full ? "full" : ""}`}>
      <header>
        <span>{title}</span>
        <span class="sp" />
        {quote && sel && (
          <Btn
            sm
            kind="quiet"
            icon="quote"
            title="Quote the selection in the message"
            onClick={() => {
              quote(sel);
              open.get(id)?.t.clearSelection();
            }}
          >
            Quote
          </Btn>
        )}
        {move && (
          <Btn
            sm
            kind="quiet"
            icon={full ? "below" : "side"}
            title={full ? "Show it below the conversation" : "Show it at the side"}
            onClick={move}
          />
        )}
        {!full && <Btn sm kind="quiet" icon="down" title="Hide (⌃`)" onClick={() => hide()} />}
        <Btn
          sm
          kind="quiet"
          icon="x"
          title="End"
          onClick={() => {
            end(id);
            hide();
          }}
        />
      </header>
      <div class="term-b" ref={box} />
    </div>
  );
}
