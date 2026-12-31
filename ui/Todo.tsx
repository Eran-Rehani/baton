// What waits for the owner, over all sessions: one action a line, with its deadline and the way to where it is settled. The list is made in
// core/todo.ts; a line goes by itself as soon as its reason is gone. A question at the end of an answer is answered in its line (Answer).
import { effect, signal } from "@preact/signals";
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { dueWords, pressing } from "../core/asks.ts";
import type { Session, TodoLine } from "../core/types.ts";
import { Badge, Btn, Empty, Info } from "./bits.tsx";
import { LateNote, wayOf } from "./Cost.tsx";
import { ago, plural } from "./format.ts";
import { startSuggestion } from "./History.tsx";
import { Icon } from "./icons.tsx";
import { wantIdeas } from "./Ideas.tsx";
import { Slide } from "./look.ts";
import { Page } from "./Pages.tsx";
import { act, clock, go, guarded, ideas, isPhone, mayAct, rpc, sessions, slow, toast, todo } from "./store.ts";
import { Md, OnMac } from "./Transcript.tsx";

/** Where the line comes from, in a word or two. */
const FROM: Record<TodoLine["kind"], string> = {
  request: "waits for your answer",
  question: "asked at the end of its answer",
  open: "",
  stuck: "stopped",
  next: "suggestion",
  idea: "idea",
};
/** Puts lines away, with the way back. */
async function settle(l: TodoLine[], done: boolean) {
  const ids = l.map((x) => x.id),
    gone = await act(rpc<string[]>("todoSettle", { ids, done }));
  if (gone)
    toast(l.length > 1 ? `${plural(gone.length, "line")} put away` : done ? "Done" : "Dismissed", "info", {
      label: "Undo",
      run: () => act(rpc("todoBack", { ids: gone })),
    });
}
const open = (x: TodoLine) => {
  if (x.suggestion) return startSuggestion(x.suggestion);
  if (x.idea) return go({ v: "idea", id: x.idea });
  if (x.uid) go({ v: "session", uid: x.uid });
};
/** The line whose answer is open, one at a time. What was typed there is kept, because a line is drawn anew whenever the list changes. */
const answering = signal<string | null>(null),
  typed = new Map<string, string>();
/** The next question that can be answered here, after this one or else before it. Not another line of the same session: the answer takes them all. */
const following = (x: TodoLine) => {
  const l = todo.value,
    i = l.findIndex((y) => y.id === x.id);
  return [...l.slice(i + 1), ...l.slice(0, Math.max(i, 0))].find((y) => y.ask && y.uid !== x.uid)?.id ?? null;
};
// A line that has left the list takes along what was typed in it, and does not open again by itself if it comes back.
effect(() => {
  const there = new Set(todo.value.map((x) => x.id));
  for (const id of typed.keys()) if (!there.has(id)) typed.delete(id);
  const open = answering.peek();
  if (open && !there.has(open)) answering.value = null;
});
/**
 * A question at the end of an answer, answered where it stands: the end of that answer as the agent wrote it, and a line for the owner's words.
 * What is sent is a message of the owner like one typed in the session. *Yes* and *No* stand there only when one word answers the question.
 * After an answer the next question opens, so its buttons wait for a moment: a second click must not answer what nobody has read.
 */
