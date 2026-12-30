// What waits for the owner, over all sessions: one action a line, with its deadline and the way to where it is settled. The list is made in
// core/todo.ts; a line goes by itself as soon as its reason is gone.
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { dueWords, pressing } from "../core/asks.ts";
import type { TodoLine } from "../core/types.ts";
import { Badge, Btn, Empty, Info } from "./bits.tsx";
import { ago, plural } from "./format.ts";
import { startSuggestion } from "./History.tsx";
import { Icon } from "./icons.tsx";
import { wantIdeas } from "./Ideas.tsx";
import { Slide } from "./look.ts";
import { Page } from "./Pages.tsx";
import { act, go, ideas, isPhone, mayAct, rpc, sessions, slow, toast, todo } from "./store.ts";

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
    sub = [of !== x.text && of, FROM[x.kind]].filter(Boolean).join(" · ");
  return (
    <div class="ln td" data-key={x.id} data-kind={x.kind}>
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
      {!isPhone && !plain && <Due x={x} />}
      {mayAct.value && !plain && <Btn sm kind="quiet" icon="x" title="Dismiss" onClick={() => settle([x], false)} />}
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
      info="What waits for you in all sessions: requests, questions at the end of an answer, and what the History has noted as yours. A line goes when you answer or write in its session, tick it off, or dismiss it. Suggestions and ideas can be put here too."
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
