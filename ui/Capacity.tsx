// What is left of every subscription: a gauge, the numbers, and where the week is going.
import { useMemo, useState } from "preact/hooks";
import type { Quota, QuotaWindow } from "../core/types.ts";
import { Badge, Beat, Btn, Empty, Info, Meter, Ring, toneOf, useOnce } from "./bits.tsx";
import { Burn, Resets, outlook } from "./Charts.tsx";
import { pctLeft, plural, when } from "./format.ts";
import { Icon } from "./icons.tsx";
import { Page } from "./Pages.tsx";
import { acc, act, clock, expiring, isPhone, isRemote, kept, openCliTerminal, quotaBar, quotas, rpc, sessions, slow } from "./store.ts";

/** The windows that hold for everything an account does: the long one, and the short one. */
export const mainOf = (q: Quota): { week?: QuotaWindow; five?: QuotaWindow } => ({
  week: q.windows.find((w) => !w.scope && w.span > 1000),
  five: q.windows.find((w) => !w.scope && w.span <= 1000),
});
/** The gauge of an account: outside the week, inside the five hours. The number is the smaller one, because that one stops the work. */
export function Gauge({ q, s = 108, w = 9 }: { q: Quota; s?: number; w?: number }) {
  const { week, five } = mainOf(q),
    a = week || five,
    b = week ? five : undefined,
    la = a ? pctLeft(a.used) : null,
    lb = b ? pctLeft(b.used) : null,
    least = la == null ? lb : lb == null ? la : Math.min(la, lb),
    words = [la != null && `${la}% left of ${a!.label.toLowerCase()}`, lb != null && `${lb}% of ${b!.label.toLowerCase()}`]
      .filter(Boolean)
      .join(", ");
  return (
    <span class="gauge" title={words || "Unknown"}>
      <Ring
        v={la}
        two={b ? lb : undefined}
        s={s}
        w={w}
        tone={toneOf(la, a && kept(q.account, a.span))}
        tone2={toneOf(lb, b && kept(q.account, b.span))}
        stale={a?.stale}
        text={least == null ? "–" : `${least}%`}
      />
    </span>
  );
}
export function Capacity() {
  const [busy, set] = useState(false),
    refresh = async () => {
      set(true);
      await act(rpc("refreshQuota"));
      set(false);
    },
    next = quotas.value.flatMap((q) => {
      const w = mainOf(q).week;
      return w?.resetsAt && w.resetsAt > slow.value
        ? [{ account: q.account, at: w.resetsAt, left: pctLeft(w.used), first: q.account === expiring.value }]
        : [];
    });
  return (
    <Page
      title="Capacity"
      info="What is left on each subscription, as Claude Code and Codex report it. The one that resets soonest is marked: use it first, before it expires. Refreshing uses no quota. Faded values are older than 30 minutes."
      acts={
        <>
          {quotaBar.value && !isPhone && !isRemote.value ? (
            <Btn kind="quiet" icon="ext" title="Open AI Quota Bar" onClick={() => act(rpc("quotabar"))} />
          ) : null}
          <Btn kind="quiet" icon="refresh" title="Refresh" busy={busy} onClick={refresh} />
        </>
      }
    >
      {next.length > 1 && (
        <section class="tml">
          <h2>
            Weekly resets <Info>What is still left then expires, and the week begins anew with 100%.</Info>
          </h2>
          <Resets list={next} />
        </section>
      )}
      {quotas.value.map((q) => (
        <Cap key={q.account} q={q} />
      ))}
      {!quotas.value.length && <Empty icon="capacity" title="No agents yet" />}
    </Page>
  );
}
function Cap({ q }: { q: Quota }) {
  const a = acc(q.account)!,
    first = q.account === expiring.value,
    { week, five } = mainOf(q),
    w = week || five,
    [h] = useOnce<any[]>(() => rpc("quotaHistory", { account: q.account, hours: 24 * 7 }), [q.account, Math.floor(q.at / 300e3)]),
    use = [...sessions.value.values()].filter((s) => s.account === a.id && (s.status === "working" || s.status === "waiting")),
    pts = useMemo(() => (h || []).filter((x) => x.id === w?.id).map((x) => [x.at, 100 - x.used] as [number, number]), [h, w?.id]),
    to = w?.resetsAt || Date.now(),
    left = w ? pctLeft(w.used) : null,
    say = w && outlook(left, w.stale ? null : w.pace, w.resetsAt, slow.value);
  return (
    <article class={`cap k-${a.color} ${first ? "first" : ""}`}>
      <header>
        <Badge a={a.id} />
        <b>{a.label}</b>
        <span>{q.plan || (a.seat ? "Company" : "")}</span>
        <span class="sp" />
        {q.overage && <span class="tag bad">Paid usage</span>}
        {use.length > 0 && (
          <span class="mst" title={`${plural(use.length, "agent")} using it now`}>
            <Beat />
            {use.length}
          </span>
        )}
        {first && (
          <span class="nextup" title="Its week ends first, so what is left would expire first">
            <Icon n="bolt" s={12} />
            Use first
          </span>
        )}
        {q.loginExpires && q.loginExpires - clock.value < 4 * 86400e3 && (
          <Btn sm icon="term" onClick={() => openCliTerminal({ account: a.id })}>
            Sign in before {when(q.loginExpires)}
          </Btn>
        )}
      </header>
      {q.windows.length ? (
        <>
          <Gauge q={q} s={isPhone ? 92 : 108} w={isPhone ? 8 : 9} />
          <div class="cap-m">
            {q.windows.map((x) => (
              <Meter key={x.id} w={x} wide first={first && x.span > 1000 && !x.scope} keep={kept(q.account, x.span)} />
            ))}
          </div>
          {w && pts.length > 1 && (
            <div class="cap-c">
              <Burn
                pts={pts}
                from={to - w.span * 60e3}
                to={to}
                left={left}
                pace={w.stale ? null : (w.pace ?? null)}
                color={a.color}
                label={`${a.label}: ${w.label}, percent left`}
              />
              {say && <p class={say.bad ? "warn-t" : ""}>{say.text}</p>}
            </div>
          )}
        </>
      ) : (
        <p class="quiet">{q.note}</p>
      )}
    </article>
  );
}