function Answer({ x, s }: { x: TodoLine; s?: Session }) {
  const ask = x.ask!,
    [text, setText] = useState(typed.get(x.id) || ""),
    [busy, setBusy] = useState(false),
    [ready, setReady] = useState(false),
    field = useRef<HTMLInputElement>(null),
    // Set at once: a second click can come before the buttons are drawn as busy.
    going = useRef(false),
    // Long, and no longer kept ready by the provider: the answer reads all of it again, or goes on in a new session.
    cold = !!s && !!wayOf(s, clock.value);
  useLayoutEffect(() => {
    if (!isPhone) field.current?.focus({ preventScroll: true });
    const t = setTimeout(() => setReady(true), 500);
    return () => clearTimeout(t);
  }, []);
  const send = async (words: string, anew = false) => {
    const t = words.trim();
    if (!t || going.current || !ready) return;
    going.current = true;
    setBusy(true);
    const next = following(x),
      r = await act(
        guarded((confirm) => rpc<{ uid: string }>("todoAnswer", { id: x.id, text: t, way: anew ? "new" : undefined, confirm })),
      );
    going.current = false;
    setBusy(false);
    if (!r) return;
    typed.delete(x.id);
    if (answering.value === x.id) answering.value = next;
    toast(anew ? "It goes on in a new session" : "Answered", "info", { label: "Open", run: () => go({ v: "session", uid: r.uid }) });
  };
  return (
    <div class="td-in">
      <div class="td-end" dir="auto">
        {ask.cut && <p class="td-cut">The end of a longer answer. The session has all of it.</p>}
        {/* As in the conversation: a path is a link only if it leads somewhere on this Mac. */}
        <OnMac.Provider value={!s?.place}>
          <Md text={ask.end} cwd={s?.cwd} />
        </OnMac.Provider>
      </div>
      {s && cold && <LateNote s={s} />}
      <div class="td-say">
        {ask.one && (
          <>
            <Btn sm kind="solid" disabled={busy || !ready} title="Send “Yes” to this session" onClick={() => send("Yes")}>
              Yes
            </Btn>
            <Btn sm disabled={busy || !ready} title="Send “No” to this session" onClick={() => send("No")}>
              No
            </Btn>
          </>
        )}
        <input
          ref={field}
          class="field"
          aria-label="Your answer"
          placeholder={ask.one ? "Or your own words" : "Your answer"}
          dir="auto"
          value={text}
          onInput={(e) => {
            const v = e.currentTarget.value;
            setText(v);
            v ? typed.set(x.id, v) : typed.delete(x.id);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.stopPropagation();
              answering.value = null;
            } else if (e.key === "Enter" && !e.isComposing) {
              e.preventDefault();
              e.stopPropagation();
              send(text);
            }
          }}
        />
        <Btn
          sm
          icon="send"
          busy={busy}
          disabled={!text.trim() || !ready}
          title="Send it to this session (Return)"
          onClick={() => send(text)}
        >
          Send
        </Btn>
        {cold && (
          <Btn
            sm
            icon="plus"
            disabled={!text.trim() || busy || !ready}
            title="The same agent goes on in a new session, from a hand-over that costs nothing, and gets the question with your answer"
            onClick={() => send(text, true)}
          >
            New session
          </Btn>
        )}
      </div>
    </div>
  );
}
/** The deadline. A click changes it; an empty field takes it away. */
function Due({ x, plain }: { x: TodoLine; plain?: boolean }) {
  const [edit, setEdit] = useState(false),
    field = useRef<HTMLInputElement>(null),
    late = pressing(x.due, slow.value);
  useLayoutEffect(() => field.current?.focus({ preventScroll: true }), [edit]);
  if (edit) {
    const save = (e: Event) => {
      setEdit(false);
      const v = (e.currentTarget as HTMLInputElement).value;
      // The hour that the session has named stays as long as the day does.
      if (v !== (x.due || "").slice(0, 10)) act(rpc("todoDue", { id: x.id, due: v || null }));
    };
    return (
      <input
        ref={field}
        type="date"
        class="field td-date"
        aria-label="Deadline"
        defaultValue={x.due?.slice(0, 10)}
        onBlur={save}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key !== "Escape") return;
          e.stopPropagation();
          e.currentTarget.value = (x.due || "").slice(0, 10);
          e.currentTarget.blur();
        }}
      />
    );
  }
  const word = x.due && (
    <>
      <Icon n="clock" s={12} />
      {dueWords(x.due, slow.value)}
    </>
  );
  if (isPhone || plain || !mayAct.value) return word ? <span class={`td-due ${late ? "td-late" : ""}`}>{word}</span> : null;
  return (
    <button
      type="button"
      class={`td-due ${late ? "td-late" : ""} ${x.due ? "" : "none"}`}
      title={x.due ? "Change the deadline" : "Set a deadline"}
      onClick={() => setEdit(true)}
    >
      {word || <Icon n="clock" s={14} />}
    </button>
  );
}
/** plain: only what it is and the way there. */
export function Row({ x, plain }: { x: TodoLine; plain?: boolean }) {
  const s = x.uid ? sessions.value.get(x.uid) : undefined,
    // Of an idea and of a suggestion without a session there is nothing to name but what it is.
    of = s?.title || (x.idea ? ideas.value.get(x.idea)?.title : ""),
    sub = [of !== x.text && of, FROM[x.kind]].filter(Boolean).join(" · "),
    // Also where the line is plain: the answer is what the line is there for.
    can = !!x.ask && mayAct.value,
    open_ = can && answering.value === x.id;
  return (
    <div class={`ln td ${open_ ? "td-open" : ""}`} data-key={x.id} data-kind={x.kind}>
      {mayAct.value && !plain && (
        <button type="button" class="td-tick" title="Done" aria-label={`Done: ${x.text}`} onClick={() => settle([x], true)} />
      )}
      <button
        type="button"
        class="ln-m"
        title={x.suggestion ? "Start it" : x.idea ? "Open the idea" : "Open the session"}
        onClick={() => open(x)}
      >
        <span class="td-t">
          <b dir="auto">{x.text}</b>
          <span class="td-s">
            {(isPhone || plain) && <Due x={x} plain={plain} />}
            {s && <Badge a={s.account} />}
            {x.kind === "idea" && <Icon n="ideas" s={12} />}
            {x.kind === "next" && !s && <Icon n="spark" s={12} />}
            <span dir="auto">{sub}</span>
            <time title={new Date(x.at).toLocaleString("en-GB")}>{ago(x.at)}</time>
          </span>
        </span>
      </button>
      {can && (
        <button
          type="button"
          class={`td-ask ${open_ ? "on" : ""}`}
          aria-expanded={open_}
          title={open_ ? "Close the answer" : "Answer it here, without opening the session"}
          onClick={() => (answering.value = open_ ? null : x.id)}
        >
          Answer
        </button>
      )}
      {!isPhone && !plain && <Due x={x} />}
      {mayAct.value && !plain && <Btn sm kind="quiet" icon="x" title="Dismiss" onClick={() => settle([x], false)} />}
      {open_ && <Answer key={x.id} x={x} s={s} />}
    </div>
  );
}
const Part = ({ title, l, children }: { title: ComponentChildren; l: TodoLine[]; children?: ComponentChildren }) =>
  l.length ? (
    <section>
      <h2>
        {title}
        {children}
      </h2>
      {l.map((x) => (
        <Row key={x.id} x={x} />
      ))}
    </section>
  ) : null;

