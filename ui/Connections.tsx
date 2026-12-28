// The owner's accounts at other services: an overview, one page per connection, and the sheet that connects a new one.
import { useEffect, useRef, useState } from "preact/hooks";
import { GOOGLE_PAGE, SERVICES, mayUse, service, type Changing, type Connection, type Reading } from "../core/connections/catalog.ts";
import type { Done } from "../core/connections/index.ts";
import { Badge, Btn, Empty, Info, Menu, Seg, Toggle, openLink, useOnce } from "./bits.tsx";
import { Sheet } from "./Dialogs.tsx";
import { ago, plural, when } from "./format.ts";
import { Icon } from "./icons.tsx";
import { Page } from "./Pages.tsx";
import {
  accounts,
  act,
  connections,
  go,
  isNative,
  isRemote,
  modal,
  native,
  nativeCall,
  nativeJson,
  revealPathOnMac,
  rpc,
  slow,
  toast,
} from "./store.ts";

const LOOK: Record<string, [string, string]> = {
  google: ["G", "blue"],
  github: ["GH", "gray"],
  overleaf: ["O", "green"],
  notion: ["N", "gray"],
  todoist: ["T", "rose"],
  linear: ["L", "purple"],
};
const Tile = ({ s, name }: { s: string; name: string }) => (
  <span class={`badge tile k-${LOOK[s]?.[1] || "amber"}`}>{LOOK[s]?.[0] || name.slice(0, 1).toUpperCase()}</span>
);
const inside = (c: Connection) =>
  c.projects
    ? c.projects.map((p) => p.name)
    : c.parts.length > 1
      ? service(c.service)!
          .parts.filter((p) => c.parts.includes(p.id))
          .map((p) => p.name)
      : [];
