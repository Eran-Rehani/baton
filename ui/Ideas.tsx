// The owner's ideas: a field for whatever is on their mind, the entries that a model has made of it, and one entry with the
// conversation about it at its side. A model changes no entry by itself: what it wants to change is shown first.
import type { ComponentChildren } from "preact";
import { batch, computed, effect, signal, untracked } from "@preact/signals";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { thinkerOf } from "../core/advice.ts";
import type { Pour } from "../core/ideas.ts";
import type { Idea, Kind, Remark, Stage, Words } from "../core/sorting.ts";
import type { Session } from "../core/types.ts";
import { Badge, Btn, Empty, Info, Menu, Seg, State, Toggle } from "./bits.tsx";
import { Sheet } from "./Dialogs.tsx";
import { finding } from "./Find.tsx";
import { ago, plural, when } from "./format.ts";
import { Icon } from "./icons.tsx";
import { Page } from "./Pages.tsx";
import { useLongPress } from "./Select.tsx";
import { Grip, Pane } from "./Session.tsx";
import { TakesLine } from "./Takes.tsx";
import { Md } from "./Transcript.tsx";
import { cmd } from "./keys.ts";
import {
  acc,
  accounts,
  act,
  askRecap,
  asks,
  caps,
  go,
  goBack,
  guarded,
  ideas,
  isPhone,
  mayAct,
  modal,
  online,
  palette,
  pours,
  prefs,
  ready,
  recapOf,
  rpc,
  sessions,
  show,
  sorter,
  split,
  toast,
  todo,
  view,
} from "./store.ts";

const KIND: Record<Kind, [one: string, more: string, icon: string]> = {
  idea: ["Idea", "Ideas", "ideas"],
  todo: ["To-do", "To-dos", "circle"],
  question: ["Question", "Questions", "question"],
  thought: ["Thought", "Thoughts", "thought"],
};
const STAGE: Record<Stage, string> = { open: "Open", started: "Started", done: "Done", away: "Put away" };
const alive = (i: Idea) => i.stage === "open" || i.stage === "started";
/** What an open entry still needs, as soon as a proposal was accepted after a conversation. */
const Readiness = ({ i }: { i: Idea }) =>
  i.stage !== "open" || !i.agreed ? null : i.open.length ? (
    <span class="tag" title={`Talked about, and still to be decided:\n${i.open.map((q) => `- ${q}`).join("\n")}`}>
      {i.open.length} open
    </span>
  ) : (
    <span class="tag rdy" title="Talked about, and no question is open: it can be made a project">
      Ready
    </span>
  );
