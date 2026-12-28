// Every drawing of numbers: what is left of a quota and where it goes, use per day, half a year at a glance, small lines in tiles.
// Rules: one axis per chart, thin marks, words in the colour of text and never in that of the data, a legend from two series on, and nothing
// that only a tooltip would say. The colours were checked for colour blindness (docs/DESIGN.md).
import { useEffect, useRef, useState } from "preact/hooks";
import { scale } from "./axis.ts";
import { span as len, when } from "./format.ts";
import { acc } from "./store.ts";

const HOUR = 3600e3,
  DAY = 24 * HOUR;
/** An element, and how wide it is. */
export const useW = (): [any, number] => {
  const r = useRef<HTMLDivElement>(null),
    [w, set] = useState(0);
  useEffect(() => {
    const o = new ResizeObserver((e) => set(Math.floor(e[0].contentRect.width)));
    o.observe(r.current!);
    return () => o.disconnect();
  }, []);
  return [r, w];
};
const weekday = (t: number) => new Date(t).toLocaleDateString("en-GB", { weekday: "short" }),
  hour = (t: number) => new Date(t).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }),
  date = (s: string) => new Date(s + "T12:00").toLocaleDateString("en-GB", { day: "numeric", month: "short" });
/** Midnights, or full hours, between two moments. */
function marks(from: number, to: number): [at: number, name: string][] {
  const long = to - from > 2 * DAY,
    d = new Date(from),
    out: [number, string][] = [];
  long ? d.setHours(24, 0, 0, 0) : d.setHours(d.getHours() + 1, 0, 0, 0);
  while (d.getTime() < to) {
    out.push([d.getTime(), long ? weekday(d.getTime()) : hour(d.getTime())]);
    long ? d.setDate(d.getDate() + 1) : d.setHours(d.getHours() + 1);
  }
  return out;
}
/**
 * What is left of one window of an account, from its beginning to its reset. The line is what was. The dots go on at the pace of the last
 * hours, so that one sees whether it will run out, or how much of it will expire.
 */
