// Several sessions become one: who goes on with them, where, and what the new session gets to read. Baton puts that together (core/merge.ts);
// on the Mac it can be read and changed before it is sent.
import { useEffect, useRef, useState } from "preact/hooks";
import type { Ranked } from "../core/advice.ts";
import type { How, Piece } from "../core/merge.ts";
import type { Access, Session } from "../core/types.ts";
import { Badge, Btn, Menu, Seg, Toggle } from "./bits.tsx";
import { ModelPick, modelIn } from "./Composer.tsx";
import { TakesHint, wanted } from "./Takes.tsx";
import { tokens } from "./Cost.tsx";
import { Agents, Sheet, defModel, defs } from "./Dialogs.tsx";
import { model as named, project, tilde } from "./format.ts";
import { Icon } from "./icons.tsx";
import { machineName } from "./Remote.tsx";
import { atWork, leave } from "./Select.tsx";
import {
  acc,
  caps,
  dismissSuggestion,
  go,
  guarded,
  isBusy,
  isNative,
  isPhone,
  list,
  modal,
  pickFolderOnMac,
  quotas,
  rpc,
  sessions,
  toast,
} from "./store.ts";

interface Look {
  draft: string;
  title: string;
  text: string;
  tokens: number;
  pct?: number;
  pieces: Piece[];
  stays: { uid: string; why: string }[];
}
interface Seat {
  cwd: string;
  place?: string;
}
const HOW: Record<How, [string, string]> = {
  all: ["complete", "The whole conversation, with what its steps have printed"],
  talk: ["all words", "Every word that was said. What the steps have printed is in the full record"],
  short: ["shortened", "All of your words. Long answers of the agent are shortened; they stand in the full record"],
  core: ["essence", "What you asked for and decided, where it stands, and what is open. The rest is in the full record"],
  brief: ["brief only", "A personal conversation: the company's account gets a written brief and no record"],
};
const seatOf = (s: Session): Seat => ({ cwd: s.copy?.gone ? s.project : s.cwd, place: s.place }),
  key = (x: Seat) => `${x.place || ""}:${x.cwd}`,
  same = <T,>(l: T[]) => (l.length && l.every((x) => x === l[0]) ? l[0] : undefined);
