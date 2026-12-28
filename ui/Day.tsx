// The last hours of all agents on one line of time, and what comes next: a lane for every account, in it the sessions, side by side where they
// ran at the same time. In red what stood still because it waited for the owner. The small one stands on the first page and in Control.
import { useMemo } from "preact/hooks";
import { signal } from "@preact/signals";
import type { Day as Told, Piece } from "../core/day.ts";
import { type Mark, hours, pack } from "./axis.ts";
import { Badge, Seg, useOnce } from "./bits.tsx";
import { useW } from "./Charts.tsx";
import { plural, span, time, when } from "./format.ts";
import { Icon } from "./icons.tsx";
import { accounts, go, isPhone, needs, quotas, rpc, sessions, slow, triggers, working } from "./store.ts";

const HOUR = 3600e3,
  MIN = 60e3;
/** What was chosen stays as long as the window. */
const reach = signal(isPhone ? "12" : "24");
/** Asks again every minute, and as soon as one begins, ends or asks something. */
export const useDay = (h: number) =>
  useOnce<Told>(
    () => rpc("day", { hours: h }),
    [h, Math.floor(slow.value / MIN), working.value.map((s) => s.uid).join(), needs.value.map((s) => s.uid).join()],
  )[0];

/** A session without its long pauses, from one of them to the next. */
interface Chip {
  key: string;
  /** The same as long as it is the same one. Its beginning tells them apart, but not where only the edge of the picture cuts it off. */ id: string;
  title: string;
  l: Piece[];
  /** In points. */ from: number;
  to: number;
  live: boolean;
}
/** What will happen by itself. */
interface Next {
  key: string;
  at: number;
  label: string;
  icon: string;
  from: number;
  to: number;
  uid?: string;
}
const known = (l: Piece[]) => (l.some((p) => p[2] === 2) ? "about " : "");
/** Its times in words. The picture can only be exact to a point. */
function words(c: Chip) {
  const sum = (w: (k: number) => boolean) => l.filter((p) => w(p[2])).reduce((n, p) => n + p[1] - p[0], 0),
    l = c.l,
    did = sum((k) => k !== 1),
    stood = sum((k) => k === 1);
  return [
    c.title,
    `${known(l)}${when(l[0][0])} – ${c.live ? "now" : time(l.at(-1)![1])}`,
    [did >= 1000 && `worked ${span(did)}`, stood >= 1000 && `waited for you ${span(stood)}`].filter(Boolean).join(", "),
  ]
    .filter(Boolean)
    .join("\n");
}
/** Puts the answer of the core on the line: a lane for each account that did something or will. */
function lay(d: Told, now: number, X: (t: number) => number, right: number, small: boolean) {
  const per = X(now) - X(now - HOUR),
    // Pauses that nobody could see are none.
    pause = Math.max(12 * MIN, ((small ? 3 : 9) / per) * HOUR),
    next = triggers.value.filter((t) => t.state === "armed" && t.dueAt && t.dueAt > now && X(t.dueAt) < right - 6);
  return accounts.value.flatMap((a) => {
    const chips: Chip[] = [];
    for (const r of d.list) {
      if (r.account !== a.id) continue;
      const s = sessions.value.get(r.uid),
        busy = !!s && ["working", "waiting", "starting"].includes(s.status),
        l = r.l.map((p) => [...p] as Piece),
        end = l.at(-1)!;
      // What went on when the core was asked goes on until now.
      if (busy && d.at - end[1] < 90e3) end[1] = Math.max(end[1], now);
      let c: Chip | undefined;
      for (const p of l) {
        if (!c || p[0] - c.l.at(-1)![1] > pause)
          chips.push(
            (c = { key: r.uid, id: `${r.uid} ${p[0] > d.from ? p[0] : ""}`, title: r.title, l: [], from: X(p[0]), to: 0, live: false }),
          );
        c.l.push(p);
        c.to = Math.max(c.from + (small ? 3 : 7), X(p[1]));
      }
      if (!c) continue;
      c.live = busy && end[1] >= now;
      // What has only just begun has its width before now, not after it.
      if (c.to > X(now)) c.from = Math.min(c.from, (c.to = X(now)) - (small ? 3 : 7));
    }
    const later: Next[] = next.flatMap((t) => {
      const to = t.do.type === "send" ? sessions.value.get(t.do.uid)?.account : t.do.spec.account,
        from = X(t.dueAt!);
      return to === a.id
        ? [
            {
              key: `t:${t.id}`,
              at: t.dueAt!,
              label: t.label,
              icon: t.repeat ? "repeat" : "clock",
              from,
              to: small ? from + 5 : Math.min(right, from + 128),
              uid: t.do.type === "send" ? t.do.uid : undefined,
            },
          ]
        : [];
    });
    if (!chips.length && !later.length) return [];
    const { rows, list } = pack<Chip | Next>([...chips, ...later], small ? 2 : 3),
      five = quotas.value.find((q) => q.account === a.id)?.windows.find((w) => !w.scope && w.span <= 1000)?.resetsAt;
    return [{ a, rows, list, reset: five && five > now && X(five) < right - 10 ? five : null }];
  });
}
export function Day({ d, h, small }: { d: Told; h: number; small?: boolean }) {
  const [ref, w] = useW(),
    now = slow.value,
    from = now - h * HOUR,
    to = now + (h * HOUR) / 4,
    L = small ? 0 : 35,
    X = (t: number) => L + ((Math.max(from, t) - from) / (to - from)) * (w - L),
    ROW = small ? 7 : 29,
    lanes = useMemo(
      () => (w > 90 ? lay(d, now, X, w, !!small) : []),
      [d, now, w, h, sessions.value, triggers.value, quotas.value, accounts.value],
    ),
    marks: Mark[] = w > 90 ? hours(from, to, w - L, small ? 50 : 54) : [];
  return (
    <div class={`day ${small ? "small" : ""}`} ref={ref}>
      {w > 90 && (
        <>
          <span class="day-f" style={{ left: `${X(now)}px` }} />
          {marks.map((m) => (
            <span class={`day-g ${m.day ? "mid" : ""}`} style={{ left: `${X(m.at)}px` }} key={m.at}>
              {/* Not where it would touch the edge, or the point on the line of now. */}
              {X(m.at) < w - 12 && X(m.at) > L + 8 && (small || Math.abs(X(m.at) - X(now)) > 14) && <small>{m.name}</small>}
            </span>
          ))}
          {lanes.map(({ a, rows, list, reset }) => (
            <div class={`day-l k-${a.color}`} key={a.id} style={{ height: `${rows * ROW}px` }}>
              {!small && <Badge a={a.id} />}
              {list.map((c) => {
                const at = { left: `${c.from}px`, width: `${c.to - c.from}px`, top: `${c.row * ROW}px` };
                if ("at" in c)
                  return small ? (
                    <i class="nx" style={at} key={c.key} />
                  ) : (
                    <button
                      type="button"
                      class="nx"
                      style={at}
                      key={c.key}
                      title={`${c.label}\n${when(c.at)}`}
                      onClick={() => c.uid && go({ v: "session", uid: c.uid })}
                    >
                      <Icon n={c.icon} s={12} />
                      <span dir="auto">{c.label}</span>
                    </button>
                  );
                const in_ = (p: Piece) => ({
                  left: `${X(p[0]) - c.from}px`,
                  width: `${Math.max(small ? 2 : 2.5, X(p[1]) - X(p[0]))}px`,
                });
                const parts = c.l.map((p) => <i class={["", "wait", "ab"][p[2]]} style={in_(p)} key={p[0]} />);
                return small ? (
                  <span class="ch" style={at} key={c.id}>
                    {parts}
                  </span>
                ) : (
                  <button
                    type="button"
                    class={`ch ${c.live ? "live" : ""}`}
                    style={{ ...at, "--d": `${Math.round((c.from / w) * 360)}ms` } as any}
                    key={c.id}
                    title={words(c)}
                    onClick={() => go({ v: "session", uid: c.key })}
                  >
                    {c.to - c.from > 46 && <span dir="auto">{c.title}</span>}
                    <span class="tr">{parts}</span>
                  </button>
                );
              })}
              {!small && reset && (
                <span class="rs5" style={{ left: `${X(reset)}px` }} title={`The 5-hour window of ${a.label} begins anew at ${time(reset)}`}>
                  <Icon n="refresh" s={11} />
                  {X(reset) < w - 52 && time(reset)}
                </span>
              )}
            </div>
          ))}
          <span class="day-n" style={{ left: `${X(now)}px` }} />
        </>
      )}
    </div>
  );
}
/** What the picture adds up to. The red one says what red means. */
export const Sums = ({ d }: { d: Told }) => (
  <p class="day-s">
    <span title="Of all agents together">
      <b>{span(d.work)}</b> of work
    </span>
    <span>
      <b>{d.list.length}</b> {d.list.length === 1 ? "session" : "sessions"}
    </span>
    {d.most > 1 && (
      <span>
        <b>{d.most}</b> at once
      </span>
    )}
    {d.waited >= MIN && (
      <span class="need" title="So long at least one agent stood still, because it had asked you something">
        <b>{span(d.waited)}</b> waiting for you
      </span>
    )}
  </p>
);
/** The whole of it, on the page for work between agents. */
export function DayPanel() {
  const h = +reach.value,
    d = useDay(h),
    some = !!d?.list.length || triggers.value.some((t) => t.state === "armed" && t.dueAt && t.dueAt < slow.value + (h * HOUR) / 4);
  if (!d || !some) return null;
  return (
    <section class="panel dayp">
      <header>
        <h2>{h === 72 ? "Last three days" : `Last ${h} hours`}</h2>
        <Seg
          value={reach.value}
          options={[
            ["12", "12h"],
            ["24", "24h"],
            ["72", "3d"],
          ]}
          on={(v) => (reach.value = v)}
        />
      </header>
      <Sums d={d} />
      <Day d={d} h={h} />
    </section>
  );
}
/** The small one, with one line of words. A click leads to the large one. */
export function DayCard() {
  const d = useDay(12);
  if (!d?.list.length) return null;
  return (
    <section>
      <h2>
        Last 12 hours
        <button type="button" class="btn quiet sm io" title="Relay" aria-label="Relay" onClick={() => go({ v: "relay" })}>
          <Icon n="fwd" s={14} />
        </button>
      </h2>
      <button
        type="button"
        class="dayb"
        aria-label={`Last 12 hours: ${plural(d.list.length, "session")}`}
        onClick={() => go({ v: "relay" })}
      >
        <Day d={d} h={12} small />
        <Sums d={d} />
      </button>
    </section>
  );
}
