// The end of a separate copy, for the owner's eyes: what is in it, bringing it into the project, throwing it away. The core looks and does
// (core/copies.ts); a yes given here holds only for what was shown.
import type { ComponentChildren } from "preact";
import { signal } from "@preact/signals";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Look, Row, Sized } from "../core/copies.ts";
import type { Changes } from "../core/git.ts";
import type { Session } from "../core/types.ts";
import { Badge, Btn, Info, useOnce } from "./bits.tsx";
import { Sheet } from "./Dialogs.tsx";
import { ago, num, plural, project } from "./format.ts";
import { Icon } from "./icons.tsx";
import { Diff } from "./Transcript.tsx";
import { acc, act, go, guarded, isPhone, mayAct, modal, revealPathOnMac, rpc, sessions, toast } from "./store.ts";

/** Counts what was done to copies: whatever shows them looks again. */
export const copyTick = signal(0);
const size = (n: number) =>
  n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${Math.round(n / 1e6)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`;
const idle = (s?: Session) => !s || !["working", "waiting", "starting"].includes(s.status);
const askCopy = (name: string, what: "in" | "away", uid?: string) => (modal.value = { m: "copy", name, act: what, uid });

// ---------------------------------------------------------------- in a session
/** Above the message field, once the agent has finished: what its copy holds and what can be done with it. */
export function CopyBar({ s }: { s: Session }) {
  const [c] = useOnce<Changes | null>(
    () => (idle(s) ? rpc("changes", { uid: s.uid }) : Promise.resolve(null)),
    [s.uid, idle(s), s.copy?.in, copyTick.value],
  );
  if (!c?.copy || !idle(s)) return null;
  const n = c.files.length + (c.more || 0),
    name = s.copy!.name;
  if (!n && !s.copy!.in) return null; // nothing has been done in it yet
  return (
    <div class="limit cpy">
      <Icon n={n ? "branch" : "check"} s={16} />
      <span>{n ? `${plural(n, "file")} changed in a separate copy` : `In ${s.copy!.in} now`}</span>
      {n > 0 && <Btn sm kind="quiet" icon="trash" title="Throw the copy away" onClick={() => askCopy(name, "away", s.uid)} />}
      <Btn sm icon={n ? "merge" : "trash"} onClick={() => askCopy(name, n ? "in" : "away", s.uid)}>
        {n ? "Bring in" : "Clean up"}
      </Btn>
    </div>
  );
}
/** Instead of the message field: why the conversation cannot go on here, and where it can. */
export const CopyGone = ({ s }: { s: Session }) => (
  <div class="comp-w">
    <div class="ext">
      <div>{s.copy!.gone}</div>
      {mayAct.value && (
        <Btn
          icon="handoff"
          title={`An agent goes on in ${project(s.project)}, with a written brief of this conversation`}
          onClick={() => (modal.value = { m: "handoff", uid: s.uid })}
        >
          Go on in the project
        </Btn>
      )}
    </div>
  </div>
);
/** The two actions, small: at the end of an answer in a comparison, and above the list of changes. */
export function CopyActs({ uid }: { uid: string }) {
  const s = sessions.value.get(uid),
    c = s?.copy;
  if (!c || isPhone) return null;
  if (c.gone) return <span class="quiet">Copy removed</span>;
  const off = !idle(s),
    why = "When the agent has finished";
  return (
    <>
      <Btn sm kind="quiet" icon="merge" disabled={off} title={off ? why : undefined} onClick={() => askCopy(c.name, "in", uid)}>
        Bring in
      </Btn>
      <Btn
        sm
        kind="quiet"
        icon="trash"
        disabled={off}
        title={off ? why : "Throw the copy away"}
        onClick={() => askCopy(c.name, "away", uid)}
      />
    </>
  );
}

// ---------------------------------------------------------------- the question
const Names = ({ list, max = 200, n = list.length }: { list: string[]; max?: number; n?: number }) => (
  <ul class="names">
    {list.slice(0, max).map((x) => (
      <li key={x}>
        <bdi>{x}</bdi>
      </li>
    ))}
    {n > Math.min(list.length, max) && <li class="quiet">{num(n - Math.min(list.length, max))} more</li>}
  </ul>
);
const Part = ({ title, children }: { title: string; children: ComponentChildren }) => (
  <section class="cpart">
    {title && <h3>{title}</h3>}
    {children}
  </section>
);
const heavy = (i: { n: number; some: Sized[] }, more = true) =>
  i.some.map((x) => (x.bytes === null ? x.path : `${x.path} (${size(x.bytes)})`)).join(", ") +
  (more && i.n > i.some.length ? ` and ${num(i.n - i.some.length)} more` : "");
/** "Bring in" and "Throw away": looks first, shows what it found, and does it on a click. */
export function CopySheet({ name, uid, act: what }: { name: string; uid?: string; act: "in" | "away" }) {
  const [mode, setMode] = useState(what),
    [l, e, again] = useOnce<Look>(() => rpc("copyLook", { name, uid }), [name]),
    [c] = useOnce<Changes>(() => rpc("changes", { copy: name }), [name, l?.state]),
    [busy, setBusy] = useState(""),
    [said, say] = useState<string | null>(null),
    [into, setInto] = useState<string | null>(null),
    shown = useRef(true),
    close = () => (modal.value = null);
  useEffect(() => () => void (shown.current = false), []);
  // The agent may start or finish while the sheet is open.
  const s = l?.uid ? sessions.value.get(l.uid) : undefined;
  useEffect(() => {
    if (l) again();
  }, [idle(s)]);
  const run = async (key: string, f: () => Promise<unknown>) => {
    setBusy(key);
    say(null);
    try {
      await f();
    } catch (x: any) {
      // Hooks can take minutes, and the owner need not wait in front of the sheet.
      if (!shown.current) toast(x.message, "error");
      say(x.message);
      again();
    }
    copyTick.value++;
    setBusy("");
  };
  const bring = () =>
      run("in", async () => {
        const r = await rpc<{ onto: string; note?: string }>("copyIn", { name, state: l!.state, uid });
        if (r.note || !shown.current) toast([`Brought into ${r.onto}`, r.note].filter(Boolean).join(". "));
        setInto(r.onto);
        again();
      }),
    away = () =>
      run("away", async () => {
        const r = await rpc<{ branch: string | null }>("copyAway", { name, state: l!.state });
        close();
        toast(r.branch ? `The copy is gone. Its branch ${r.branch} could not be removed.` : "The copy is gone");
      }),
    settle = () =>
      run("ask", async () => {
        const u = await guarded((confirm) => rpc<string>("copyAsk", { name, uid, confirm }));
        if (!u) return;
        close();
        go({ v: "session", uid: u });
      });
  const no = l?.no,
    empty = no?.why === "in" || no?.why === "same",
    who = s && acc(s.account)?.label,
    lost = l && (l.lost.commits.length || l.lost.files.length),
    ig = l?.ignored.n ? l.ignored : null,
    onto = l?.onto || "the project";
  const title = mode === "in" ? (into ? `In ${into}` : "Bring in") : !l || lost ? "Throw away" : "Clean up";
  return (
    <Sheet
      wide
      title={title}
      sub={<b dir="auto">{l?.title || name}</b>}
      foot={
        <>
          <span class="sp" />
          <Btn onClick={close}>{into && mode === "in" ? "Keep the copy" : "Cancel"}</Btn>
          {!l || e ? null : mode === "away" ? (
            <Btn kind={lost ? "danger" : "solid"} busy={!!busy} disabled={!!l.keep} onClick={away}>
              {lost ? "Throw away" : "Clean up"}
            </Btn>
          ) : into || empty ? (
            // Right after bringing in, what goes with the copy is said here already. In every other case it is shown first.
            <Btn
              kind="solid"
              busy={!!busy}
              disabled={!no}
              onClick={into && !lost && !l.keep && !ig?.rest.length ? away : () => setMode("away")}
            >
              Clean up
            </Btn>
          ) : no?.ask && who ? (
            <Btn kind="solid" busy={!!busy} onClick={settle}>
              Let {who} settle it
            </Btn>
          ) : no ? (
            <Btn kind="solid" icon="refresh" onClick={again}>
              Look again
            </Btn>
          ) : (
            <Btn kind="solid" busy={!!busy} onClick={bring}>
              Bring in
            </Btn>
          )}
        </>
      }
    >
      {said && (
        <div class="nt error">
          <pre class="said">{said}</pre>
        </div>
      )}
      {e ? (
        <p>{e}</p>
      ) : !l ? (
        <div class="skel">
          <i />
          <i />
        </div>
      ) : mode === "away" ? (
        <>
          {l.keep && (
            <p class="hint">
              <Icon n="warn" s={14} />
              {l.keep}
            </p>
          )}
          {lost ? (
            <p>
              This exists only in the copy and is gone for good
              {no?.why === "in" ? `. ${onto} has the same content already, in commits of its own.` : ":"}
            </p>
          ) : (
            <p>
              {no?.why === "same"
                ? no.text
                : `Nothing${ig ? " that Git keeps" : ""} is lost: what was changed here is in ${onto} or on another branch.`}
            </p>
          )}
          {l.lost.files.length > 0 && (
            <Part title={`${plural(l.lost.files.length, "file")} not committed`}>
              <Names list={l.lost.files.map((x) => (x.endsWith("/") ? `${x} (a repository of its own)` : x))} />
            </Part>
          )}
          {l.lost.commits.length > 0 && (
            <Part title={`${plural(l.lost.commits.length + (l.lost.more || 0), "commit")} on no other branch`}>
              <Names max={600} list={l.lost.commits.map((x) => `${x.id} ${x.text}`)} n={l.lost.commits.length + (l.lost.more || 0)} />
            </Part>
          )}
          {ig && (
            <Part title={`Ignored by Git and deleted with the copy${ig.bytes === null ? "" : `, ${size(ig.bytes)}`}`}>
              <p>
                {heavy(ig, false)}
                {ig.rest.length > 0 && ", and:"}
              </p>
              {ig.rest.length > 0 && <Names list={ig.rest} n={ig.n - ig.some.length} />}
            </Part>
          )}
          <p class="quiet">
            {l.uid ? "The conversation stays readable, but cannot go on in this copy." : ""}
            {l.stays ? ` The branch ${l.stays}, which the agent has made, stays.` : ""}
          </p>
        </>
      ) : into ? (
        <p>
          The project has it now, in its branch {into}.{" "}
          {lost ? "Some of the copy did not go in; “Clean up” shows it." : "The copy is no longer needed."}
          {ig ? ` Cleaning up also deletes what Git ignores in it: ${heavy(ig)}.` : ""}
        </p>
      ) : (
        <>
          {no ? (
            <>
              <p class={empty ? "" : "hint"}>
                {!empty && <Icon n={no.why === "conflict" ? "branch" : "warn"} s={14} />}
                <span>{no.files?.length ? no.text.replace(/\.$/, ":") : no.text}</span>
              </p>
              {no.files && no.files.length > 0 && <Names list={no.files} />}
              {!empty && !said && no.why !== "project" && <p class="quiet">The project is as it was.</p>}
            </>
          ) : (
            <p>
              {plural(l.files, "file")}{" "}
              <span class="pm">
                {l.add > 0 && <i class="a">+{num(l.add)}</i>}
                {l.del > 0 && <i class="d">−{num(l.del)}</i>}
              </span>{" "}
              into <b>{onto}</b> of {project(l.project)}
              {l.near ? `, where ${l.near} is working right now` : ""}.
            </p>
          )}
          {!empty && c?.copy && c.files.length > 0 && (
            <Part title={no ? "Changed in this copy" : ""}>
              <div class="cdiffs">
                {c.files.map((f) => (
                  <Diff key={f.path} f={f} open={false} />
                ))}
                {c.more ? <p class="quiet">{c.more} more</p> : null}
              </div>
            </Part>
          )}
          {!no && l.large.length > 0 && (
            <p class="hint">
              <Icon n="warn" s={14} />
              <span>
                Large files would stay in the project's history for good: {heavy({ n: l.large.length, some: l.large.slice(0, 5) })}
              </span>
            </p>
          )}
          {!no && (
            <ul class="cnotes">
              {l.dirty.length > 0 && (
                <li>
                  {l.dirty.length === 1 ? "One file is" : `${num(l.dirty.length)} files are`} not committed yet. That is done first, as “
                  <bdi>{l.title}</bdi>”.
                </li>
              )}
              {l.from && (
                <li>
                  The copy was made from {l.from}, but the project is on {onto} now.
                </li>
              )}
              {l.along && (
                <li>
                  {plural(l.along, "commit")} that the copy started from {l.along === 1 ? "comes" : "come"} along, because {onto} does not
                  have {l.along === 1 ? "it" : "them"}.
                </li>
              )}
              {l.behind.length > 0 && (
                <li>
                  Changed, but stays in the copy, because Git was told not to look at it or it lies inside a submodule:{" "}
                  {l.behind.join(", ")}
                </li>
              )}
              {ig && <li>What Git ignores stays in the copy: {heavy(ig)}</li>}
            </ul>
          )}
        </>
      )}
    </Sheet>
  );
}

// ---------------------------------------------------------------- all of them
export const useCopies = () => useOnce<Row[]>(() => (isPhone ? Promise.resolve([]) : rpc("copies")), [copyTick.value])[0] || [];
const holds = (r: Row) =>
  r.in
    ? `Everything is in ${r.onto || "the project"}`
    : [r.commits && plural(r.commits, "commit"), r.dirty && `${plural(r.dirty, "file")} not committed`].filter(Boolean).join(", ") ||
      "Nothing to bring in";
/** The copies that still exist, on the Relay page. */
export const CopyList = ({ rows }: { rows: Row[] }) => (
  <section>
    <h2>
      Separate copies
      <Info>
        Each one is a folder with a branch of its own, made for a session that was started with “Separate copy”. Bring in what is worth
        keeping, and throw away the rest: the copies take up space.
      </Info>
    </h2>
    {rows.map((r) => {
      const s = r.uid ? sessions.value.get(r.uid) : undefined,
        off = !idle(s),
        Line: any = s ? "button" : "span";
      return (
        <div class="ln" key={r.name}>
          <Line
            class="ln-m"
            title={[r.path, r.lost].filter(Boolean).join("\n")}
            onClick={s ? () => go({ v: "session", uid: s.uid }) : undefined}
          >
            {s ? <Badge a={s.account} /> : <Icon n={r.lost ? "warn" : "branch"} s={15} />}
            <span class="ln-t">
              <b dir="auto">{r.title}</b>
              <span>
                {r.project ? `${project(r.project)}: ` : ""}
                {r.lost ? "Git no longer knows it" : holds(r)}
              </span>
            </span>
            <span class="quiet">{r.bytes ? size(r.bytes) : ""}</span>
            <time>{ago(r.at)}</time>
          </Line>
          <span class="cacts">
            {r.lost ? (
              <Btn sm kind="quiet" icon="folder" title="Show folder" onClick={() => revealPathOnMac(r.path)} />
            ) : (
              <>
                {!r.in && r.commits + r.dirty > 0 && (
                  <Btn sm kind="quiet" icon="merge" title="Bring in" disabled={off} onClick={() => askCopy(r.name, "in", r.uid)} />
                )}
                <Btn sm kind="quiet" icon="trash" title="Throw away" disabled={off} onClick={() => askCopy(r.name, "away", r.uid)} />
              </>
            )}
          </span>
        </div>
      );
    })}
  </section>
);
