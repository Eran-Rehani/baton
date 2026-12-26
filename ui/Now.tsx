import { useState } from "preact/hooks";
import type { Session } from "../core/types.ts";
import { Badge, Btn, Marks, Meter, Notices, Since } from "./bits.tsx";
import { project, when } from "./format.ts";
import { Icon } from "./icons.tsx";
import { LeaseCard } from "./Lease.tsx";
import { PendingCard } from "./Pending.tsx";
import { pick, picked, picking, select, useLongPress } from "./Select.tsx";
import { SleepBanner } from "./Sleep.tsx";
import {
  accounts,
  act,
  expiring,
  go,
  indexing,
  isNative,
  isPhone,
  kept,
  list,
  mayAct,
  messages,
  modal,
  native,
  needs,
  quotas,
  rpc,
  sessions,
  sleep,
  slow,
  systems,
  toast,
  triggers,
  unread,
  working,
} from "./store.ts";

const strip = (s: string) =>
  s
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[#*`_>|]/g, "")
    .replace(/\s+/g, " ")
    .trim();
export const Line = ({ s, children, lead }: { s: Session; children?: any; /** For whom it works. */ lead?: string }) => {
  const canSelect = isPhone && mayAct.value && !s.private && !s.idea && (!s.lead || !sessions.value.has(s.lead)),
    choose = canSelect && picking.value,
    on = choose && picked.value.has(s.uid),
    hold = useLongPress(() => select(s.uid), canSelect && !picking.value);
  return (
    <div class={`ln ${choose ? "choose" : ""} ${on ? "on" : ""}`}>
      <button
        type="button"
        class="ln-m"
        role={choose ? "checkbox" : undefined}
        aria-checked={choose ? on : undefined}
        title={s.private ? "Private session" : project(s.project)}
        onPointerDown={hold.onPointerDown}
        onPointerMove={hold.onPointerMove}
        onPointerUp={hold.onPointerUp}
        onPointerCancel={hold.onPointerCancel}
        onPointerLeave={hold.onPointerLeave}
        onContextMenu={(e) => canSelect && e.preventDefault()}
        onClick={(e) => {
          if (hold.swallow()) return;
          if (choose) pick("", s.uid, e);
          else go({ v: "session", uid: s.uid });
        }}
      >
        {choose && <span class="bx">{on && <Icon n="check" s={11} />}</span>}
        {s.private && <Icon n="lock" s={14} c="priv-i" />}
        <Badge a={s.account} />
        <span class="ln-t">
          <b dir="auto">{s.title}</b>
          <span dir="auto">
            {s.private
              ? s.status === "working"
                ? s.statusText
                : "Wiped when you end the session"
              : lead && sessions.value.get(lead)
                ? `for ${sessions.value.get(lead)!.title}`
                : s.status === "working"
                  ? s.statusText
                  : strip(s.preview)}
          </span>
        </span>
        <Marks s={s} />
        <Since s={s} />
      </button>
      {!choose && children}
    </div>
  );
};
/** Brings the terminal window of a session that runs outside Baton to the front. */
export async function showTerminal(uid: string) {
  const tty = await act(rpc("tty", { uid }));
  if (tty) native("focusTerminal", { tty });
  else if (tty !== undefined) toast("Its window could not be found", "warn");
}
export const due = (t: { state: string; when: { type: string }; dueAt?: number | null }) =>
  t.state === "missed" ? "Missed" : t.when.type === "session" ? "After another session" : t.dueAt ? when(t.dueAt) : "At the next reset";

/** Agents that have lost their login do nothing until the owner signs in, so it stands first. */
const SignedOut = () => (
  <>
    {accounts.value
      .filter((a) => a.enabled && a.signedOut)
      .map((a) => (
        <div class="limit" key={a.id} title={a.signedOut!.why}>
          <Icon n="warn" s={16} />
          <span>
            {a.label} is signed out{isPhone ? ". Sign in on the Mac" : ""}
          </span>
          {!isPhone && (
            <Btn
              sm
              icon="term"
              title="Opens Terminal. Baton notices when you are signed in"
              onClick={() => act(rpc("signIn", { id: a.id }))}
            >
              Sign in
            </Btn>
          )}
        </div>
      ))}
  </>
);
/** What scripts and agents had to say, until it is put away. */
const Messages = () =>
  messages.value.length ? (
    <section>
      <h2>
        Messages
        {messages.value.length > 1 && mayAct.value && (
          <Btn sm kind="quiet" icon="check" title="Put all away" onClick={() => act(rpc("noticeAway", {}))} />
        )}
      </h2>
      {messages.value.slice(0, 8).map((m) => (
        <div class="msg" key={m.id}>
          <div>
            <b dir="auto">{m.title}</b>
            {m.body && <p dir="auto">{m.body}</p>}
            <small>
              {[m.who, when(m.at)].filter(Boolean).join(" · ")}
              {m.uid && sessions.value.has(m.uid) && (
                <>
                  {" · "}
                  <button type="button" class="tl" onClick={() => go({ v: "session", uid: m.uid! })}>
                    Open session
                  </button>
                </>
              )}
            </small>
          </div>
          {mayAct.value && <Btn sm kind="quiet" icon="x" title="Put away" onClick={() => act(rpc("noticeAway", { id: m.id }))} />}
        </div>
      ))}
    </section>
  ) : null;
export function Now() {
  const [q, set] = useState(""),
    n = needs.value,
    w = working.value,
    u = unread.value,
    bad = systems.value.filter((m) => m.state === "bad" || m.state === "warn"),
    // What comes next, first of all. What repeats is news only on its day.
    arm = triggers.value
      .filter((t) => t.state === "missed" || (t.state === "armed" && (!t.repeat || (t.dueAt || 0) - slow.value < 86400e3)))
      .sort((a, b) => (a.dueAt || 9e15) - (b.dueAt || 9e15)),
    recent = list.value.filter((s) => !n.includes(s) && !w.includes(s) && !u.includes(s)).slice(0, 6);
  const say = [
    n.length && `${n.length} ${n.length === 1 ? "needs" : "need"} you`,
    w.length && `${w.length} working`,
    u.length && `${u.length} finished`,
  ];
  const [head = "All quiet", ...rest] = say.filter(Boolean) as string[];
  return (
    <main class="view page">
      <div class="bar" data-drag />
      <div class="now">
        <div class="now-m">
          <header class="ph">
            <h1>
              {head}
              {rest.length > 0 && <span>{rest.join(", ")}</span>}
            </h1>
            {!isPhone && (
              <div class="row">
                <Btn sm kind="quiet" icon="spark" title="Suggestions & History (⇧⌘S)" onClick={() => (modal.value = { m: "suggest" })}>
                  Suggest
                </Btn>
                <Btn
                  sm
                  kind="quiet"
                  icon="play"
                  title="Tell Baton you're back — verify and resume any paused or interrupted sessions"
                  onClick={async () => {
                    const r = await act(rpc("sleepResumeNow"));
                    if (r) sleep.value = r;
                  }}
                >
                  I'm back
                </Btn>
                <Btn sm kind="quiet" icon="moon" title="Prepare for sleep (⇧⌘L)" onClick={() => (modal.value = { m: "sleep" })}>
                  I'm leaving
                </Btn>
              </div>
            )}
            {isPhone && (
              <div class="row">
                <Btn kind="quiet" icon="spark" title="Suggestions & History" onClick={() => (modal.value = { m: "suggest" })} />
                <Btn kind="quiet" icon="settings" title="This phone" onClick={() => go({ v: "settings" })} />
              </div>
            )}
          </header>
          {mayAct.value && (
            <form
              class="askbar"
              onSubmit={(e) => {
                e.preventDefault();
                modal.value = { m: "new", prompt: q };
                set("");
              }}
            >
              <Icon n="spark" s={17} />
              <input value={q} dir="auto" placeholder="Start something" onInput={(e) => set((e.target as any).value)} />
              <Btn
                kind="quiet"
                sm
                icon="lock"
                title="New private session (⇧⌘N)"
                onClick={() => {
                  modal.value = { m: "new", priv: true, prompt: q };
                  set("");
                }}
              />
              <Btn kind={q.trim() ? "solid" : "quiet"} type="submit" sm icon="fwd" title="New session (⏎)" />
            </form>
          )}
          <Notices />
          <SleepBanner />
          <SignedOut />
          <Messages />
          {n.length > 0 && (
            <section>
              {n.map((s) => (
                <div class="need-c" key={s.uid}>
                  <Line s={s} lead={s.lead}>
                    {s.owner === "external" && isNative && <Btn sm icon="term" title="Show terminal" onClick={() => showTerminal(s.uid)} />}
                  </Line>
                  {s.pending.map((p) => (
                    <PendingCard key={p.id} s={s} p={p} />
                  ))}
                </div>
              ))}
            </section>
          )}
          {w.length > 0 && (
            <section>
              <h2>Working</h2>
              {w.map((s) => (
                <Line key={s.uid} s={s} />
              ))}
            </section>
          )}
          {u.length > 0 && (
            <section>
              <h2>
                Finished
                <Btn sm kind="quiet" icon="check" title="Mark all as read" onClick={() => u.forEach((s) => rpc("read", { uid: s.uid }))} />
              </h2>
              {u.map((s) => (
                <Line key={s.uid} s={s} />
              ))}
            </section>
          )}
          {arm.length > 0 && (
            <section>
              <h2>Scheduled</h2>
              {arm.slice(0, 5).map((t) => (
                <div class="ln">
                  <button type="button" class="ln-m" onClick={() => go({ v: "relay" })}>
                    <Icon n={t.repeat ? "repeat" : "clock"} s={15} />
                    <span class="ln-t">
                      <b dir="auto">{t.label}</b>
                      <span />
                    </span>
                    <time>{due(t)}</time>
                  </button>
                </div>
              ))}
            </section>
          )}
          {recent.length > 0 && (
            <section>
              <h2>Recent</h2>
              {recent.map((s) => (
                <Line key={s.uid} s={s} />
              ))}
            </section>
          )}
          {!list.value.length && <p class="quiet">{indexing.value ? "Reading the history of your agents…" : "No sessions yet"}</p>}
        </div>
        <aside class="now-s">
          <section>
            <h2>
              Capacity
              <Btn sm kind="quiet" icon="fwd" title="Capacity" onClick={() => go({ v: "capacity" })} />
            </h2>
            {quotas.value
              .filter((x) => x.windows.length && accounts.value.some((y) => y.id === x.account))
              .map((x) => (
                <div class="cq">
                  <Badge a={x.account} />
                  <div>
                    {x.windows
                      .filter((y) => !y.scope)
                      .map((y) => (
                        <Meter w={y} first={x.account === expiring.value && y.span > 1000} keep={kept(x.account, y.span)} />
                      ))}
                  </div>
                </div>
              ))}
          </section>
          <LeaseCard />
          <section>
            <h2>
              Machines
              <Btn sm kind="quiet" icon="fwd" title="Machines" onClick={() => go({ v: "systems" })} />
            </h2>
            {systems.value
              .filter((m) => m.id === "jobs" && m.state === "info")
              .map((m) => (
                <button type="button" class="sy" title={m.detail} onClick={() => go({ v: "machine", id: "cluster" })}>
                  <Icon n="cluster" s={14} />
                  <span>Cluster</span>
                  <b>{m.value}</b>
                </button>
              ))}
            {bad.map((m) => {
              // The cluster waits for the owner's password: one click from here to the field where it is typed.
              const login = (!isPhone || mayAct.value) && m.action?.id.startsWith("login-machine:") ? m.action.id.slice(14) : "";
              return (
                <button
                  type="button"
                  class="sy"
                  title={m.detail}
                  onClick={() => (login ? (modal.value = { m: "login", id: login }) : go({ v: "systems" }))}
                >
                  <Icon n="warn" s={14} c={m.state} />
                  <span>{m.label}</span>
                  <b>{login ? "Log in" : m.value}</b>
                </button>
              );
            })}
            {!bad.length && systems.value.length > 0 && (
              <div class="sy ok">
                <Icon n="check" s={14} />
                <span>All good</span>
              </div>
            )}
          </section>
        </aside>
      </div>
    </main>
  );
}
