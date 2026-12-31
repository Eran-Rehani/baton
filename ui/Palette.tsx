// One field for everything: sessions, commands, ideas, prompts, what was said, the guide. Beside the list stands what the marked one is.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Badge, Btn, State } from "./bits.tsx";
import { ago, project, strip } from "./format.ts";
import { guide, inGuide, loadGuide } from "./Help.tsx";
import { Icon } from "./icons.tsx";
import { findIdeas, wantIdeas } from "./Ideas.tsx";
import { find } from "../core/prompt.ts";
import { archived, showAway } from "./list.ts";
import { ACCENTS, useLeaving, wide } from "./look.ts";
import { Summary } from "./Peek.tsx";
import { begins } from "./Prompts.tsx";
import { select } from "./Select.tsx";
import { GROUPS } from "./Settings.tsx";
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
  keepInView,
  look,
  machines,
  mayAct,
  modal,
  openCliTerminal,
  paints,
  needs,
  palette,
  prefs,
  prompts,
  rpc,
  stays,
  sessions,
  view,
  isMacApp,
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
  /** What it does, or how it begins: stands beside the list. */ about?: string;
  /** Found by these words as well. */ words?: string;
}
export function Palette() {
  const [q, set] = useState(""),
    [i, setI] = useState(0),
    [full, setFull] = useState<any[]>([]),
    box = useRef<HTMLDivElement>(null),
    veil = useRef<HTMLDivElement>(null),
    seq = useRef(0),
    off = () => (palette.value = false),
    pick = choosing.value,
    v = view.value,
    cur = v.v === "session" ? sessions.value.get(v.uid) : undefined;
  useLeaving(veil);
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
    ["New session", "plus", "⌘N", () => commands.new(), "Say what should be done, and which agent does it."],
    [
      "New private session",
      "lock",
      "⇧⌘N",
      () => commands.newPrivate(),
      "Not in the list, not in the history, not in a backup. Wiped when you leave it.",
    ],
    [
      "New extra-private session (Local)",
      "lock",
      "",
      () => (modal.value = { m: "new", priv: true, extra: true }),
      "Only models on your own machines. Nothing leaves them.",
    ],
    [
      "Suggest what to do next",
      "spark",
      "⇧⌘S",
      () => commands.suggest(),
      "An agent reads what is open in your sessions and proposes what could go on.",
    ],
    ["Session History", "plan", "", () => commands.history(), "What was done in every session, and where it stopped."],
    ...(mayAct.value
      ? [["Update History", "refresh", "", () => act(rpc("historyUpdate")), "Writes down now what happened since the last time."]]
      : []),
    ...(paints.value
      ? ([["Make a picture", "picture", "⌘P", () => commands.picture(), "On your own PC. It uses no quota."]] as any[])
      : []),
    ...(!isPhone && !stays.value
      ? ([
          [
            "Prepare for sleep (I'm leaving)",
            "moon",
            "⇧⌘L",
            () => commands.sleep(),
            "Agents finish what they are at, long conversations are summarized, and then the lid can be closed.",
          ],
          ["I'm back — resume sessions", "play", "", () => act(rpc("sleepResumeNow")), "What was paused or interrupted goes on."],
        ] as any[])
      : []),
    [
      "Compare agents",
      "compare",
      "",
      () => (modal.value = { m: "new", multi: true }),
      "The same request to several agents, side by side. Then one answer from all of them.",
    ],
    ...(needs.value.length
      ? [["Go to what needs me", "shield", "⇧⌘A", () => commands.attention(), "The session that has waited longest for an answer."]]
      : []),
    ...(cur && !cur.private
      ? [
          [
            "Cross-check",
            "shield",
            "",
            () => (modal.value = { m: "check", uid: cur.uid }),
            "Another agent reads this work and says what is wrong with it.",
          ],
          [
            "Hand off",
            "handoff",
            "",
            () => (modal.value = { m: "handoff", uid: cur.uid }),
            "Another agent, or a new session of the same one, goes on from a hand-over.",
          ],
          [
            "Make a 3b1b video",
            "film",
            "",
            () => (modal.value = { m: "film", uid: cur.uid }),
            "This conversation as a short animated film in the style of 3Blue1Brown, with a narrator.",
          ],
          ...(accounts.value.find((a) => a.id === cur.account)?.terminal
            ? [
                [
                  "Open in Terminal",
                  "term",
                  "",
                  () => openCliTerminal({ uid: cur.uid }),
                  "The same conversation in the agent's own program.",
                ],
              ]
            : []),
          ["Terminal here", "term", "⌃`", () => commands.terminal(), "A shell in the folder of this session."],
          ["Details", "side", "⌘I", () => commands.inspector(), "Context, tasks, changed files, and what it has cost."],
          ...(isMacApp
            ? [
                [
                  cur.inView ? "No longer keep in view" : "Keep in view",
                  "pip",
                  "",
                  () => keepInView(cur),
                  "A small panel above other apps says how far it is, and when it needs you.",
                  "float pip above",
                ],
              ]
            : []),
        ]
      : []),
    ...(cur?.private
      ? [["End & wipe private session", "trash", "", () => act(rpc("privateEnd", { uid: cur.uid }), "Private session wiped")]]
      : []),
    ["Now", "now", "⌘1", () => commands.now(), "Who needs you, what works, what is finished."],
    [
      "Relay",
      "relay",
      "⌘2",
      () => commands.relay(),
      "The last hours of all agents on one line, hand-offs, comparisons, and what waits for its time.",
      "timeline day hours night schedule",
    ],
    ["Capacity", "capacity", "⌘3", () => commands.capacity(), "What is left of every subscription, and where the week is going."],
    ["Insights", "insights", "⌘4", () => commands.insights(), "What your agents have used, by day, project and model."],
    ["Machines", "systems", "⌘5", () => commands.systems(), "Your computers: load, jobs, files and terminals."],
    ...machines.value.map((m) => [
      m.name,
      "systems",
      "",
      () => commands.machine(m.id),
      m.state === "on" ? "Reachable" : m.state === "locked" ? "Waits for a login" : "Not reachable now",
    ]),
    ...(isPhone
      ? []
      : [["Connections", "connections", "⌘6", () => commands.connections(), "Mail, calendar, documents: what agents may use there."]]),
    ["Ideas", "ideas", "⌘7", () => commands.ideas(), "What you want to keep for later, sorted by itself."],
    ["To do", "todo", "⌘8", () => commands.todo(), "What waits for you in all sessions.", "todo deadline waiting"],
    ...(isPhone
      ? []
      : [
          [
            "Summary of recent sessions",
            "read",
            "",
            () => commands.overview(),
            "What still matters in all of them, and what waits for you.",
            "overview findings",
          ],
        ]),
    ...connections.value.map((c) => [c.name, "connections", "", () => commands.connection(c.id)]),
    // Both are about the list, which on a phone is a page of its own.
    ...(mayAct.value
      ? [["Select sessions", "check", "", () => (isPhone && go({ v: "sessions" }), select()), "To archive, merge or move several at once."]]
      : []),
    ...(archived.value.length
      ? [["Archive", "archive", "", () => (isPhone && go({ v: "sessions" }), showAway(true)), "Out of the list, but not deleted."]]
      : []),
    ["Settings", "settings", "⌘,", () => commands.settings()],
    ...(isPhone
      ? []
      : [
          ...GROUPS.map(([id, icon, title, words, about]) => [`Settings: ${title}`, icon, "", () => commands.settings(id), about, words]),
          ...ACCENTS.map(([id, name]) => [
            `Accent: ${name}`,
            "brush",
            "",
            () => act(rpc("prefs", { look: { ...look.value, accent: id } })),
            "The colour of everything that is alive.",
            "colour color theme",
          ]),
          ["Hide or show the sessions", "list", "⌃⌘S", () => commands.sidebar(), "Gives the room of the list to the page.", "sidebar"],
          ["Keyboard shortcuts", "keys", "⌘/", () => commands.keys()],
          ["What is new", "spark", "", () => commands.welcome()],
        ]),
    ["Guide", "info", "", () => commands.help(), "How everything here works."],
    [
      "Set up agents",
      "bolt",
      "",
      () => commands.first(),
      "What is installed and signed in, and how to get the others.",
      "install sign in login welcome",
    ],
    ["Report a problem", "warn", "", () => commands.report(), "What to send when something is wrong.", "bug issue feedback diagnostics"],
    ...(cur ? [["Find in this conversation", "search", "⌘F", () => commands.find()]] : []),
    ["Refresh capacity", "refresh", "", () => act(rpc("refreshQuota"), "Capacity refreshed"), "Asks for new readings. It uses no quota."],
    [
      "Switch theme",
      "eye",
      "",
      () => act(rpc("prefs", { theme: prefs.value?.theme === "dark" ? "light" : "dark" })),
      undefined,
      "dark light",
    ],
    ...accounts.value
      .filter((a) => a.enabled && a.installed)
      .map((a) => [`New ${a.label} session`, "plus", "", () => (modal.value = { m: "new", account: a.id })]),
  ].map(([title, icon, hint, run, about, words]: any) => ({ k: "c" + title, title, icon, hint, run, about, words }));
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
    const c = w.length ? cmds.filter((x) => ok(`${x.title} ${x.words || ""}`)).slice(0, 8) : cmds.slice(0, 5);
    if (pick) return [["Show beside", ss.map((s) => ({ k: s.uid, s, title: s.title, run: () => beside(s.uid) }))]] as [string, Hit[]][];
    return [
      ["Sessions", ss.map((s) => ({ k: s.uid, s, title: s.title, run: () => go({ v: "session", uid: s.uid }) }))],
      ["Commands", c],
      [
        "Ideas",
        w.length
          ? findIdeas(w)
              .slice(0, 5)
              .map((i) => ({
                k: "i" + i.id,
                icon: "ideas",
                title: i.title,
                hint: i.category,
                about: i.text,
                run: () => go({ v: "idea", id: i.id }),
              }))
          : [],
      ],
      [
        "Saved prompts",
        (mayAct.value ? find(prompts.value, q) : []).slice(0, w.length ? 6 : 4).map((p) => ({
          k: "p" + p.id,
          icon: "prompts",
          title: p.name,
          sub: [begins(p)],
          about: p.text,
          run: () => (modal.value = { m: "new", prompt: p.text, fill: true }),
        })),
      ],
      ["Conversations", text],
      [
        "Guide",
        w.length && q.trim().length > 2
          ? inGuide(q)
              .slice(0, 3)
              .map((c) => ({ k: "g" + c.title, icon: "info", title: c.title, about: strip(c.text), run: () => commands.help(c.title) }))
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
                  about: "Baton asks which agent does it.",
                  run: () => (modal.value = { m: "new", prompt: q.trim() }),
                },
                ...(mayAct.value
                  ? [
                      {
                        k: "keep",
                        icon: "ideas",
                        title: `Keep for later: “${q.trim()}”`,
                        about: "Goes to your ideas and is sorted there.",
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
  const two = !isPhone && wide.value >= 820 && flat.length > 0;
  return (
    <div class="veil top" ref={veil} onMouseDown={(e) => e.target === e.currentTarget && off()}>
      <div class={`pal ${two ? "two" : ""}`} role="dialog" aria-modal="true" aria-label="Search">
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
        <div class="pal-c">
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
                          {/* On the phone there is no room for it beside the title. */}
                          {isPhone && h.s && !h.sub && <small>{project(h.s.project)}</small>}
                        </span>
                        {!isPhone && h.s && !h.sub && <span class="quiet">{project(h.s.project)}</span>}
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
          {two && <About h={flat[Math.max(0, at)]} />}
        </div>
        {!isPhone && (
          <div class="pal-f">
            <span>
              <kbd>↑</kbd>
              <kbd>↓</kbd> Move
            </span>
            <span>
              <kbd>⏎</kbd> {flat[Math.max(0, at)]?.k[0] === "c" ? "Run" : "Open"}
            </span>
            {flat[Math.max(0, at)]?.s && cur && !pick && (
              <span>
                <kbd>⌥⏎</kbd> Open beside
              </span>
            )}
            <span class="sp" />
            <span>
              <kbd>esc</kbd> Close
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
/** What the marked line stands for, so that nobody has to open three sessions to find the right one. */
const About = ({ h }: { h: Hit }) => (
  <aside class="pal-p" aria-hidden="true">
    {h.s ? (
      <Summary s={h.s} />
    ) : (
      <>
        <span class="big-i">
          <Icon n={h.icon || "other"} s={24} />
        </span>
        <b dir="auto">{h.title}</b>
        {h.about && <p dir="auto">{h.about.slice(0, 600)}</p>}
        {h.hint && (
          <dl>
            <dt>{h.k[0] === "i" ? "Kind" : "Keys"}</dt>
            <dd>{h.hint}</dd>
          </dl>
        )}
      </>
    )}
  </aside>
);
