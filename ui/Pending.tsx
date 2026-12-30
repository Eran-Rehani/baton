import { useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Pending, Session, Words } from "../core/types.ts";
import { Btn } from "./bits.tsx";
import { LateNote } from "./Cost.tsx";
import { Icon } from "./icons.tsx";
import { highlight } from "./markdown.ts";
import { cmd, onMac } from "./keys.ts";
import { act, asks, giveBack, guarded, mayAct, modal, palette, rpc, toast } from "./store.ts";
import { Diff, Md } from "./Transcript.tsx";
import { ago } from "./format.ts";
const ASK: Record<string, string> = {
  Bash: "Run this command?",
  Shell: "Run this command?",
  Edit: "Make this edit?",
  MultiEdit: "Make these edits?",
  Write: "Write this file?",
  Read: "Read this file?",
  "Edit files": "Make these edits?",
  WebFetch: "Open this page?",
  Web: "Open this page?",
  WebSearch: "Search the web?",
};
type Box = { current: HTMLElement | null };
/** So much of it cannot be seen yet: in its own box, and behind the buttons, which on a page float above its lower edge. */
const rest = (e: HTMLElement) => e.scrollHeight - e.clientHeight - e.scrollTop,
  behind = (e: HTMLElement, foot: HTMLElement | null) => (foot ? e.getBoundingClientRect().bottom - foot.getBoundingClientRect().top : 0);
/** Does it go on below what is seen of it? Asked again whenever something in it opens, is scrolled, or the card gets another size. */
function useMore(box: Box, foot: Box): boolean {
  const [more, set] = useState(false);
  useLayoutEffect(() => {
    const e = box.current,
      page = e?.closest(".page");
    if (!e) return;
    const look = () => set(rest(e) > 8 || behind(e, foot.current) > 8),
      o = new ResizeObserver(look);
    look();
    for (const x of [e, ...e.children]) o.observe(x);
    for (const x of [e, page]) x?.addEventListener("scroll", look, { passive: true });
    return () => {
      o.disconnect();
      for (const x of [e, page]) x?.removeEventListener("scroll", look);
    };
  });
  return more;
}
/** An agent's request for a decision. The same card appears in the session and on the Now page. Its buttons stay in sight, there above the lower
 * edge of the page; what lies before them can be scrolled, and says so: nobody should say yes to something without knowing that it goes on. */
