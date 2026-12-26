// The agents that work for a session: Baton's own, which are full sessions, and those that an agent starts inside itself.
import { Fragment } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Item, Session } from "../core/types.ts";
import { LONG } from "../core/calls.ts";
import { Badge, Btn, State } from "./bits.tsx";
import { isLong, tokens } from "./Cost.tsx";
import { model, plural, span, time, usd } from "./format.ts";
import { Icon } from "./icons.tsx";
import { PendingCard } from "./Pending.tsx";
import { acc, act, beside, clock, everyAgent, isBusy, mayAct, modal, rpc, team, trOf, view } from "./store.ts";

type Tool = Extract<Item, { k: "tool" }>;
/** Agents that run inside the agent itself: they can be looked at, not spoken to. */
const inner = (uid: string): Tool[] =>
  (trOf(uid)?.items || [])
    .slice(-200)
    .filter(
      (i): i is Tool =>
        i.k === "tool" &&
        i.kind === "agent" &&
        i.status === "run" &&
        !/baton/.test(i.name) &&
        !/^(agents|start_agent|wait_for_agents|message_agent|stop_agent)$/.test(i.name),
    );
const shown = (uid: string) => {
  const v = view.value;
  return v.v === "session" && (v.uid === uid || v.beside === uid);
};
/** How much an agent holds. From some size on every step of it costs, and waking it up later even more. */
const Held = ({ n }: { n: number }) => (
  <span class={`tm-m ${n >= LONG ? "big" : ""}`} title={`Holds ${tokens(n)} tokens. Every step reads all of that`}>
    {tokens(n)}
  </span>
);
function Member({ s }: { s: Session }) {
  const on = isBusy(s);
  return (
    <li class={`${on ? "" : "done"} ${shown(s.uid) ? "on" : ""}`}>
      <button type="button" class="tm" title={`${s.title}\nOpen it beside`} onClick={() => beside(s.uid)}>
        <Badge a={s.account} />
        <b dir="auto">{s.title}</b>
        <span class="tm-s" dir="auto">
          {on
            ? s.statusText || "Working"
            : s.status === "error" || s.statusText === "Usage limit reached"
              ? s.statusText || "Stopped"
              : `Done ${time(s.updated)}`}
        </span>
        {isLong(s) && <Held n={s.ctxUsed} />}
        <span class="tm-m">{[model(s.model), s.effort].filter(Boolean).join(", ")}</span>
        <State s={s} />
        {s.status === "working" && s.since ? <time>{span(clock.value - s.since)}</time> : null}
      </button>
      {on && mayAct.value && (
        <Btn sm kind="quiet" icon="stop" title="Stop this agent" onClick={() => act(rpc("interrupt", { uid: s.uid }))} />
      )}
    </li>
  );
}
export function TeamStrip({ s }: { s: Session }) {
  const kids = team(s.uid),
    // Agents inside this one: those it waits for stand in the conversation as steps, the others are reported as jobs.
    back = (s.jobs || []).filter((j) => j.kind === "agent"),
    own = inner(s.uid).filter((i) => !back.some((j) => j.tool === i.id)),
    busy = kids.filter(isBusy).length + own.length + back.length,
    [open, set] = useState<boolean | null>(null),
    all = kids.length + own.length + back.length;
  if (!all) return null;
  const show = open ?? busy > 0;
  return (
    <div class="team">
      <button type="button" class="team-h" aria-expanded={show} onClick={() => set(!show)}>
        <Icon n="agent" s={14} />
        <b>{all === 1 ? "1 agent" : `${all} agents`}</b>
        <span>{busy ? (busy === all ? "working" : `${busy} working`) : "done"}</span>
        <Icon n="chev" s={11} c={show ? "r90" : ""} />
      </button>
      {show && (
        <ul>
          {kids.map((k) => (
            <Member key={k.uid} s={k} />
          ))}
          {back.map((j) => (
            <li key={j.id}>
              <button
                type="button"
                class="tm"
                title="Runs inside this agent"
                onClick={() => (modal.value = { m: "agent", uid: s.uid, agent: j.id, title: j.text })}
              >
                <Icon n="agent" s={14} />
                <b dir="auto">{j.text}</b>
                <span class="tm-s">Inside this agent</span>
                {!!j.tokens && <Held n={j.tokens} />}
                <span class="spin" />
                <time>{span(clock.value - j.at)}</time>
              </button>
              {mayAct.value && (
                <Btn sm kind="quiet" icon="stop" title="Stop this agent" onClick={() => act(rpc("jobStop", { uid: s.uid, id: j.id }))} />
              )}
            </li>
          ))}
          {own.map((i) => (
            <li key={i.id}>
              <button
                type="button"
                class="tm"
                title="Runs inside this agent"
                disabled={!i.agent}
                onClick={() => (modal.value = { m: "agent", uid: s.uid, agent: i.agent!, title: i.title })}
              >
                <Icon n="agent" s={14} />
                <b dir="auto">{i.title}</b>
                <span class="tm-s">Inside this agent</span>
                <span class="spin" />
                <time>{span(clock.value - i.ts)}</time>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
/** For the details of a session: what it has used together with the agents that it has started. They are sessions of their own, so its own price
 * leaves them out. Those on models without a price list are named instead of being left out in silence. */
export function WithAgents({ s }: { s: Session }) {
  // Claude Code's price is known with the first answer; until then nothing is missing.
  const l = everyAgent(s.uid).filter((k) => k.cost != null || acc(k.account)?.provider !== "claude" || k.tokIn + k.tokOut > 0),
    priced = l.filter((k) => k.cost != null),
    rest = l.filter((k) => k.cost == null),
    theirs = priced.reduce((n, k) => n + k.cost!, 0),
    own = s.cost != null && priced.length > 0;
  if (!l.length) return null;
  return (
    <>
      <dt>{own ? "With its agents" : "Its agents"}</dt>
      <dd
        title={[
          priced.length && `${own ? `This session ${usd(s.cost!)}, ` : ""}${plural(priced.length, "agent")} ${usd(theirs)}, at list prices`,
          rest.length && `No price is known for ${[...new Set(rest.map((k) => acc(k.account)?.label || k.account))].join(", ")}`,
        ]
          .filter(Boolean)
          .join("\n")}
      >
        {priced.length ? usd((own ? s.cost! : 0) + theirs) : "No price"}
        {priced.length > 0 && rest.length > 0 && <small>{rest.length} without a price</small>}
      </dd>
    </>
  );
}
/** The last lines of a command that runs, looked at again every two seconds while they are open. */
function Output({ uid, id }: { uid: string; id: string }) {
  const [o, set] = useState<{ text: string; size: number } | null | undefined>(undefined),
    box = useRef<HTMLPreElement>(null);
  useEffect(() => {
    let on = true;
    const look = () =>
      rpc("jobOutput", { uid, id }).then(
        (x) => on && set(x),
        () => on && set(null),
      );
    look();
    const t = setInterval(look, 2000);
    return () => {
      on = false;
      clearInterval(t);
    };
  }, [uid, id]);
  useLayoutEffect(() => {
    if (box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [o?.size]);
  if (o === undefined) return <p class="quiet job-o">…</p>;
  return o?.text.trim() ? (
    <pre class="job-o" ref={box}>
      {o.text}
    </pre>
  ) : (
    <p class="quiet job-o">Nothing printed yet</p>
  );
}
/** Commands that the agent has left running: what they do, what they print, and a way to stop one of them. */
export function JobStrip({ s }: { s: Session }) {
  const l = (s.jobs || []).filter((j) => j.kind === "shell"),
    [look, set] = useState("");
  if (!l.length) return null;
  return (
    <div class="team jobs">
      <div class="team-h">
        <Icon n="shell" s={14} />
        <b>{l.length === 1 ? "1 command" : `${l.length} commands`}</b>
        <span>in the background</span>
      </div>
      <ul>
        {l.map((j) => (
          <Fragment key={j.id}>
            <li class={look === j.id ? "on" : ""}>
              <button
                type="button"
                class="tm"
                aria-expanded={look === j.id}
                title="What it prints"
                onClick={() => set(look === j.id ? "" : j.id)}
              >
                <Icon n="chev" s={11} c={look === j.id ? "r90" : ""} />
                <b dir="auto">{j.text}</b>
                <span class="tm-s" />
                <span class="spin" />
                <time>{span(clock.value - j.at)}</time>
              </button>
              {mayAct.value && (
                <Btn
                  sm
                  kind="quiet"
                  icon="stop"
                  title="Stop this command; the agent goes on"
                  onClick={() => act(rpc("jobStop", { uid: s.uid, id: j.id }))}
                />
              )}
            </li>
            {look === j.id && <Output uid={s.uid} id={j.id} />}
          </Fragment>
        ))}
      </ul>
    </div>
  );
}
/** What the agents of a session ask the owner stands in the session itself, so nobody has to look for it. */
export const TeamAsks = ({ s, keys }: { s: Session; keys: boolean }) => (
  <>
    {team(s.uid)
      .filter((k) => k.pending.length && !shown(k.uid))
      .map((k, n) => (
        <div class="pend-of" key={k.uid}>
          <button type="button" onClick={() => beside(k.uid)}>
            <Badge a={k.account} />
            <span dir="auto">{k.title}</span>
          </button>
          {k.pending.map((p, i) => (
            <PendingCard key={p.id} s={k} p={p} keys={keys && !s.pending.length && !n && !i} />
          ))}
        </div>
      ))}
  </>
);