export function Burn({
  pts,
  from,
  to,
  left,
  pace,
  color,
  label,
}: {
  pts: [at: number, left: number][];
  from: number;
  to: number;
  left: number | null;
  /** Percent per hour, and null when nobody knows. */ pace: number | null;
  color: string;
  label: string;
}) {
  const [ref, w] = useW(),
    [hx, setHx] = useState<number | null>(null),
    H = 122,
    L = 32,
    B = 20,
    T = 8,
    R = 6,
    now = Date.now(),
    end = Math.min(now, to),
    X = (t: number) => L + ((t - from) / (to - from)) * (w - L - R),
    Y = (v: number) => T + (1 - v / 100) * (H - T - B),
    f = (n: number) => n.toFixed(1),
    // Steps are steps: after a jump upwards, a reset, the line goes straight up instead of rising slowly.
    l = pts.filter((p) => p[0] >= from && p[0] <= end),
    all = left == null ? l : [...l, [end, left] as [number, number]],
    line = all
      .map((p, i) => `${i ? (p[1] > all[i - 1][1] + 1 ? `L${f(X(p[0]))},${f(Y(all[i - 1][1]))}L` : "L") : "M"}${f(X(p[0]))},${f(Y(p[1]))}`)
      .join(""),
    out = left != null && pace && pace > 0 ? end + (left / pace) * HOUR : Infinity,
    stop = Math.min(out, to),
    then = left != null && pace != null ? Math.max(0, left - (pace * (stop - end)) / HOUR) : null,
    days = marks(from, to),
    step = Math.max(1, Math.ceil(days.length / Math.max(1, Math.floor((w - L - R) / 40))));
  const at = hx == null ? null : from + ((hx - L) / (w - L - R)) * (to - from),
    value = (t: number) => {
      if (t > end)
        return then == null || t > stop ? (t > stop && out < to ? 0 : null) : left! - ((left! - then) * (t - end)) / (stop - end);
      let v: number | null = null;
      for (const p of all) {
        if (p[0] > t) break;
        v = p[1];
      }
      return v;
    },
    v = at == null ? null : value(at);
  return (
    <div class="chart burn" ref={ref}>
      {w > 90 && all.length > 0 && (
        <>
          <svg
            width={w}
            height={H}
            role="img"
            aria-label={label}
            onPointerMove={(e) => {
              const b = (e.currentTarget as any).getBoundingClientRect();
              setHx(Math.max(L, Math.min(w - R, e.clientX - b.left)));
            }}
            onPointerLeave={() => setHx(null)}
          >
            {[0, 50, 100].map((y) => (
              <g>
                <line x1={L} x2={w - R} y1={Y(y)} y2={Y(y)} class="grid" />
                <text x={L - 7} y={Y(y) + 3.5} text-anchor="end">
                  {y}
                </text>
              </g>
            ))}
            {days.map(([t, name], i) =>
              i % step || X(t) > w - 22 ? null : (
                <text x={X(t)} y={H - 4} text-anchor="middle">
                  {name}
                </text>
              ),
            )}
            {/* As much each hour: above this line there is more left than time. */}
            <line x1={X(from)} y1={Y(100)} x2={X(to)} y2={Y(0)} class="even" />
            <path d={`${line}L${f(X(end))},${f(Y(0))}L${f(X(all[0][0]))},${f(Y(0))}Z`} class={`ar-p f-${color}`} />
            {then != null && stop > end && (
              <path d={`M${f(X(end))},${f(Y(left!))}L${f(X(stop))},${f(Y(then))}`} class={`ln-p proj s-${color}`} />
            )}
            <path d={line} class={`ln-p s-${color}`} />
            {left != null && <circle cx={X(end)} cy={Y(left)} r="4.5" class={`pt f-${color}`} />}
            {hx != null && v != null && (
              <>
                <line x1={hx} x2={hx} y1={T} y2={H - B} class="cross" />
                <circle cx={hx} cy={Y(v)} r="4" class={`pt f-${color}`} />
              </>
            )}
          </svg>
          {hx != null && at != null && v != null && (
            <div class="tip" style={{ left: Math.min(w - 158, Math.max(0, hx + 12)) }}>
              <b>{when(at)}</b>
              <div>
                {at > end ? "At this pace" : "Left"}
                <em>{Math.round(v)}%</em>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
/** In words, what the dots of the chart above say. */
export function outlook(
  left: number | null,
  pace: number | null | undefined,
  to: number | null,
  now: number,
): { text: string; bad?: boolean } | null {
  if (left == null || pace == null || !to || to <= now) return null;
  const at = pace > 0 ? now + (left / pace) * HOUR : Infinity,
    rest = Math.round(left - (pace * (to - now)) / HOUR);
  if (at < to) return { text: `At this pace used up ${when(at)}, ${len(to - at)} before the reset`, bad: true };
  return { text: rest > 0 ? `At this pace ${rest}% will be left at the reset, and expire` : "At this pace just enough" };
}
/** When what begins anew: the weekly windows of all accounts on one line of time, each with what will expire then. */
export function Resets({ list }: { list: { account: string; at: number; left: number | null; first?: boolean }[] }) {
  const [ref, w] = useW(),
    now = Date.now(),
    to = Math.max(now + 7 * DAY, ...list.map((x) => x.at)) + 4 * HOUR,
    PAD = 4,
    X = (t: number) => PAD + ((t - now) / (to - now)) * (w - 2 * PAD),
    // Those that would lie on top of each other stand in rows.
    rows: number[] = [],
    placed = [...list]
      .sort((a, b) => a.at - b.at)
      .map((x) => {
        const wide = 30 + (x.left == null ? 0 : 34),
          at = Math.max(PAD + wide / 2, Math.min(w - PAD - wide / 2, X(x.at)));
        let r = rows.findIndex((end) => at - wide / 2 > end + 5);
        if (r < 0) r = rows.push(0) - 1;
        rows[r] = at + wide / 2;
        return { ...x, r, mid: at, wide };
      }),
    base = 8 + rows.length * 27 + 7;
  return (
    <div ref={ref}>
      {w > 90 && (
        <svg width={w} height={base + 24} role="img" aria-label="Weekly resets of all accounts">
          <line x1={PAD} x2={w - PAD} y1={base} y2={base} class="axis" />
          {marks(now, to).map(([t, name]) => (
            <g>
              <line x1={X(t)} x2={X(t)} y1={base - 3} y2={base + 3} class="axis" />
              {X(t) < w - 20 && X(t) > 34 && (
                <text x={X(t)} y={base + 18} text-anchor="middle">
                  {name}
                </text>
              )}
            </g>
          ))}
          <circle cx={PAD} cy={base} r="3.5" class="nowp" />
          <text x={PAD - 3} y={base + 18}>
            Now
          </text>
          {placed.map((x) => {
            const a = acc(x.account),
              y = 6 + (rows.length - 1 - x.r) * 27;
            return (
              <g class={`k-${a?.color} ${x.first ? "first" : ""}`} key={x.account}>
                <title>{`${a?.label} begins anew ${when(x.at)}${x.left == null ? "" : `. ${x.left}% is left until then`}`}</title>
                <line x1={X(x.at)} x2={X(x.at)} y1={y + 21} y2={base} class="stem" />
                <circle cx={X(x.at)} cy={base} r="3.5" class="stp-p" />
                <rect x={x.mid - x.wide / 2} y={y} width={x.wide} height="21" rx="7" class="pill" />
                <text x={x.mid - x.wide / 2 + 15} y={y + 14.2} text-anchor="middle" class="bdg">
                  {a?.badge}
                </text>
                {x.left != null && (
                  <text x={x.mid + x.wide / 2 - 8} y={y + 14.2} text-anchor="end" class="lft">
                    {x.left}%
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      )}
    </div>
  );
}
/** Stacked columns per day, one colour per account. */
export function Bars({
  data,
  keys,
  fmt,
}: {
  data: { day: string; v: Record<string, number> }[];
  keys: string[];
  fmt: (n: number) => string;
}) {
  const [ref, w] = useW(),
    [h, setH] = useState<number | null>(null),
    H = 214,
    L = 46,
    B = 24,
    T = 10,
    tot = data.map((d) => keys.reduce((s, k) => s + (d.v[k] || 0), 0)),
    { step, n } = scale(Math.max(...tot, 1e-6)),
    max = step * n,
    /** Fifty dollars are $50 on an axis, and $50.00 where one looks one day up. */
    tick = (v: number) => (step >= 1 && Number.isInteger(step) ? fmt(v).replace(/\.0+(?=\D*$)/, "") : fmt(v)),
    band = (w - L) / data.length,
    bw = Math.min(24, Math.max(1.5, band * 0.68)),
    Y = (v: number) => T + (1 - v / max) * (H - T - B),
    gap = bw > 5 ? 2 : 0,
    lab = Math.ceil(data.length / Math.max(1, Math.floor((w - L) / 62)));
  return (
    <div class="chart bars" ref={ref}>
      <div class="leg">
        {keys.map((k) => (
          <span>
            <i class={`b-${acc(k)?.color}`} />
            {acc(k)?.label}
          </span>
        ))}
      </div>
      {w > 60 && (
        <>
          <svg
            width={w}
            height={H}
            role="img"
            aria-label="Usage per day by account"
            onPointerLeave={() => setH(null)}
            onPointerMove={(e) => {
              const x = e.clientX - (e.currentTarget as any).getBoundingClientRect().left - L;
              setH(x < 0 ? null : Math.min(data.length - 1, Math.floor(x / band)));
            }}
          >
            {[...Array(n + 1)].map((_, i) => (
              <g>
                <line x1={L} x2={w} y1={Y(step * i)} y2={Y(step * i)} class="grid" />
                <text x={L - 8} y={Y(step * i) + 3.5} text-anchor="end">
                  {i ? tick(step * i) : "0"}
                </text>
              </g>
            ))}
            {h != null && <rect x={L + h * band} y={T} width={band} height={H - T - B} rx="5" class="hov" />}
            {data.map((d, i) => {
              let y = Y(0);
              const x = L + i * band + (band - bw) / 2,
                ks = keys.filter((k) => (d.v[k] || 0) > 0);
              return (
                <g key={d.day}>
                  <g class="day" style={{ animationDelay: `${Math.min(360, i * 9)}ms` }}>
                    {ks.map((k, n) => {
                      const hh = Y(0) - Y(d.v[k]),
                        top = n === ks.length - 1,
                        r = top ? Math.min(4, bw / 2, hh) : 0,
                        yy = y - hh,
                        y0 = y - (n ? gap : 0);
                      y = yy;
                      if (y0 - yy < 0.4) return null;
                      return (
                        <path
                          class={`f-${acc(k)?.color}`}
                          d={`M${x},${y0}V${yy + r}Q${x},${yy} ${x + r},${yy}H${x + bw - r}Q${x + bw},${yy} ${x + bw},${yy + r}V${y0}Z`}
                        />
                      );
                    })}
                  </g>
                  {i % lab === 0 && (
                    <text x={L + i * band + band / 2} y={H - 6} text-anchor="middle">
                      {date(d.day)}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
          {h != null && data[h] && (
            <div class="tip" style={{ left: L + h * band + band + 200 > w ? Math.max(0, L + h * band - 186) : L + h * band + band + 6 }}>
              <b>{new Date(data[h].day + "T12:00").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })}</b>
              {keys
                .filter((k) => data[h].v[k])
                .map((k) => (
                  <div>
                    <i class={`b-${acc(k)?.color}`} />
                    {acc(k)?.label}
                    <em>{fmt(data[h].v[k])}</em>
                  </div>
                ))}
              <div class="tt-t">
                Total<em>{fmt(tot[h])}</em>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
/** Half a year as a calendar, a column for every week. The darker, the more was used on that day compared with the other days. */
export function Heat({ data, fmt }: { data: { day: string; v: number; sessions: number }[]; fmt: (n: number) => string }) {
  const [ref, w] = useW(),
    [h, setH] = useState<{ x: number; y: number; day: string } | null>(null),
    L = 32,
    T = 18,
    WEEKS = 26,
    m = new Map(data.map((d) => [d.day, d])),
    sorted = data
      .filter((d) => d.v > 0)
      .map((d) => d.v)
      .sort((a, b) => a - b),
    // By rank: one very long day would otherwise leave all others pale.
    q = [0.25, 0.5, 0.75].map((x) => sorted[Math.floor(sorted.length * x)] ?? Infinity),
    tone = (v: number) => (v <= 0 ? 0 : v < q[0] ? 1 : v < q[1] ? 2 : v < q[2] ? 3 : 4),
    cell = Math.max(8, Math.min(36, (w - L) / WEEKS)),
    /** On whole points, so that the edges are sharp. */ at = (n: number) => Math.round(n * cell),
    gap = cell > 14 ? 3 : 2,
    today = new Date(),
    /** Monday of the first week. */ first = new Date(
      today.getFullYear(),
      today.getMonth(),
      today.getDate() - ((today.getDay() + 6) % 7) - 7 * (WEEKS - 1),
    ),
    cells: { x: number; y: number; day: string }[] = [],
    names: [number, string][] = [];
  for (let i = 0; i < WEEKS * 7; i++) {
    const d = new Date(first.getFullYear(), first.getMonth(), first.getDate() + i);
    if (d > today) break;
    if (i % 7 === 0 && (i === 0 || d.getDate() <= 7)) {
      // Half a year ago a month may have been about to end. The next one needs the room more.
      if (names.length === 1 && i / 7 - names[0][0] < 3) names.pop();
      names.push([i / 7, d.toLocaleDateString("en-GB", { month: "short" })]);
    }
    cells.push({ x: Math.floor(i / 7), y: i % 7, day: iso(d) });
  }
  const most = data.reduce((a, b) => (b.v > (a?.v ?? 0) ? b : a), null as (typeof data)[number] | null),
    on = h && m.get(h.day);
  return (
    <div class="heat" ref={ref}>
      {w > 90 && (
        <>
          <svg
            width={w}
            height={T + at(7)}
            role="img"
            aria-label={`Use per day in the last 26 weeks${most ? `, the most on ${date(most.day)} with ${fmt(most.v)}` : ""}`}
            onPointerLeave={() => setH(null)}
            onPointerMove={(e) => {
              const b = (e.currentTarget as any).getBoundingClientRect(),
                x = Math.floor((e.clientX - b.left - L) / cell),
                y = Math.floor((e.clientY - b.top - T) / cell);
              setH(cells.find((c) => c.x === x && c.y === y) || null);
            }}
          >
            {names.map(([x, n]) => (
              <text x={L + at(x)} y={10}>
                {n}
              </text>
            ))}
            {["Mon", "", "Wed", "", "Fri", ""].map((n, i) => (
              <text x={0} y={T + at(i) + (cell - gap) / 2 + 3.5}>
                {n}
              </text>
            ))}
            {cells.map((c) => (
              <rect
                class={`h${tone(m.get(c.day)?.v || 0)} ${h?.day === c.day ? "at" : ""}`}
                x={L + at(c.x)}
                y={T + at(c.y)}
                width={at(c.x + 1) - at(c.x) - gap}
                height={at(c.y + 1) - at(c.y) - gap}
              />
            ))}
          </svg>
          <div class="leg">
            {most && (
              <span class="most">
                Most on {date(most.day)}: {fmt(most.v)}
              </span>
            )}
            Less
            <svg width={5 * 14} height="11" aria-hidden="true">
              {[0, 1, 2, 3, 4].map((t) => (
                <rect class={`h${t}`} x={t * 14} width="11" height="11" />
              ))}
            </svg>
            More
          </div>
          {h && (
            <div
              class="tip"
              style={{ left: Math.min(w - 170, Math.max(0, L + h.x * cell + cell + 6)), top: Math.max(0, T + h.y * cell - 12) }}
            >
              <b>{new Date(h.day + "T12:00").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })}</b>
              <div>
                {on ? `${on.sessions} ${on.sessions === 1 ? "session" : "sessions"}` : "Nothing"}
                {on && <em>{fmt(on.v)}</em>}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
/**
 * Something between 0 and 100 percent in the last minutes ("span"), up to the last answer at the right edge. Where nobody has asked for longer
 * than "gap" there are dots only: nobody knows what was between the two.
 */
export function Flow({ pts, span, gap }: { pts: [at: number, v: number][]; span: number; gap: number }) {
  const end = pts.at(-1)?.[0] ?? 0,
    X = (t: number) => (100 - ((end - t) / span) * 100).toFixed(2),
    Y = (v: number) => (39 - Math.max(0, Math.min(100, v)) * 0.37).toFixed(2),
    runs: [at: number, v: number][][] = [];
  for (const p of pts) {
    if (p[0] < end - span) continue;
    const r = runs.at(-1);
    r && p[0] - r.at(-1)![0] <= gap ? r.push(p) : runs.push([p]);
  }
  if (!runs.length) return null;
  const now = Y(pts.at(-1)![1]),
    from = X(runs[0][0][0]);
  return (
    <span class="flw" aria-hidden="true">
      <svg viewBox="0 0 100 40" preserveAspectRatio="none">
        {/* Before the first answer one sees at least how high it is now. */}
        {+from > 1 && <path class="lvl" d={`M0,${runs.length > 1 ? Y(runs[0][0][1]) : now}H${from}`} />}
        {runs.slice(1).map((r, i) => {
          const [at, v] = runs[i].at(-1)!;
          return <path class="lvl" key={`g${at}`} d={`M${X(at)},${Y(v)}L${X(r[0][0])},${Y(r[0][1])}`} />;
        })}
        {runs.map((r) => {
          // One answer alone is a short stroke, so that there is something to see.
          const a = X(r.length > 1 ? r[0][0] : r[0][0] - span / 60),
            line = `M${a},${Y(r[0][1])}${r.map((p) => `L${X(p[0])},${Y(p[1])}`).join("")}`;
          return (
            <g key={r[0][0]}>
              {r.length > 1 && <path class="a" d={`${line}V40H${a}Z`} />}
              <path d={line} />
            </g>
          );
        })}
      </svg>
      <i style={{ top: `${+now * 2.5}%` }} />
    </span>
  );
}
/** A small line without numbers, for a tile that has the number beside it. */
export function Spark({ v, cls = "" }: { v: number[]; cls?: string }) {
  if (v.length < 3 || !v.some((x) => x > 0)) return null;
  const max = Math.max(...v),
    pts = v.map((x, i) => `${((i / (v.length - 1)) * 100).toFixed(1)},${(29 - (x / max) * 27).toFixed(1)}`);
  return (
    <svg class={`spk ${cls}`} viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true">
      <path class="a" d={`M0,30L${pts.join("L")}L100,30Z`} />
      <path d={`M${pts.join("L")}`} />
    </svg>
  );
}
