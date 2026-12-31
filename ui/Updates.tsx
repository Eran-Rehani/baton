// The last lines of Settings: which build is installed, whether a newer one is ready, and who waits to install one. Looked up while they are seen.
import { useEffect, useState } from "preact/hooks";
import type { Build, Release, Updates as State } from "../core/types.ts";
import { Btn } from "./bits.tsx";
import { tilde, time, when } from "./format.ts";
import { Icon } from "./icons.tsx";
import { act, commands, go, hostInfo, isPhone, isRemote, newVersion, revealPathOnMac, rpc, version } from "./store.ts";
import { Md, copy } from "./Transcript.tsx";

const commit = (b: Build) => (b.commit ? b.commit.slice(0, 7) + (b.dirty ? " with changes" : "") : "commit unknown"),
  text = (b: Build) => `${b.version} · ${commit(b)}, built ${when(b.built)}`,
  same = (a: Build, b: Build) => a.commit === b.commit && a.built === b.built;

/** Loaded, waiting, being put in place: what happens with a newer version, in a few words. */
const progress = (v: Release) =>
  v.state === "loading"
    ? `Loading Baton ${v.version}…`
    : v.state === "waiting"
      ? `Baton ${v.version} is ready. It comes when no agent works and no terminal is open`
      : v.state === "installing"
        ? `Putting Baton ${v.version} in place…`
        : v.state === "ready"
          ? `Baton ${v.version} is installed. It begins when you open Baton again`
          : v.state === "failed"
            ? v.why || "The new version could not be installed"
            : `Baton ${v.version} is out`;
/** On the first page, only when there is something to do. */
export function NewVersion() {
  const v = newVersion.value,
    [open, set] = useState(false);
  if (isPhone || !v?.on || v.state === "none") return null;
  const mine = v.how === "command";
  return (
    <div class="limit cold newv">
      <Icon n="spark" s={16} />
      <span>
        <b>{progress(v)}</b>
        {open && v.notes && <Md text={v.notes} />}
        {mine && v.state === "new" && <code>{v.line}</code>}
      </span>
      {v.notes && (
        <Btn sm kind="quiet" onClick={() => set(!open)}>
          {open ? "Less" : "What is new"}
        </Btn>
      )}
      {["new", "failed"].includes(v.state) &&
        (mine ? (
          <Btn sm icon="copy" title="Run it in a terminal" onClick={() => copy(v.line)}>
            Copy the command
          </Btn>
        ) : (
          <Btn sm title="It waits until no agent works" onClick={() => act(rpc("newVersionInstall"))}>
            {v.state === "failed" ? "Try again" : "Update"}
          </Btn>
        ))}
      {["loading", "waiting"].includes(v.state) && (
        <Btn sm onClick={() => act(rpc("newVersionCancel"))}>
          Cancel
        </Btn>
      )}
    </div>
  );
}
/** The same in Settings, where one can also ask. */
function Released({ v }: { v: Release }) {
  const [busy, set] = useState(false);
  if (v.state !== "none") return <NewVersion />;
  return (
    <p>
      {v.why || (v.at ? `This is the newest version, as of ${when(v.at)}` : "Not looked for a newer version yet")}
      {" · "}
      <button type="button" class="tl" disabled={busy} onClick={() => (set(true), act(rpc("newVersionLook")).then(() => set(false)))}>
        {busy ? "Looking…" : "Look now"}
      </button>
    </p>
  );
}
export function Updates() {
  const [u, set] = useState<State | null>(null),
    look = () => rpc<State>("updates").then(set, () => {}); // another Mac with an older version does not know this
  useEffect(() => {
    look();
    const t = setInterval(() => document.hidden || look(), 3000);
    return () => clearInterval(t);
  }, []);
  const is = u?.installed,
    w = u?.installer;
  return (
    <div class="quiet upd">
      <p>
        Baton {version.value}
        {isRemote.value && hostInfo.value?.name ? ` on ${hostInfo.value.name}` : ""}
        {is && (
          <span title={is.commit}>
            {is.version === version.value ? ` · ${commit(is)}, built ${when(is.built)}` : ` · installed: ${text(is)}`}
          </span>
        )}
        {" · "}
        <button type="button" class="tl" onClick={() => commands.welcome()}>
          What is new
        </button>
        {" · "}
        <button type="button" class="tl" onClick={() => revealPathOnMac("~/Library/Application Support/Baton")}>
          Show data
        </button>
        {" · "}
        <button type="button" class="tl" onClick={() => commands.report()}>
          Report a problem
        </button>
      </p>
      {u && is && u.running.commit && !same(u.running, is) && (
        <p>Still running: {text(u.running)}. The installed one comes with the next start.</p>
      )}
      {newVersion.value?.on ? (
        <Released v={newVersion.value} />
      ) : u && hostInfo.value?.os === "linux" ? (
        <p>A newer version comes as a package. It may be installed while agents work.</p>
      ) : u ? (
        <p>
          {u.ready ? (
            <span title={u.ready.app}>
              Newest build ready: {text(u.ready.build)}, in {tilde(u.ready.app).replace(/\/dist\/Baton\.app$/, "")}
            </span>
          ) : (
            "No newer build is ready"
          )}
          {!w && !u.strangers.length && (u.ready ? ". No installer waits" : ", and no installer waits")}
        </p>
      ) : null}
      {u && w && (
        <div class="upd-w">
          <p>
            {w.state === "installing" ? (
              <>Being installed now: {text(w.build)}</>
            ) : (
              <>
                An installer has waited since {time(w.since)} with {text(w.build)}
                {u.holds.length ? ", until this is done: " : ". It begins in a moment"}
                {u.holds.map((h, i) => (
                  <span key={i}>
                    {i > 0 && ", "}
                    {h.uid ? (
                      <button type="button" class="tl" dir="auto" onClick={() => go({ v: "session", uid: h.uid! })}>
                        {h.what}
                      </button>
                    ) : (
                      h.what
                    )}
                    {h.at ? ` (timer ${when(h.at)})` : ""}
                  </span>
                ))}
              </>
            )}
          </p>
          {w.state === "waiting" && (
            <Btn
              sm
              title="Nothing is installed then. The build stays where it is"
              onClick={() => act(rpc("updateCancel", { id: w.id }), "Nothing will be installed").then(look)}
            >
              Cancel
            </Btn>
          )}
        </div>
      )}
      {u?.strangers.map((x) => (
        <p key={x.pid}>
          An installer from an older checkout also waits and takes no notice of this one: process {x.pid}, {tilde(x.folder)}. To end it,
          type kill {x.pid} in Terminal.
        </p>
      ))}
    </div>
  );
}
