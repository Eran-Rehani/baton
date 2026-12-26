import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Badge, Btn, State } from "./bits.tsx";
import { ago, project } from "./format.ts";
import { inGuide, loadGuide } from "./Help.tsx";
import { Icon } from "./icons.tsx";
import { findIdeas, wantIdeas } from "./Ideas.tsx";
import { find } from "../core/prompt.ts";
import { archived, showAway } from "./list.ts";
import { begins } from "./Prompts.tsx";
import { select } from "./Select.tsx";
import {
  acc,
  accounts,
  act,
  beside,
  choosing,
  commands,
  connections,
  go,
  ideas,
  isPhone,
  machines,
  mayAct,
  modal,
  paints,
  needs,
  palette,
  prefs,
  prompts,
  rpc,
  sessions,
  view,
} from "./store.ts";
import type { Session } from "../core/types.ts";
interface Hit {
  k: string;
  icon?: string;
  s?: Session;
  title: string;
  sub?: any;
  run: () => void;
  hint?: string;
}
export function Palette() {
  const [q, set] = useState(""),
    [i, setI] = useState(0),
    [full, setFull] = useState<any[]>([]),
    box = useRef<HTMLDivElement>(null),
    seq = useRef(0),
    off = () => (palette.value = false),
    pick = choosing.value,
    v = view.value,
    cur = v.v === "session" ? sessions.value.get(v.uid) : undefined;
  useEffect(() => {
    loadGuide();
    wantIdeas();
    return () => void (choosing.value = false);
  }, []);
  useEffect(() => {
    const n = ++seq.current;
    if (q.trim().length < 3) return setFull([]);
    const t = setTimeout(() => rpc("search", { q }).then((r) => n === seq.current && setFull(r)), 90);
    return () => clearTimeout(t);
  }, [q]);
  const cmds: Hit[] = [
    ["New session", "plus", "⌘N", () => commands.new()],
    ["New private session", "lock", "⇧⌘N", () => commands.newPrivate()],
    ["New extra-private session (Local)", "lock", "", () => (modal.value = { m: "new", priv: true, extra: true })],
    ["Suggest what to do next", "spark", "⇧⌘S", () => commands.suggest()],
    ["Session History", "plan", "", () => commands.history()],
    ...(mayAct.value ? [["Update History", "refresh", "", () => act(rpc("historyUpdate"))]] : []),
    ...(paints.value ? ([["Make a picture", "picture", "⌘P", () => commands.picture()]] as any[]) : []),
    ...(!isPhone
      ? ([
          ["Prepare for sleep (I'm leaving)", "moon", "⇧⌘L", () => commands.sleep()],
          ["I'm back — resume sessions", "play", "", () => act(rpc("sleepResumeNow"))],
        ] as any[])
      : []),
    ["Compare agents", "compare", "", () => (modal.value = { m: "new", multi: true })],
    ...(needs.value.length ? [["Go to what needs me", "shield", "⇧⌘A", () => commands.attention()]] : []),
    ...(cur && !cur.private
      ? [
          ["Cross-check", "shield", "", () => (modal.value = { m: "check", uid: cur.uid })],
          ["Hand off", "handoff", "", () => (modal.value = { m: "handoff", uid: cur.uid })],
          ...(accounts.value.find((a) => a.id === cur.account)?.terminal
            ? [["Open in Terminal", "term", "", () => act(rpc("terminal", { uid: cur.uid }))]]
            : []),
          ["Terminal here", "term", "⌃`", () => commands.terminal()],
          ["Details", "side", "⌘I", () => commands.inspector()],
        ]
      : []),
    ...(cur?.private
      ? [["End & wipe private session", "trash", "", () => act(rpc("privateEnd", { uid: cur.uid }), "Private session wiped")]]
      : []),
    ["Now", "now", "⌘1", () => commands.now()],
    ["Relay", "relay", "⌘2", () => commands.relay()],
    ["Capacity", "capacity", "⌘3", () => commands.capacity()],
    ["Insights", "insights", "⌘4", () => commands.insights()],
    ["Machines", "systems", "⌘5", () => commands.systems()],
    ...machines.value.map((m) => [m.name, "systems", "", () => commands.machine(m.id)]),
    ...(isPhone ? [] : [["Connections", "connections", "⌘6", () => commands.connections()]]),
    ["Ideas", "ideas", "⌘7", () => commands.ideas()],
    ...connections.value.map((c) => [c.name, "connections", "", () => commands.connection(c.id)]),
    // Both are about the list, which on a phone is a page of its own.
    ...(mayAct.value ? [["Select sessions", "check", "", () => (isPhone && go({ v: "sessions" }), select())]] : []),
    ...(archived.value.length ? [["Archive", "archive", "", () => (isPhone && go({ v: "sessions" }), showAway(true))]] : []),
    ["Settings", "settings", "⌘,", () => commands.settings()],
    ["Guide", "info", "", () => commands.help()],
    ...(cur ? [["Find in this conversation", "search", "⌘F", () => commands.find()]] : []),
    ["Refresh capacity", "refresh", "", () => act(rpc("refreshQuota"), "Capacity refreshed")],
    ["Switch theme", "eye", "", () => act(rpc("prefs", { theme: prefs.value?.theme === "dark" ? "light" : "dark" }))],
    ...accounts.value
      .filter((a) => a.enabled && a.installed)
      .map((a) => [`New ${a.label} session`, "plus", "", () => (modal.value = { m: "new", account: a.id })]),
  ].map(([title, icon, hint, run]: any) => ({ k: "c" + title, title, icon, hint, run }));
  const hits = useMemo(() => {
    const w = q.toLowerCase().split(/\s+/).filter(Boolean),
      ok = (s: string) => {
        const l = s.toLowerCase();
        return w.every((x) => l.includes(x));
      },
      ss = [...sessions.value.values()]
        .filter((s) => !s.idea && !s.private && (!pick || s.uid !== cur?.uid)) // conversations about ideas are found as ideas; private sessions never appear in search
        .filter((s) =>
          !w.length
            ? s.origin !== "automated" && !s.archived
            : ok(`${s.title} ${project(s.project)} ${acc(s.account)?.label} ${s.note || ""}`),
        )
        .sort((a, b) => b.updated - a.updated)
        .slice(0, w.length || pick ? 12 : 6);
    const seen = new Set<string>(),
      text: Hit[] = [];
    for (const f of full) {
      const s = sessions.value.get(f.uid);
      if (!s || (seen.has(f.uid) && text.filter((t) => t.s === s).length > 1)) continue;
      seen.add(f.uid);
      text.push({
        k: "t" + f.uid + f.item,
        s,
        title: s.title,
        sub: f.snip.split(/([\u0001\u0002])/),
        run: () => go({ v: "session", uid: f.uid }, f.item),
      });
      if (text.length >= 14) break;
    }
    const c = w.length ? cmds.filter((x) => ok(x.title)).slice(0, 6) : cmds.slice(0, 5);
    if (pick) return [["Show beside", ss.map((s) => ({ k: s.uid, s, title: s.title, run: () => beside(s.uid) }))]] as [string, Hit[]][];
    return [
      ["Sessions", ss.map((s) => ({ k: s.uid, s, title: s.title, run: () => go({ v: "session", uid: s.uid }) }))],
      ["Commands", c],
      [
        "Ideas",
        w.length
          ? findIdeas(w)
              .slice(0, 5)
              .map((i) => ({ k: "i" + i.id, icon: "ideas", title: i.title, hint: i.category, run: () => go({ v: "idea", id: i.id }) }))
          : [],
      ],
      [
        "Saved prompts",
        (mayAct.value ? find(prompts.value, q) : []).slice(0, w.length ? 6 : 4).map((p) => ({
          k: "p" + p.id,
          icon: "prompts",
          title: p.name,
          sub: [begins(p)],
          run: () => (modal.value = { m: "new", prompt: p.text, fill: true }),
        })),
      ],
      ["Conversations", text],
      [
        "Guide",
        w.length && q.trim().length > 2
          ? inGuide(q)
              .slice(0, 3)
              .map((c) => ({ k: "g" + c.title, icon: "info", title: c.title, run: () => commands.help(c.title) }))
          : [],
      ],
      ...(q.trim()
        ? [
            [
              "Ask",
              [
                {
                  k: "ask",
                  icon: "spark",
                  title: `New session: “${q.trim()}”`,
                  run: () => (modal.value = { m: "new", prompt: q.trim() }),
                },
                ...(mayAct.value
                  ? [
                      {
                        k: "keep",
                        icon: "ideas",
                        title: `Keep for later: “${q.trim()}”`,
                        run: () => act(rpc("ideaPour", { text: q.trim() }), "Kept under Ideas"),
                      },
                    ]
                  : []),
              ],
            ],
          ]
        : []),
    ] as [string, Hit[]][];
  }, [q, full, sessions.value, ideas.value, prompts.value]);
  const flat = hits.flatMap((h) => h[1]),
    at = Math.min(i, flat.length - 1);
  useEffect(() => setI(0), [q]);
  useEffect(() => {
    box.current?.querySelector(".on")?.scrollIntoView({ block: "nearest" });
  }, [at]);
  /** With ⌥ a session opens next to the current one. */
  const run = (h?: Hit, alt?: boolean) => {
    if (h) {
      off();
      alt && h.s ? beside(h.s.uid) : h.run();
    }
  };
  let n = -1;
  return (
    <div class="veil top" onMouseDown={(e) => e.target === e.currentTarget && off()}>
      <div class="pal" role="dialog" aria-modal="true" aria-label="Search">
        <div class="pal-i">
          <Icon n="search" s={17} />
          <input
            autoFocus
            value={q}
            dir="auto"
            placeholder={pick ? "Which session?" : "Search"}
            onInput={(e) => set((e.target as any).value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                off();
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                setI(Math.min(flat.length - 1, at + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setI(Math.max(0, at - 1));
              } else if (e.key === "Enter" && !e.isComposing) {
                e.preventDefault();
                run(flat[at], e.altKey);
              }
            }}
          />
          {isPhone && <Btn kind="quiet" icon="x" title="Close" onClick={off} />}
        </div>
        <div class="pal-l" ref={box}>
          {hits.map(([t, l]) =>
            l.length ? (
              <section>
                <h3>{t}</h3>
                {l.map((h) => {
                  n++;
                  const m = n;
                  return (
                    <button
                      type="button"
                      key={h.k}
                      class={m === at ? "on" : ""}
                      onMouseMove={() => m !== at && setI(m)}
                      onClick={(e) => run(h, e.altKey)}
                    >
                      {h.s ? <Badge a={h.s.account} /> : <Icon n={h.icon || "other"} s={15} />}
                      <span class="pal-t">
                        <b dir="auto">{h.title}</b>
                        {h.sub && (
                          <small dir="auto">
                            {(() => {
                              let on = false;
                              return h.sub.map((x: string) =>
                                x === "\u0001" ? ((on = true), null) : x === "\u0002" ? ((on = false), null) : on ? <mark>{x}</mark> : x,
                              );
                            })()}
                          </small>
                        )}
                      </span>
                      {h.s && !h.sub && <span class="quiet">{project(h.s.project)}</span>}
                      {h.s && <State s={h.s} />}
                      {h.s ? <time>{ago(h.s.updated)}</time> : h.hint ? <kbd>{h.hint}</kbd> : null}
                    </button>
                  );
                })}
              </section>
            ) : null,
          )}
          {!flat.length && <p class="quiet pad">Nothing found</p>}
        </div>
      </div>
    </div>
  );
}