/** The ranking for the folder in which the work goes on. An account that may not have one of the conversations is out. */
function useRanks(at: Seat, from: Seat[]): Ranked[] {
  const [r, set] = useState<Ranked[]>([]),
    ask = (x: Seat) => rpc<Ranked[]>("rank", { cwd: x.place ? `${x.place}:${x.cwd}` : x.cwd || "~" });
  useEffect(() => {
    let on = true;
    Promise.all([at, ...from].map(ask)).then(
      ([first, ...rest]) =>
        on &&
        set(
          first.map((x) => ({
            ...x,
            verdict: rest.some((l) => l.find((y) => y.account === x.account)?.verdict === "deny") ? "deny" : x.verdict,
          })),
        ),
      () => {},
    );
    return () => void (on = false);
  }, [key(at), from.map(key).join(), quotas.value]);
  return r;
}
/** Where the new session works: in the folder of one of them, or in another project. */
function Where({ at, from, set }: { at: Seat; from: Seat[]; set: (x: Seat) => void }) {
  const row = (x: Seat) => ({
      label: project(x.cwd),
      sub: x.place ? `${x.cwd} on ${machineName(x.place)}` : tilde(x.cwd),
      on: key(x) === key(at),
      run: () => set(x),
    }),
    others = [...new Set(list.value.filter((s) => !s.place && s.project && s.project !== "scratch").map((s) => s.project))]
      .filter((p) => !from.some((x) => !x.place && x.cwd === p))
      .slice(0, 10);
  return (
    <Menu
      align="left"
      cls="folders"
      button={
        <button type="button" class="chip big" title={`Works in ${at.place ? `${at.cwd} on ${machineName(at.place)}` : tilde(at.cwd)}`}>
          <Icon n="folder" s={14} />
          {project(at.cwd)}
          {at.place && ` on ${machineName(at.place)}`}
        </button>
      }
      items={() => [
        ...from.map(row),
        "-",
        ...others.map((cwd) => row({ cwd })),
        isNative && "-",
        isNative && {
          label: "Other…",
          icon: "folder",
          run: async () => {
            const cwd = await pickFolderOnMac(at.cwd);
            if (cwd) set({ cwd });
          },
        },
      ]}
    />
  );
}
export function MergeSheet({
  uids,
  instruction,
  takes,
  suggestionId,
}: {
  uids: string[];
  instruction?: string;
  takes?: string;
  suggestionId?: string;
}) {
  const [out, setOut] = useState<string[]>([]),
    // In the order in which they began, as the new session gets them. A phone cannot reach the folders of other machines.
    l = uids
      .filter((u) => !out.includes(u))
      .flatMap((u) => sessions.value.get(u) ?? [])
      .sort((a, b) => a.created - b.created),
    ids = l.map((s) => s.uid).join(),
    late = [...l].sort((a, b) => b.updated - a.updated),
    from = late.map(seatOf).filter((x, i, all) => x.cwd && !(isPhone && x.place) && all.findIndex((y) => key(y) === key(x)) === i),
    [seat, setSeat] = useState<Seat | null>(null),
    at = seat ?? from[0] ?? { cwd: "" },
    rank = useRanks(at, from),
    works = l.filter(atWork),
    /** On another machine only Claude can go on. */ can = (id: string) => !at.place || acc(id)?.provider === "claude",
    [to, setTo] = useState(""),
    chosen = useRef(false),
    [cfg, setCfg] = useState<{ model?: string; effort?: string; access?: Access }>({}),
    [look, setLook] = useState<Look | null>(null),
    [fault, setFault] = useState(""),
    [text, setText] = useState<string | null>(null),
    [open, setOpen] = useState(false),
    [small, setSmall] = useState(false),
    [name, setName] = useState<string | null>(null),
    [task, setTask] = useState(instruction || ""),
    [away, setAway] = useState(true),
    [busy, setBusy] = useState(false),
    // The settings of the latest of them that ran on this subscription, otherwise its usual ones.
    like = late.find((s) => s.account === to),
    level = like && caps.value[to]?.access.includes(like.access as Access) ? like.access : "",
    want = wanted([takes], to),
    model = cfg.model || want.model || (like && modelIn(to, like.model)?.id) || defModel(to),
    effort = cfg.effort || want.effort || like?.effort || defs(to).effort || "",
    access = (cfg.access || level || defs(to).access || "ask") as Access;
  useEffect(() => {
    if (!rank.length || (to && chosen.current && rank.some((r) => r.account === to && r.verdict !== "deny") && can(to))) return;
    const may = rank.filter((r) => r.verdict === "ok" && can(r.account)),
      free = may.filter((r) => r.state === "ok" || r.state === "unknown"),
      // They stay with the subscription that they all come from, if it can take them.
      own = free.find((r) => r.account === same(l.map((s) => s.account))),
      r = own || free[0] || may[0];
    if (r && r.account !== to) setTo(r.account);
  }, [rank]);
  // What may stand in the text depends on who gets it, and how much on the window of a local model.
  const window_ = acc(to)?.provider === "local" ? model : "";
  useEffect(() => {
    if (!to || l.length < 2 || works.length) return;
    let on = true;
    setLook(null);
    setFault("");
    if (text !== null) toast("The text was put together anew", "warn");
    setText(null);
    rpc<Look>("mergeLook", { uids: l.map((s) => s.uid), account: to, model: window_ || undefined, place: at.place, small }).then(
      (x) => on && setLook(x),
      (e) => on && setFault(e.message),
    );
    return () => void (on = false);
  }, [to, ids, window_, small, at.place, works.length > 0]);
  const run = async () => {
    if (!look || busy) return;
    setBusy(true);
    try {
      const n = await guarded((confirm) =>
        rpc<string>("merge", {
          draft: look.draft,
          text: text ?? undefined,
          account: to,
          model: model || undefined,
          effort: effort || undefined,
          access,
          cwd: at.cwd,
          place: at.place,
          title: name ?? look.title,
          instruction: task,
          archive: away,
          confirm,
        }),
      );
      if (n) {
        dismissSuggestion(suggestionId);
        modal.value = null;
        leave();
        go({ v: "session", uid: n });
      }
    } catch (e: any) {
      toast(e.message, "error");
    }
    setBusy(false);
  };
  const stay = look?.stays || [],
    records = look?.pieces.some((p) => p.how !== "brief");
  return (
    <Sheet
      wide
      title={`Merge ${l.length} sessions`}
      sub="One new session gets the conversations of all of them and goes on from there. Putting them together uses no quota."
      foot={
        <>
          <span class="sp" />
          <Btn onClick={() => (modal.value = null)}>Cancel</Btn>
          <Btn kind="solid" busy={busy} disabled={!look || l.length < 2} onClick={run}>
            Merge
          </Btn>
        </>
      }
    >
      <ol class="mrg">
        {l.map((s) => {
          const p = look?.pieces.find((x) => x.uid === s.uid);
          return (
            <li key={s.uid}>
              <Badge a={s.account} />
              <b dir="auto" title={s.title}>
                {s.title}
              </b>
              <small>{[named(s.model), project(s.project)].filter(Boolean).join(", ")}</small>
              {atWork(s) ? (
                <span class="warn-t">at work</span>
              ) : p ? (
                <span title={HOW[p.how][1]}>
                  {HOW[p.how][0]}, {p.tokens < 1000 ? "<1k" : tokens(p.tokens)}
                </span>
              ) : (
                <span />
              )}
              <Btn sm kind="quiet" icon="x" title="Leave this one out" disabled={l.length < 3} onClick={() => setOut([...out, s.uid])} />
            </li>
          );
        })}
      </ol>
      {works.length > 0 && (
        <p class="hint">
          <Icon n="info" s={14} />
          {works.length === 1
            ? `${isBusy(works[0]) ? "One of them" : "An agent of one of them"} is still at work, so its last answer would be missing.`
            : `${works.length} of them are still at work.`}{" "}
          Wait for the end of the turn, or stop it.
        </p>
      )}
      <Agents
        rank={rank}
        value={[to]}
        filter={can}
        on={(id) => {
          chosen.current = true;
          setTo(id);
          setCfg({});
        }}
      />
      <div class="row wrap cfg">
        <Where at={at} from={from} set={setSeat} />
        {to && <ModelPick up={false} account={to} model={model} effort={effort} access={access} set={(p) => setCfg({ ...cfg, ...p })} />}
      </div>
      {takes && <TakesHint lines={[takes]} account={to} want={want} now={{ model, effort }} use={() => setCfg({ access: cfg.access })} />}
      <input
        class="field"
        dir="auto"
        aria-label="Name"
        placeholder="Name of the new session"
        value={name ?? look?.title ?? ""}
        onInput={(e) => setName((e.target as HTMLInputElement).value)}
      />
      {fault ? (
        <p class="hint">
          <Icon n="warn" s={14} />
          {fault}
        </p>
      ) : look ? (
        <>
          <p class="quiet">
            About {tokens(Math.max(1000, look.tokens))} tokens to begin with
            {look.pct !== undefined &&
              `, ${look.pct < 1 ? "1% or less" : `about ${Math.round(look.pct)}%`} of a 5-hour window (estimate)`}.{" "}
            {records && "The full record of each conversation lies beside it, and the agent can look things up there. "}
            Without an instruction it first tells you where each of them stands.{" "}
            {!isPhone && (
              <button type="button" class="tl" aria-expanded={open} onClick={() => setOpen(!open)}>
                {open ? "Hide the text" : "Read or change the text"}
              </button>
            )}
          </p>
          {(small || look.tokens > 36_000) && (
            <Seg
              value={small ? "s" : "f"}
              options={[
                ["f", "As much as fits"],
                ["s", "Compact"],
              ]}
              on={(v) => setSmall(v === "s")}
            />
          )}
          {open && (
            <textarea
              class="field brief"
              dir="auto"
              value={text ?? look.text}
              onInput={(e) => setText((e.target as HTMLTextAreaElement).value)}
            />
          )}
        </>
      ) : (
        !works.length && (
          <div class="skel">
            <i />
            <i />
          </div>
        )
      )}
      <input
        class="field"
        dir="auto"
        placeholder="Instruction (optional)"
        value={task}
        onInput={(e) => setTask((e.target as HTMLInputElement).value)}
      />
      <Toggle
        label="Move the old sessions to the archive"
        sub={
          stay.length > 0 && away
            ? `Messages planned for them go to the new one. ${stay.map((x) => `“${sessions.value.get(x.uid)?.title}” stays in the list, because it ${x.why}`).join(". ")}`
            : "They can still be read there, and messages planned for them go to the new one"
        }
        on={away}
        set={setAway}
      />
    </Sheet>
  );
}
