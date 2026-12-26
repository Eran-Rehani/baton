// Deleting sessions: the question before it, which says for each of them what would become of it, and the place from which they can be put back.
import { useState } from "preact/hooks";
import type { Fate, look } from "../core/bin.ts";
import { Badge, Btn, Info, useOnce } from "./bits.tsx";
import { Sheet } from "./Dialogs.tsx";
import { ago, plural } from "./format.ts";
import { Icon } from "./icons.tsx";
import { leave } from "./Select.tsx";
import { acc, act, go, modal, rpc, sessions, slow, sure, toast, view } from "./store.ts";

type Look = Awaited<ReturnType<typeof look>>;
const megabytes = (n: number) =>
  n < 1e6 ? `${Math.max(1, Math.round(n / 1e3))} KB` : n < 1e9 ? `${Math.round(n / 1e6)} MB` : `${(n / 1e9).toFixed(1)} GB`;
const Names = ({ l, why }: { l: Fate[]; why?: boolean }) => (
  <ul class="dels">
    {l.slice(0, 8).map((x) => (
      <li key={x.uid}>
        <Badge a={sessions.value.get(x.uid)?.account || ""} />
        <span dir="auto">
          <b>{x.title}</b>
          {why && ` ${x.no}`}
        </span>
      </li>
    ))}
    {l.length > 8 && <li class="quiet">and {l.length - 8} more</li>}
  </ul>
);
/** What happens to them, in plain sentences: what can be put back, and what cannot. */
function says(l: Look): string[] {
  const parts = l.list.filter((x) => !x.no).flatMap((x) => x.parts),
    kept = parts.filter((p) => p.way === "kept").length,
    final = new Map<string, number>(),
    agents = parts.length - l.list.filter((x) => !x.no).length;
  for (const p of parts) if (p.way === "final") final.set(p.account, (final.get(p.account) || 0) + 1);
  const them = (n: number) => (n === parts.length ? (n === 1 ? "it" : "them") : `${n} of them`);
  return [
    kept > 0 ? `Baton keeps ${them(kept)} for ${l.days} days. Until then you can put ${kept === 1 ? "it" : "them"} back, in Settings.` : "",
    ...[...final].map(([a, n]) => `${acc(a)?.label || a} deletes ${them(n)} right away and for good. This cannot be undone.`),
    agents > 0
      ? `${plural(agents, "agent")} that worked for ${l.list.length === 1 ? "it" : "them"} ${agents === 1 ? "goes" : "go"} along.`
      : "",
    l.pictures > 0
      ? `${plural(l.pictures, "picture")} that ${l.pictures === 1 ? "was" : "were"} made there ${l.pictures === 1 ? "goes" : "go"} along.`
      : "",
    l.plans > 0 ? `${plural(l.plans, "planned message")} ${l.plans === 1 ? "is" : "are"} cancelled.` : "",
    l.timers > 0 ? `${plural(l.timers, "timer")} of ${l.timers === 1 ? "an agent ends" : "the agents end"}.` : "",
    l.copies > 0
      ? `${plural(l.copies, "separate copy", "separate copies")} of a project ${l.copies === 1 ? "stays" : "stay"}. The Relay page lists ${l.copies === 1 ? "it" : "them"}.`
      : "",
    "Files that the agents have changed stay as they are.",
  ].filter(Boolean);
}
export function DeleteSheet({ uids }: { uids: string[] }) {
  const [l, e] = useOnce<Look>(() => rpc("deleteLook", { uids }), [uids.join()]),
    [busy, set] = useState(false),
    goes = l?.list.filter((x) => !x.no) || [],
    stays = l?.list.filter((x) => x.no) || [],
    n = l ? goes.length : uids.length,
    final = goes.length > 0 && goes.every((x) => x.parts.every((p) => p.way === "final"));
  const run = async () => {
    set(true);
    const r = await act(rpc("delete", { uids: goes.map((x) => x.uid) }));
    set(false);
    if (!r) return;
    modal.value = null;
    leave();
    const v = view.value;
    if (v.v === "session" && goes.some((x) => x.uid === v.uid || x.uid === v.beside) && r.gone) go({ v: "now" });
    for (const x of r.left) toast(`“${x.title}” ${x.why}`, "error");
    if (r.gone)
      toast(
        `${plural(r.gone, "session")} deleted`,
        "info",
        r.kept.length ? { label: "Undo", run: () => act(rpc("binBack", { id: r.kept }), "They are back") } : undefined,
      );
  };
  return (
    <Sheet
      title={l && !goes.length ? "Nothing can be deleted" : `Delete ${plural(n, "session")}?`}
      foot={
        <>
          <span class="sp" />
          <Btn onClick={() => (modal.value = null)}>{l && !goes.length ? "Close" : "Cancel"}</Btn>
          {(!l || goes.length > 0) && (
            <Btn kind="danger" busy={busy} disabled={!l} onClick={run}>
              {final ? "Delete for good" : "Delete"}
            </Btn>
          )}
        </>
      }
    >
      {e ? (
        <p>{e}</p>
      ) : !l ? (
        <div class="skel">
          <i />
          <i />
        </div>
      ) : (
        <>
          {goes.length > 0 && (
            <>
              <Names l={goes} />
              {says(l).map((x) => (
                <p key={x}>{x}</p>
              ))}
            </>
          )}
          {stays.length > 0 && (
            <>
              {goes.length > 0 && <h3>Not deleted</h3>}
              <Names l={stays} why />
            </>
          )}
        </>
      )}
    </Sheet>
  );
}
interface Lying {
  id: string;
  at: number;
  until: number;
  title: string;
  account: string;
  n: number;
  bytes: number;
  archived: boolean;
}
/** In the settings: what was deleted lately and can still be put back. */
export function Deleted() {
  const [l, , again] = useOnce<Lying[]>(() => rpc("bin"), [sessions.value.size]),
    [open, set] = useState(false);
  if (!l?.length) return null;
  const size = l.reduce((n, x) => n + x.bytes, 0),
    away = async (l: Lying[], title: string) =>
      (await sure(
        title,
        l.length > 1 ? "The conversations are destroyed. This cannot be undone." : "The conversation is destroyed. This cannot be undone.",
        "Delete for good",
        true,
      )) && act(rpc("binEmpty", { id: l.map((x) => x.id) }).then(again));
  return (
    <section>
      <h2>
        <button type="button" class="tl" aria-expanded={open} onClick={() => set(!open)}>
          Deleted sessions ({l.length})
        </button>
        <Info>
          Baton keeps what you delete for 30 days. Codex, OpenCode and Antigravity delete their conversations themselves and at once, so
          those are not here.
        </Info>
        {open && l.length > 1 && (
          <Btn
            sm
            kind="quiet"
            icon="trash"
            title="Delete all of them for good"
            onClick={() => away(l, `Delete all ${l.length} for good?`)}
          />
        )}
      </h2>
      {open && (
        <>
          {l.map((x) => (
            <div class="ln" key={x.id}>
              <span class="ln-m">
                <Badge a={x.account} />
                <span class="ln-t">
                  <b dir="auto">{x.title}</b>
                  <span>
                    {[
                      `deleted ${ago(x.at) === "now" ? "just now" : `${ago(x.at)} ago`}`,
                      x.n > 1 && `with ${plural(x.n - 1, "agent")}`,
                      megabytes(x.bytes),
                    ]
                      .filter(Boolean)
                      .join(", ")}
                  </span>
                </span>
                <time title="Then it is gone for good">{plural(Math.max(1, Math.round((x.until - slow.value) / 86400e3)), "day")}</time>
              </span>
              <Btn
                sm
                onClick={() => act(rpc("binBack", { id: x.id }).then(again), `“${x.title}” is back${x.archived ? " in the archive" : ""}`)}
              >
                Put back
              </Btn>
              <Btn sm kind="quiet" icon="trash" title="Delete for good" onClick={() => away([x], `Delete “${x.title}” for good?`)} />
            </div>
          ))}
          {l.length > 1 && (
            <p class="quiet">
              <Icon n="info" s={13} /> {megabytes(size)} together
            </p>
          )}
        </>
      )}
    </section>
  );
}
