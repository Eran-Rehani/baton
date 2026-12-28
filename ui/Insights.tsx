// What the agents have used: totals against the time before, days, half a year, and who used it.
import { useMemo, useState } from "preact/hooks";
import { Badge, Empty, Seg, Skel, useOnce } from "./bits.tsx";
import { Bars, Heat, Spark } from "./Charts.tsx";
import { model, num, plural, project, usd } from "./format.ts";
import { Icon } from "./icons.tsx";
import { Page } from "./Pages.tsx";
import { acc, accounts, go, rpc } from "./store.ts";

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
/** Against the same stretch of time before. More is neither good nor bad, so it has no colour. */
const Delta = ({ now, was, days }: { now: number; was?: number; days: string }) => {
  if (!was) return null;
  const d = Math.round((now / was - 1) * 100);
  return (
    <em title={`Compared with the ${days} days before`}>
      {d === 0 ? "=" : <Icon n={d > 0 ? "up" : "down"} s={11} />}
      {d === 0 ? "" : `${Math.abs(d) > 999 ? ">999" : Math.abs(d)}%`}
      <i>vs. {days}d before</i>
    </em>
  );
};
export function Insights() {
  const [days, set] = useState("30"),
    [pick, setBy] = useState<"cost" | "tokens" | null>(null),
    [d, e] = useOnce<any>(() => rpc("insights", { days: +days }), [days]),
    // Without a single price every amount would be zero. Then the tokens are what there is to see.
    bare = !!d?.total?.unpriced && !d.total.cost,
    by = pick ?? (bare ? "tokens" : "cost"),
    order = accounts.value.map((a) => a.id),
    val = (x: any) => (by === "cost" ? x.cost : x.tokens),
    fmt = by === "cost" ? usd : num;
  const bars = useMemo(() => {
      if (!d) return null;
      const m = new Map<string, Record<string, number>>(),
        n = +days,
        today = new Date();
      const first = d.days.reduce((a: string, x: any) => (x.day < a ? x.day : a), "9999");
      const start = n ? new Date(today.getFullYear(), today.getMonth(), today.getDate() - n + 1) : new Date(first + "T00:00");
      for (const t = start; t <= today && m.size < 400; t.setDate(t.getDate() + 1)) m.set(iso(t), {});
      for (const x of d.days) {
        const r = m.get(x.day);
        if (r) r[x.account] = val(x);
      }
      return [...m].map(([day, v]) => ({ day, v }));
    }, [d, by]),
    /** One number for every day, for the small lines in the tiles. */
    daily = useMemo(() => {
      const m = new Map<string, any>();
      for (const b of bars || []) m.set(b.day, { cost: 0, tokens: 0, cached: 0, sessions: 0 });
      for (const x of d?.days || []) {
        const r = m.get(x.day);
        if (r) for (const k of ["cost", "tokens", "cached", "sessions"]) r[k] += x[k] || 0;
      }
      return [...m.values()];
    }, [bars]);
  const T = ({ title, rows, name }: { title: string; rows: any[]; name: (r: any) => any }) => {
    const mx = Math.max(...rows.map(val), 1e-9);
    return (
      <section class="tb panel">
        <h2>{title}</h2>
        <table>
          <tbody>
            {rows
              .slice()
              .sort((a, b) => val(b) - val(a))
              .slice(0, 10)
              .map((r) => (
                <tr title={`${num(r.tokens)} tokens, ${plural(r.msgs, "response")}`}>
                  <td>{name(r)}</td>
                  <td class="bar-c">{val(r) > 0 && <i style={{ width: `${(val(r) / mx) * 100}%` }} />}</td>
                  <td class="n">{by === "cost" && r.unpriced ? (r.cost ? `${fmt(r.cost)}*` : "no price") : fmt(val(r))}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </section>
    );
  };
  const t = d?.total,
    was = d?.before,
    share = (x: any) => Math.round((x.cached / Math.max(1, x.tokens)) * 100);
  return (
    <Page
      title="Insights"
      info="Every token your agents used on this Mac, subagents included. The price is what it would cost at API list prices; your plans are flat fees. OpenCode reports its own costs. For Codex there is no price list on this Mac, so it counts in the tokens only."
      tools={
        <>
          <Seg
            value={by}
            options={[
              ["cost", "Price"],
              ["tokens", "Tokens"],
            ]}
            on={setBy}
          />
          <Seg
            value={days}
            options={[
              ["7", "7d"],
              ["30", "30d"],
              ["90", "90d"],
              ["0", "All"],
            ]}
            on={set}
          />
        </>
      }
    >
      {e ? (
        <p class="quiet">{e}</p>
      ) : !d ? (
        <Skel />
      ) : !t ? (
        <Empty icon="insights" title="No usage" />
      ) : (
        <>
          <div class="kpis">
            <div>
              <b>{bare ? "–" : usd(t.cost)}</b>
              <span>{bare ? "no price known" : `at API prices${t.unpriced ? "*" : ""}`}</span>
              {!bare && <Delta now={t.cost} was={was?.cost} days={days} />}
              <Spark v={daily.map((x) => x.cost)} />
            </div>
            <div>
              <b>{num(t.tokens)}</b>
              <span>tokens</span>
              <Delta now={t.tokens} was={was?.tokens} days={days} />
              <Spark v={daily.map((x) => x.tokens)} />
            </div>
            <div title="Read again from the cache, for a tenth of the price">
              <b>{share(t)}%</b>
              <span>cached</span>
              {was?.tokens > 0 && share(t) !== share(was) && (
                <em>
                  <Icon n={share(t) > share(was) ? "up" : "down"} s={11} />
                  {Math.abs(share(t) - share(was))} <i>points</i>
                </em>
              )}
              <Spark v={daily.map((x) => (x.tokens ? x.cached / x.tokens : 0))} />
            </div>
            <div>
              <b>{t.sessions}</b>
              <span>sessions</span>
              <Delta now={t.sessions} was={was?.sessions} days={days} />
              <Spark v={daily.map((x) => x.sessions)} />
            </div>
          </div>
          {d.accounts.some(val) && (
            <section class="panel">
              <Bars data={bars!} keys={order.filter((k) => d.accounts.some((a: any) => a.key === k && val(a) > 0))} fmt={fmt} />
            </section>
          )}
          {d.heat?.length > 0 && (
            <section class="panel">
              <h2>Half a year</h2>
              <Heat data={d.heat.map((x: any) => ({ day: x.day, v: val(x), sessions: x.sessions }))} fmt={fmt} />
            </section>
          )}
          <div class="cols2">
            <T title="Projects" rows={d.projects} name={(r) => <span title={r.key}>{project(r.key)}</span>} />
            <T title="Models" rows={d.models} name={(r) => model(r.key)} />
          </div>
          <T
            title="Sessions"
            rows={d.sessions}
            name={(r) => (
              <button type="button" class="tl" onClick={() => go({ v: "session", uid: r.key })}>
                <Badge a={r.account} />
                <span dir="auto">{r.title}</span>
              </button>
            )}
          />
          {t.unpriced > 0 && (
            <p class="quiet">
              * Without a known price, so not included:{" "}
              {d.accounts
                .filter((a: any) => a.unpriced)
                .map((a: any) => `${num(a.noPrice)} tokens of ${acc(a.key)?.label || a.key}`)
                .join(", ")}
            </p>
          )}
        </>
      )}
    </Page>
  );
}
