import { Fragment, createContext } from "preact";
import { memo } from "preact/compat";
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { DiffFile, Item, Session, Todo } from "../core/types.ts";
import { ATTACHED, RULES_AT, TAG, TAG_IDEA } from "../core/wording.ts";
import { Beat, Btn, Skel, State, Steps, openLink } from "./bits.tsx";
import { model, plural, span, summary, tally, tilde, time } from "./format.ts";
import { Icon } from "./icons.tsx";
import { formulasOnly, highlight, markdown } from "./markdown.ts";
import { PictureCard, picsOf, type Pic } from "./Pictures.tsx";
import {
  acc,
  act,
  askRecap,
  beside,
  clock,
  dropRecap,
  isPhone,
  mayAct,
  modal,
  more,
  openFileOnMac,
  pathExists,
  recapOf,
  rpc,
  sessions,
  setTr,
  slow,
  team,
  toast,
  trOf,
} from "./store.ts";

type Tool = Extract<Item, { k: "tool" }>;
type Block =
  | { t: "user"; i: Extract<Item, { k: "user" }> }
  | { t: "text"; i: Extract<Item, { k: "text" }> }
  | { t: "work"; id: string; items: Item[] }
  | { t: "note"; i: Extract<Item, { k: "note" }> }
  | { t: "pic"; i: Pic };
export const copy = (s: string) =>
  navigator.clipboard.writeText(s).then(
    () => toast("Copied"),
    () => toast("Copy failed", "error"),
  );
