// Who leads the research programme: a word in every session that belongs to it, a card on the Now page, and the sheet that passes it on.
import { useState } from "preact/hooks";
import type { Session } from "../core/types.ts";
import { Badge, Btn, Empty, State } from "./bits.tsx";
import { Sheet } from "./Dialogs.tsx";
import { ago, span } from "./format.ts";
import { Icon } from "./icons.tsx";
import { acc, act, clock, go, guarded, isPhone, lease, list, mayAct, modal, rpc, sessions } from "./store.ts";

/** "Lead", "Reviewer", or nothing for a session that has no part in it. */
export function roleOf(s: Session): "lead" | "reviewer" | null {
  const l = lease.value;
  if (!l || s.lead) return null;
  if (l.active && l.uid === s.uid) return "lead";
  if (!(s.cwd === l.root || s.cwd.startsWith(l.root + "/"))) return null;
  return l.active && !l.uid && l.account === s.account && !s.readOnly ? "lead" : "reviewer";
}
/** It works in the programme or in a folder above it, from where the lead may work as well. */
const couldLead = (s: Session) => {
  const l = lease.value;
  return (
    !!l &&
    !s.lead &&
    !s.readOnly &&
    s.owner !== "external" &&
    roleOf(s) !== "lead" &&
    `${l.root}/`.startsWith(`${s.cwd}/`) !== s.cwd.startsWith(`${l.root}/`)
  );
};
export const Role = ({ s }: { s: Session }) => {
  const p = lease.value?.passing,
    next = p?.to === s.uid,
    r = roleOf(s) || (next ? "reviewer" : null);
  if (!r) return null;
  return (
    <button
      type="button"
      class={`role ${next ? "next" : r}`}
      title={
        next
          ? "Takes over the research lead as soon as it is free"
          : r === "lead"
            ? "Holds the research lease: it changes the canonical work and submits cluster jobs"
            : "Reviews only: Baton keeps it from submitting or cancelling cluster jobs"
      }
      onClick={() => (modal.value = { m: "lease", to: r === "lead" ? undefined : s.uid })}
    >
      <Icon n={r === "lead" || next ? "lead" : "eye"} s={12} />
      {next ? "Next lead" : r === "lead" ? "Lead" : "Reviewer"}
    </button>
  );
};
const holder = () => {
  const l = lease.value;
  return l?.uid ? sessions.value.get(l.uid) : undefined;
};
/** One line about the change that is under way. */
function Passing() {
  const l = lease.value,
    p = l?.passing;
  if (!p) return null;
  const from = p.from ? sessions.value.get(p.from) : undefined,
    to = sessions.value.get(p.to || ""),
    who = (s?: Session) => acc(s?.account || "")?.label || "The session";
  return (
    <div class="limit">
      <Icon n="lead" s={16} />
      <span>
        {p.step === "ask"
          ? p.stuck
            ? `${who(from)} has ended its turn without handing over`
            : `${who(from)} concludes its work, then ${p.to ? `${who(to)} leads` : "the lead is free"}`
          : p.stuck
            ? `${who(to)} has not taken over yet`
            : `${who(to)} takes over`}
        <small> {span(clock.value - p.at)}</small>
      </span>
      <Btn sm onClick={() => go({ v: "session", uid: (p.step === "ask" && p.from) || p.to || "" })}>
        Show
      </Btn>
      {mayAct.value && (
        <Btn
          sm
          kind="quiet"
          title="Baton stops following the change. Messages that were sent stay sent"
          onClick={() => act(rpc("leaseStop"))}
        >
          End
        </Btn>
      )}
    </div>
  );
}
/** For the Now page. */
export function LeaseCard() {
  const l = lease.value,
    s = holder();
  if (!l) return null;
  return (
    <section>
      <h2>
        Research lead
        {mayAct.value && <Btn sm kind="quiet" icon="fwd" title="Pass it on" onClick={() => (modal.value = { m: "lease" })} />}
      </h2>
      <button type="button" class="sy" disabled={!s} title={s?.title} onClick={() => s && go({ v: "session", uid: s.uid })}>
        {l.account ? <Badge a={l.account} /> : <Icon n="lead" s={14} />}
        <span dir="auto">{l.active ? s?.title || acc(l.account || "")?.label || l.holder : "Nobody"}</span>
        <b title={l.open ? "The next session that needs it takes it" : undefined}>{l.active ? s ? <State s={s} /> : null : "Free"}</b>
      </button>
      <Passing />
    </section>
  );
}
/** The choice of nobody. */
const FREE = "-";
const WHAT = { takeover: "took over", handoff: "handed over", bind: "tied it to its session", model: "changed its model" };
export function LeaseSheet({ to: t0 }: { to?: string }) {
  const l = lease.value,
    s = holder(),
    [to, setTo] = useState(t0 || ""),
    [busy, setBusy] = useState(false),
    [log, setLog] = useState(false),
    // Who can lead: sessions of the programme that are not agents of others and do not only review.
    can = list.value.filter(couldLead).slice(0, 8),
    chosen = sessions.value.get(to);
  if (!l) return null;
  const free = to === FREE;
  const run = async (force: boolean) => {
    setBusy(true);
    const r = await act(
      guarded((confirm) => (free ? rpc("leaseFree", { force, confirm }).then(() => true) : rpc("leasePass", { to, force, confirm }))),
    );
    setBusy(false);
    if (r) modal.value = null;
  };
  const alive = !!s && l.active;
  return (
    <Sheet
      wide
      title="Research lead"
      sub="One session at a time changes the canonical work of the programme and submits cluster jobs. All others review. The record is your own ACTIVE.md; your scripts write it, Baton only reads it."
      foot={
        <>
          <span class="sp" />
          {alive && !l.passing && (
            <Btn
              disabled={!to || busy}
              title="When the lead cannot answer any more. The new one reconstructs the state itself"
              onClick={() =>
                (modal.value = {
                  m: "confirm",
                  title: free ? "Release the lead at once?" : "Take over without a hand-over?",
                  text: free
                    ? `${acc(l.account || "")?.label || "The lead"} is not asked to conclude its work. Baton runs your handoff.sh with your approval, which records the release and tags the state of the repositories. What the lead has not written down has to be found again.`
                    : `${acc(l.account || "")?.label || "The lead"} is not asked to conclude its work. The new lead is told that you approve this, and reconstructs the state from the repositories. Two sessions could work on the same files if the old one goes on.`,
                  ok: free ? "Release" : "Take over",
                  danger: true,
                  run: () => run(true),
                })
              }
            >
              {free ? "At once" : "Without a hand-over"}
            </Btn>
          )}
          <Btn kind="solid" busy={busy} disabled={!to || !!l.passing} onClick={() => run(false)}>
            {free ? "Release the lead" : "Pass the lead on"}
          </Btn>
        </>
      }
    >
      <Passing />
      <div class="lease-now">
        {l.account ? <Badge a={l.account} name /> : null}
        <span class="quiet">
          {l.active
            ? `${l.holder}, since ${l.since}`
            : l.open
              ? "The lead is free: the next session that needs it takes it"
              : `Nobody leads at the moment (${l.status})`}
        </span>
        {s && (
          <button type="button" class="tl" onClick={() => go({ v: "session", uid: s.uid })}>
            {s.title}
          </button>
        )}
      </div>
      <h3>Who leads next</h3>
      {(l.active || !l.open) && (
        <div class="pick">
          <button type="button" class={free ? "on" : ""} aria-pressed={free} onClick={() => setTo(FREE)}>
            <Icon n="lead" s={15} />
            <b>Nobody: the next session that needs it takes it</b>
            <span class="rd">{free && <Icon n="check" s={11} />}</span>
          </button>
        </div>
      )}
      {can.length ? (
        <div class="pick">
          {can.map((x) => (
            <button type="button" key={x.uid} class={x.uid === to ? "on" : ""} aria-pressed={x.uid === to} onClick={() => setTo(x.uid)}>
              <Badge a={x.account} />
              <b dir="auto">{x.title}</b>
              <small>{ago(x.updated)}</small>
              <span class="rd">{x.uid === to && <Icon n="check" s={11} />}</span>
            </button>
          ))}
        </div>
      ) : (
        <Empty icon="lead" title="No other session in the programme">
          Start one there first.
        </Empty>
      )}
      {!isPhone && (
        <Btn sm icon="plus" onClick={() => (modal.value = { m: "new", cwd: l.root })}>
          New session in the programme
        </Btn>
      )}
      <p class="quiet">
        {free
          ? alive
            ? `Baton asks ${acc(l.account || "")?.label || "the lead"} to conclude its work and write the hand-off. After that the lead is free, and a session that wants to submit a job is told that it may claim it.`
            : "From now on a session that wants to submit a job is told that it may claim the lead."
          : alive
            ? s!.owner === "external"
              ? "The lead runs in a terminal, where Baton cannot write. Tell it there to conclude its work; Baton notices the hand-over and gives the next one its turn."
              : `Baton asks ${acc(l.account || "")?.label || "the lead"} to conclude its work and prepare the hand-off. When your script has recorded that, ${chosen ? acc(chosen.account)?.label : "the next one"} is told that it is its turn.`
            : "The lead is free: the next one is told at once that it is its turn."}
      </p>
      {l.history.length > 0 && (
        <>
          <button type="button" class="tl" aria-expanded={log} onClick={() => setLog(!log)}>
            History
          </button>
          {log && (
            <div class="acty">
              {l.history.map((h) => (
                <div>
                  <time>{h.at}</time>
                  <span>{WHAT[h.what]}</span>
                  <b dir="auto">
                    {h.who}
                    {h.note ? `, ${h.note}` : ""}
                  </b>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </Sheet>
  );
}