const iconOf = (i: Idea) => (i.stage === "done" ? "done" : KIND[i.kind][2]);
const set = (i: Idea, x: Partial<Idea> & { unrelate?: string }) => rpc("ideaSet", { id: i.id, set: x });
const newest = () => [...ideas.value.values()].sort((a, b) => b.updated - a.updated);
const categories = () => [...new Set(newest().map((i) => i.category))].filter(Boolean);
const line = (s: string) =>
  s
    .replace(/[*_`#>]+/g, "")
    .trim()
    .split("\n")[0];

// ---------------------------------------------------------------- loading
const wanted = signal(false),
  loaded = signal(false);
export const wantIdeas = () => void (wanted.value = true);
/** Asked for when they are needed first, and again after the connection was lost. In between the events keep them up to date. */
effect(() => {
  if (!wanted.value || !ready.value || !online.value) return;
  rpc("ideas")
    .then((r) =>
      batch(() => {
        ideas.value = new Map(r.list.map((i: Idea) => [i.id, i]));
        pours.value = r.pours;
        sorter.value = r.sorter;
        loaded.value = true;
      }),
    )
    .catch(() => {});
});
/** On the Mac the conversation stands next to its entry as soon as there is one, also when it began on the phone. */
effect(() => {
  const v = view.value;
  if (!isPhone && loaded.value && v.v === "idea" && ideas.value.get(v.id)?.chat !== v.chat) untracked(() => show());
});

// ---------------------------------------------------------------- small parts
/** Text that is changed where it stands: a click opens it, leaving it keeps it, Escape takes it back. */
function Edit({
  v,
  on,
  place,
  cls = "",
  one,
  children,
}: {
  v: string;
  on: (v: string) => Promise<unknown>;
  place: string;
  cls?: string;
  /** A single line: Enter ends it. */ one?: boolean;
  children?: ComponentChildren;
}) {
  const [t, setT] = useState<string | null>(null),
    ref = useRef<HTMLTextAreaElement>(null),
    open = useRef(false),
    end = useRef<(keep: boolean) => void>(() => {}),
    begin = (x = v) => {
      open.current = true;
      setT(x);
    };
  end.current = (keep) => {
    if (!open.current) return; // the field also loses the keyboard when it goes
    open.current = false;
    const n = (ref.current?.value ?? t ?? v).trim();
    setT(null);
    // What could not be stored comes back into the field.
    if (keep && n !== v) on(n).catch((e) => (toast(e.message, "error"), begin(n)));
  };
  useLayoutEffect(() => {
    const e = ref.current;
    if (!e) return;
    e.style.height = "0";
    e.style.height = e.scrollHeight + "px";
  }, [t]);
  useLayoutEffect(() => {
    ref.current?.focus({ preventScroll: true });
    ref.current?.setSelectionRange(v.length, v.length);
  }, [t === null]);
  useEffect(() => () => end.current(true), []); // another page was opened while it stood open
  if (t !== null)
    return (
      <textarea
        ref={ref}
        class={`field ed ${cls}`}
        rows={1}
        dir="auto"
        value={t}
        placeholder={place}
        onInput={(e) => setT((e.target as HTMLTextAreaElement).value)}
        onBlur={() => end.current(true)}
        onKeyDown={(e) => {
          if (e.isComposing) return;
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            end.current(false);
          } else if (e.key === "Enter" && (one || cmd(e))) {
            e.preventDefault();
            end.current(true);
          }
        }}
      />
    );
  if (!mayAct.value) return v ? <div class={`ed ${cls}`}>{children ?? <Md text={v} />}</div> : null;
  return (
    <div
      class={`ed may ${cls} ${v ? "" : "none"}`}
      role="button"
      tabIndex={0}
      onClick={(e) => !(e.target as HTMLElement).closest("a") && !getSelection()?.toString() && begin()}
      onKeyDown={(e) => {
        if (e.key !== "Enter" || e.target !== e.currentTarget) return;
        e.preventDefault();
        begin();
      }}
    >
      {v ? (children ?? <Md text={v} />) : place}
    </div>
  );
}
/** Asks for a name where it will stand. */
const NameField = ({ v = "", on, off, place }: { v?: string; on: (v: string) => void; off: () => void; place: string }) => (
  <input
    class="field id-name"
    autoFocus
    dir="auto"
    defaultValue={v}
    placeholder={place}
    maxLength={40}
    onBlur={off}
    onKeyDown={(e) => {
      if (e.isComposing) return;
      const t = (e.target as HTMLInputElement).value.trim();
      if (e.key === "Escape") {
        e.stopPropagation();
        off();
      } else if (e.key === "Enter") {
        off();
        if (t && t !== v) on(t);
      }
    }}
  />
);
const Chip = ({ children, title }: { children: ComponentChildren; title: string }) => (
  <button type="button" class="chip" title={title}>
    {children}
    <Icon n="down" s={10} />
  </button>
);
/** Done with one click, and back with another one. */
const stage = (i: Idea, to: Stage) => {
  const was = i.stage;
  act(set(i, { stage: to })).then(() => {
    if (to === "done" || to === "away")
      toast(`${STAGE[to]}: ${i.title}`, "info", { label: "Undo", run: () => act(set(i, { stage: was })) });
  });
};

// ---------------------------------------------------------------- pouring
const DRAFT = "baton.pour";
/** The text stays in the field until Baton has it, and survives a closed window. */
function PourBox() {
  const [t, setT] = useState(localStorage.getItem(DRAFT) || ""),
    [busy, setBusy] = useState(false),
    ref = useRef<HTMLTextAreaElement>(null),
    // The same text under the same name: sent twice, it is taken once.
    sent = useRef({ id: "", t: "" }),
    who = sorter.value;
  useEffect(() => {
    t ? localStorage.setItem(DRAFT, t) : localStorage.removeItem(DRAFT);
  }, [t]);
  useLayoutEffect(() => {
    const e = ref.current!;
    e.style.height = "0";
    e.style.height = Math.min(innerHeight * 0.5, e.scrollHeight) + "px";
  }, [t]);
  const send = async () => {
    const text = ref.current!.value;
    if (!text.trim() || busy) return;
    if (sent.current.t !== text) sent.current = { id: crypto.randomUUID(), t: text };
    setBusy(true);
    if (await act(rpc("ideaPour", { id: sent.current.id, text }))) setT((x) => (x === text ? "" : x));
    setBusy(false);
  };
  return (
    <div class="id-pour">
      <textarea
        ref={ref}
        dir="auto"
        rows={3}
        autoFocus={!isPhone}
        value={t}
        placeholder="What is on your mind?"
        aria-label="What is on your mind?"
        onInput={(e) => setT((e.target as HTMLTextAreaElement).value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || !cmd(e) || e.isComposing) return;
          e.preventDefault();
          send();
        }}
      />
      <footer>
        <span class="quiet">
          {who.name ? `Sorted by ${who.name}, ${acc(who.account!)?.label}` : who.why ? "Kept now, sorted later" : ""}
        </span>
        <span class="sp" />
        <Btn kind="solid" busy={busy} disabled={!t.trim()} onClick={send} kbd="⌘⏎">
          Keep
        </Btn>
      </footer>
    </div>
  );
}
/** Lines about texts that have become entries, until they are put away or go by themselves. */
const read = signal(new Set<string>());
function PourLine({ p }: { p: Pour }) {
  const may = mayAct.value,
    made = (p.made || []).flatMap((m) => {
      const i = ideas.value.get(m.id);
      return i ? [{ ...m, i }] : [];
    }),
    ask = (m: string) => act(rpc(m, { id: p.id }));
  if (p.state === "sorted")
    return made.length ? (
      <div class="id-line">
        <Icon n="check" s={15} />
        <div>
          {made.map(({ i, added }) => (
            <button
              type="button"
              class="id-made"
              title={added ? "Added to an entry that was there" : "New"}
              onClick={() => go({ v: "idea", id: i.id })}
            >
              <Icon n={added ? "plus" : iconOf(i)} s={13} />
              <span dir="auto">{i.title}</span>
            </button>
          ))}
          {p.left?.length ? (
            <p class="quiet">
              In no entry: <span dir="auto">“{p.left.join(" ")}”</span>{" "}
              {may && (
                <button type="button" class="tl" onClick={() => ask("ideaTakeLeft")}>
                  Make one
                </button>
              )}
            </p>
          ) : null}
        </div>
        <Btn sm kind="quiet" icon="x" title="Put away" onClick={() => (read.value = new Set([...read.value, p.id]))} />
      </div>
    ) : null;
  return (
    <div class="id-line">
      {p.busy || !p.why ? <span class="spin" /> : <Icon n="clock" s={15} />}
      <div>
        <p class="id-cut" dir="auto">
          {p.text}
        </p>
        <small class="quiet">
          {p.busy || !p.why ? "Sorting" : p.why}
          {!p.busy && p.why && p.next ? `. Next try ${when(p.next)}` : ""}
        </small>
      </div>
      {!p.busy && p.why && may && (
        <div class="row">
          <Btn sm onClick={() => ask("ideaSort")}>
            Sort again
          </Btn>
          <Menu
            button={<Btn sm kind="quiet" icon="more" title="More" />}
            items={() => [
              { label: "Keep it as one entry", icon: "ideas", run: () => ask("ideaAsIs") },
              !isPhone && {
                label: "Delete",
                icon: "x",
                danger: true,
                run: () =>
                  (modal.value = {
                    m: "confirm",
                    title: "Delete this text?",
                    text: "It is not in any entry yet. It cannot be brought back.",
                    ok: "Delete",
                    danger: true,
                    run: () => ask("ideaDrop"),
                  }),
              },
            ]}
          />
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- the list
const STATES: [string, string, (i: Idea) => boolean][] = [
  ["now", "Open", alive],
  ["started", "Started", (i) => i.stage === "started"],
  ["done", "Done", (i) => i.stage === "done"],
  ["away", "Put away", (i) => i.stage === "away"],
];
const kind = signal<Kind | "">(""),
  state = signal("now"),
  query = signal("");
const matches = (i: Idea, words: string[]) => {
  const t = [i.title, i.text, i.category, i.step, ...i.open, ...i.decided, ...i.notes.map((n) => n.text), ...i.words.map((w) => w.text)]
    .join("\n")
    .toLowerCase();
  return words.every((w) => t.includes(w));
};
/** What the list shows, and in which order: the newest category first. */
const listed = computed(() => {
  const words = query.value.toLowerCase().split(/\s+/).filter(Boolean),
    // Who searches means every state: the entry may be done since.
    of = STATES.find(([k]) => k === state.value)!,
    l = newest().filter((i) => (!kind.value || i.kind === kind.value) && (words.length ? matches(i, words) : of[2](i))),
    groups = [...new Set(l.map((i) => i.category))].map((c) => ({ c, l: l.filter((i) => i.category === c) }));
  return { words, of, groups, flat: groups.flatMap((g) => g.l.map((i) => i.id)) };
});

// ---------------------------------------------------------------- several at once
export const selecting = signal(false);
/** In the order in which they were selected, which is that of the brief. It stays while something else is searched for. */
const selected = signal<Set<string>>(new Set());
/** Where a selection with ⇧ begins. */
let first = "";
const select = (id?: string) =>
  batch(() => {
    selecting.value = true;
    selected.value = new Set(id ? [id] : []);
    first = id || "";
  });
const leave = () =>
  batch(() => {
    selecting.value = false;
    selected.value = new Set();
  });
function pick(id: string, shift?: boolean) {
  if (!selecting.value) return select(id);
  const s = new Set(selected.value),
    l = listed.value.flat,
    a = l.indexOf(first),
    b = l.indexOf(id);
  if (shift && a >= 0 && b >= 0) for (const x of l.slice(Math.min(a, b), Math.max(a, b) + 1)) s.add(x);
  else {
    if (!s.delete(id)) s.add(id);
    first = id;
  }
  selected.value = s;
}
effect(() => {
  if (!selecting.value) return;
  const k = (e: KeyboardEvent) => {
    // In the search field Escape empties the field first.
    if (e.key !== "Escape" || modal.value || asks.value || palette.value || document.querySelector(".pop:not(.out)")) return;
    if ((e.target as HTMLElement).closest?.(".id-find") && query.value) return;
    e.preventDefault();
    e.stopPropagation();
    leave();
  };
  document.addEventListener("keydown", k, true);
  return () => document.removeEventListener("keydown", k, true);
});
effect(() => {
  if (view.value.v !== "ideas" && selecting.peek()) leave();
});
const MOST = 24; // as many as the core takes
/** Stands below the list while entries are selected, on a phone in place of the tabs. */
export function IdeaBar() {
  // One that was deleted meanwhile does not count.
  const l = [...selected.value].filter((id) => ideas.value.has(id)),
    flat = listed.value.flat,
    full = flat.length > 0 && flat.every((id) => selected.value.has(id));
  return (
    <div class="selb id-sel" role="toolbar" aria-label="Selected entries">
      <header>
        <b>{l.length ? `${l.length} selected` : "Select entries"}</b>
        <span class="sp" />
        <button
          type="button"
          class="tl"
          onClick={() => (selected.value = full ? new Set(l.filter((id) => !flat.includes(id))) : new Set([...l, ...flat]))}
        >
          {full ? "None" : "All"}
        </button>
        <Btn
          kind="solid"
          icon="handoff"
          disabled={!l.length || l.length > MOST}
          title={l.length > MOST ? `Up to ${MOST} at once` : l.length > 1 ? "One session carries out all of them" : undefined}
          onClick={() => push(l)}
        >
          {l.length === 1 ? "Make it a project" : "Make one project"}
        </Btn>
        <Btn sm kind="quiet" icon="x" title={isPhone ? "Done" : "Done (Esc)"} onClick={leave} />
      </header>
    </div>
  );
}
const Talks = ({ s }: { s?: Session }) =>
  s ? (
    <span class="mk" title="Talked about">
      {s.unread || s.status !== "idle" ? <State s={s} /> : <Icon n="talk" s={13} />}
    </span>
  ) : null;
function Row({ i, all }: { i: Idea; /** Of any state, so it is said. */ all?: boolean }) {
  const done = i.stage === "done",
    icon = <Icon n={iconOf(i)} s={16} />,
    choose = selecting.value,
    on = choose && selected.value.has(i.id),
    hold = useLongPress(() => select(i.id), isPhone && mayAct.value && !choose);
  return (
    <div class={`id-row ${alive(i) ? "" : "past"} ${choose ? "choose" : ""} ${on ? "on" : ""}`}>
      {choose ? (
        <span class="id-tick" onClick={(e) => pick(i.id, e.shiftKey)}>
          <span class="bx">{on && <Icon n="check" s={11} />}</span>
        </span>
      ) : i.kind === "todo" && mayAct.value ? (
        <button type="button" class="id-tick" title={done ? "Not done yet" : "Done"} onClick={() => stage(i, done ? "open" : "done")}>
          {icon}
        </button>
      ) : (
        <span class="id-tick" title={KIND[i.kind][0]}>
          {icon}
        </span>
      )}
      <button
        type="button"
        class="ln-m"
        role={choose ? "checkbox" : undefined}
        aria-checked={choose ? on : undefined}
        onPointerDown={hold.onPointerDown}
        onPointerMove={hold.onPointerMove}
        onPointerUp={hold.onPointerUp}
        onPointerCancel={hold.onPointerCancel}
        onPointerLeave={hold.onPointerLeave}
        onContextMenu={(e) => isPhone && mayAct.value && e.preventDefault()}
        onClick={(e) => {
          if (hold.swallow()) return;
          if (choose || (mayAct.value && !isPhone && (cmd(e) || e.shiftKey))) pick(i.id, e.shiftKey);
          else go({ v: "idea", id: i.id });
        }}
      >
        <span class="ln-t">
          <b dir="auto">{i.title}</b>
          <span dir="auto">{line(i.text)}</span>
        </span>
        {i.rewrite && <span class="tag">Proposal</span>}
        <Readiness i={i} />
        {(i.stage === "started" || (all && i.stage !== "open")) && <span class="tag">{STAGE[i.stage]}</span>}
        <Talks s={i.chat ? sessions.value.get(i.chat) : undefined} />
        <time>{ago(i.updated)}</time>
      </button>
    </div>
  );
}
function Group({ c, l, all }: { c: string; l: Idea[]; all: boolean }) {
  const [naming, setNaming] = useState(false),
    move = (to: string) => act(rpc("ideaCategory", { from: c, to }));
  return (
    <section class="id-g">
      <h2>
        {naming ? (
          <NameField v={c} place="Category" on={move} off={() => setNaming(false)} />
        ) : (
          <span dir="auto">{c || "Without a category"}</span>
        )}
        {c && mayAct.value && !isPhone && !naming && !selecting.value && (
          <Menu
            align="left"
            button={
              <button type="button" class="dots" title="Category">
                <Icon n="more" s={14} />
              </button>
            }
            items={() => [
              { label: "Rename", icon: "edit", run: () => setNaming(true) },
              categories().length > 1 && { label: "Put into", head: true },
              ...categories()
                .filter((x) => x !== c)
                .map((x) => ({ label: x, run: () => move(x) })),
            ]}
          />
        )}
      </h2>
      {l.map((i) => (
        <Row key={i.id} i={i} all={all} />
      ))}
    </section>
  );
}
export function Ideas() {
  useEffect(wantIdeas, []);
  const { words, of, groups } = listed.value,
    every = newest(),
    lines = pours.value.filter((p) => !read.value.has(p.id));
  return (
    <Page
      title="Ideas"
      info="What you write is stored first, word for word. Then a model makes entries of it, sorts them, and adds its own thoughts and what kind of model each would take. You can talk about each of them, and make a project of it when it is ready, or one project of several."
    >
      {mayAct.value && <PourBox />}
      {lines.length > 0 && (
        <div class="id-lines">
          {lines.map((p) => (
            <PourLine key={p.id} p={p} />
          ))}
        </div>
      )}
      {every.length > 0 && (
        <div class="id-bar">
          <Menu
            align="left"
            button={<Chip title="Kind">{kind.value ? KIND[kind.value][1] : "Everything"}</Chip>}
            items={() => [
              { label: "Everything", on: !kind.value, run: () => (kind.value = "") },
              ...(Object.keys(KIND) as Kind[]).map((k) => ({ label: KIND[k][1], on: kind.value === k, run: () => (kind.value = k) })),
            ]}
          />
          <Menu
            align="left"
            button={<Chip title="State">{words.length ? "Any state" : of[1]}</Chip>}
            items={() =>
              STATES.map(([k, label, is]) => {
                const n = every.filter(is).length;
                return {
                  label,
                  sub: k === "now" ? "Also those that one agent works through" : undefined,
                  on: k === state.value,
                  off: !n && k !== "now",
                  run: () => (state.value = k),
                };
              })
            }
          />
          {mayAct.value && every.length > 1 && (
            <button
              type="button"
              class={`chip ${selecting.value ? "on" : ""}`}
              title={isPhone ? "Select several" : "Select several (⌘ click)"}
              onClick={() => (selecting.value ? leave() : select())}
            >
              Select
            </button>
          )}
          <label class="id-find">
            <Icon n="search" s={14} />
            <input
              dir="auto"
              value={query.value}
              placeholder="Search"
              onInput={(e) => (query.value = (e.target as HTMLInputElement).value)}
              onKeyDown={(e) => e.key === "Escape" && (query.value = "")}
            />
          </label>
        </div>
      )}
      {groups.map((g) => (
        <Group key={g.c} c={g.c} l={g.l} all={!!words.length} />
      ))}
      {loaded.value && !groups.length && !(lines.length && !every.length) && (
        <Empty icon="ideas" title={every.length ? "Nothing here" : "Nothing kept yet"}>
          {every.length
            ? null
            : "Ideas, things to do, questions, half a thought: write them down as they come, several at once if you like."}
        </Empty>
      )}
      {selecting.value && !isPhone && <IdeaBar />}
    </Page>
  );
}

// ---------------------------------------------------------------- one entry
/** Word by word what is new and what is gone. Undefined when hardly anything has stayed: then two texts are easier to read than one. */
export function changes(a: string, b: string): { t: string; k: "" | "new" | "gone" }[] | undefined {
  const parts = (s: string) => s.match(/\s+|[\p{L}\p{N}]+|[^\s\p{L}\p{N}]/gu) || [],
    x = parts(a),
    y = parts(b);
  if (x.length * y.length > 4e6) return undefined;
  const w = y.length + 1,
    n = new Uint16Array((x.length + 1) * w);
  for (let i = x.length - 1; i >= 0; i--)
    for (let j = y.length - 1; j >= 0; j--)
      n[i * w + j] = x[i] === y[j] ? n[(i + 1) * w + j + 1] + 1 : Math.max(n[(i + 1) * w + j], n[i * w + j + 1]);
  if (n[0] < Math.max(x.length, y.length) / 2) return undefined;
  const out: { t: string; k: "" | "new" | "gone" }[] = [],
    put = (t: string, k: "" | "new" | "gone") => {
      const e = out.at(-1);
      e?.k === k ? (e.t += t) : out.push({ t, k });
    };
  let i = 0,
    j = 0;
  while (i < x.length || j < y.length)
    if (i < x.length && j < y.length && x[i] === y[j]) put(x[(j++, i++)], "");
    else if (j >= y.length || (i < x.length && n[(i + 1) * w + j] >= n[i * w + j + 1])) put(x[i++], "gone");
    else put(y[j++], "new");
  return out;
}
const Changed = ({ a, b }: { a: string; b: string }) => {
  const l = a && b ? changes(a, b) : undefined;
  return l ? (
    <p class="pre" dir="auto">
      {l.map((x) => (x.k === "new" ? <ins>{x.t}</ins> : x.k === "gone" ? <del>{x.t}</del> : x.t))}
    </p>
  ) : (
    <>
      <p class="pre" dir="auto">
        {b || <span class="quiet">Nothing</span>}
      </p>
      {a && (
        <p class="pre quiet" dir="auto">
          Before: {a}
        </p>
      )}
    </>
  );
};
/** What a model would make of the entry after the conversation. Nothing is replaced before the owner says so. */
function Proposal({ i }: { i: Idea }) {
  const r = i.rewrite!,
    settle = (use: boolean) => act(rpc("ideaSettle", { id: i.id, use })),
    l = (
      [
        ["Title", i.title, r.title],
        ["Text", i.text, r.text],
        ["Kind", KIND[i.kind][0], KIND[r.kind][0]],
        ["First step", i.step, r.step],
        ["Model", i.setup, r.setup ?? i.setup],
        ["Still open", i.open.join("\n"), r.open.join("\n")],
        ["Decided", i.decided.join("\n"), r.decided.join("\n")],
      ] as const
    ).filter(([, a, b]) => a !== b);
  return (
    <section class="id-prop">
      <header>
        <b>Proposal after your conversation</b>
        <span class="quiet">
          {r.by}, {when(r.at)}
        </span>
      </header>
      {r.note && (
        <p class="pre" dir="auto">
          {r.note}
        </p>
      )}
      {l.length || r.answered?.length ? (
        <dl>
          {r.answered?.length ? (
            <>
              <dt>Answered</dt>
              <dd>
                {r.answered.map((x) => (
                  <p class="pre" dir="auto">
                    <span class="quiet">{x.q}</span> {x.a}
                  </p>
                ))}
              </dd>
            </>
          ) : null}
          {l.map(([label, a, b]) => (
            <>
              <dt>{label}</dt>
              <dd>
                <Changed a={a} b={b} />
              </dd>
            </>
          ))}
        </dl>
      ) : (
        <p class="quiet">Nothing in the entry would change.</p>
      )}
      {mayAct.value && (
        <footer>
          <Btn onClick={() => settle(false)}>Discard</Btn>
          <Btn kind="solid" onClick={() => settle(true)}>
            Use it
          </Btn>
        </footer>
      )}
    </section>
  );
}
const Note = ({ i, n }: { i: Idea; n: Remark }) => {
  const put = (text: string) => rpc("ideaNote", { id: i.id, note: n.id, text });
  return (
    <div class="id-note">
      <header>
        <b>{n.by || "You"}</b>
        <time title={new Date(n.at).toLocaleString("en-GB")}>{when(n.at)}</time>
        <span class="sp" />
        {mayAct.value && (
          <Btn
            sm
            kind="quiet"
            icon="x"
            title="Remove this note"
            onClick={() =>
              (modal.value = {
                m: "confirm",
                title: "Remove this note?",
                text: line(n.text).slice(0, 200),
                ok: "Remove",
                danger: true,
                run: () => act(put("")),
              })
            }
          />
        )}
      </header>
      <Edit v={n.text} place="" on={put} />
    </div>
  );
};
/** What the owner wrote, letter by letter, and on request everything that was poured out together with it. */
function Own({ i, w, n }: { i: Idea; w: Words; n: number }) {
  const [full, setFull] = useState<string | null>(null),
    at = full?.indexOf(w.text) ?? -1;
  return (
    <blockquote class="id-own">
      <p class="pre" dir="auto">
        {full === null || at < 0 ? (
          (full ?? w.text)
        ) : (
          <>
            {full.slice(0, at)}
            <mark>{w.text}</mark>
            {full.slice(at + w.text.length)}
          </>
        )}
      </p>
      <footer>
        <span>
          {when(w.at)}
          {w.from ? `, ${w.from}` : ""}
        </span>
        <button
          type="button"
          class="tl"
          onClick={async () => setFull(full === null ? ((await act(rpc("ideaRaw", { id: w.pour })))?.text ?? null) : null)}
        >
          {full === null ? "Everything you wrote then" : "Only this part"}
        </button>
        {i.words.length > 1 && mayAct.value && !isPhone && (
          <button
            type="button"
            class="tl"
            title="It belongs somewhere else"
            onClick={async () => {
              const id = await act(rpc("ideaSplit", { id: i.id, n }));
              if (id) go({ v: "idea", id });
            }}
          >
            Give it its own entry
          </button>
        )}
      </footer>
    </blockquote>
  );
}
function CategoryPick({ i }: { i: Idea }) {
  const [naming, setNaming] = useState(false);
  if (!mayAct.value) return i.category ? <span class="chip">{i.category}</span> : null;
  return naming ? (
    <NameField place="New category" on={(category) => act(set(i, { category }))} off={() => setNaming(false)} />
  ) : (
    <Menu
      align="left"
      button={
        <Chip title="Category">
          <span dir="auto">{i.category || "Category"}</span>
        </Chip>
      }
      items={() => [
        ...categories().map((c) => ({ label: c, on: c === i.category, run: () => act(set(i, { category: c })) })),
        "-",
        { label: "New category…", icon: "plus", run: () => setNaming(true) },
      ]}
    />
  );
}
const List = ({ l }: { l: string[] }) => (
  <ul>
    {l.map((x) => (
      <li dir="auto">{x}</li>
    ))}
  </ul>
);
function Entry({ i }: { i: Idea }) {
  const may = mayAct.value,
    [n, setN] = useState(0), // a new field for the next note
    related = i.related.flatMap((r) => ideas.value.get(r) ?? []),
    project = i.session ? sessions.value.get(i.session) : undefined,
    lines = (k: "open" | "decided") => (v: string) =>
      set(i, {
        [k]: v
          .split("\n")
          .map((x) => x.replace(/^\s*[-•*]\s+/, "").trim())
          .filter(Boolean),
      });
  return (
    <div class="id-p">
      {i.rewrite && <Proposal i={i} />}
      <div class="id-meta">
        {may ? (
          <Menu
            align="left"
            button={
              <Chip title="Kind">
                <Icon n={iconOf(i)} s={14} />
                {KIND[i.kind][0]}
              </Chip>
            }
            items={() =>
              (Object.keys(KIND) as Kind[]).map((k) => ({ label: KIND[k][0], on: k === i.kind, run: () => act(set(i, { kind: k })) }))
            }
          />
        ) : (
          <span class="chip">
            <Icon n={iconOf(i)} s={14} />
            {KIND[i.kind][0]}
          </span>
        )}
        <CategoryPick i={i} />
        {i.stage !== "open" && <span class="tag">{STAGE[i.stage]}</span>}
        <Readiness i={i} />
        <span class="sp" />
        <time title={`Written ${new Date(i.at).toLocaleString("en-GB")}`}>{when(i.at)}</time>
      </div>
      <Edit cls="big" one v={i.title} place="Title" on={(title) => set(i, { title })}>
        <h1 dir="auto">{i.title}</h1>
      </Edit>
      <Edit v={i.text} place="Write more about it" on={(text) => set(i, { text })} />
      {project && (
        <button type="button" class="id-link" onClick={() => go({ v: "session", uid: project.uid })}>
          <span class="quiet">Became a project</span>
          <Badge a={project.account} />
          <b dir="auto">{project.title}</b>
          <State s={project} />
        </button>
      )}
      <dl>
        {(may || i.step) && (
          <>
            <dt>First step</dt>
            <dd>
              <Edit one v={i.step} place="Add" on={(step) => set(i, { step })} />
            </dd>
          </>
        )}
        {(may || i.setup) && (
          <>
            <dt>Model</dt>
            <dd class="id-takes">
              <Edit one v={i.setup} place="Add" on={(setup) => set(i, { setup })}>
                <TakesLine v={i.setup} />
              </Edit>
              {may && (
                <Btn
                  sm
                  kind="quiet"
                  icon={i.setup ? "refresh" : "spark"}
                  title={i.setup ? "Ask again, for the entry as it is now" : "Ask what kind of model and how much effort this takes"}
                  busy={i.busy}
                  onClick={() => act(rpc("ideaSetup", { id: i.id }))}
                >
                  {i.setup ? "" : "Suggest"}
                </Btn>
              )}
            </dd>
          </>
        )}
        {(may || i.open.length > 0) && (
          <>
            <dt>Still open</dt>
            <dd>
              <Edit v={i.open.join("\n")} place="Add, one in each line" on={lines("open")}>
                <List l={i.open} />
              </Edit>
            </dd>
          </>
        )}
        {i.decided.length > 0 && (
          <>
            <dt>Decided</dt>
            <dd>
              <Edit v={i.decided.join("\n")} place="Add, one in each line" on={lines("decided")}>
                <List l={i.decided} />
              </Edit>
            </dd>
          </>
        )}
      </dl>
      {(may || i.notes.length > 0) && (
        <section>
          <h2>Notes</h2>
          {i.notes.map((x) => (
            <Note key={x.id} i={i} n={x} />
          ))}
          <Edit key={n} v="" place="Add a note" on={(text) => rpc("ideaNote", { id: i.id, text }).then(() => setN(n + 1))} />
        </section>
      )}
      {i.words.length > 0 && (
        <section>
          <h2>In your own words</h2>
          {i.words.map((w, k) => (
            <Own key={w.pour + k} i={i} w={w} n={k} />
          ))}
        </section>
      )}
      {related.length > 0 && (
        <section>
          <h2>Related</h2>
          {related.map((r) => (
            <div class="id-rel" key={r.id}>
              <button type="button" onClick={() => go({ v: "idea", id: r.id })}>
                <Icon n={iconOf(r)} s={15} />
                <span dir="auto">{r.title}</span>
              </button>
              {may && <Btn sm kind="quiet" icon="x" title="Not related" onClick={() => act(set(i, { unrelate: r.id }))} />}
            </div>
          ))}
        </section>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- the conversation
const talking = signal("");
async function talk(i: Idea, o: { account?: string; model?: string; fresh?: boolean } = {}) {
  talking.value = i.id;
  const uid = await act(() => guarded((confirm) => rpc("ideaTalk", { id: i.id, ...o, confirm })));
  talking.value = "";
  // On the Mac it appears next to the entry by itself.
  if (uid && isPhone) go({ v: "idea", id: i.id, chat: uid });
}
const usable = () => accounts.value.filter((a) => a.enabled && a.installed && !a.signedOut);
/** With whom: the model of each account that would sort them too. In the conversation itself any other model can be chosen. */
const partners = (i: Idea, fresh?: boolean) =>
  usable().map((a) => {
    const l = caps.value[a.id]?.models || [],
      m = thinkerOf(l) ?? l.find((x) => x.isDefault);
    return { label: a.label, sub: m?.name, run: () => talk(i, { account: a.id, model: m?.id, fresh }) };
  });
const TalkBtn = ({ i }: { i: Idea }) => (
  <span class="id-talk">
    <Btn icon="talk" busy={talking.value === i.id} onClick={() => talk(i)}>
      Talk about it
    </Btn>
    <Menu
      button={<Btn icon="down" title="With another model" disabled={talking.value === i.id} />}
      up={isPhone}
      items={() => [{ label: "Talk with", head: true }, ...partners(i)]}
    />
  </span>
);
/** What stands above the conversation about an idea, in place of the usual top of a session. */
function ChatBar({ i, s, side }: { i: Idea; s: Session; side?: ComponentChildren }) {
  const said = s.turns > 1,
    update = async () => {
      const ok = await act(rpc("ideaRewrite", { id: i.id }).then(() => true));
      if (ok && isPhone) go({ v: "idea", id: i.id });
    };
  return (
    <header class="bar id-c" data-drag>
      {isPhone && <Btn kind="quiet" icon="back" title="Back" onClick={goBack} />}
      {side}
      <div class="ttl">
        <Badge a={s.account} />
        <h1 dir="auto" onClick={() => isPhone && go({ v: "idea", id: i.id })}>
          {isPhone ? i.title : "Conversation"}
        </h1>
        <State s={s} />
      </div>
      <div class="acts">
        {mayAct.value && (
          <>
            <Btn
              kind={`quiet ${recapOf(s.uid) ? "on" : ""}`}
              icon="spark"
              busy={recapOf(s.uid)?.state === "busy"}
              title={recapOf(s.uid)?.state === "busy" ? "Summarizing…" : "Summarize since your last message"}
              onClick={() => askRecap(s.uid)}
            />
            <Btn
              icon="edit"
              busy={i.busy}
              disabled={!said || s.status === "working"}
              title={said ? "Shows you first what would change" : "Say something first"}
              onClick={update}
            >
              {isPhone ? "Update" : "Update the entry"}
            </Btn>
            <Menu
              button={<Btn kind="quiet" icon="more" title="More" />}
              items={() => [
                { label: "Find in this conversation", icon: "search", run: () => (finding.value = s.uid) },
                { label: "Begin a new conversation with", head: true },
                ...partners(i, true),
              ]}
            />
          </>
        )}
      </div>
    </header>
  );
}

// ---------------------------------------------------------------- the page of one entry
const remove = (i: Idea) =>
  (modal.value = {
    m: "confirm",
    title: "Delete this entry?",
    text: `“${i.title}” goes with its notes and what you wrote${i.chat ? ". The conversation about it moves to the archive" : ""}. It cannot be brought back.`,
    ok: "Delete",
    danger: true,
    run: () => act(rpc("ideaDelete", { id: i.id }).then(() => go({ v: "ideas" }))),
  });
const push = (ids: string[]) => (modal.value = { m: "push", ids });
function EntryActs({ i }: { i: Idea }) {
  if (!mayAct.value) return null;
  const on = alive(i),
    listed = todo.value.some((x) => x.idea === i.id);
  return (
    <div class="acts">
      <Btn
        kind="quiet"
        icon={on ? "check" : "undo"}
        title={on ? "Done" : "Open again"}
        onClick={() => stage(i, on ? "done" : i.session ? "started" : "open")}
      />
      {!isPhone && !sessions.value.has(i.chat || "") && <TalkBtn i={i} />}
      {!isPhone && on && !i.session && (
        <Btn kind="solid" icon="handoff" onClick={() => push([i.id])}>
          Make it a project
        </Btn>
      )}
      <Menu
        button={<Btn kind="quiet" icon="more" title="More" />}
        items={() => [
          !!i.session && { label: "Make another project of it", icon: "handoff", run: () => push([i.id]) },
          i.stage === "away"
            ? { label: "Take it out again", icon: "undo", run: () => stage(i, i.session ? "started" : "open") }
            : { label: "Put away", icon: "archive", run: () => stage(i, "away") },
          !isPhone &&
            i.stage === "open" &&
            !listed && {
              label: "Put on the to-do list",
              icon: "todo",
              run: () => act(rpc("todoPush", { idea: i.id }), "On the to-do list"),
            },
          !isPhone && { label: "Put into another entry…", icon: "copy", run: () => (modal.value = { m: "merge", id: i.id }) },
          !isPhone && "-",
          !isPhone && { label: "Delete", icon: "x", danger: true, run: () => remove(i) },
        ]}
      />
    </div>
  );
}
export function IdeaView({ id, chat }: { id: string; chat?: string }) {
  useEffect(wantIdeas, []);
  const i = ideas.value.get(id),
    s = chat ? sessions.value.get(chat) : undefined,
    box = useRef<HTMLElement>(null),
    [side, setSide] = useState<"entry" | "talk">("entry"), // which half a narrow window shows
    back = (
      <Btn kind="quiet" icon="back" title={isPhone ? "Back" : "All ideas"} onClick={() => (isPhone ? goBack() : go({ v: "ideas" }))} />
    );
  if (!i)
    return (
      <main class="view">
        <div class="bar" data-drag>
          {back}
        </div>
        {loaded.value && <Empty icon="ideas" title="This entry is not there anymore" />}
      </main>
    );
  if (isPhone && s)
    return (
      <main class="view ses">
        <Pane key={s.uid} uid={s.uid} two={false} head={<ChatBar i={i} s={s} />} />
      </main>
    );
  const sides = s && (
    <Seg
      value={side}
      options={[
        ["entry", "Entry"],
        ["talk", "Conversation"],
      ]}
      on={setSide}
    />
  );
  return (
    <main ref={box} class={`view ses id-v ${s ? `two ${side}` : ""}`} style={{ "--split": `${split.value * 100}%` } as any}>
      <div class="ses-m">
        <header class="bar" data-drag>
          {back}
          {sides}
          <span class="sp" />
          <EntryActs i={i} />
        </header>
        <div class="id-b">
          <Entry key={i.id} i={i} />
        </div>
        {isPhone && mayAct.value && (
          <footer class="id-f">
            {i.chat && sessions.value.has(i.chat) ? (
              <Btn icon="talk" onClick={() => go({ v: "idea", id, chat: i.chat })}>
                Conversation
                <State s={sessions.value.get(i.chat)!} />
              </Btn>
            ) : (
              <TalkBtn i={i} />
            )}
            {alive(i) && !i.session && (
              <Btn kind="solid" onClick={() => push([i.id])}>
                Make it a project
              </Btn>
            )}
          </footer>
        )}
      </div>
      {s && (
        <>
          <Grip box={box} />
          <Pane key={s.uid} uid={s.uid} two={false} head={<ChatBar i={i} s={s} side={sides} />} />
        </>
      )}
    </main>
  );
}

// ---------------------------------------------------------------- one into another, and who sorts
export function MergeIdea({ id }: { id: string }) {
  const [q, setQ] = useState(""),
    i = ideas.value.get(id),
    words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!i) return null;
  const l = newest()
    .filter((x) => x !== i && (words.length ? matches(x, words) : alive(x)))
    .sort((a, b) => Number(b.category === i.category) - Number(a.category === i.category))
    .slice(0, 40);
  return (
    <Sheet title="Put into another entry" sub={<b dir="auto">{i.title}</b>}>
      <input
        class="field"
        autoFocus
        dir="auto"
        value={q}
        placeholder="Search"
        onInput={(e) => setQ((e.target as HTMLInputElement).value)}
      />
      <div class="id-pick">
        {l.map((x) => (
          <button
            type="button"
            key={x.id}
            onClick={async () => {
              const into = await act(rpc("ideaMerge", { id, into: x.id }));
              if (!into) return;
              modal.value = null;
              go({ v: "idea", id: into });
            }}
          >
            <Icon n={iconOf(x)} s={15} />
            <span dir="auto">{x.title}</span>
            <small dir="auto">{x.category}</small>
          </button>
        ))}
        {!l.length && <p class="quiet">Nothing found</p>}
      </div>
      <p class="quiet">The other entry gets the words, notes and questions of this one. Nothing is lost.</p>
    </Sheet>
  );
}
/** In the settings: which model gets to read the owner's thoughts. */
export function IdeaModel() {
  useEffect(wantIdeas, []);
  const own = prefs.value!.ideas,
    now = sorter.value,
    choose = (x: { account?: string; model?: string }) => act(() => guarded((confirm) => rpc("ideaModel", { ...x, confirm })));
  return (
    <section>
      <h2>
        Ideas
        <Info>
          The model that sorts what you write down under Ideas and says what each would take. Left to Baton, it is Sonnet on the Claude
          account whose quota expires first, or a similar model of another provider when no Claude account can answer. Accounts of an
          institution are never used for this unless you choose one here: these are private thoughts.
        </Info>
      </h2>
      <div class="toggle">
        <span>
          <b>Model that sorts them</b>
          <small class={now.why ? "need-t" : ""}>{now.why || "It reads what you write there, and the titles of your entries"}</small>
        </span>
        <Menu
          button={
            <button type="button" class="chip big">
              {now.name
                ? `${own.account ? "" : "Automatic: "}${now.name}, ${acc(now.account!)?.label}`
                : own.account
                  ? acc(own.account)?.label
                  : "Automatic"}
              <Icon n="down" s={10} />
            </button>
          }
          items={() => [
            { label: "Automatic", sub: "Sonnet, where quota expires first", on: !own.account, run: () => choose({}) },
            ...usable().flatMap((a) => {
              // "default" is no model but a setting of Claude Code.
              const l = (caps.value[a.id]?.models || []).filter((m) => !m.metered && m.id !== "default");
              return l.length
                ? [
                    { label: a.label, head: true },
                    ...l.map((m) => ({
                      label: m.name,
                      on: own.account === a.id && own.model === m.id,
                      run: () => choose({ account: a.id, model: m.id }),
                    })),
                  ]
                : [];
            }),
          ]}
        />
      </div>
      <IdeaWeb />
    </section>
  );
}
/** What conversations about ideas may look up by themselves. The core checks the list (core/sites.ts). */
function IdeaWeb() {
  const web = prefs.value!.ideaWeb,
    [text, setText] = useState<string | null>(null),
    set = (x: Partial<typeof web>) => act(rpc("prefs", { ideaWeb: { ...web, ...x } }));
  return (
    <>
      <Toggle
        label="Look things up without asking"
        sub="Conversations about ideas with Claude search the web and read the sites below by themselves. Any other site still asks"
        on={web.on}
        set={(on) => set({ on })}
      />
      <div class="toggle">
        <span>
          <b>
            Sites they may read{" "}
            <Info>
              These conversations can also read your files, and a page can try to talk an agent into passing something on. So add only sites
              where nobody but the publisher sees what is asked for: no pastebins, link shorteners, forms or pages that anybody can host.
              Commands in these conversations have no network at all. Other agents than Claude have no such list and keep their own ways.
            </Info>
          </b>
          <small>{plural(web.sites.length, "site")}. A change counts when a conversation starts or wakes up</small>
        </span>
        <Btn sm onClick={() => setText(text === null ? web.sites.join("\n") : null)}>
          {text === null ? "Show" : "Close"}
        </Btn>
      </div>
      {text !== null && (
        <>
          <textarea
            class="field"
            rows={12}
            spellcheck={false}
            aria-label="Sites, one a line"
            value={text}
            onInput={(e) => setText((e.target as HTMLTextAreaElement).value)}
          />
          <div class="row">
            <Btn sm kind="solid" onClick={async () => (await set({ sites: text.split("\n") })) && setText(null)}>
              Save
            </Btn>
          </div>
        </>
      )}
    </>
  );
}
/** For the search over everything. */
export const findIdeas = (words: string[]) => newest().filter((i) => matches(i, words));
