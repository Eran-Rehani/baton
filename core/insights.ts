import { db } from "./db.ts";
import { projectOf, rowOf } from "./hub.ts";
import { localDay } from "./claude-index.ts";
/** Usage by day, account, model and project from the local index. Cost is what the same tokens would cost at API list prices. */
export function insights(days: number) {
  const from = days ? localDay(Date.now() - (days - 1) * 86400_000) : "0000",
    rows = db.query("SELECT src,uid,day,model,tin,tout,tcr,tcw,cost,msgs FROM usage WHERE day>=?").all(from) as any[];
  const add = (m: Map<string, any>, k: string, r: any, x: any = {}) => {
    let o = m.get(k);
    if (!o) m.set(k, (o = { key: k, tokens: 0, out: 0, cached: 0, cost: 0, unpriced: 0, noPrice: 0, msgs: 0, sessions: new Set(), ...x }));
    const n = r.tin + r.tout + r.tcr + r.tcw;
    o.tokens += n;
    o.out += r.tout;
    o.cached += r.tcr;
    if (r.cost == null) {
      o.unpriced += r.msgs;
      o.noPrice += n; // the tokens behind it
    } else o.cost += r.cost;
    o.msgs += r.msgs;
    o.sessions.add(r.uid);
  };
  const day = new Map(),
    acc = new Map(),
    mod = new Map(),
    prj = new Map(),
    ses = new Map(),
    tot = new Map();
  for (const r of rows) {
    const s = rowOf(r.uid);
    // Codex leaves out of its list what is archived there. That was used all the same, and so was what the owner has deleted.
    if (!s && !/^(codex|gone):/.test(r.src)) continue;
    const a = s?.account ?? r.uid.slice(0, r.uid.indexOf(":"));
    add(day, r.day + "|" + a, r, { day: r.day, account: a });
    add(acc, a, r);
    add(mod, r.model.replace(/-\d{8}$/, ""), r);
    add(prj, s ? projectOf(s.cwd || "") || "unknown" : r.src.startsWith("gone:") ? "Deleted sessions" : "Other Codex sessions", r);
    if (s) add(ses, r.uid, r, { title: s.title, account: a });
    add(tot, "all", r);
  }
  /** The first n by price, and the first n by tokens: what has no price would never be among the former. */
  const out = (m: Map<string, any>, n = 1000) => {
    const l = [...m.values()].map((o) => ({ ...o, sessions: o.sessions.size })).sort((a, b) => b.cost - a.cost || b.tokens - a.tokens),
      big = new Set(l.length > n ? [...l].sort((a, b) => b.tokens - a.tokens).slice(0, n) : l);
    return l.filter((o, i) => i < n || big.has(o));
  };
  return {
    from,
    days: out(day),
    accounts: out(acc),
    models: out(mod, 14),
    projects: out(prj, 14),
    sessions: out(ses, 12),
    total: out(tot)[0] || null,
  };
}
const esc = (q: string) =>
  q
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => `"${w.replace(/"/g, '""')}"`);
export function search(q: string, limit = 40) {
  const w = esc(q);
  if (!w.length) return [];
  w[w.length - 1] += "*";
  try {
    return (
      db
        .query(
          "SELECT m.uid,m.item,m.role,m.ts,snippet(fts,0,'\u0001','\u0002','…',18) snip FROM fts JOIN ftsmap m ON m.rowid=fts.rowid WHERE fts MATCH ? ORDER BY bm25(fts)-(m.ts/1000.0-1700000000)/2.0e7 LIMIT ?",
        )
        .all(w.join(" "), limit * 4) as any[]
    )
      .filter((r) => rowOf(r.uid))
      .slice(0, limit);
  } catch {
    return [];
  }
}
