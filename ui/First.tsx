// The first minutes: which agents are there, what is missing for each, and the first session. Also what to send when something is wrong.
import { useEffect, useRef, useState } from "preact/hooks";
import type { FirstAgent } from "../core/types.ts";
import { Badge, Btn, Toggle, openLink } from "./bits.tsx";
import { Sheet } from "./Dialogs.tsx";
import { Icon, Mark } from "./icons.tsx";
import { acc, accounts, act, commands, isRemote, modal, rpc, signInAccount } from "./store.ts";
import { copy } from "./Transcript.tsx";

const ISSUES = "https://github.com/MuzzyBear54/baton/issues/new",
  ASK = "Look around in this folder and tell me briefly what is in it and what could be done next. Change nothing.";

export function First() {
  const [l, set] = useState<FirstAgent[] | null>(null),
    [busy, put] = useState(true),
    alive = useRef(true);
  const look = (deep: boolean) => rpc<FirstAgent[]>("first", { deep }).then((x) => alive.current && set(x));
  const again = () => (
    put(true),
    look(true)
      .catch(() => {})
      .finally(() => put(false))
  );
  useEffect(() => {
    look(false).catch(() => {});
    again();
    // Somebody signs in or installs in a terminal meanwhile.
    const t = setInterval(() => document.hidden || look(false).catch(() => {}), 4000);
    return () => {
      alive.current = false;
      clearInterval(t);
    };
  }, []);
  const ready = (l || []).filter((a) => a.state === "ready"),
    /** What is there stands first. */ rank = { ready: 0, out: 1, none: 2 },
    sorted = [...(l || [])].sort((a, b) => rank[a.state] - rank[b.state]);
  return (
    <Sheet
      wide
      title="Set up Baton"
      foot={
        <>
          <Btn kind="quiet" icon="refresh" disabled={busy} onClick={again}>
            {busy ? "Looking…" : "Look again"}
          </Btn>
          <span class="sp" />
          <Btn onClick={() => (modal.value = null)}>Later</Btn>
          <Btn kind="solid" disabled={!ready.length} onClick={() => (modal.value = { m: "new", prompt: ASK, account: ready[0]?.id })}>
            Start a first session
          </Btn>
        </>
      }
    >
      <div class="wel">
        <Mark s={74} />
        <h2>Welcome to Baton</h2>
        <p>One window for your AI agents. It works with the ones on this Mac.</p>
      </div>
      <h3 class="fst-h">{ready.length ? "Your agents" : "Get one agent ready. One is enough"}</h3>
      <div class="fst">
        {!l && <span class="spin" />}
        {sorted.map((a) => (
          <div key={a.id} class={`fst-a ${a.state}`}>
            <Badge a={a.id} />
            <div>
              <b>{acc(a.id)?.label || a.id}</b>
              {a.state === "ready" ? (
                <small>
                  {accounts.value.find((x) => x.id === a.id)?.ownKey
                    ? "Ready, with the API key of your shell"
                    : a.keys.length
                      ? "Ready, with its own sign-in. Your shell has an API key as well: Settings, Safety"
                      : "Ready"}
                </small>
              ) : a.state === "out" ? (
                <small>Installed. Sign in once, with {a.plan}</small>
              ) : (
                <>
                  <small>Not installed. Works with {a.plan}. In a terminal:</small>
                  <span class="fst-c">
                    <code>{a.how}</code>
                    <Btn sm kind="quiet" icon="copy" title="Copy the command" onClick={() => copy(a.how)} />
                  </span>
                </>
              )}
              {a.keys.length > 0 && a.state === "out" && (
                <Toggle
                  label="Use the API key of my shell"
                  sub={`${a.keys.join(", ")}. Each request is billed to it`}
                  on={!!accounts.value.find((x) => x.id === a.id)?.ownKey}
                  set={(v) => act(rpc("account", { id: a.id, set: { ownKey: v } })).then(again)}
                />
              )}
            </div>
            {a.state === "ready" ? (
              <Icon n="check" s={18} c="ok" />
            ) : a.state === "out" ? (
              <Btn sm icon="term" title="Opens its own sign-in in a terminal. Baton never sees it" onClick={() => signInAccount(a.id)}>
                Sign in
              </Btn>
            ) : (
              <Btn sm kind="quiet" icon="ext" title="The page of its maker" onClick={() => openLink(a.page)} />
            )}
          </div>
        ))}
      </div>
      <p class="quiet">
        You sign in with each agent's own program, and Baton never sees that. Use your own accounts only, and share them with nobody: their
        makers forbid it. Your phone, other machines, connected accounts and everything else can wait; they are in Settings.
      </p>
    </Sheet>
  );
}

/** What somebody sends when something is wrong. They read it before it goes anywhere. */
export function Report() {
  const [text, set] = useState<string | null>(null);
  useEffect(() => void rpc<string>("diagnostics").then(set, () => set("Baton could not say anything about itself.")), []);
  return (
    <Sheet
      title="Report a problem"
      foot={
        <>
          <Btn kind="quiet" icon="copy" disabled={!text} onClick={() => copy(text!)}>
            Copy
          </Btn>
          <span class="sp" />
          <Btn onClick={() => (modal.value = null)}>Close</Btn>
          <Btn
            kind="solid"
            icon="ext"
            disabled={!text}
            title="Opens a form in your browser. Nothing is sent before you send it there"
            onClick={() => {
              openLink(`${ISSUES}?template=bug.yml&diagnostics=${encodeURIComponent(text!)}`);
              modal.value = null;
            }}
          >
            Open the form on GitHub
          </Btn>
        </>
      }
    >
      <p>
        This helps to find the mistake. It has no names, folders, addresses or texts of yours. The form is public, so write nothing private
        into it, and look at a picture before you add it.
      </p>
      {text === null ? <span class="spin" /> : <pre class="rep">{text}</pre>}
      <p class="quiet">
        {isRemote.value ? "It is about the Mac that holds your sessions. " : ""}First look at{" "}
        <button type="button" class="tl" onClick={() => commands.help("If something is wrong")}>
          If something is wrong
        </button>{" "}
        in the guide. The full log is in Baton's data folder and can hold private things, so it is not in here.
      </p>
    </Sheet>
  );
}
