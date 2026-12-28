// What several pages share, and the page for work between agents: comparisons, hand-offs, what waits for its time.
import type { ComponentChildren } from "preact";
import { useRef, useState } from "preact/hooks";
import type { Ensemble, Monitor } from "../core/types.ts";
import { Badge, Btn, Empty, Info, Menu, State, useOnce } from "./bits.tsx";
import { CopyActs, CopyList, useCopies } from "./Copies.tsx";
import { DayPanel } from "./Day.tsx";
import { ago, model, project, span, when } from "./format.ts";
import { Icon, Mark } from "./icons.tsx";
import { PendingCard } from "./Pending.tsx";
import { Once, Repeating } from "./Schedules.tsx";
import { usePull } from "./touch.ts";
import { copy, Md } from "./Transcript.tsx";
import {
  act,
  below,
  clock,
  ensembles,
  go,
  goBack,
  guarded,
  hostInfo,
  isPhone,
  isRemote,
  links,
  modal,
  revealPathOnMac,
  rpc,
  sessions,
  signInAccount,
  toast,
  triggers,
  view,
  type View,
  wake,
} from "./store.ts";

/** Pages of the phone that have a place in its bar at the bottom. The others lie on top of one of them. */
export const ROOT = ["now", "sessions", "ideas", "control"];
const NAME: Partial<Record<View["v"], string>> = { now: "Now", sessions: "Sessions", ideas: "Ideas", control: "Control" };
/** Phone: back to the page below this one. */
export const BackBtn = () => (
  <button type="button" class="btn backb" title="Back" onClick={() => goBack()}>
    <Icon n="back" s={20} />
    {NAME[below()] || "Back"}
  </button>
);
/** The page itself, which on the phone can be drawn down to refresh it. "first": what stands in the bar at its beginning. */
export function Scroll({
  title,
  first,
  acts,
  pull,
  onScroll,
  children,
}: {
  title: ComponentChildren;
  first?: ComponentChildren;
  acts?: ComponentChildren;
  pull?: () => Promise<unknown>;
  onScroll?: (e: Event) => void;
  children: ComponentChildren;
}) {
  const page = useRef<HTMLDivElement>(null),
    mark = useRef<HTMLSpanElement>(null);
  usePull(page, mark, pull || refresh);
  return (
    <main class="view">
      <div class="page" ref={page} onScroll={onScroll}>
        <div class="bar" data-drag>
          {isPhone && (first || (!ROOT.includes(view.value.v) && <BackBtn />))}
          <b>{title}</b>
          {isPhone && acts}
        </div>
        {isPhone && (
          <span class="pullr" ref={mark} aria-hidden="true">
            <Mark s={18} />
          </span>
        )}
        {children}
      </div>
    </main>
  );
}
/** What there is comes by itself. Drawing a page down makes sure that the connection is really alive, and asks for new readings. */
const refresh = async () => {
  await wake();
  await rpc("refreshQuota").catch(() => {});
};
/** A page with its title. The title goes up into the bar as soon as the page is scrolled. On the phone the buttons stand in the bar, and what
 * is wider than a button ("tools") below the title. */
export const Page = ({
  title,
  info,
  acts,
  tools,
  first,
  cls = "",
  pull,
  onScroll,
  children,
}: {
  title: string;
  info?: string;
  acts?: any;
  tools?: any;
  first?: any;
  cls?: string;
  pull?: () => Promise<unknown>;
  onScroll?: (e: Event) => void;
  children: any;
}) => (
  <Scroll title={title} first={first} acts={acts} pull={pull} onScroll={onScroll}>
    <div class={`pg ${cls}`}>
      <header class="ph">
        <h1>
          {title}
          {info && <Info>{info}</Info>}
        </h1>
        {(tools || (acts && !isPhone)) && (
          <div class="row">
            {tools}
            {!isPhone && acts}
          </div>
        )}
      </header>
      {children}
    </div>
  </Scroll>
);

