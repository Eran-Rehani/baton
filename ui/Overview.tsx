// One picture of all recent sessions: what still matters, and below it what waits for the owner. The findings are made in core/overview.ts, the
// lines below come from the to-do list and need no model, so they are there at once.
import type { Finding } from "../core/types.ts";
import { Badge, Btn, Skel } from "./bits.tsx";
import { ago } from "./format.ts";
import { Page } from "./Pages.tsx";
import { askOverview, go, mayAct, overview, sessions, todo } from "./store.ts";
import { Row } from "./Todo.tsx";
import { Md } from "./Transcript.tsx";

/** What an agent or a session waits for. What the owner has put on the list from ideas and suggestions is no session that waits. */
const WAITS = new Set(["request", "question", "open", "stuck"]);
const From = ({ uids }: { uids: string[] }) => {
  const l = uids.flatMap((u) => sessions.value.get(u) ?? []);
  return (
    <span class="ovw-s">
      {l.slice(0, 3).map((s) => (
        <button type="button" key={s.uid} title={`Open “${s.title}”`} onClick={() => go({ v: "session", uid: s.uid })}>
          <Badge a={s.account} />
          <span dir="auto">{s.title}</span>
        </button>
      ))}
      {l.length > 3 && (
        <span
          title={l
            .slice(3)
            .map((s) => s.title)
            .join("\n")}
        >
          +{l.length - 3}
        </span>
      )}
    </span>
  );
};
const One = ({ f }: { f: Finding }) => (
  <li class={f.fresh ? "ovw-new" : ""}>
    {f.fresh && <span class="ovw-dot" role="img" aria-label="New" title="New or changed" />}
    <Md text={f.text} />
    <From uids={f.uids} />
  </li>
);
export function OverviewPage() {
  const o = overview.value,
    busy = o.state === "busy",
    l = todo.value.filter((x) => WAITS.has(x.kind) && !x.rough);
  return (
    <Page
      title="Summary"
      info="The findings of all recent sessions, as one picture that is kept up to date: what has not changed stays as it was, and a dot marks what is new. Below it stands what waits for you. A line goes when you answer or write in its session."
      acts={
        mayAct.value && (
          <Btn icon="refresh" busy={busy} title={busy ? "Summarizing…" : "Bring it up to date"} onClick={askOverview}>
            Update
          </Btn>
        )
      }
    >
      <section class={`ovw ${busy && o.findings.length ? "ovw-busy" : ""}`} aria-busy={busy}>
        <h2>
          Key findings
          <span class="ovw-m" role="status">
            {busy ? (
              <>
                <span class="spin" /> {o.findings.length ? "Looking for what is new…" : "Reading your recent sessions…"}
              </>
            ) : (
              o.checked && <span title={o.by}>up to date {ago(o.checked)}</span>
            )}
          </span>
        </h2>
        {o.error && !busy && <p class="ovw-e">{o.error}</p>}
        {o.findings.length ? (
          <ul>
            {o.findings.map((f) => (
              <One key={f.text} f={f} />
            ))}
          </ul>
        ) : busy ? (
          <Skel />
        ) : (
          !o.error && <p class="quiet">{o.checked ? "Nothing of note in the last days." : "Nothing has been summarized yet."}</p>
        )}
      </section>
      <section class="tds ovw-w">
        <h2>Waiting for you</h2>
        {l.length ? l.map((x) => <Row key={x.id} x={x} plain />) : <p class="quiet">Nothing waits for you.</p>}
      </section>
    </Page>
  );
}