export function Todo() {
  const l = todo.value,
    due = l.filter((x) => x.due),
    asks = l.filter((x) => !x.due && (x.kind === "request" || x.kind === "stuck")),
    rest = l.filter((x) => !x.due && !asks.includes(x) && !x.rough),
    rough = l.filter((x) => !x.due && x.rough),
    [all, setAll] = useState(false);
  useEffect(() => {
    if (l.some((x) => x.idea)) wantIdeas();
  }, [l]);
  return (
    <Page
      title="To do"
      info="What waits for you in all sessions: requests, questions at the end of an answer, and what the History has noted as yours. A question at the end of an answer can be answered in its line. A line goes when you answer or write in its session, tick it off, or dismiss it. Suggestions and ideas can be put here too."
    >
      <Slide class="tds" order={l.map((x) => x.id).join()}>
        <Part title="With a deadline" l={due} />
        <Part title="Agents that stand still" l={asks} />
        <Part title={due.length || asks.length ? "Everything else" : "Open"} l={rest} />
        <Part title="From before" l={all ? rough : rough.slice(0, 5)}>
          <Info>
            Sentences out of older History entries, from before Baton noted each action by itself. A session leaves this part with its next
            History entry.
          </Info>
          {mayAct.value && (
            <Btn sm kind="quiet" onClick={() => settle(rough, false)}>
              Dismiss all {rough.length}
            </Btn>
          )}
        </Part>
        {rough.length > 5 && (
          <button type="button" class="tl td-more" onClick={() => setAll(!all)}>
            {all ? "Show less" : `Show ${rough.length - 5} more`}
          </button>
        )}
      </Slide>
      {!l.length && (
        <Empty icon="check" title="Nothing waits for you">
          When an agent needs an answer or a decision, it stands here.
        </Empty>
      )}
    </Page>
  );
}