// ---------------------------------------------------------------- relay
const Mini = ({ uid }: { uid: string }) => {
  const s = sessions.value.get(uid);
  return s ? (
    <button type="button" class="mini" onClick={() => go({ v: "session", uid })}>
      <Badge a={s.account} />
      <span dir="auto">{s.title}</span>
      <State s={s} />
    </button>
  ) : (
    <span class="quiet">Removed</span>
  );
};
const WORD: Record<string, [string, string]> = {
  handoff: ["handoff", "Handed off to"],
  goOn: ["fwd", "Went on in a new session"],
  check: ["shield", "Checked by"],
  branch: ["branch", "Branched into"],
  move: ["fwd", "Moved to"],
  merge: ["merge", "Merged into"],
};
export function Relay() {
  const l = links.value
      .filter((x) => WORD[x.kind] && sessions.value.has(x.from) && sessions.value.has(x.to))
      .slice()
      .reverse()
      .slice(0, 30),
    t = triggers.value.filter((x) => !x.repeat),
    again = triggers.value.length > t.length,
    live = t.filter((x) => x.state === "armed" || x.state === "missed"),
    done = t.filter((x) => !live.includes(x)).slice(0, 8),
    e = ensembles.value,
    copies = useCopies();
  return (
    <Page
      title="Relay"
      info="Who worked when, and what comes next; red is the time in which an agent had asked you something. Below it work that involves more than one agent (comparisons, hand-offs, cross-checks), work that waits for its time, and the separate copies that agents work in."
      acts={
        <>
          {!isPhone && (
            <Btn icon="clock" title="Start a session later or repeatedly" onClick={() => (modal.value = { m: "new", later: true })}>
              Schedule
            </Btn>
          )}
          <Btn icon="compare" onClick={() => (modal.value = { m: "new", multi: true })}>
            Compare
          </Btn>
        </>
      }
    >
      <DayPanel />
      <Repeating />
      {live.length + done.length > 0 && (
        <section>
          <h2>Scheduled</h2>
          {live.map((x) => (
            <div class="ln rep" key={x.id}>
              <Once t={x} />
              <Btn sm icon="send" title="Send now" onClick={() => act(guarded((confirm) => rpc("fireTrigger", { id: x.id, confirm })))} />
              <Btn sm kind="quiet" icon="x" title="Cancel" onClick={() => act(rpc("cancelTrigger", { id: x.id }))} />
            </div>
          ))}
          {done.map((x) => (
            <div class="ln dim">
              <span class="ln-m" title={x.state === "failed" ? x.error : undefined}>
                <Icon n={x.state === "fired" ? "check" : x.state === "failed" ? "warn" : "x"} s={15} />
                <span class="ln-t">
                  <b dir="auto">{x.label}</b>
                  <span>{x.state === "failed" ? x.error : ""}</span>
                </span>
                <time>{x.state === "fired" ? when(x.firedAt!) : x.state === "failed" ? "Failed" : "Cancelled"}</time>
              </span>
              {x.last?.uid && sessions.value.has(x.last.uid) && (
                <Btn sm kind="quiet" icon="fwd" title="Open its session" onClick={() => go({ v: "session", uid: x.last!.uid! })} />
              )}
              <Btn sm kind="quiet" icon="x" title="Remove" onClick={() => act(rpc("cancelTrigger", { id: x.id }))} />
            </div>
          ))}
        </section>
      )}
      {e.length > 0 && (
        <section>
          <h2>Comparisons</h2>
          {e.map((x) => (
            <div class="ln">
              <button type="button" class="ln-m" onClick={() => go({ v: "ensemble", id: x.id })}>
                <Icon n="compare" s={15} />
                <span class="ln-t">
                  <b dir="auto">{x.title}</b>
                  <span>{project(x.project)}</span>
                </span>
                <span class="row">
                  {x.members.map((m) => {
                    const s = sessions.value.get(m);
                    return s ? (
                      <span class="mst">
                        <Badge a={s.account} />
                        <State s={s} />
                      </span>
                    ) : null;
                  })}
                </span>
                <time>{ago(x.at)}</time>
              </button>
            </div>
          ))}
        </section>
      )}
      {l.length > 0 && (
        <section>
          <h2>Between agents</h2>
          {l.map((x) => (
            <div class="lk">
              <Mini uid={x.from} />
              <span title={WORD[x.kind][1]}>
                <Icon n={WORD[x.kind][0]} s={15} />
              </span>
              <Mini uid={x.to} />
              <time>{ago(x.at)}</time>
            </div>
          ))}
        </section>
      )}
      {copies.length > 0 && <CopyList rows={copies} />}
      {!live.length && !done.length && !again && !e.length && !l.length && !copies.length && (
        <Empty icon="relay" title="Nothing yet">
          Compare agents, hand work over, or send a message later.
        </Empty>
      )}
    </Page>
  );
}
function Member({ uid, e }: { uid: string; e: Ensemble }) {
  const s = sessions.value.get(uid),
    [text] = useOnce<string>(() => rpc("result", { uid }), [uid, s?.status, s?.updated]);
  if (!s) return null;
  return (
    <article class={`mem ${e.winner === uid ? "win" : ""}`}>
      <header>
        <Badge a={s.account} name />
        <span class="quiet">{model(s.model)}</span>
        <span class="sp" />
        <State s={s} />
        {s.status === "working" && s.since ? <span class="ms">{span(clock.value - s.since)}</span> : null}
      </header>
      <div class="mem-b">
        {s.pending.map((p) => (
          <PendingCard s={s} p={p} />
        ))}
        {text ? (
          <Md text={text} cwd={s.cwd} />
        ) : (
          <p class="quiet" dir="auto">
            {s.status === "idle" ? "No answer" : s.statusText || "Working"}
          </p>
        )}
      </div>
      <footer>
        <Btn
          sm
          kind={e.winner === uid ? "on" : "quiet"}
          icon="check"
          title="Mark as the best answer"
          onClick={() => act(rpc("winner", { id: e.id, uid }))}
        >
          Best
        </Btn>
        <span class="sp" />
        {e.isolated && <CopyActs uid={uid} />}
        <Btn sm kind="quiet" icon="copy" title="Copy" onClick={() => copy(text || "")} />
        <Btn sm kind="quiet" icon="fwd" title="Open" onClick={() => go({ v: "session", uid })} />
      </footer>
    </article>
  );
}
export function EnsembleView({ id }: { id: string }) {
  const e = ensembles.value.find((x) => x.id === id);
  if (!e)
    return (
      <Page title="Comparison">
        <Empty icon="compare" title="Removed" />
      </Page>
    );
  const busy = e.members.some((m) => ["working", "waiting", "starting"].includes(sessions.value.get(m)?.status || ""));
  return (
    <main class="view ens">
      <header class="bar" data-drag>
        <div class="ttl">
          <h1 dir="auto">{e.title}</h1>
          <div class="sub" title={e.isolated ? "Each agent works in its own copy" : "The agents only read"}>
            {project(e.project)}
          </div>
        </div>
        <div class="acts">
          {e.synthesis && sessions.value.has(e.synthesis) && (
            <Btn onClick={() => go({ v: "session", uid: e.synthesis! })}>Combined answer</Btn>
          )}
          <Btn
            kind="solid"
            icon="spark"
            disabled={busy}
            title={busy ? "When every agent has finished" : "One answer from all of them"}
            onClick={() => (modal.value = { m: "synth", id })}
          >
            Combine
          </Btn>
          <Menu
            button={<Btn kind="quiet" icon="more" title="More" />}
            items={() => [
              { label: "Copy the request", icon: "copy", run: () => copy(e.prompt) },
              {
                label: "Remove, keep the sessions",
                icon: "x",
                run: () => {
                  act(rpc("dropEnsemble", { id }));
                  go({ v: "relay" });
                },
              },
            ]}
          />
        </div>
      </header>
      <div class="mems">
        {e.members.map((m) => (
          <Member key={m} uid={m} e={e} />
        ))}
      </div>
    </main>
  );
}