const Card = ({ c, used }: { c: Connection; /** When an agent was there last; undefined until that is known. */ used?: number | null }) => (
  <button type="button" class={`mc ${c.on && c.state === "ok" ? "" : "off"}`} onClick={() => go({ v: "connection", id: c.id })}>
    <span class="mc-h">
      <Tile s={c.service} name={c.name} />
      <b dir="auto">{c.name}</b>
      <small>{c.state === "signin" ? "Sign in" : c.state === "busy" ? <span class="spin" /> : c.on ? "" : "Paused"}</small>
      <span class={`dot ${c.state === "signin" ? "lock" : c.on && c.state === "ok" ? "up" : "down"}`} />
    </span>
    <span class="cn">
      {c.who && c.who !== c.name && <span dir="auto">{c.who}</span>}
      {inside(c).length > 0 && <span dir="auto">{inside(c).join(" · ")}</span>}
      {used !== undefined && <small>{used ? `Used ${ago(used) === "now" ? "just now" : `${ago(used)} ago`}` : "Not used yet"}</small>}
    </span>
  </button>
);
const Services = ({ pick }: { pick: (id: string) => void }) => (
  <div class="svcs">
    {SERVICES.map((s) => (
      <button type="button" onClick={() => pick(s.id)}>
        <Tile s={s.id} name={s.id === "other" ? "+" : s.name} />
        {s.id === "other" ? "Other" : s.name}
      </button>
    ))}
  </div>
);
const STATE: Record<string, string> = {
  declined: "You said no",
  stopped: "Stopped",
  error: "Did not work",
  unsure: "Not known whether it was done",
};
/** What agents did there, the last first. A click opens the session in which it was. "name": which part, where that is not clear from the page. */
function Did({ l, name }: { l: Done[]; name: (x: Done) => string }) {
  const [all, set] = useState(false),
    some = l.length > 14 && !all ? l.slice(0, 12) : l;
  return (
    <>
      <div class="cnl">
        {some.map((x) => (
          <button
            type="button"
            disabled={!x.session}
            title={[when(x.at), x.session, STATE[x.state]].filter(Boolean).join("\n")}
            onClick={() => go({ v: "session", uid: x.uid })}
          >
            <Badge a={x.account} />
            <Icon n={x.look ? "eye" : "edit"} s={14} />
            <span dir="auto">
              {[name(x), x.title].filter(Boolean).join(": ")}
              {x.what && <em dir="auto">{x.what}</em>}
            </span>
            {x.state !== "ok" && <small class={x.state === "declined" || x.state === "stopped" ? "" : "need-t"}>{STATE[x.state]}</small>}
            <time>{ago(x.at)}</time>
          </button>
        ))}
      </div>
      {some.length < l.length && (
        <button type="button" class="more" onClick={() => set(true)}>
          {plural(l.length - some.length, "more", "more")}
        </button>
      )}
    </>
  );
}
export function Connections() {
  const l = connections.value,
    // Asked again every half minute, and as soon as one was added or has lost its login.
    [did] = useOnce<{ log: Done[]; used: Record<string, number> }>(
      () => (l.length ? rpc("connectionsLately") : Promise.resolve({ log: [], used: {} })),
      [Math.floor(slow.value / 30e3), l.map((c) => c.id + c.state).join()],
    ),
    /** With two accounts at the same service it has to be said which one it was. */ name = (x: Done) => {
      const c = l.find((y) => y.id === x.conn),
        two = l.some((y) => y.id !== x.conn && y.service === c?.service);
      return two && c ? `${x.part} (${c.who || c.name})` : x.part;
    };
  return (
    <Page
      title="Connections"
      info="Your accounts at other services, for all your agents. The logins stay in this Mac's keychain, and agents never see them. Baton asks you before anything is changed there."
      acts={l.length > 0 && <Btn kind="quiet" icon="plus" title="Connect an account" onClick={() => (modal.value = { m: "connect" })} />}
    >
      {l.length ? (
        <>
          <div class="mgrid">
            {l.map((c) => (
              <Card key={c.id} c={c} used={did ? (did.used[c.id] ?? null) : undefined} />
            ))}
          </div>
          {!!did?.log.length && (
            <section>
              <h2>Lately</h2>
              <Did l={did.log} name={name} />
            </section>
          )}
        </>
      ) : (
        <>
          <Empty icon="connections" title="Connect an account once, and all your agents can use it" />
          <Services pick={(id) => (modal.value = { m: "connect", service: id })} />
        </>
      )}
    </Page>
  );
}

// ---------------------------------------------------------------- one connection
interface Details {
  parts: { name: string; error?: string; tools: { name: string; title: string; look: boolean }[] }[];
  log: Done[];
}
const READ: [Reading, string][] = [
    ["free", "Freely"],
    ["once", "Ask once"],
    ["ask", "Always ask"],
  ],
  CHANGE: [Changing, string][] = [
    ["never", "Never"],
    ["ask", "Ask"],
    ["light", "Ask if others notice"],
  ];
