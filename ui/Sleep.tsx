import { useEffect, useState } from "preact/hooks";
import type { SleepItem } from "../core/types.ts";
import { Badge, Btn, Toggle } from "./bits.tsx";
import { Sheet } from "./Dialogs.tsx";
import { span } from "./format.ts";
import { Icon } from "./icons.tsx";
import { PendingCard } from "./Pending.tsx";
import { machineName } from "./Remote.tsx";
import { act, clock, go, isPhone, machines, modal, rpc, sessions, sleep, stays } from "./store.ts";

const fmtTok = (n?: number) => (n ? `${Math.round(n / 1000)}k` : "");
const fmtClock = (t: number) => new Date(t).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
const fmtCountdown = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000)),
    m = Math.floor(s / 60),
    r = s % 60;
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : m > 0 ? `${m}m ${String(r).padStart(2, "0")}s` : `${r}s`;
};

function labelOf(it: SleepItem, nowMs: number, phase: string): string {
  if (phase === "awake") return it.detail || (it.state === "standby" ? "Idle" : "");
  switch (it.state) {
    case "watching":
      return it.detail || "Notified of departure";
    case "wrapping": {
      const left = it.wrapUntil ? Math.max(0, Math.ceil((it.wrapUntil - nowMs) / 1000)) : 0;
      return left ? `Wrapping up (${left}s)` : "Pausing turn";
    }
    case "compacting":
      return `Compacting${it.preTokens ? ` ${fmtTok(it.preTokens)}` : ""}…`;
    case "closing":
      return it.detail || "Closing SSH…";
    case "waiting":
      return it.detail || "Waiting for your answer";
    case "ready":
      return it.compacted && it.preTokens && it.postTokens
        ? `Compacted ${fmtTok(it.preTokens)} → ${fmtTok(it.postTokens)}`
        : it.detail || "Ready";
    case "handoff":
      return it.detail || "Will use handoff on wake";
    case "external":
      return it.detail || "Open in Terminal";
    case "resuming":
      return it.detail || "Resuming…";
    case "waiting_machine":
      return it.detail || (it.place ? `Waiting for ${machineName(it.place)}` : "Waiting for machine");
    case "standby":
      return it.detail || "Idle";
    case "sent": {
      const quiet = it.since ? nowMs - it.since : 0;
      return quiet > SILENT ? `Told to go on ${span(quiet)} ago — nothing has come from it yet` : "Told to go on";
    }
    case "resumed":
      return it.detail || "Working";
    case "done":
      return it.detail || "Its turn is over";
    case "paused":
      return it.detail || "Still paused";
    case "error":
      return it.detail || "Could not resume";
  }
}

const SILENT = 60_000;
const when = (t: number) =>
  new Date(t).toDateString() === new Date().toDateString()
    ? fmtClock(t)
    : `${new Date(t).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })}, ${fmtClock(t)}`;
/** What of a session stands still in the closed Mac, or ends with Baton. */
function notesOf(it: SleepItem, phase: string, quits: boolean): string[] {
  const jobs = it.jobs || [],
    timers = it.timers || [],
    back = phase === "returned" || phase === "resuming";
  return [
    jobs.length &&
      `${jobs.length === 1 ? "Background command" : `${jobs.length} background commands`}${back ? "" : quits ? (jobs.length === 1 ? ", ends with Baton" : ", end with Baton") : jobs.length === 1 ? ", stands still meanwhile" : ", stand still meanwhile"}: ${jobs.join(" · ")}`,
    timers.length &&
      `Timer ${when(timers[0].at)}${back ? "" : quits ? ", needs Baton open" : ", needs the Mac awake"}${timers[0].text ? `: ${timers[0].text}` : ""}${timers.length > 1 ? ` (and ${timers.length - 1} more)` : ""}`,
  ].filter(Boolean) as string[];
}