export function PendingCard({ s, p, keys }: { s: Session; p: Pending; keys?: boolean }) {
  const [say, setSay] = useState(""),
    [deny, setDeny] = useState(false),
    [busy, set] = useState(false),
    [ans, setAns] = useState<Record<string, string[]>>({}),
    [other, setOther] = useState<Record<string, string>>({});
  const reply = async (choice: string, extra: any = {}) => {
    set(true);
    const back = await act(
      guarded((confirm) =>
        rpc<(Words & { pictures?: number }) | undefined>("answer", { uid: s.uid, id: p.id, answer: { choice, ...extra }, confirm }),
      ),
    );
    set(false);
    // What a safety check has stopped is written anew where messages are written.
    if (p.flag && choice === "rewrite" && back) {
      giveBack(s.uid, back);
      if (back.pictures) toast("Attach the pictures again. They stay on the Mac.", "info");
    }
  };
  const first = p.choices.find((c) => c.kind === "allow"),
    no = p.choices.find((c) => c.kind === "deny"),
    others = p.choices.filter((c) => c !== first && c !== no),
    full = (p.questions || []).every((q) => ans[q.id]?.length || other[q.id]?.trim());
  const submit = () =>
    reply("ok", {
      answers: Object.fromEntries(
        (p.questions || []).map((q) => [q.id, [...(ans[q.id] || []), other[q.id]?.trim()].filter(Boolean).join(", ")]),
      ),
    });
  const body = useRef<HTMLDivElement>(null),
    foot = useRef<HTMLDivElement>(null),
    more = useMore(body, foot),
    // First the card comes up as a whole, and then what is in it.
    on = () => {
      const e = body.current!,
        n = behind(e, foot.current);
      if (n > 8) e.closest(".page")?.scrollBy({ top: n + 14, behavior: "smooth" });
      else e.scrollBy({ top: e.clientHeight * 0.8, behavior: "smooth" });
    };
  // Never approve by accident: a card that has just appeared ignores the shortcut, and so does one behind a half-written message.
  // The same holds for a held key, for a card that has only now moved to the front, and for one behind a dialog or a terminal.
  const born = useRef(performance.now()),
    elsewhere = () => {
      const e = document.activeElement as HTMLTextAreaElement | null;
      return !!modal.value || !!asks.value || palette.value || !!e?.closest(".term") || (!!e?.value && !e.closest(".pend"));
    };
  useLayoutEffect(() => {
    born.current = performance.now();
  }, [keys, p.id]);
  useLayoutEffect(() => {
    if (!keys) return;
    const k = (e: KeyboardEvent) => {
      if (!cmd(e) || (!onMac && e.altKey) || e.repeat || busy || elsewhere() || performance.now() - born.current < 500) return;
      if (e.key === "Enter") {
        if (p.type === "question" ? full : first) {
          e.preventDefault();
          e.stopPropagation();
          p.type === "question" ? submit() : reply(first!.id);
        }
      } else if (e.key === "Backspace" && no) {
        e.preventDefault();
        reply("deny");
      }
    };
    document.addEventListener("keydown", k, true);
    return () => document.removeEventListener("keydown", k, true);
  });
  return (
    <div class={`pend ${p.type} ${more ? "more-b" : ""}`} role="alertdialog" aria-label={p.title}>
      <header>
        <Icon n={p.flag ? "edit" : p.type === "question" ? "ask" : p.type === "plan" ? "plan" : "shield"} s={16} />
        <b>
          {p.from
            ? `${p.from} asks`
            : p.type === "question"
              ? "Question"
              : p.type === "plan"
                ? "Review the plan"
                : p.flag
                  ? p.flag.step || p.flag.alone
                    ? "How should it go on?"
                    : "Write it differently?"
                  : ASK[p.tool || ""] || `Allow ${p.tool}?`}
        </b>
        <span class="ms">{ago(p.at)}</span>
      </header>
      <div class="pend-m">
        <div class="pend-b" ref={body}>
          {(p.type === "permission" || p.type === "flag") && (
            <>
              {!(p.files?.length === 1 && p.files[0].path.endsWith(p.title)) && (
                <div class="pt" dir="auto">
                  {p.title}
                </div>
              )}
              {p.reason && (
                <div class="pr" dir="auto">
                  {p.reason}
                </div>
              )}
              {p.fields && (
                <dl class="flds">
                  {p.fields.map(([k, v]) => (
                    <>
                      <dt>{k}</dt>
                      <dd dir="auto">{v}</dd>
                    </>
                  ))}
                </dl>
              )}
              {p.detail && p.detail !== p.title && (
                <pre class="cmd">
                  <code
                    dangerouslySetInnerHTML={{ __html: highlight(p.detail, p.tool === "Bash" || p.tool === "Shell" ? "bash" : "json") }}
                  />
                </pre>
              )}
              {p.files?.map((f) => (
                <Diff f={f} cwd={s.cwd} />
              ))}
            </>
          )}
          <LateNote s={s} />
          {p.type === "plan" && (
            <div class="plan">
              <Md text={p.plan || ""} cwd={s.cwd} />
            </div>
          )}
          {p.questions?.map((q) => (
            <fieldset>
              <legend dir="auto">{q.question}</legend>
              {q.options.map((o) => {
                const on = ans[q.id]?.includes(o.label);
                return (
                  <button
                    type="button"
                    class={`opt ${on ? "on" : ""}`}
                    aria-pressed={on}
                    onClick={() => {
                      setAns({
                        ...ans,
                        [q.id]: q.multi ? (on ? ans[q.id].filter((x) => x !== o.label) : [...(ans[q.id] || []), o.label]) : [o.label],
                      });
                      if (!q.multi) setOther({ ...other, [q.id]: "" });
                    }}
                  >
                    <span class={q.multi ? "bx" : "rd"}>{on && <Icon n="check" s={11} />}</span>
                    <span>
                      <b dir="auto">{o.label}</b>
                      {o.desc && <small dir="auto">{o.desc}</small>}
                    </span>
                  </button>
                );
              })}
              {q.allowOther && (
                <input
                  class="field"
                  placeholder={q.options.length ? "Other" : "Answer"}
                  value={other[q.id] || ""}
                  onInput={(e) => {
                    setOther({ ...other, [q.id]: (e.target as any).value });
                    if (!q.multi && (e.target as any).value) setAns({ ...ans, [q.id]: [] });
                  }}
                  dir="auto"
                />
              )}
            </fieldset>
          ))}
        </div>
      </div>
      <div class="pend-f" ref={foot}>
        {more && (
          <button type="button" class="pend-more" onClick={on}>
            <Icon n="down" s={12} />
            More
          </button>
        )}
        {deny && (
          <div class="deny">
            <input
              class="field"
              autoFocus
              placeholder={p.type === "plan" ? "What should change?" : "What to do instead (optional)"}
              value={say}
              dir="auto"
              onInput={(e) => setSay((e.target as any).value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") reply("deny", { text: say });
                if (e.key === "Escape") {
                  e.stopPropagation();
                  setDeny(false);
                }
              }}
            />
            <Btn kind="solid" busy={busy} onClick={() => reply("deny", { text: say })}>
              {p.type === "plan" ? "Send" : "Deny"}
            </Btn>
          </div>
        )}
        <footer hidden={!mayAct.value}>
          {p.type === "question" ? (
            <>
              <Btn kind="solid" disabled={!full} busy={busy} onClick={submit} kbd={keys ? "⌘⏎" : undefined}>
                Answer
              </Btn>
              <Btn onClick={() => reply("deny")}>Skip</Btn>
            </>
          ) : (
            <>
              {first && (
                <Btn kind="solid" title={first.hint} busy={busy} onClick={() => reply(first.id)} kbd={keys ? "⌘⏎" : undefined}>
                  {first.label}
                </Btn>
              )}
              {others.map((c) => (
                <Btn onClick={() => reply(c.id)} title={c.hint} disabled={busy}>
                  {c.label}
                </Btn>
              ))}
              {no && !deny && (
                <Btn kind="quiet" disabled={busy} onClick={() => setDeny(true)}>
                  {no.label}
                </Btn>
              )}
            </>
          )}
        </footer>
      </div>
    </div>
  );
}
