import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { atReserve, nextReset } from "../core/advice.ts";
import { find } from "../core/prompt.ts";
import type { Access, Img, Session } from "../core/types.ts";
import { Btn, Menu, Ring } from "./bits.tsx";
import { ColdHint, Way, tokens, wayOf, wayText } from "./Cost.tsx";
import { ACCESS, EFFORT, model as nice, num, when } from "./format.ts";
import { Icon } from "./icons.tsx";
import { showTerminal } from "./Now.tsx";
import { PictureField, paint, painting } from "./Pictures.tsx";
import { type Quote, quotes, setQuotes } from "./store.ts";
import { begins, usePrompts } from "./Prompts.tsx";
import {
  acc,
  act,
  caps,
  drafts,
  go,
  guarded,
  handed,
  isNative,
  isPhone,
  modal,
  paints,
  prefs,
  prompts,
  quota,
  rpc,
  signInAccount,
  sure,
  toast,
  trOf,
  triggers,
} from "./store.ts";

export async function upload(files: Iterable<File>, priv = false): Promise<Img[]> {
  const out: Img[] = [];
  for (const f of files) {
    try {
      const r = await fetch("/upload", {
          method: "POST",
          headers: {
            "content-type": f.type || "application/octet-stream",
            "x-name": encodeURIComponent(f.name || "image"),
            ...(priv ? { "x-private": "1" } : {}),
          },
          body: f,
        }),
        j = await r.json();
      if (j.error) toast(`${f.name}: ${j.error}`, "error");
      else out.push(j);
    } catch {
      toast(`${f.name} could not be attached. A folder has to be written into the message with its path`, "error");
    }
  }
  return out;
}
export const isImg = (i: Img) => /^image\/(png|jpeg|gif|webp)$/.test(i.mime);
export const imgSrc = (i: Img) => "/file?path=" + encodeURIComponent(i.path || "");
export const Attach = ({ add, priv }: { add: (l: Img[]) => void; priv?: boolean }) => (
  <label class="btn quiet sm io" title="Attach files">
    <Icon n="clip" s={14} />
    <input
      type="file"
      multiple
      hidden
      onChange={async (e) => {
        const i = e.target as HTMLInputElement;
        add(await upload([...(i.files || [])], priv));
        i.value = "";
      }}
    />
  </label>
);
/** Text field shared by the session composer and the new-session sheet: grows, takes images, completes /commands, @files and //prompts. */
export function Editor({
  value,
  set,
  images,
  setImages,
  account,
  cwd,
  place,
  onSend,
  placeholder,
  autoFocus,
  onKey,
  rows = 1,
  refer,
  fill,
  priv,
}: {
  value: string;
  set: (v: string) => void;
  images: Img[];
  setImages: (v: Img[]) => void;
  account?: string;
  cwd: string;
  /** The machine to which that folder belongs. */ place?: string;
  onSend: (alt: boolean) => void;
  placeholder: string;
  autoFocus?: boolean;
  onKey?: (e: KeyboardEvent) => boolean | void;
  rows?: number;
  refer?: (e: HTMLTextAreaElement | null) => void;
  /** The text is a saved prompt: its first gap is selected. */ fill?: boolean;
  /** Ephemeral private session: uploads go to DATA/private and never DATA/attachments. */ priv?: boolean;
}) {
  const ref = useRef<HTMLTextAreaElement>(null),
    hints = useRef<HTMLDivElement>(null),
    [hint, setHint] = useState<{
      at: number;
      q: string;
      kind: "/" | "@" | "//";
      list: { v: string; d?: string; t?: string }[];
      i: number;
    } | null>(null),
    [over, setOver] = useState(false),
    seq = useRef(0);
  useLayoutEffect(() => {
    const e = ref.current;
    if (!e) return;
    const top = e.scrollTop;
    e.style.height = "0";
    e.style.height = Math.min(320, e.scrollHeight) + "px";
    if (top) e.scrollTop = top;
  }, [value]);
  useEffect(() => {
    refer?.(ref.current);
    if (autoFocus && !isPhone) ref.current?.focus({ preventScroll: true });
  }, [autoFocus]);
  useEffect(() => void hints.current?.querySelector(".on")?.scrollIntoView({ block: "nearest" }), [hint?.i]);
  const saved = usePrompts(ref, value, set, fill);
  const scan = async () => {
    const e = ref.current!;
    const pre = e.value.slice(0, e.selectionStart),
      c = /^\/([\w:-]*)$/.exec(pre),
      s = /^\/\/(.*)$/.exec(pre),
      f = /(?:^|\s)@([^\s@]*)$/.exec(pre),
      n = ++seq.current;
    if (s) {
      const l = find(prompts.value, s[1]).map((p) => ({ v: p.id, t: p.name, d: begins(p) }));
      return setHint(l.length ? { at: 0, q: s[1], kind: "//", list: l, i: 0 } : null);
    }
    if (c) {
      const q = c[1].toLowerCase(),
        l = (caps.value[account || ""]?.commands || [])
          .filter((x) => x.name.toLowerCase().includes(q))
          .sort((a, b) => Number(b.name.startsWith(q)) - Number(a.name.startsWith(q)))
          .slice(0, 8);
      return setHint(l.length ? { at: 0, q, kind: "/", list: l.map((x) => ({ v: x.name, d: x.desc })), i: 0 } : null);
    }
    if (f && cwd && !priv) {
      const l: string[] = await rpc("files", { cwd, q: f[1], place }).catch(() => []);
      if (n === seq.current)
        setHint(l.length ? { at: pre.length - f[1].length - 1, q: f[1], kind: "@", list: l.map((v) => ({ v })), i: 0 } : null);
      return;
    }
    setHint(null);
  };
  const pick = (v: string) => {
    const e = ref.current!,
      h = hint!,
      end = e.selectionStart,
      t = value.slice(0, h.at) + h.kind + v + " " + value.slice(end);
    if (h.kind === "//") {
      setHint(null);
      return saved.put(prompts.value.find((p) => p.id === v)?.text ?? "", h.at, end);
    }
    set(t);
    setHint(null);
    requestAnimationFrame(() => {
      const p = h.at + v.length + 2;
      e.setSelectionRange(p, p);
      e.focus();
    });
  };
  const key = (e: KeyboardEvent) => {
    if (e.isComposing) return;
    if (hint) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        setHint({ ...hint, i: (hint.i + (e.key === "ArrowDown" ? 1 : -1) + hint.list.length) % hint.list.length });
        return;
      }
      if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey && !(hint.kind === "/" && hint.list[hint.i].v === hint.q))) {
        e.preventDefault();
        return pick(hint.list[hint.i].v);
      }
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        return setHint(null);
      }
    }
    if (saved.key(e) || onKey?.(e)) return;
    if (e.key === "Enter" && !e.shiftKey && !isPhone) {
      e.preventDefault();
      onSend(e.altKey);
    }
  };
  const add = async (f: File[]) => {
    const r = await upload(f, priv);
    if (r.length) setImages([...images, ...r]);
  };
  return (
    <div
      class={`editor ${over ? "over" : ""}`}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        add([...(e.dataTransfer?.files || [])]);
      }}
    >
      {images.length > 0 && (
        <div class="imgs">
          {images.map((i) => (
            <span class={isImg(i) ? "" : "fchip"} title={i.name}>
              {isImg(i) ? (
                <img src={imgSrc(i)} alt={i.name} />
              ) : (
                <>
                  <Icon n="read" s={15} />
                  <b dir="auto">{i.name}</b>
                </>
              )}
              <button type="button" title="Remove" onClick={() => setImages(images.filter((x) => x !== i))}>
                <Icon n="x" s={11} />
              </button>
            </span>
          ))}
        </div>
      )}
      <textarea
        ref={ref}
        rows={rows}
        value={value}
        placeholder={placeholder}
        dir="auto"
        spellcheck={true}
        onInput={(e) => {
          set((e.target as any).value);
          scan();
        }}
        onKeyDown={key}
        onBlur={() => setTimeout(() => document.activeElement !== ref.current && setHint(null), 150)}
        onPaste={(e) => {
          const f = [...(e.clipboardData?.files || [])];
          if (f.length) {
            e.preventDefault();
            add(f);
          }
        }}
      />
      {saved.tools}
      {hint && (
        <div class="hints" role="listbox" ref={hints}>
          {hint.list.map((x, n) => (
            <button
              type="button"
              role="option"
              aria-selected={n === hint.i}
              class={n === hint.i ? "on" : ""}
              onMouseDown={(e) => {
                e.preventDefault();
                pick(x.v);
              }}
            >
              <b dir="auto">{x.t ?? hint.kind + x.v}</b>
              {x.d && <span dir="auto">{x.d}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
/** What "read only" really means for each agent. */
export const readsNote = (id: string) => {
  const a = acc(id);
  return a?.provider === "claude"
    ? "Commands run in a sandbox that cannot write here"
    : a?.provider === "local"
      ? "Commands run in a sandbox that cannot write"
      : a?.provider === "codex"
        ? "Codex's read-only sandbox"
        : a?.history === "opencode-db"
          ? "OpenCode's plan agent"
          : "Has no read-only mode, so it asks before every change";
};
/** The entry of an account's list that a model's id or name stands for. */
export const modelIn = (account: string, model: string) => {
  const l = caps.value[account]?.models;
  return l?.find((m) => m.id === model) || l?.find((m) => nice(m.name) === nice(model) || nice(m.id) === nice(model));
};
export function ModelPick({
  account,
  model,
  effort,
  access,
  set,
  up = true,
  reads,
  priv,
}: {
  account: string;
  model: string;
  effort: string;
  access: string;
  set: (p: { model?: string; effort?: string; access?: Access }) => void;
  up?: boolean;
  reads?: boolean;
  priv?: boolean;
}) {
  const c = caps.value[account],
    a = acc(account),
    cur = modelIn(account, model),
    ef = cur?.efforts || [],
    show = (c?.models || []).filter((m) => !m.metered || prefs.value?.allowMetered || m.id === model),
    groups = [...new Set(show.map((m) => m.group || ""))],
    hid = (c?.models.length || 0) - show.length;
  return (
    <>
      <Menu
        up={up}
        align="left"
        cls="models"
        button={
          <button type="button" class="chip" title="Model">
            {cur ? cur.name : model ? nice(model) : "Default model"}
          </button>
        }
        items={() => [
          ...groups.flatMap((g) => [
            g ? { label: g, head: true } : null,
            ...show
              .filter((m) => (m.group || "") === g)
              .map((m) => ({
                label: m.name,
                sub: m.metered ? "Bills per token" : groups.length > 1 && a?.provider !== "local" ? undefined : m.desc,
                on: m === cur,
                run: () => set({ model: m.id }),
              })),
          ]),
          hid > 0 && "-",
          hid > 0 && { label: `${hid} hidden (pay per token)`, off: true },
          !show.length && { label: c?.error || "Loading models…", off: true },
        ]}
      />
      {ef.length > 0 && (
        <Menu
          up={up}
          align="left"
          button={
            <button type="button" class="chip" title="Reasoning effort">
              {EFFORT[effort] || (effort ? effort : cur?.defaultEffort ? EFFORT[cur.defaultEffort] || cur.defaultEffort : "Effort")}
            </button>
          }
          items={() => ef.map((e) => ({ label: EFFORT[e] || e, on: e === effort, run: () => set({ effort: e }) }))}
        />
      )}
      {priv ? (
        <span class="chip" title="Private session: asks before writing, confined to one temporary folder">
          <Icon n="lock" s={12} />
          Ask
        </span>
      ) : reads ? (
        <span class="chip" title={readsNote(account)}>
          <Icon n="eye" s={13} />
          {acc(account)?.provider === "acp" && acc(account)?.history === "acp" ? "Asks first" : "Read only"}
        </span>
      ) : (
        <Menu
          up={up}
          align="left"
          button={
            <button type="button" class={`chip ac-${access || "ask"}`} title="What it may do without asking">
              <Icon n={access === "full" ? "bolt" : "shield"} s={13} />
              {ACCESS[access || "ask"]?.short || access}
            </button>
          }
          items={() =>
            (c?.access?.length ? c.access : (["ask"] as Access[])).map((k) => ({
              label: ACCESS[k].label,
              sub: ACCESS[k].desc,
              on: k === access,
              danger: k === "full",
              run: () =>
                k === "full"
                  ? sure(
                      "Give full access?",
                      `${a?.label} will run any command and change any file without asking.`,
                      "Give access",
                      true,
                    ).then((yes) => yes && set({ access: k }))
                  : set({ access: k }),
            }))
          }
        />
      )}
    </>
  );
}
/** As it goes to the agent: every line marked, as in a mail. */
const asQuote = (q: Quote) =>
  [...(q.from ? [`From “${q.from}”:`, ""] : []), ...q.text.split("\n")].map((l) => (l ? `> ${l}` : ">")).join("\n");
/** Opens the field for pictures in place of the message field. */
const Picture = ({ uid, sm = true }: { uid: string; sm?: boolean }) =>
  paints.value && (!isPhone || prefs.value?.pictures.phone) ? (
    <Btn sm={sm} kind="quiet" icon="picture" title={`Make a picture on your PC${isPhone ? "" : " (⌘P)"}`} onClick={() => paint(uid)} />
  ) : null;
/** How full the conversation is, always in sight, because a full one is slow, dear and forgetful. */
function Context({ s }: { s: Session }) {
  const v = s.ctxMax ? s.ctxUsed / s.ctxMax : 0;
  if (isPhone || !v) return null;
  return (
    <Menu
      up
      align="left"
      button={
        <button type="button" class="cring" title={`${v < 0.01 ? "<1" : Math.round(v * 100)}% of the context is used`}>
          <Ring v={Math.max(4, v * 100)} s={17} w={2.6} tone={v > 0.85 ? "low" : ""} />
        </button>
      }
      items={() => [
        { label: `${tokens(s.ctxUsed)} of ${num(s.ctxMax)} tokens`, head: true },
        acc(s.account)?.provider === "claude" &&
          s.status === "idle" && {
            label: "Summarize it now",
            sub: "The agent reads it once more and goes on from the summary",
            icon: "merge",
            run: () => act(guarded((confirm) => rpc("send", { uid: s.uid, text: "/compact", mode: "steer", confirm }))),
          },
        {
          label: "Go on in a new session",
          sub: "From a hand-over",
          icon: "handoff",
          run: () => (modal.value = { m: "handoff", uid: s.uid }),
        },
      ]}
    />
  );
}
/** What is written here goes to the agent, or to the picture models of the PC when the owner has switched to that. */
export function Composer(p: { s: Session; quiet?: boolean }) {
  return painting.value.has(p.s.uid) ? <PictureField {...p} /> : <Messages {...p} />;
}
/** "quiet": it stands next to the session in use and does not take the keyboard. */
function Messages({ s, quiet }: { s: Session; quiet?: boolean }) {
  const d0 = drafts.get(s.uid),
    [text, setText] = useState(d0?.text || ""),
    [images, setImages] = useState<Img[]>(d0?.images || []),
    a = acc(s.account)!,
    busy = s.status === "working" || s.status === "waiting" || s.status === "starting",
    ext = s.owner === "external",
    q = quota(s.account),
    [sending, setSending] = useState(false),
    [opts, setOpts] = useState(false);
  // The composer is made anew for every session (its key), so what was typed there before is already in the state above.
  useEffect(() => {
    if (text || images.length) drafts.set(s.uid, { text, images });
    else drafts.delete(s.uid);
  }, [text, images]);
  const given = handed.value?.uid === s.uid ? handed.value : null;
  useLayoutEffect(() => {
    if (!given) return;
    handed.value = null;
    if (given.text === undefined) setImages((l) => [...l, ...(given.images || [])]);
    else {
      setText(given.text);
      setImages(given.images || []);
    }
  }, [given]);
  const said = quotes.value.get(s.uid) || [];
  const send = async (alt: boolean) => {
    const t = [...said.map(asQuote), text.trim()].filter(Boolean).join("\n\n"),
      had = said,
      own = text.trim();
    if ((!t && !images.length) || sending) return;
    setSending(true);
    const im = images;
    setText("");
    setImages([]);
    setOpts(false);
    setQuotes(s.uid, []);
    drafts.delete(s.uid);
    let sent: unknown;
    try {
      sent = await guarded((confirm) =>
        rpc("send", { uid: s.uid, text: t, images: im.length ? im : undefined, mode: alt ? "queue" : "steer", confirm }),
      );
    } catch (e: any) {
      toast(e.message, "error");
    }
    // Refused, cancelled or failed: the words come back, also when another session is open by now, and before anything typed since.
    if (sent === undefined) {
      const later = drafts.get(s.uid);
      setQuotes(s.uid, [...had, ...(quotes.value.get(s.uid) || [])]);
      const back = { text: later?.text ? `${own}\n${later.text}` : own, images: [...im, ...(later?.images || [])] };
      drafts.set(s.uid, back);
      setText(back.text);
      setImages(back.images);
    }
    setSending(false);
  };
  /** The same words, but in a new session that starts from a hand-over. */
  const anew = async () => {
    const t = [...said.map(asQuote), text.trim()].filter(Boolean).join("\n\n");
    setSending(true);
    const n = await act(
      guarded((confirm) =>
        rpc("carryOn", { uid: s.uid, text: t || "Continue where you stopped.", images: images.length ? images : undefined, confirm }),
      ),
    );
    setSending(false);
    if (!n) return;
    setText("");
    setImages([]);
    setQuotes(s.uid, []);
    drafts.delete(s.uid);
    go({ v: "session", uid: n });
  };
  const set = (p: any) => act(guarded((confirm) => rpc("configure", { uid: s.uid, set: { ...p, confirm } })));
  if (ext)
    return (
      <div class="comp-w">
        <div class="ext">
          <div>
            {s.status === "working" ? "Working in a terminal" : s.status === "waiting" ? "Waiting in its terminal" : "Open in a terminal"}
          </div>
          <div class="row">
            {isNative && (
              <Btn icon="term" kind={s.status === "waiting" ? "solid" : ""} title="Show terminal" onClick={() => showTerminal(s.uid)}>
                Show
              </Btn>
            )}
            <Btn
              icon="branch"
              title="Continue in a copy; the terminal session is not touched"
              onClick={async () => {
                const n = await act(guarded((confirm) => rpc("branch", { uid: s.uid, confirm })));
                if (n) import("./store.ts").then((x) => x.go({ v: "session", uid: n }));
              }}
            >
              Branch
            </Btn>
            <Btn
              disabled={s.status === "working"}
              title={s.status === "working" ? "Possible when the turn is over" : "Closes the terminal session and continues here"}
              onClick={() =>
                (modal.value = {
                  m: "confirm",
                  title: "Continue this session here?",
                  text: "The agent in the terminal is closed and the same conversation continues here.",
                  ok: "Take over",
                  run: () => act(rpc("takeover", { uid: s.uid })),
                })
              }
            >
              Take over
            </Btn>
            <Picture uid={s.uid} sm={false} />
          </div>
        </div>
      </div>
    );
  // The window that stops it, which is not always the fullest one: at 98 % the week still goes on after the 5 hours.
  const b = (q && nextReset(q, s.model)) || q?.windows.find((w) => w.id === q.binding),
    left = b?.used != null ? Math.max(0, 100 - b.used) : (q?.headroom ?? 0),
    keeps = q ? atReserve(q, prefs.value?.reserve[s.account], s.model)[0] : undefined,
    out = q?.headroom != null && q.headroom < 2,
    limited = s.statusText === "Usage limit reached" || (out && !busy),
    /** It goes on by itself, or would have while the Mac was asleep. */
    again = triggers.value.find(
      (t) => t.goOn && (t.state === "armed" || t.state === "missed") && t.do.type === "send" && t.do.uid === s.uid,
    );
  const lastItem = trOf(s.uid)?.items.at(-1),
    signedOut =
      !!a.signedOut ||
      (lastItem?.k === "note" &&
        lastItem.level === "error" &&
        a.provider !== "local" &&
        /not logged in|\/login|log ?in again|authenticat|unauthorized|codex login/i.test(lastItem.text + (lastItem.body || "")));
  return (
    <div class="comp-w">
      {s.next && !busy && (
        <div class="limit">
          <Icon n="fwd" s={16} />
          <span>This work went on in a new session</span>
          <Btn sm onClick={() => go({ v: "session", uid: s.next! })}>
            Open it
          </Btn>
        </div>
      )}
      {signedOut && (
        <div class="limit">
          <Icon n="warn" s={16} />
          <span>{a.label} is signed out</span>
          {!isPhone && (
            <Btn sm icon="term" title="Opens Terminal" onClick={() => signInAccount(a.id, s.cwd)}>
              Sign in
            </Btn>
          )}
        </div>
      )}
      {keeps && !limited && !busy && !s.private && (
        <div class="limit">
          <Icon n="capacity" s={16} />
          <span>
            {keeps.keep}% of the {keeps.w.span > 1000 ? "week" : "5-hour window"} is kept for you
            {keeps.w.resetsAt ? `, resets ${when(keeps.w.resetsAt)}` : ""}
          </span>
          <Btn sm icon="handoff" title="Continue with another agent" onClick={() => (modal.value = { m: "handoff", uid: s.uid })}>
            Hand off
          </Btn>
        </div>
      )}
      {again && !busy && (
        <div class="limit">
          <Icon n={again.state === "missed" ? "capacity" : "clock"} s={16} />
          <span>
            {again.state === "missed" ? "The limit has reset" : `Limit reached, goes on by itself ${when(again.dueAt!)}`}
            {again.state === "armed" && wayText(s, wayOf(s, again.dueAt, again.way))}
          </span>
          {again.state === "armed" && <Way s={s} t={again} />}
          <Btn sm icon="handoff" title="Continue with another agent" onClick={() => (modal.value = { m: "handoff", uid: s.uid })}>
            Hand off
          </Btn>
          {again.state === "missed" ? (
            <Btn sm icon="send" onClick={() => act(guarded((confirm) => rpc("fireTrigger", { id: again.id, confirm })))}>
              Go on
            </Btn>
          ) : (
            <Btn sm onClick={() => act(rpc("cancelTrigger", { id: again.id }))}>
              Don't
            </Btn>
          )}
        </div>
      )}
      {limited && b && !again && !s.private && (
        <div class="limit">
          <Icon n="capacity" s={16} />
          <span>
            {left < 1 ? "Limit reached" : `${Math.round(left)}% left`}
            {b.resetsAt ? `, resets ${when(b.resetsAt)}` : ""}
          </span>
          <Btn sm icon="handoff" title="Continue with another agent" onClick={() => (modal.value = { m: "handoff", uid: s.uid })}>
            Hand off
          </Btn>
          {b.resetsAt && (
            <Btn sm icon="clock" onClick={() => (modal.value = { m: "schedule", uid: s.uid, text: text || "Continue where you stopped." })}>
              After reset
            </Btn>
          )}
        </div>
      )}
      {!busy && !again && !limited && !s.private && <ColdHint s={s} anew={anew} />}
      {s.queue.length > 0 && (
        <div class="queue">
          {s.queue.map((x) => (
            <div>
              <Icon n="clock" s={13} />
              <span dir="auto">{x.text}</span>
              <button
                type="button"
                title="Take back"
                onClick={async () => {
                  const r = await act(rpc("unqueue", { uid: s.uid, id: x.id }));
                  if (r) setText((t) => (t ? t + "\n" : "") + r.text);
                }}
              >
                <Icon n="x" s={12} />
              </button>
            </div>
          ))}
        </div>
      )}
      <div class={`comp ${opts ? "comp-open" : ""}`}>
        {said.length > 0 && (
          <div class="quoted">
            {said.map((x) => (
              <blockquote key={x.id} title={x.text}>
                {x.from && <small>From “{x.from}”</small>}
                <span dir="auto">{x.text}</span>
                <button
                  type="button"
                  title="Remove"
                  onClick={() =>
                    setQuotes(
                      s.uid,
                      said.filter((y) => y !== x),
                    )
                  }
                >
                  <Icon n="x" s={11} />
                </button>
              </blockquote>
            ))}
          </div>
        )}
        <Editor
          value={text}
          set={setText}
          images={images}
          setImages={setImages}
          account={s.account}
          cwd={s.cwd}
          place={s.place}
          priv={s.private}
          onSend={send}
          autoFocus={!busy && !quiet}
          placeholder={busy ? (a.provider === "acp" ? "Next message" : "Steer") : "Message"}
          onKey={(e) => {
            if (e.key === "Escape" && busy) {
              e.preventDefault();
              act(rpc("interrupt", { uid: s.uid }));
              return true;
            }
          }}
        />
        <div class="comp-f">
          <div class="comp-c">
            <ModelPick
              account={s.account}
              model={s.model}
              effort={s.effort}
              access={s.access}
              reads={s.readOnly}
              priv={s.private}
              set={set}
            />
          </div>
          <Context s={s} />
          <span class="sp" />
          {isPhone && (
            <Btn
              sm
              kind={`quiet comp-tog ${opts ? "on" : ""}`}
              icon="filter"
              title={opts ? "Hide model and permissions" : "Model and permissions"}
              onClick={() => setOpts((v) => !v)}
            />
          )}
          {!s.private && (
            <Btn sm kind="quiet" icon="clock" title="Send later" onClick={() => (modal.value = { m: "schedule", uid: s.uid, text })} />
          )}
          <Picture uid={s.uid} />
          <Attach add={(l) => setImages([...images, ...l])} priv={s.private} />
          {busy && <Btn sm kind="stop" icon="stop" title="Stop (Esc)" onClick={() => act(rpc("interrupt", { uid: s.uid }))} />}
          <button
            type="button"
            class="go"
            title={busy ? "Send now (⏎) or after this turn (⌥⏎)" : "Send (⏎)"}
            disabled={!text.trim() && !images.length && !said.length}
            onClick={(e) => send(e.altKey)}
          >
            <Icon n="send" s={16} />
          </button>
        </div>
      </div>
    </div>
  );
}
