// Schedules: choosing a time, once or repeating, and the list of what repeats on the Relay page. The rules are in core/repeat.ts.
import { DAYS, next, rule, words, workdays } from "../core/calendar.ts";
import type { Repeat, Run, Trigger } from "../core/types.ts";
import { Btn, Menu, Seg, State } from "./bits.tsx";
import { ago, project, when } from "./format.ts";
import { Icon } from "./icons.tsx";
import { due } from "./Now.tsx";
import { machineName } from "./Remote.tsx";
import { acc, act, commands, guarded, isPhone, mayAct, modal, rpc, sessions, slow, toast, triggers } from "./store.ts";

// ---------------------------------------------------------------- choosing a time
export interface Moment {
  every: "once" | "daily" | "week" | "days";
  /** As the field for a date holds it, in local time. */ at: string;
  time: string;
  days: number[];
}
const local = (t: number) => {
  const d = new Date(t - new Date(t).getTimezoneOffset() * 60000);
  return d.toISOString().slice(0, 16);
};
export const moment = (t?: Trigger): Moment => {
  const r = t?.repeat;
  return {
    every: !r ? "once" : r.days.length === 7 ? "daily" : `${r.days}` === `${workdays()}` ? "week" : "days",
    at: local((!r && t?.dueAt) || Date.now() + 3600e3),
    time: r?.time || "08:00",
    days: r?.days || workdays(),
  };
};
const daysOf = (m: Moment) => (m.every === "daily" ? DAYS.map((_, d) => d) : m.every === "week" ? workdays() : m.days);
const repeats = (m: Moment): Repeat | null => (m.every === "once" ? null : rule({ days: daysOf(m), time: m.time }));
export const complete = (m: Moment) => (m.every === "once" ? !!m.at : !!repeats(m));
/** When it is due for the first time; null as long as that is not settled. */
export const dueOf = (m: Moment): number | null => {
  const r = repeats(m);
  return r ? next(r, Date.now()) : (m.every === "once" && new Date(m.at).getTime()) || null;
};
/** The part of a "trigger" call that says when. */
export const asked = (m: Moment) => ({
  when: { type: "time", at: m.every === "once" ? new Date(m.at).getTime() : 0 },
  repeat: repeats(m) || undefined,
});
export const planned = (t: { dueAt?: number | null; repeat?: Repeat }) =>
  toast(!t.dueAt ? "Saved" : t.repeat ? `${words(t.repeat)}, next ${when(t.dueAt)}` : `Scheduled for ${when(t.dueAt)}`);