function ItemRow({ it, phase, nowMs, quits }: { it: SleepItem; phase: string; nowMs: number; quits: boolean }) {
  const s = sessions.value.get(it.uid),
    busy = phase !== "awake" && (it.state === "wrapping" || it.state === "compacting" || it.state === "closing" || it.state === "resuming"),
    silent = it.state === "sent" && !!it.since && nowMs - it.since > SILENT,
    m = it.place ? machines.value.find((x) => x.id === it.place) : undefined;
  return (
    <div class={`slp-item slp-${it.state}`}>
      <div class="slp-row">
        {it.private && <Icon n="lock" s={13} c="priv-i" />}
        <Badge a={it.account} />
        <button
          type="button"
          class="slp-name"
          onClick={() => {
            modal.value = null;
            go({ v: "session", uid: it.uid });
          }}
        >
          <b dir="auto">{it.title}</b>
          <small>{labelOf(it, nowMs, phase)}</small>
          {notesOf(it, phase, quits).map((n) => (
            <small key={n} class="slp-note" title={n}>
              {n}
            </small>
          ))}
        </button>
        <span class="slp-st">
          {busy && <span class="spin" />}
          {it.state === "ready" || it.state === "resumed" || it.state === "done" ? <Icon n="check" s={14} c="slp-ok-i" /> : null}
          {it.state === "waiting" || it.state === "error" || it.state === "waiting_machine" || it.state === "paused" || silent ? (
            <Icon n="warn" s={14} c="slp-warn-i" />
          ) : null}
          {it.state === "handoff" || it.state === "external" || it.state === "standby" ? <Icon n="info" s={14} /> : null}
          {phase === "preparing" && it.state === "wrapping" && (
            <Btn sm kind="quiet" icon="stop" title="Interrupt now" onClick={() => act(rpc("sleepStopOne", { uid: it.uid }))}>
              Stop now
            </Btn>
          )}
          {it.state === "waiting_machine" && m?.can.login && (
            <Btn sm icon="term" onClick={() => (modal.value = { m: "login", id: m.id })}>
              Log in
            </Btn>
          )}
        </span>
      </div>
      {it.state === "waiting" && s && s.pending.length > 0 && (
        <div class="slp-pend">
          {s.pending.map((p) => (
            <PendingCard key={p.id} s={s} p={p} />
          ))}
        </div>
      )}
    </div>
  );
}

/** After the way back: does somebody still need the owner? */
const open4 = (l: SleepItem[]) => l.some((i) => i.state === "error" || i.state === "waiting" || i.state === "paused");

/** Sidebar moon button: quiet when awake, live pill during countdown / preparing / ready / resuming. */
export function SleepChip() {
  if (isPhone) return null;
  const st = sleep.value,
    nowMs = clock.value;
  if (st.phase === "awake") {
    if (stays.value) return null;
    return <Btn sm kind="quiet" icon="moon" title="Prepare for sleep (⇧⌘L)" onClick={() => (modal.value = { m: "sleep" })} />;
  }
  const text =
    st.phase === "countdown" && st.leaveAt
      ? fmtCountdown(st.leaveAt - nowMs)
      : st.phase === "preparing"
        ? "Preparing"
        : st.phase === "ready"
          ? "Safe"
          : st.phase === "returned"
            ? "Back"
            : st.online === false
              ? "Offline"
              : "Resuming";
  return (
    <button
      type="button"
      class={`slp-chip slp-p-${st.phase} ${st.phase === "returned" && open4(st.items) ? "slp-open" : ""}`}
      title="Prepare for sleep (⇧⌘L)"
      onClick={() => (modal.value = { m: "sleep" })}
    >
      {st.phase === "preparing" || st.phase === "resuming" ? (
        <span class="spin" />
      ) : (
        <Icon
          n={st.phase === "returned" && open4(st.items) ? "warn" : st.phase === "ready" || st.phase === "returned" ? "check" : "moon"}
          s={13}
        />
      )}
      <span>{text}</span>
    </button>
  );
}

/** Non-blocking status bar on the Now page when sleep/countdown/resume is active. */
export function SleepBanner() {
  if (isPhone) return null;
  const st = sleep.value,
    nowMs = clock.value;
  if (st.phase === "awake") return null;
  const waitingMachine = st.items.find((i) => i.state === "waiting_machine" && i.place),
    m = waitingMachine?.place ? machines.value.find((x) => x.id === waitingMachine.place) : undefined;
  const msg =
    st.phase === "countdown" && st.leaveAt
      ? `Leaving at ${fmtClock(st.leaveAt)} (in ${fmtCountdown(st.leaveAt - nowMs)})`
      : st.phase === "preparing"
        ? `Preparing ${st.items.filter((i) => i.state === "wrapping" || i.state === "compacting" || i.state === "closing").length} agents for sleep…`
        : st.phase === "ready"
          ? `Safe to close the lid${st.summary ? ` · ${st.summary}` : ""}`
          : st.phase === "returned"
            ? `${st.wokeAt ? `${fmtClock(st.wokeAt)} · ` : ""}${st.summary || "Back from sleep"}`
            : st.online === false
              ? "Waiting for network to resume your agents…"
              : waitingMachine
                ? waitingMachine.detail || `Waiting for ${machineName(waitingMachine.place!)} to resume`
                : "Resuming agents after sleep…";
  return (
    <div class={`slp-bar slp-p-${st.phase} ${st.phase === "returned" && open4(st.items) ? "slp-open" : ""}`}>
      {st.phase === "preparing" || st.phase === "resuming" ? (
        <span class="spin" />
      ) : (
        <Icon
          n={st.phase === "returned" && open4(st.items) ? "warn" : st.phase === "ready" || st.phase === "returned" ? "check" : "moon"}
          s={15}
        />
      )}
      <span>{msg}</span>
      {m?.can.login && (
        <Btn sm icon="term" onClick={() => (modal.value = { m: "login", id: m.id })}>
          Log in to {m.name}
        </Btn>
      )}
      {(st.phase === "ready" || st.phase === "returned" || st.phase === "resuming") && (
        <Btn sm icon="play" onClick={() => act(rpc("sleepResumeNow"))}>
          I'm back
        </Btn>
      )}
      <Btn sm kind="quiet" onClick={() => (modal.value = { m: "sleep" })}>
        Details
      </Btn>
      {st.phase === "returned" && <Btn sm kind="quiet" icon="x" title="Dismiss" onClick={() => act(rpc("sleepDismiss"))} />}
    </div>
  );
}