/** Whether the paths in a text are those of the Mac that Baton works on. In a session on another machine they are not. */
export const OnMac = createContext(true);
export function Md({ text, live, cwd }: { text: string; live?: boolean; cwd?: string }) {
  const html = useMemo(() => markdown(text, live), [text, live]),
    box = useRef<HTMLDivElement>(null),
    onMac = useContext(OnMac);
  // Not while it is being written: half a path may be a folder.
  useLayoutEffect(() => {
    if (live || isPhone || !onMac) return;
    for (const a of box.current!.querySelectorAll<HTMLElement>("a[data-path]:not([href])")) {
      const path = a.dataset.path!,
        full = /^[/~]/.test(path);
      if (!full && !cwd) continue;
      const p = full ? path : `${cwd}/${path.replace(/^(?:\.\/)+/, "")}`;
      pathExists(p).then((yes) => {
        if (!yes) return;
        a.setAttribute("href", p.split("/").map(encodeURIComponent).join("/"));
        a.title = p;
      });
    }
  }, [html, live, onMac, cwd]);
  return (
    <div
      ref={box}
      class="md"
      dir="auto"
      onClick={(e) => {
        const t = e.target as HTMLElement,
          b = t.closest("[data-copy]");
        if (b) {
          copy(b.closest(".code")!.querySelector("code")!.textContent || "");
          return;
        }
        const a = t.closest("a");
        if (a) {
          e.preventDefault();
          openLink(a.getAttribute("href") || "", cwd);
        }
      }}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
export function Diff({ f, open: o0 = true, cwd }: { f: DiffFile & { status?: string }; open?: boolean; cwd?: string }) {
  const [open, set] = useState(o0),
    [all, setAll] = useState(false);
  const p = cwd && f.path.startsWith(cwd + "/") ? f.path.slice(cwd.length + 1) : tilde(f.path),
    lang = f.path.split(".").pop();
  const lines = useMemo(() => {
    if (!open) return [];
    let a = 0,
      b = 0;
    return f.diff.split("\n").map((l) => {
      const h = l.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)/);
      if (h) {
        a = +h[1];
        b = +h[2];
        return { c: "h", n: "", s: l.replace(/^@@ .*? @@ ?/, "") || "⋯" };
      }
      if (l[0] === "+") return { c: "a", n: b++, s: l.slice(1) };
      if (l[0] === "-") return { c: "d", n: a++, s: l.slice(1) };
      if (l[0] === "⋯" || l[0] === "\\") return { c: "h", n: "", s: l };
      a++;
      return { c: "", n: b++, s: l.slice(1) };
    });
  }, [f, open]);
  const cut = all ? lines : lines.slice(0, 80);
  return (
    <div class="diff">
      <button type="button" class="diff-h" onClick={() => set(!open)}>
        <Icon n="chev" s={12} c={open ? "r90" : ""} />
        <span class="path" title={f.path}>
          <bdi>{p}</bdi>
        </span>
        {f.status && (
          <em class={`st st-${f.status}`}>{{ M: "changed", A: "added", D: "deleted", R: "renamed", "?": "new" }[f.status] || f.status}</em>
        )}
        <span class="pm">
          {f.add > 0 && <i class="a">+{f.add}</i>}
          {f.del > 0 && <i class="d">−{f.del}</i>}
        </span>
      </button>
      {open &&
        (f.diff ? (
          <div class="diff-b">
            {cut.map((l) => (
              <div class={"l " + l.c}>
                <s>{l.n}</s>
                <code dangerouslySetInnerHTML={{ __html: l.c === "h" ? l.s.replace(/</g, "&lt;") : highlight(l.s, lang) || " " }} />
              </div>
            ))}
            {lines.length > cut.length && (
              <button type="button" class="more" onClick={() => setAll(true)}>
                {lines.length - cut.length} more lines
              </button>
            )}
          </div>
        ) : (
          <div class="diff-b none">No text difference</div>
        ))}
    </div>
  );
}
export const Todos = ({ list }: { list: Todo[] }) => (
  <ul class="todos">
    {list.map((t) => (
      <li class={t.status}>
        <span class="bx">{t.status === "completed" ? <Icon n="check" s={11} /> : null}</span>
        <span dir="auto">{t.text}</span>
      </li>
    ))}
  </ul>
);
const VERB: Record<string, string> = {
  shell: "Ran",
  edit: "Edited",
  write: "Wrote",
  read: "Read",
  search: "Searched",
  web: "Looked up",
  agent: "Subagent",
  todo: "Tasks",
  plan: "Plan",
  ask: "Asked",
  mcp: "Used",
  other: "",
};
const NOW: Record<string, string> = {
  shell: "Running",
  edit: "Editing",
  write: "Writing",
  read: "Reading",
  search: "Searching",
  web: "Looking up",
  agent: "Subagent",
  mcp: "Using",
};
const Step = memo(function Step({ i, cwd, uid }: { i: Item; cwd: string; uid: string }) {
  const [open, set] = useState(false),
    focus = trOf(uid)?.focus === i.id;
  useEffect(() => {
    if (focus) set(true);
  }, [focus]);
  if (i.k === "think")
    return (
      <div class="step think" data-id={i.id}>
        <button type="button" class="step-h" onClick={() => set(!open)}>
          <Icon n="think" s={14} />
          <span class="tt" dir="auto">
            {open ? "" : i.text.replace(/\s+/g, " ").slice(0, 180)}
          </span>
          {i.ms && i.ms > 900 ? <span class="ms">{span(i.ms)}</span> : null}
        </button>
        {open && (
          <div class="step-b">
            <Md text={i.text} cwd={cwd} />
          </div>
        )}
      </div>
    );
  if (i.k === "note")
    return (
      <div class="step note" data-id={i.id}>
        <button type="button" class="step-h" onClick={() => i.body && set(!open)}>
          <Icon n={i.level === "info" ? "info" : "warn"} s={14} />
          <span class="tt">{i.text}</span>
        </button>
        {open && i.body && (
          <div class="step-b">
            <pre>{i.body}</pre>
          </div>
        )}
      </div>
    );
  if (i.k !== "tool") return null;
  const run = i.status === "run",
    has = !!(i.input || i.out || i.files?.length || i.todos?.length || i.images?.length || i.agent),
    add = i.files?.reduce((n, f) => n + f.add, 0) || 0,
    del = i.files?.reduce((n, f) => n + f.del, 0) || 0,
    title = i.kind === "edit" || i.kind === "write" || i.kind === "read" ? short(i.title, cwd) : i.title,
    // An agent that was started here can be opened from here.
    nick = i.kind === "agent" && /^Started (a\d+) /.exec(i.out || "")?.[1],
    kid = nick ? team(uid).find((k) => k.nick === nick) : undefined;
  return (
    <div class={`step ${i.status} ${kid ? "with-kid" : ""}`} data-id={i.id}>
      {kid && (
        <button type="button" class="kid" title="Open it beside" onClick={() => beside(kid.uid)}>
          <State s={kid} />
          <Icon n="columns" s={13} />
        </button>
      )}
      <button type="button" class="step-h" title={time(i.ts)} aria-expanded={open} disabled={!has} onClick={() => set(!open)}>
        <Icon n={i.kind} s={14} />
        <span class="sr">{(run ? NOW[i.kind] : VERB[i.kind]) ?? ""} </span>
        <span class={`tt ${i.kind === "shell" && !i.detail ? "mono" : ""}`} dir="auto" title={i.detail || i.title}>
          {title || i.name}
        </span>
        {add || del ? (
          <span class="pm">
            {add > 0 && <i class="a">+{add}</i>}
            {del > 0 && <i class="d">−{del}</i>}
          </span>
        ) : null}
        {i.status === "err" && <span class="tag bad">failed</span>}
        {i.status === "denied" && <span class="tag">declined</span>}
        {run ? <span class="spin" /> : i.ms && i.ms > 1500 ? <span class="ms">{span(i.ms)}</span> : null}
      </button>
      {open && (
        <div class="step-b">
          {i.kind === "shell" && i.input ? (
            <pre class="cmd">
              <code dangerouslySetInnerHTML={{ __html: highlight(i.input, "bash") }} />
            </pre>
          ) : i.kind === "plan" && i.input ? (
            <Md text={i.input} cwd={cwd} />
          ) : i.input ? (
            <pre class="in">{i.input}</pre>
          ) : null}
          {i.files?.map((f) => (
            <Diff f={f} cwd={cwd} />
          ))}
          {i.todos && <Todos list={i.todos} />}
          {i.out ? (
            <pre class={`out ${i.status === "err" ? "bad" : ""}`}>{i.out}</pre>
          ) : (
            !i.files && !i.todos && !run && <span class="quiet">No output</span>
          )}
          {i.outCut && <span class="quiet">Shortened ({i.outCut.toLocaleString("en-US")} characters)</span>}
          {i.images?.map((m) => (
            <img class="shot" src={m.path} onClick={() => (modal.value = { m: "image", src: m.path!, uid })} />
          ))}
          {i.agent && (
            <Btn sm icon="agent" onClick={() => (modal.value = { m: "agent", uid, agent: i.agent!, title: i.title })}>
              Transcript
            </Btn>
          )}
        </div>
      )}
    </div>
  );
});
const short = (p: string, cwd: string) => {
  const c = tilde(cwd);
  return p.startsWith(c + "/") ? p.slice(c.length + 1) : p.startsWith(cwd + "/") ? p.slice(cwd.length + 1) : p;
};
const Work = memo(
  function Work({ items, live, cwd, uid }: { items: Item[]; live: boolean; cwd: string; uid: string }) {
    const [open, set] = useState<boolean | null>(null),
      one = items.length === 1,
      shown = open ?? (live || one);
    // Something in here is looked for: it opens, and stays open.
    const asked = trOf(uid)?.focus,
      hit = !!asked && items.some((i) => i.id === asked);
    useEffect(() => {
      if (hit) set(true);
    }, [hit]);
    const last = shown && open === null && live && items.length > 6 ? items.slice(-5) : items,
      bad = items.filter((i) => i.k === "tool" && i.status === "err").length,
      end = Math.max(...items.map((i) => (i as any).end || i.ts)),
      ms = end - items[0].ts,
      todo = [...items].reverse().find((i) => i.k === "tool" && i.todos) as Tool | undefined;
    if (one)
      return (
        <div class="work one">
          <Step i={items[0]} cwd={cwd} uid={uid} />
        </div>
      );
    return (
      <div class={`work ${shown ? "open" : ""}`}>
        <button
          type="button"
          class="work-h"
          aria-expanded={shown}
          title={summary(items)}
          aria-label={summary(items)}
          onClick={() => set(!shown)}
        >
          {tally(items).map((x) => (
            <span class="wc">
              <Icon n={x.icon} s={14} />
              {x.n}
            </span>
          ))}
          {bad ? (
            <span class="wc need-t" title={`${bad} failed`}>
              <Icon n="x" s={12} />
              {bad}
            </span>
          ) : null}
          {ms > 2000 && !live && <span class="ms">{span(ms)}</span>}
        </button>
        {shown && (
          <div class="work-b">
            {last.length < items.length && (
              <button type="button" class="more" onClick={() => set(true)}>
                {plural(items.length - last.length, "earlier step")}
              </button>
            )}
            {last.map((i) => (
              <Step key={i.id} i={i} cwd={cwd} uid={uid} />
            ))}
          </div>
        )}
        {!shown && todo?.todos && todo.todos.some((t) => t.status !== "completed") && live ? <Todos list={todo.todos} /> : null}
      </div>
    );
  },
  (a, b) => a.live === b.live && a.items.length === b.items.length && a.items.every((x, n) => x === b.items[n]),
);
/** What another agent or Baton has written here. It is not the owner's word, so it does not look like it. */
function Relayed({ i, what, text }: { i: Extract<Item, { k: "user" }>; what: string; text: string }) {
  const idea = what === TAG_IDEA, // the entry stands next to it already
    long = idea || text.length > 900 || text.split("\n").length > 14,
    [open, set] = useState(false);
  return (
    <div class={`relayed ${idea ? "own" : ""}`} data-id={i.id}>
      <header>
        <Icon n={idea ? "ideas" : "agent"} s={14} />
        <b>{what.charAt(0).toUpperCase() + what.slice(1)}</b>
        <time title={new Date(i.ts).toLocaleString("en-GB")}>{time(i.ts)}</time>
      </header>
      <div class={long && !open ? "ut cut" : ""}>
        {/* Merged conversations can have half a million characters. Closed, only the first lines are seen. */}
        <Md text={long && !open ? text.slice(0, 5000) : text} />
      </div>
      {long && (
        <button type="button" class="more" onClick={() => set(!open)}>
          {open ? "Less" : "More"}
        </button>
      )}
    </div>
  );
}
const User = memo(function User({ i, uid }: { i: Extract<Item, { k: "user" }>; uid?: string }) {
  const said = TAG.exec(i.text);
  return said ? <Relayed i={i} what={said[1]} text={i.text.slice(said[0].length).split(RULES_AT)[0]} /> : <Own i={i} uid={uid} />;
});
/** Agents whose program can end a copy of the conversation at an earlier point. */
const goesBack = (uid: string) => /^(claude|codex)$/.test(acc(sessions.value.get(uid)?.account || "")?.provider || "");
/** The files that were attached stand at the end of the text, because that is how the agent gets them. */
function split(t: string): { text: string; files: { path: string; size: string }[] } {
  const n = t.lastIndexOf(ATTACHED);
  if (n < 0) return { text: t, files: [] };
  const files = t
    .slice(n + ATTACHED.length)
    .trim()
    .split("\n")
    .map((l) => /^- (.+) \(([^()]+)\)$/.exec(l));
  return files.length && files.every(Boolean)
    ? { text: t.slice(0, n).trim(), files: files.map((m) => ({ path: m![1], size: m![2] })) }
    : { text: t, files: [] };
}
/** Quotes at the beginning of a message stand apart from what was said about them. */
function cites(t: string): { cited: string[]; rest: string } {
  const cited: string[] = [];
  let r = t;
  for (let m = /^((?:>[^\n]*(?:\n|$))+)\n*/.exec(r); m; m = /^((?:>[^\n]*(?:\n|$))+)\n*/.exec(r)) {
    cited.push(m[1].replace(/^> ?/gm, "").trim());
    r = r.slice(m[0].length);
  }
  return { cited, rest: r };
}
const Own = memo(function Own({ i, uid }: { i: Extract<Item, { k: "user" }>; uid?: string }) {
  const { text, files } = useMemo(() => split(i.text), [i.text]),
    { cited, rest } = useMemo(() => cites(text), [text]),
    long = rest.length > 1400 || rest.split("\n").length > 18,
    [open, set] = useState(false);
  return (
    <div class={`user ${Date.now() - i.ts < 2500 ? "fresh" : ""}`} data-id={i.id}>
      <div class="bub" dir="auto">
        {i.images?.length ? (
          <div class="imgs">
            {i.images.map((m) =>
              m.path ? (
                <img src={m.path} alt={m.name || "attachment"} onClick={() => (modal.value = { m: "image", src: m.path!, uid })} />
              ) : null,
            )}
          </div>
        ) : null}
        {files.length > 0 && (
          <div class="imgs">
            {files.map((f) => (
              <button type="button" class="fchip" title={f.path} disabled={isPhone} onClick={() => openFileOnMac(f.path)}>
                <Icon n="read" s={15} />
                <b dir="auto">{f.path.slice(f.path.lastIndexOf("/") + 1)}</b>
                <small>{f.size}</small>
              </button>
            ))}
          </div>
        )}
        {cited.map((q) => (
          <blockquote class="cited" dir="auto" title={q} dangerouslySetInnerHTML={{ __html: formulasOnly(q) }} />
        ))}
        {rest && <div class={`ut ${long && !open ? "cut" : ""}`}>{rest}</div>}
        {long && (
          <button type="button" class="more" onClick={() => set(!open)}>
            {open ? "Less" : "More"}
          </button>
        )}
      </div>
      <div class="um">
        {uid && mayAct.value && goesBack(uid) && (
          <button
            type="button"
            title="Go back to here: rewind this session to before this message"
            onClick={() => (modal.value = { m: "back", uid, item: i.id, text: rest || text })}
          >
            <Icon n="undo" s={13} />
          </button>
        )}
        <button type="button" title="Copy" onClick={() => copy(text)}>
          <Icon n="copy" s={13} />
        </button>
        <time title={new Date(i.ts).toLocaleString("en-GB")}>{time(i.ts)}</time>
      </div>
    </div>
  );
});
const Text = memo(function Text({ i, cwd }: { i: Extract<Item, { k: "text" }>; cwd: string }) {
  return (
    <div class={`say ${i.partial ? "live" : ""}`} data-id={i.id}>
      <time class="say-t" title={new Date(i.ts).toLocaleString("en-GB")}>
        {time(i.ts)}
      </time>
      <Md text={i.text} live={i.partial} cwd={cwd} />
    </div>
  );
});
function Note({ i }: { i: Extract<Item, { k: "note" }> }) {
  const [open, set] = useState(false);
  return (
    <div class={`nt ${i.level}`} data-id={i.id}>
      <button type="button" disabled={!i.body} onClick={() => set(!open)}>
        <Icon n={i.level === "info" ? "info" : "warn"} s={14} />
        <span dir="auto">{i.text}</span>
        {i.body && <Icon n="chev" s={11} c={open ? "r90" : ""} />}
      </button>
      {open && i.body && <div class="nb">{/^[\s\S]*(\n#|\n- |\*\*)/.test(i.body) ? <Md text={i.body} /> : <pre>{i.body}</pre>}</div>}
    </div>
  );
}

/** `pics`: pictures of the session, by time. They are put between what was said, and are no part of it. */
function blocks(items: Item[], pics: Pic[] = []): Block[] {
  const out: Block[] = [];
  let w: Item[] | null = null,
    k = 0;
  for (const i of items) {
    for (; pics[k]?.ts < i.ts; k++) {
      w = null;
      out.push({ t: "pic", i: pics[k] });
    }
    if (i.k === "user") {
      w = null;
      out.push({ t: "user", i });
    } else if (i.k === "text") {
      w = null;
      out.push({ t: "text", i });
    } else if (i.k === "note" && (i.level !== "info" || !w || i.body)) {
      w = null;
      out.push({ t: "note", i });
    } else if (i.k === "tool" || i.k === "think" || i.k === "note") {
      if (w) w.push(i);
      else out.push({ t: "work", id: i.id, items: (w = [i]) });
    }
  }
  return [...out, ...pics.slice(k).map((i): Block => ({ t: "pic", i }))];
}
/** A turn: one request and everything the agent did for it. A picture stands alone. */
function turns(b: Block[]) {
  const t: Block[][] = [];
  for (const x of b) {
    if (x.t === "pic" || t.at(-1)?.[0].t === "pic") t.push([x]);
    else if (x.t === "user" && !(t.at(-1)?.length && t.at(-1)!.every((y) => y.t === "user"))) t.push([x]);
    else if (t.length) t.at(-1)!.push(x);
    else t.push([x]);
  }
  return t;
}
/** "Tue 22 Dec": a time alone does not say which day. With the year when it is not this one: "Mon 22 Dec 2025". */
const day = (t: number) => {
  const d = new Date(t);
  return d.toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric",
  });
};
const range = (t: Block[]) => {
  let a = Infinity,
    z = 0;
  for (const b of t)
    for (const i of b.t === "work" ? b.items : [b.i]) {
      a = Math.min(a, i.ts);
      z = Math.max(z, (i as any).end || i.ts);
    }
  return [a, z];
};
const Turn = memo(
  function Turn({ t, live, s, last }: { t: Block[]; live: boolean; s: Session; last: boolean }) {
    const say = t.filter((b) => b.t === "text") as Extract<Block, { t: "text" }>[],
      final = say.at(-1),
      [a, z] = range(t),
      mdl = [...say].reverse().find((b) => b.i.model)?.i.model;
    return (
      <section class="turn">
        {t.map((b, n) =>
          b.t === "user" ? (
            <User key={b.i.id} i={b.i} uid={s.uid} />
          ) : b.t === "text" ? (
            <Text key={b.i.id} i={b.i} cwd={s.cwd} />
          ) : b.t === "note" ? (
            <Note key={b.i.id} i={b.i} />
          ) : b.t === "pic" ? (
            <PictureCard key={b.i.id} uid={s.uid} p={b.i} />
          ) : (
            <Work key={b.id} items={b.items} live={live && n === t.length - 1} cwd={s.cwd} uid={s.uid} />
          ),
        )}
        {!live && final && (
          <footer class={last ? "last" : ""}>
            <span class="fa">
              <button type="button" title="Copy" onClick={() => copy(final.i.text)}>
                <Icon n="copy" s={14} />
              </button>
              {mayAct.value && !s.private && final.i.text.length > 600 && (
                <button
                  type="button"
                  title="Make this answer into a 3b1b video"
                  onClick={() => (modal.value = { m: "film", uid: s.uid, item: final.i.id })}
                >
                  <Icon n="film" s={14} />
                </button>
              )}
              {last && s.status !== "working" && (
                <>
                  <button type="button" title="Cross-check with another agent" onClick={() => (modal.value = { m: "check", uid: s.uid })}>
                    <Icon n="shield" s={14} />
                  </button>
                  <button
                    type="button"
                    title="Hand off to another agent or a new session"
                    onClick={() => (modal.value = { m: "handoff", uid: s.uid })}
                  >
                    <Icon n="handoff" s={14} />
                  </button>
                </>
              )}
            </span>
            {z - a > 1500 && <span title={[`Finished ${time(z)}`, mdl && model(mdl)].filter(Boolean).join(", ")}>{span(z - a)}</span>}
          </footer>
        )}
      </section>
    );
  },
  (a, b) =>
    a.live === b.live &&
    a.last === b.last &&
    a.s.status === b.s.status &&
    a.t.length === b.t.length &&
    a.t.every((x, n) => {
      const y = b.t[n];
      return (
        x.t === y.t &&
        (x.t === "work"
          ? x.items.length === (y as any).items.length && x.items.every((i, k) => i === (y as any).items[k])
          : x.i === (y as any).i)
      );
    }),
);

/** What a request says, on one line. Null for what is no request of the owner: Baton's own words, and those of other agents. */
const asked = (t: Block[]): { id: string; text: string } | null => {
  const b = t[0];
  if (b.t !== "user" || TAG.test(b.i.text)) return null;
  const { text } = split(b.i.text),
    { cited, rest } = cites(text);
  return { id: b.i.id, text: (rest || cited[0] || "Picture").replace(/\s+/g, " ").trim().slice(0, 120) };
};
/** The requests of a long conversation as marks at its edge, the one in sight in colour. With the pointer there they become a list. */
function Marks({ box, l, n }: { box: { current: HTMLElement | null }; l: { id: string; text: string }[]; n: number }) {
  const [at, set] = useState(l.length - 1);
  useEffect(() => {
    const e = box.current;
    if (!e) return;
    let last = 0,
      late: any = 0;
    const look = () => {
      last = Date.now();
      const top = e.getBoundingClientRect().top + 90;
      let k = 0;
      l.forEach((x, i) => {
        const y = e.querySelector(`[data-id="${CSS.escape(x.id)}"]`)?.getBoundingClientRect().top;
        if (y !== undefined && y <= top) k = i;
      });
      set(e.scrollHeight - e.scrollTop - e.clientHeight < 40 ? l.length - 1 : k);
    };
    // Not for every step of the wheel, but always for the last one.
    const f = () => {
      clearTimeout(late);
      if (Date.now() - last > 120) look();
      else late = setTimeout(look, 130);
    };
    look();
    e.addEventListener("scroll", f, { passive: true });
    return () => {
      clearTimeout(late);
      e.removeEventListener("scroll", f);
    };
  }, [n, l.length]);
  return (
    <nav class="tnav" aria-label="Requests">
      {l.map((x, i) => (
        <button type="button" key={x.id} class={i === at ? "on" : ""} aria-current={i === at} onClick={() => jumpTo(box.current!, x.id)}>
          <span dir="auto">{x.text}</span>
          <i />
        </button>
      ))}
    </nav>
  );
}
/** Brings a request to the top. What stands above it is drawn only now and may be higher than thought, so it is looked at again. */
function jumpTo(e: HTMLElement, id: string) {
  const go = () => {
    const x = e.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`);
    if (x) e.scrollTop += x.getBoundingClientRect().top - e.getBoundingClientRect().top - 26;
    return x;
  };
  const x = go();
  x?.classList.add("hit");
  for (const ms of [30, 120]) setTimeout(go, ms);
  setTimeout(() => x?.classList.remove("hit"), 1600);
}
/** The request before or after the one in sight, for the keyboard. */
export function step(d: 1 | -1) {
  const e = document.querySelector<HTMLElement>(".ses-m:not(.aside) .scroll");
  if (!e) return;
  const top = e.getBoundingClientRect().top,
    l = [...e.querySelectorAll<HTMLElement>(".user[data-id]")].map(
      (x) => [x.dataset.id!, x.getBoundingClientRect().top - top - 26] as const,
    ),
    to = d < 0 ? l.findLast((x) => x[1] < -4) : l.find((x) => x[1] > 4);
  if (to) jumpTo(e, to[0]);
  else e.scrollTo({ top: d < 0 ? 0 : e.scrollHeight });
}

export function Transcript({ s }: { s: Session }) {
  const t = trOf(s.uid),
    ref = useRef<HTMLDivElement>(null),
    stick = useRef(true),
    [far, setFar] = useState(false),
    busy = useRef(false),
    height = useRef(0),
    live = s.status === "working" || s.status === "waiting";
  const pics = picsOf(s.uid),
    ts = useMemo(() => {
      // Those from before the part that is loaded come with it.
      const l = t?.items || [],
        from = t?.more ? (l[0]?.ts ?? 0) : 0;
      return turns(
        blocks(
          l,
          pics.filter((p) => p.ts >= from).sort((a, b) => a.ts - b.ts),
        ),
      );
    }, [t?.items, pics]),
    marks = useMemo(() => (isPhone ? [] : ts.flatMap((x) => asked(x) ?? [])), [ts]),
    /** The last turn of the agent. Pictures may stand after it. */ said = ts.findLastIndex((x) => x[0].t !== "pic"),
    recap = recapOf(s.uid);
  const had = useRef<number | null>(null),
    hadRecap = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    // A picture that was just asked for is what one wants to see now.
    if (had.current !== null && pics.length > had.current) stick.current = true;
    had.current = pics.length || had.current;
    // Clicking Summarize scrolls down so the box below the last message comes into view.
    if (recap && recap.at !== hadRecap.current) stick.current = true;
    hadRecap.current = recap?.at;
    const e = ref.current;
    if (!e || !t || t.loading) return;
    if (t.focus) {
      const f = t.focus,
        x = e.querySelector(`[data-id="${CSS.escape(f)}"]`);
      if (!x) {
        // It may stand in a group of steps that opens only now. If it is not there then, it is nowhere.
        const again = setTimeout(() => {
          const c = trOf(s.uid);
          if (c?.focus === f) setTr({ ...c, items: [...c.items], focus: e.querySelector(`[data-id="${CSS.escape(f)}"]`) ? f : undefined });
        }, 90);
        return () => clearTimeout(again);
      }
      if (x) {
        stick.current = false;
        x.scrollIntoView({ block: "center" });
        x.classList.add("hit");
        setTimeout(() => x.classList.remove("hit"), 2200);
        setTr({ ...t, focus: undefined });
        return;
      }
    }
    if (busy.current) {
      e.scrollTop += e.scrollHeight - height.current;
      busy.current = false;
    } else if (stick.current) e.scrollTop = e.scrollHeight;
    height.current = e.scrollHeight;
  }, [t?.items, t?.loading, t?.focus, s.pending.length, s.status, pics, recap]);
  useEffect(() => {
    stick.current = true;
    setFar(false);
  }, [s.uid]);
  useEffect(() => {
    const e = ref.current;
    if (!e) return;
    const o = new ResizeObserver(() => {
      requestAnimationFrame(() => {
        if (stick.current) e.scrollTop = e.scrollHeight;
      });
    });
    o.observe(e);
    if (e.firstElementChild) o.observe(e.firstElementChild);
    return () => o.disconnect();
  }, [s.uid, t?.loading]);
  const load = async () => {
    const e = ref.current;
    if (busy.current || !e || !trOf(s.uid)?.more) return;
    busy.current = true;
    height.current = e.scrollHeight;
    await act(more(s.uid));
  };
  const onScroll = () => {
    const e = ref.current;
    if (!e) return; // the last scrolling is reported after the session was left
    const d = e.scrollHeight - e.scrollTop - e.clientHeight;
    stick.current = d < 60;
    setFar(d > 700);
    if (e.scrollTop < 500 && t?.more) load();
  };
  if (!t || t.loading)
    return (
      <div class="scroll">
        <div class="col">
          <Skel />
        </div>
      </div>
    );
  return (
    <div class="scroll-w">
      <div class="scroll" ref={ref} onScroll={onScroll} tabIndex={-1}>
        <div class="col">
          {t.error ? (
            <div class="nt error">
              <button type="button">
                <Icon n="warn" s={14} />
                <span>{t.error}</span>
              </button>
            </div>
          ) : null}
          {t.more && (
            <button type="button" class="more top" onClick={load}>
              Earlier
            </button>
          )}
          {!t.items.length && !pics.length && !t.error && !live && <p class="quiet pad">Nothing is stored for this session</p>}
          {ts.map((x, n) => {
            const key = x[0].t === "work" ? x[0].id : x[0].i.id,
              at = range(x)[0];
            return (
              <Fragment key={key}>
                {(n ? day(at) !== day(range(ts[n - 1])[0]) : day(at) !== day(slow.value)) && <div class="say-d">{day(at)}</div>}
                <Turn t={x} live={live && n === said} last={n === said} s={s} />
              </Fragment>
            );
          })}
          {live && s.status === "working" && <Livebar s={s} />}
          <RecapBox uid={s.uid} cwd={s.cwd} />
        </div>
      </div>
      {marks.length > 2 && <Marks box={ref} l={marks} n={ts.length} />}
      {far && (
        <button
          type="button"
          class="jump"
          title="Latest"
          onClick={() => {
            stick.current = true;
            ref.current!.scrollTo({ top: ref.current!.scrollHeight, behavior: "smooth" });
          }}
        >
          <Icon n="down" s={15} />
        </button>
      )}
    </div>
  );
}
const Livebar = ({ s }: { s: Session }) => (
  <div class="livebar" role="status">
    <Beat />
    <span class="lt" dir="auto">
      {s.statusText || "Working"}
    </span>
    {s.since ? <span class="ms">{span(clock.value - s.since)}</span> : null}
    {s.todo && <Steps todo={s.todo} />}
  </div>
);
function RecapBox({ uid, cwd }: { uid: string; cwd: string }) {
  const r = recapOf(uid);
  if (!r) return null;
  const busy = r.state === "busy";
  return (
    <aside class={`recap ${r.state}`} aria-label="Summary">
      <header>
        <Icon n="spark" s={12} />
        <b>Summary</b>
        {busy ? (
          <span class="recap-m">
            <span class="spin" /> Summarizing…
          </span>
        ) : (
          <span class="recap-m">{[r.by, time(r.at)].filter(Boolean).join(" · ")}</span>
        )}
        {mayAct.value && (
          <span class="recap-a">
            <Btn sm kind="quiet" icon="refresh" title="Refresh summary" disabled={busy} onClick={() => askRecap(uid)} />
            <Btn sm kind="quiet" icon="x" title="Hide summary" onClick={() => dropRecap(uid)} />
          </span>
        )}
      </header>
      {r.state === "err" ? (
        <p class="recap-e">{r.error || "Summary failed"}</p>
      ) : r.text ? (
        <div class={`recap-b ${busy ? "dim" : ""}`}>
          <Md text={r.text} cwd={cwd} />
        </div>
      ) : (
        <p class="recap-q">Reading everything since your last message…</p>
      )}
    </aside>
  );
}
export function AgentTranscript({ uid, agent }: { uid: string; agent: string }) {
  const [items, set] = useState<Item[] | null>(null),
    [e, err] = useState("");
  useEffect(() => {
    rpc("subagent", { uid, agent }).then(set, (x) => err(x.message));
  }, []);
  if (e) return <p class="quiet">{e}</p>;
  if (!items) return <Skel />;
  const s = sessions.value.get(uid);
  return (
    <OnMac.Provider value={!s?.place}>
      <div class="col sub">
        {turns(blocks(items)).map((t) => (
          <section class="turn">
            {t.map((b) =>
              b.t === "user" ? (
                <User i={b.i} />
              ) : b.t === "text" ? (
                <Text i={b.i} cwd={s?.cwd || ""} />
              ) : b.t === "note" ? (
                <Note i={b.i} />
              ) : b.t === "pic" ? null : (
                <Work items={b.items} live={false} cwd="" uid={uid} />
              ),
            )}
          </section>
        ))}
      </div>
    </OnMac.Provider>
  );
}