export function WhenPick({ m, set }: { m: Moment; set: (m: Moment) => void }) {
  const r = repeats(m),
    days = daysOf(m),
    first = workdays()[0];
  return (
    <div class="whn">
      <Seg
        value={m.every}
        options={[
          ["once", "Once"],
          ["daily", "Daily"],
          ["week", "Weekdays"],
          ["days", "Some days"],
        ]}
        on={(every) => set({ ...m, every, days: every === "days" ? days : m.days })}
      />
      {m.every === "once" ? (
        <input
          class="field"
          type="datetime-local"
          aria-label="Date and time"
          value={m.at}
          onInput={(e) => set({ ...m, at: (e.target as HTMLInputElement).value })}
        />
      ) : (
        <>
          <div class="row wrap">
            <input
              class="field"
              type="time"
              aria-label="Time"
              value={m.time}
              onInput={(e) => set({ ...m, time: (e.target as HTMLInputElement).value })}
            />
            <div class="dys" role="group" aria-label="Days">
              {DAYS.map((_, i) => (i + first) % 7).map((d) => (
                <button
                  type="button"
                  aria-pressed={days.includes(d)}
                  aria-label={DAYS[d]}
                  title={DAYS[d]}
                  onClick={() =>
                    set({
                      ...m,
                      every: "days",
                      days: DAYS.map((_, x) => x).filter((x) => (x === d ? !days.includes(d) : days.includes(x))),
                    })
                  }
                >
                  {DAYS[d].slice(0, 2)}
                </button>
              ))}
            </div>
          </div>
          <p class="quiet">{!r ? "Choose at least one day" : isPhone ? "By the clock of your Mac" : `Next ${when(next(r, slow.value))}`}</p>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- the Relay page
/** Where a schedule works: its session, or the agent and the folder of the new ones. */
export const target = (t: Trigger) =>
  t.do.type === "send"
    ? sessions.value.get(t.do.uid)?.title || ""
    : t.do.type === "start"
      ? `${acc(t.do.spec.account)?.label || "An agent"} in ${project(t.do.spec.cwd)}${t.do.spec.place ? ` on ${machineName(t.do.spec.place)}` : ""}`
      : "";
export const edit = (t: Trigger) =>
  (modal.value = t.do.type === "send" ? { m: "schedule", uid: t.do.uid, edit: t } : { m: "new", edit: t });
/** The hour is in the words of the schedule already. */
const day = (t: number) => {
  const w = when(t);
  return /^\d\d:\d\d$/.test(w) ? "today" : w.replace(/ \d\d:\d\d$/, "");
};
const ENDED: Record<Run["state"], [string, string]> = {
  running: ["clock", "Running"],
  done: ["check", "Done"],
  stopped: ["x", "Stopped"],
  failed: ["warn", "Failed"],
};
/** How the last run ended; a click opens its session. */
function LastRun({ r }: { r: Run }) {
  const s = r.uid ? sessions.value.get(r.uid) : undefined,
    [icon, word] = ENDED[r.state];
  return (
    <button
      type="button"
      class={`lst ${r.state}`}
      disabled={!s}
      title={[`Last run ${when(r.at)}: ${word.toLowerCase()}`, r.text, s && "Open its session"].filter(Boolean).join("\n")}
      onClick={() => commands.open(r.uid)}
    >
      {r.state === "running" && s ? <State s={s} /> : <Icon n={icon} s={13} />}
      {!isPhone && word}
      {r.state === "running" ? null : <time>{ago(r.at)}</time>}
    </button>
  );
}
/** One that happens once. A click changes it, if it has a time that the owner has chosen. */
export function Once({ t }: { t: Trigger }) {
  const may =
    mayAct.value &&
    t.when.type === "time" &&
    !t.goOn &&
    (t.do.type === "send" ? sessions.value.has(t.do.uid) : t.do.type === "start" && !isPhone);
  return (
    <button type="button" class="ln-m" disabled={!may} title={may ? "Edit" : undefined} onClick={() => edit(t)}>
      <Icon n="clock" s={15} />
      <span class="ln-t">
        <b dir="auto">{t.label}</b>
        <span dir="auto">{target(t)}</span>
      </span>
      <time>{due(t)}</time>
    </button>
  );
}
function Row({ t }: { t: Trigger }) {
  const off = t.state === "paused",
    may = mayAct.value && (t.do.type === "send" || !isPhone),
    gone = t.do.type === "send" && !sessions.value.has(t.do.uid),
    wrong = [t.note?.text, t.last?.state === "failed" && t.last.text].filter(Boolean).join(". "),
    run = async () => {
      const uid = await act(guarded((confirm) => rpc("fireTrigger", { id: t.id, confirm })));
      if (uid) toast("Started", "info", { label: "Open", run: () => commands.open(uid) });
    };
  return (
    <div class="rep">
      <div class="ln">
        <button type="button" class="ln-m" disabled={!may || gone} title={may && !gone ? "Edit" : undefined} onClick={() => edit(t)}>
          <Icon n={off ? "pause" : "repeat"} s={15} />
          <span class="ln-t">
            <b dir="auto">{t.label}</b>
            <span>
              {words(t.repeat!)}
              {target(t) && (
                <>
                  , <bdi>{target(t)}</bdi>
                </>
              )}
            </span>
          </span>
          <time title={t.dueAt ? `Next ${when(t.dueAt)}` : undefined}>{off ? "Paused" : t.dueAt ? day(t.dueAt) : ""}</time>
        </button>
        {t.last && <LastRun r={t.last} />}
        {may && (
          <Menu
            button={<Btn sm kind="quiet" icon="more" title="More" />}
            items={() => [
              { label: "Run now", icon: "send", off: gone, run },
              off
                ? {
                    label: "Resume",
                    icon: "play",
                    off: gone,
                    run: () => act(guarded((confirm) => rpc("pauseTrigger", { id: t.id, on: false, confirm }))),
                  }
                : { label: "Pause", icon: "pause", run: () => act(rpc("pauseTrigger", { id: t.id, on: true })) },
              { label: "Edit", icon: "edit", off: gone, run: () => edit(t) },
              "-",
              {
                label: "Delete",
                icon: "x",
                danger: true,
                run: () =>
                  (modal.value = {
                    m: "confirm",
                    title: "Delete this schedule?",
                    text: t.label,
                    ok: "Delete",
                    danger: true,
                    run: () => act(rpc("cancelTrigger", { id: t.id })),
                  }),
              },
            ]}
          />
        )}
      </div>
      {wrong && <p class="warn-t">{wrong}</p>}
    </div>
  );
}
export function Repeating() {
  const l = triggers.value.filter((t) => t.repeat).sort((a, b) => (a.dueAt || 9e15) - (b.dueAt || 9e15));
  return l.length ? (
    <section>
      <h2>Repeating</h2>
      {l.map((t) => (
        <Row key={t.id} t={t} />
      ))}
    </section>
  ) : null;
}