export function ConnectionView({ id }: { id: string }) {
  const c = connections.value.find((x) => x.id === id),
    [d, set] = useState<Details | null>(null),
    [tools, setTools] = useState(false),
    [name, setName] = useState<string | null>(null);
  const load = () => rpc<Details>("connectionInfo", { id }).then(set, () => {});
  useEffect(() => {
    load();
    const t = setInterval(() => document.visibilityState === "visible" && load(), 6000);
    return () => clearInterval(t);
  }, [id, c?.state, c?.change]);
  if (!c)
    return (
      <main class="view">
        <div class="bar" data-drag />
        <Empty icon="connections" title="This connection was removed" />
      </main>
    );
  const s = service(c.service)!,
    save = (x: any) => act(rpc("connectionSet", { id, set: x })),
    again = (change?: Changing) => {
      // A key has to be made anew; a sign-in page only has to be opened.
      if (s.sign === "token" || s.sign === "git" || (s.sign === "any" && c.text?.includes("key"))) modal.value = { m: "connect", id };
      else act(rpc("connectionLogin", { id, change }), "Finish in your browser");
    },
    allow = (a: (typeof accounts.value)[number], on: boolean) => {
      const go_ = () => save({ agents: { [a.id]: on } });
      if (on && a.group === "institutional")
        modal.value = {
          m: "confirm",
          title: `Give ${a.label} this account?`,
          text: "It is the company's account. Allow only what belongs to your work.",
          ok: "Allow",
          run: go_,
        };
      else go_();
    };
  const all = d?.parts.flatMap((p) => p.tools) || [];
  return (
    <main class="view mach">
      <header class="bar" data-drag>
        <Btn kind="quiet" icon="back" title="Connections" onClick={() => go({ v: "connections" })} />
        <div class="ttl">
          <Tile s={c.service} name={c.name} />
          {name == null ? (
            <h1 dir="auto">{c.name}</h1>
          ) : (
            <input
              class="field"
              autoFocus
              value={name}
              onInput={(e) => setName((e.target as HTMLInputElement).value)}
              onBlur={() => setName(null)}
              onKeyDown={(e) => {
                if (e.key === "Enter") save({ name: (e.target as HTMLInputElement).value }).then(() => setName(null));
                if (e.key === "Escape") setName(null);
              }}
            />
          )}
          {c.who && c.who !== c.name && (
            <span class="quiet" dir="auto">
              {c.who}
            </span>
          )}
        </div>
        <div class="acts">
          <Menu
            button={<Btn kind="quiet" icon="more" title="More" />}
            items={() => [
              { label: "Rename", icon: "edit", run: () => setName(c.name) },
              { label: s.sign === "token" || s.sign === "git" ? "New key" : "Sign in again", icon: "refresh", run: () => again() },
              {
                label: "Remove",
                icon: "x",
                danger: true,
                run: () =>
                  (modal.value = {
                    m: "confirm",
                    title: `Remove ${c.name}?`,
                    text: c.projects
                      ? "Agents lose access at once. The folders of the projects stay on this Mac."
                      : "Agents lose access at once, and the login is deleted from this Mac.",
                    ok: "Remove",
                    danger: true,
                    run: () => {
                      go({ v: "connections" });
                      act(rpc("connectionRemove", { id })).then(
                        (r) => r && !r.revoked && s.sign === "token" && toast(`You can delete the key at ${s.name} too`),
                      );
                    },
                  }),
              },
            ]}
          />
          <Toggle label="" on={c.on} set={(on) => save({ on })} />
        </div>
      </header>
      <div class="mbody">
        <div class="cnb">
          {(c.state === "signin" || c.state === "busy") && (
            <div class="limit">
              {c.state === "busy" ? <span class="spin" /> : <Icon n="lock" s={16} />}
              <span>{c.state === "busy" ? "Finish in your browser" : c.text || "Sign in again"}</span>
              {c.state === "busy" ? (
                <Btn sm onClick={() => act(rpc("connectionCancel", { id }))}>
                  Cancel
                </Btn>
              ) : (
                <Btn sm onClick={() => again()}>
                  {s.sign === "token" || s.sign === "git" ? "New key" : "Sign in"}
                </Btn>
              )}
            </div>
          )}
          {c.state === "ok" &&
            c.text?.split("\n").map((t) => (
              <div class="limit">
                <Icon n="warn" s={16} />
                <span>{t}</span>
              </div>
            ))}
          <section>
            <div class="toggle">
              <span>
                <b>
                  Look <Info>“Ask once” means: the first time in every session.</Info>
                </b>
              </span>
              <Seg value={c.read} options={READ} on={(read) => save({ read })} />
            </div>
            <div class="toggle">
              <span>
                <b>
                  Change{" "}
                  <Info>
                    {s.light
                      ? "“Ask” shows you every change first. With “Ask if others notice”, drafts and your own files are changed freely, and Google asks before anything is sent, shared or deleted."
                      : "Every change is shown to you first, also when an agent has full access."}
                  </Info>
                </b>
              </span>
              <Seg
                value={c.change}
                options={CHANGE.filter(([v]) => v !== "light" || s.light)}
                on={(change) => (c.may === "read" && change !== "never" ? again(change) : save({ change }))}
              />
            </div>
          </section>
          <section>
            <h2>Agents</h2>
            <div class="agts">
              {accounts.value
                .filter((a) => a.enabled && a.installed)
                .map((a) => {
                  const on = mayUse(c, a);
                  return (
                    <button type="button" class={on ? "on" : ""} aria-pressed={on} onClick={() => allow(a, !on)}>
                      <Badge a={a.id} />
                      {a.label}
                      {on && <Icon n="check" s={13} />}
                    </button>
                  );
                })}
            </div>
          </section>
          {c.projects && <Projects c={c} />}
          {d && d.log.length > 0 && (
            <section>
              <h2>Activity</h2>
              <Did l={d.log} name={(x) => (d.parts.length > 1 ? x.part : "")} />
            </section>
          )}
          {all.length > 0 && (
            <section>
              <button type="button" class="tl" aria-expanded={tools} onClick={() => setTools(!tools)}>
                {all.length} tools
              </button>
              {tools &&
                d!.parts.map((p) => (
                  <div class="cnt-l">
                    {d!.parts.length > 1 && <b>{p.name}</b>}
                    {p.tools.map((t) => (
                      <span title={t.look ? "Looks" : "Changes"}>
                        <Icon n={t.look ? "eye" : "edit"} s={12} />
                        {t.title}
                      </span>
                    ))}
                  </div>
                ))}
            </section>
          )}
          {d?.parts
            .filter((p) => p.error)
            .map((p) => (
              <p class="need-t">
                {p.name}: {p.error}
              </p>
            ))}
        </div>
      </div>
    </main>
  );
}
function Projects({ c }: { c: Connection }) {
  const [link, set] = useState(""),
    [busy, setBusy] = useState(false);
  const add = async () => {
    setBusy(true);
    if (await act(rpc("projectAdd", { id: c.id, link }))) set("");
    setBusy(false);
  };
  return (
    <section>
      <h2>Projects</h2>
      {c.projects!.map((p) => (
        <div class="dev" key={p.id}>
          <Icon n="folder" s={17} />
          <div>
            <b dir="auto">{p.name}</b>
            <small>{p.folder}</small>
          </div>
          <Btn kind="quiet" sm icon="plus" title="New session here" onClick={() => (modal.value = { m: "new", cwd: p.folder })} />
          <Menu
            button={<Btn kind="quiet" sm icon="more" title="More" />}
            items={() => [
              { label: "Show folder", icon: "folder", run: () => p.folder && revealPathOnMac(p.folder) },
              { label: "Open in Overleaf", icon: "ext", run: () => openLink(`https://www.overleaf.com/project/${p.id}`) },
              {
                label: "Remove",
                icon: "x",
                danger: true,
                run: () => act(rpc("projectRemove", { id: c.id, project: p.id }), "The folder stays on this Mac"),
              },
            ]}
          />
        </div>
      ))}
      <div class="row">
        <input
          class="field"
          placeholder="Address of another project"
          spellcheck={false}
          value={link}
          onInput={(e) => set((e.target as HTMLInputElement).value)}
          onKeyDown={(e) => e.key === "Enter" && link.trim() && add()}
        />
        <Btn busy={busy} disabled={!link.trim()} onClick={add}>
          Add
        </Btn>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- connecting
const Make = ({ title, info, open, at }: { title: string; info: string; open: string; at: string }) => (
  <div class="stp">
    <Icon n="lock" s={16} />
    <div>
      {title} <Info>{info}</Info>
    </div>
    <Btn sm onClick={() => openLink(open)}>
      Open {at}
    </Btn>
  </div>
);
const Text = ({ v, set, ph, secret, on }: { v: string; set: (s: string) => void; ph: string; secret?: boolean; on?: () => void }) => (
  <input
    class="field mono"
    type={secret ? "password" : "text"}
    autocomplete="off"
    spellcheck={false}
    placeholder={ph}
    value={v}
    onInput={(e) => set((e.target as HTMLInputElement).value)}
    onKeyDown={(e) => e.key === "Enter" && on?.()}
  />
);
/** With `id` a connection gets a new login; otherwise a new one is made. */
export function Connect({ service: first, id }: { service?: string; id?: string }) {
  const old = useRef(connections.value.find((c) => c.id === id)).current,
    [sid, pick] = useState(old?.service || first || ""),
    s = service(sid),
    [parts, setParts] = useState<string[]>(old?.parts || SERVICES[0].parts.map((p) => p.id)),
    [change, setChange] = useState(old ? old.change !== "never" : true),
    [f, setF] = useState<Record<string, string>>({}),
    [busy, setBusy] = useState(false),
    [e, err] = useState(""),
    /** The connection that waits for its page in the browser. */ [wait, setWait] = useState(""),
    made = useRef(id || ""),
    ended = useRef(false);
  const put = (k: string) => (v: string) => setF((x) => ({ ...x, [k]: v })),
    c = connections.value.find((x) => x.id === wait);
  const close = () => {
    modal.value = null;
    if (isRemote.value && isNative) nativeCall("oauthCancel").catch(() => {});
    // What was never connected leaves nothing behind.
    if (!ended.current && made.current && (wait || !old)) rpc("connectionCancel", { id: made.current }).catch(() => {});
  };
  const back = () => {
    if (isRemote.value && isNative) nativeCall("oauthCancel").catch(() => {});
    if (made.current) rpc("connectionCancel", { id: made.current }).catch(() => {});
    made.current = "";
    err("");
    setF({});
    pick("");
  };
  useEffect(() => {
    if (!wait || !c || c.state === "busy") return;
    if (c.state === "ok") {
      ended.current = true;
      modal.value = null;
      go({ v: "connection", id: c.id });
    } else {
      err(c.text || "That did not work");
      setWait("");
    }
  }, [c?.state, c?.text]);
  const start = async () => {
    setBusy(true);
    err("");
    const needsOAuth = s && s.sign !== "token" && s.sign !== "git" && !(s.sign === "any" && f.token?.trim());
    let redirectUri: string | undefined;
    if (isRemote.value && needsOAuth) {
      if (!isNative) {
        err("Open Baton.app on your Mac to complete browser sign-in.");
        setBusy(false);
        return;
      }
      const started = await nativeJson<{ port?: number; error?: string }>("oauthBegin");
      if (!started?.port) {
        err(started?.error || "Could not start local browser sign-in");
        setBusy(false);
        return;
      }
      redirectUri = `http://127.0.0.1:${started.port}/callback`;
    }
    const p = {
      ...f,
      parts,
      change: change ? (old && old.change !== "never" ? old.change : "ask") : "never",
      ...(redirectUri ? { redirectUri } : {}),
    };
    try {
      let authUrl: string | undefined;
      if (made.current) {
        const r = await rpc("connectionLogin", { ...p, id: made.current });
        authUrl = r?.authUrl;
      } else {
        const r = await rpc("connectionAdd", { ...p, service: sid });
        made.current = r.id;
        authUrl = r.authUrl;
      }
      if (authUrl) native("openUrl", { url: authUrl });
      setWait(made.current);
    } catch (x: any) {
      if (redirectUri) nativeCall("oauthCancel").catch(() => {});
      err(x.message);
    }
    setBusy(false);
  };
  if (!s)
    return (
      <Sheet title="Connect">
        <Services pick={pick} />
      </Sheet>
    );
  const key = s.sign === "token" || s.sign === "git",
    known = !!old && s.sign === "google", // its client is kept with the connection
    ready =
      s.sign === "google"
        ? parts.length > 0 && (known || !!f.clientId?.trim())
        : s.sign === "any"
          ? !!f.url?.trim() || !!old
          : key
            ? !!f.token?.trim() && (s.sign !== "git" || !!old || !!f.project?.trim())
            : true,
    look = (
      <Seg
        value={change ? "y" : "n"}
        options={[
          ["n", "Look only"],
          ["y", "Look and change"],
        ]}
        on={(v) => setChange(v === "y")}
      />
    );
  return (
    <Sheet
      title={old ? old.name : `Connect ${s.id === "other" ? "a service" : s.name}`}
      close={close}
      foot={
        wait ? (
          <>
            <span class="sp" />
            <Btn onClick={close}>Cancel</Btn>
          </>
        ) : (
          <>
            {!old && !first && <Btn kind="quiet" icon="back" title="Back" onClick={back} />}
            <span class="sp" />
            <Btn onClick={close}>Cancel</Btn>
            <Btn kind="solid" busy={busy} disabled={!ready} onClick={start}>
              {s.sign === "google" || s.sign === "oauth" ? "Sign in" : "Connect"}
            </Btn>
          </>
        )
      }
    >
      {wait ? (
        <div class="waitb">
          <span class="spin" />
          Finish in your browser
        </div>
      ) : (
        <>
          {s.sign === "google" && (
            <div class="agts">
              {s.parts.map((p) => {
                const on = parts.includes(p.id);
                return (
                  <button
                    type="button"
                    class={on ? "on" : ""}
                    aria-pressed={on}
                    onClick={() => setParts(on ? parts.filter((x) => x !== p.id) : [...parts, p.id])}
                  >
                    {p.name}
                    {on && <Icon n="check" s={13} />}
                  </button>
                );
              })}
            </div>
          )}
          {s.sign !== "git" && s.sign !== "any" && look}
          {s.sign === "google" && !known && (
            <>
              <Make
                title="Make a personal key"
                info="Google wants every person to have their own key for this. Give it any name and press Continue. Then copy the client ID and the secret."
                open={GOOGLE_PAGE}
                at="Google"
              />
              <Text v={f.clientId || ""} set={put("clientId")} ph="Client ID" />
              <Text v={f.clientSecret || ""} set={put("clientSecret")} ph="Client secret" secret on={start} />
            </>
          )}
          {key && (
            <>
              <Make
                title="Make a key"
                info={
                  s.sign === "git"
                    ? "In Overleaf's account settings, under Git integration. Overleaf offers this with its paid plans and with many universities."
                    : "The permissions are filled in already. Choose your repositories, then generate the token."
                }
                open={s.page!(change)}
                at={s.name}
              />
              <Text v={f.token || ""} set={put("token")} ph="Key" secret on={ready ? start : undefined} />
              {s.sign === "git" && !old && (
                <Text v={f.project || ""} set={put("project")} ph="Address of a project" on={ready ? start : undefined} />
              )}
            </>
          )}
          {s.sign === "any" && (
            <>
              {!old && (
                <>
                  <Text v={f.url || ""} set={put("url")} ph="https://… (address of an MCP server)" on={start} />
                  <Text v={f.name || ""} set={put("name")} ph="Name (optional)" />
                </>
              )}
              <Text v={f.token || ""} set={put("token")} ph="Key (only if the service gives out keys)" secret />
              {/client ID/i.test(e) && (
                <>
                  <Text v={f.clientId || ""} set={put("clientId")} ph="Client ID" />
                  <Text v={f.clientSecret || ""} set={put("clientSecret")} ph="Client secret (if there is one)" secret />
                </>
              )}
            </>
          )}
          {e && <p class="need-t">{e}</p>}
        </>
      )}
    </Sheet>
  );
}