/** One monitored thing on one line; what it means and what can be done opens below it. */
export function Mon({ m }: { m: Monitor }) {
  const [open, set] = useState(false);
  const run = (id: string) => {
    if (id.startsWith("copy:")) copy(id.slice(5));
    else if (id === "quotabar") {
      if (isRemote.value) toast(`AI Quota Bar runs on ${hostInfo.value?.name || "the other Mac"}`);
      else act(rpc("quotabar"));
    } else if (id.startsWith("login:")) signInAccount(id.slice(6));
    else if (id.startsWith("login-machine:")) modal.value = { m: "login", id: id.slice(14) };
  };
  return (
    <>
      <button type="button" class={`mon ${m.state}`} aria-expanded={open} onClick={() => set(!open)}>
        <Icon n={m.state === "ok" ? "check" : m.state === "off" ? "x" : m.state === "info" ? "info" : "warn"} s={14} />
        <b>{m.label}</b>
        <span>{m.value}</span>
      </button>
      {open && (
        <div class="mon-d">
          {m.detail && <div class="pre">{m.detail}</div>}
          <div class="row">
            {m.at ? <span>{ago(m.at) === "now" ? "Just now" : `${ago(m.at)} ago`}</span> : null}
            {m.path && (
              <button type="button" class="tl" onClick={() => revealPathOnMac(m.path!)}>
                Show file
              </button>
            )}
            {m.link && sessions.value.has(m.link) && (
              <button type="button" class="tl" onClick={() => go({ v: "session", uid: m.link! })}>
                Open session
              </button>
            )}
            {m.action && (
              <button type="button" class="tl" onClick={() => run(m.action!.id)}>
                {m.action.label}
              </button>
            )}
          </div>
        </div>
      )}
    </>
  );
}