export function SleepSheet() {
  const st = sleep.value,
    nowMs = clock.value,
    [quitAfter, setQuit] = useState(!!st.quitAfter),
    [short, setShort] = useState(!!st.short),
    [time, setTime] = useState(""),
    [busy, setBusy] = useState(false);

  useEffect(() => {
    if (st.phase === "awake")
      rpc("sleepLook", { short })
        .then((r) => r && (sleep.value = r))
        .catch(() => {});
  }, [st.phase, sessions.value, short]);

  // What was chosen for one departure does not hold for the next: overnight, "back within the hour" would be dear.
  useEffect(() => {
    if (st.phase !== "returned") return;
    setShort(false);
    setQuit(false);
  }, [st.phase]);

  const run = async (p: Promise<any>) => {
    setBusy(true);
    try {
      const r = await act(p);
      if (r) sleep.value = r;
    } finally {
      setBusy(false);
    }
  };
  const startAtTime = () => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(time.trim());
    if (!m) return;
    const d = new Date();
    d.setHours(+m[1], +m[2], 0, 0);
    if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1);
    run(rpc("sleepCountdown", { leaveAt: d.getTime(), quitAfter, short }));
  };

  const items = st.items || [],
    hasWrapping = items.some((i) => i.state === "wrapping"),
    sub =
      st.phase === "countdown" && st.leaveAt
        ? `Leaving at ${fmtClock(st.leaveAt)} · auto wrap-up starts 3 min before`
        : st.phase === "preparing"
          ? `Started ${st.startedAt ? span(Math.max(1000, nowMs - st.startedAt)) : ""} ago${st.short ? "" : " — large sessions compact in parallel"}`
          : st.phase === "ready"
            ? st.quitAfter
              ? "Quitting Baton — agents will resume automatically on next launch."
              : "Agents stay paused while the lid is closed and return once you open the Mac. If you stay and go on working here, so do they."
            : st.phase === "returned"
              ? st.checkedAt
                ? `Looked after at ${fmtClock(st.checkedAt)}. The list says what has become of everybody since.`
                : "Paused sessions and reminders have been checked."
              : st.phase === "resuming"
                ? st.online === false
                  ? "Waiting for network connection before resuming agents."
                  : "Bringing paused agents and overdue reminders back."
                : short
                  ? "Wrap up running agents before closing the lid, and leave their conversations as they are."
                  : "Wrap up running agents and compact large warm caches before closing the lid.";

  const title =
    st.phase === "countdown" && st.leaveAt
      ? `Leaving in ${fmtCountdown(st.leaveAt - nowMs)}`
      : st.phase === "preparing"
        ? "Preparing for sleep…"
        : st.phase === "ready"
          ? "Safe to close the lid"
          : st.phase === "returned"
            ? "Back from sleep"
            : st.phase === "resuming"
              ? "Resuming agents…"
              : "Prepare for sleep";

  const foot =
    st.phase === "awake" ? (
      <>
        <Btn onClick={() => (modal.value = null)}>Close</Btn>
        <span class="sp" />
        <Btn icon="play" busy={busy} onClick={() => run(rpc("sleepResumeNow"))}>
          I'm back
        </Btn>
        <Btn kind="solid" icon="moon" busy={busy} onClick={() => run(rpc("sleepStart", { quitAfter, short }))}>
          I'm leaving now
        </Btn>
      </>
    ) : st.phase === "countdown" ? (
      <>
        <Btn onClick={() => run(rpc("sleepCancel"))}>Cancel</Btn>
        <span class="sp" />
        <Btn kind="solid" icon="moon" busy={busy} onClick={() => run(rpc("sleepStart", { quitAfter, short }))}>
          Leave now
        </Btn>
      </>
    ) : st.phase === "preparing" ? (
      <>
        <Btn onClick={() => run(rpc("sleepCancel"))}>Cancel &amp; resume</Btn>
        <span class="sp" />
        {hasWrapping && (
          <Btn icon="stop" busy={busy} onClick={() => run(rpc("sleepSkipWrap"))}>
            Skip wrap-up &amp; compact now
          </Btn>
        )}
      </>
    ) : st.phase === "ready" ? (
      <>
        <Btn onClick={() => (modal.value = null)}>Close</Btn>
        <span class="sp" />
        <Btn kind="solid" icon="play" busy={busy} onClick={() => run(rpc("sleepResumeNow"))}>
          I'm back — resume now
        </Btn>
      </>
    ) : st.phase === "returned" ? (
      <>
        <Btn onClick={() => run(rpc("sleepDismiss"))}>Dismiss</Btn>
        <span class="sp" />
        <Btn icon="play" busy={busy} onClick={() => run(rpc("sleepResumeNow"))}>
          I'm back — check again
        </Btn>
        <Btn kind="solid" icon="moon" busy={busy} onClick={() => run(rpc("sleepStart", { quitAfter, short }))}>
          I'm leaving now
        </Btn>
      </>
    ) : (
      <>
        <Btn title="“I'm back” lets them go on later" onClick={() => run(rpc("sleepCancel"))}>
          Leave them paused
        </Btn>
        <span class="sp" />
        <Btn icon="moon" busy={busy} onClick={() => run(rpc("sleepStart", { quitAfter, short }))}>
          I'm leaving now
        </Btn>
        <Btn kind="solid" icon="refresh" busy={busy} onClick={() => run(rpc("sleepResumeNow"))}>
          I'm back — retry now
        </Btn>
      </>
    );

  const choices = (
    <>
      <Toggle
        label="Back within the hour"
        sub="Pauses without compacting: the caches last about an hour. If you stay away longer, long conversations go on from a hand-over."
        on={short}
        set={setShort}
      />
      <Toggle
        label="Quit Baton when ready"
        sub="Use this before shutting down the Mac. On the next launch paused agents resume, unanswered questions are asked again, and Baton keeps their timers. Background commands end."
        on={quitAfter}
        set={setQuit}
      />
    </>
  );

  return (
    <Sheet title={title} sub={sub} foot={foot} wide>
      {(st.phase === "ready" || st.phase === "returned") && (
        <div class={`slp-ok ${st.phase === "returned" && open4(items) ? "slp-open" : ""}`}>
          <Icon n={st.phase === "returned" && open4(items) ? "warn" : "check"} s={18} />
          <div>
            <b>
              {st.phase === "returned"
                ? st.summary || "Back from sleep"
                : st.quitAfter
                  ? "Ready — quitting Baton"
                  : "Safe to close the lid"}
            </b>
            <p>
              {st.phase === "returned"
                ? open4(items)
                  ? "“I'm back” tries once more with those that are paused or have failed. Whoever waits for you is in the list."
                  : "Queued messages and missed reminders have been looked after too. Click “I'm back” anytime to check again."
                : st.summary || "All agents are prepared and will stay paused until you open the Mac."}
            </p>
          </div>
        </div>
      )}

      {st.phase === "awake" && (
        <div class="slp-when">
          <div class="slp-pills">
            <span class="quiet">Leaving in:</span>
            {[5, 10, 15, 30].map((mins) => (
              <Btn key={mins} sm busy={busy} onClick={() => run(rpc("sleepCountdown", { minutes: mins, quitAfter, short }))}>
                {mins} min
              </Btn>
            ))}
            <input
              type="time"
              class="slp-time"
              aria-label="Departure time"
              value={time}
              onInput={(e) => setTime((e.target as HTMLInputElement).value)}
            />
            {time && (
              <Btn sm kind="solid" busy={busy} onClick={startAtTime}>
                Set time
              </Btn>
            )}
          </div>
          {choices}
        </div>
      )}

      {items.length > 0 ? (
        <div class="slp-list">
          {items.map((it) => (
            <ItemRow key={it.uid} it={it} phase={st.phase} nowMs={nowMs} quits={st.phase === "awake" ? quitAfter : !!st.quitAfter} />
          ))}
        </div>
      ) : (
        <p class="quiet">{st.phase === "returned" ? "Nobody had to be brought back." : "No session needs preparation right now."}</p>
      )}
      {st.phase === "returned" && (
        <div class="slp-when slp-next">
          <span class="quiet">When you leave again:</span>
          {choices}
        </div>
      )}
    </Sheet>
  );
}
