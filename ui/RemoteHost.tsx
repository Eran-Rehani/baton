// The other Mac: where this window's sessions run, what happens while it cannot be reached, and pairing in both directions.
import { useEffect, useState } from "preact/hooks";
import { Btn, Info, Menu } from "./bits.tsx";
import { ago } from "./format.ts";
import { Icon } from "./icons.tsx";
import {
  act,
  begun,
  clock,
  drafts,
  go,
  home,
  hostInfo,
  isMacApp,
  isNative,
  isPhone,
  isRemote,
  modal,
  native,
  nativeJson,
  online,
  palette,
  phonesTick,
  ready,
  remoteShell,
  rpc,
  toast,
  version,
} from "./store.ts";

interface Door {
  on: boolean;
  ready: boolean;
  why: string;
  link: string;
  url: string;
  devices: { id: string; name: string; scope: "view" | "act" | "mac"; lastSeen: number; online: boolean }[];
}
const web = (url: string) => (isNative ? native("openUrl", { url }) : window.open(url, "_blank", "noopener"));
const change = (to: "remote" | "local") => nativeJson("remoteSwitch", { to });
/** Switching the door off from the other side of it leaves nobody there who could switch it on again. */
export const mayShut = (shut: () => void) =>
  isRemote.value
    ? (modal.value = {
        m: "confirm",
        title: `Turn off access to ${hostInfo.value?.name}?`,
        text: "This Mac loses its connection at once. It can only be turned on again there.",
        ok: "Turn off",
        danger: true,
        run: shut,
      })
    : shut();

/** At the foot of the side bar: which Mac this window shows. Absent on a Mac that is not paired to another one. */
export function HostPill() {
  const rs = remoteShell.value,
    there = isRemote.value;
  if (isPhone || (!there && !rs?.configured)) return null;
  const name = (there && hostInfo.value?.name) || rs?.remote?.name || "the other Mac",
    state = there
      ? `Your sessions run on ${name}`
      : rs?.revoked
        ? `Working on this Mac. ${name} has to be paired again`
        : rs?.hostOnline
          ? `Working on this Mac. ${name} can be reached`
          : `Working on this Mac. ${name} cannot be reached`;
  return (
    <Menu
      up
      align="left"
      button={
        <button type="button" class={`rh-pill ${there ? "on" : "fb"}`} title={state}>
          <i />
          <span>{there ? name : "This Mac"}</span>
        </button>
      }
      items={() => [
        there && { label: `Files on ${name}…`, icon: "folder", run: () => (modal.value = { m: "browse", path: home.value || "~" }) },
        there
          ? isMacApp && { label: "Work on this Mac", icon: "laptop", sub: "Your sessions there go on", run: () => change("local") }
          : !rs?.revoked && {
              label: `Connect to ${name}`,
              icon: "systems",
              sub: rs?.hostOnline ? "Can be reached" : "Cannot be reached now",
              run: () => change("remote"),
            },
        "-",
        { label: "Settings…", icon: "settings", run: () => go({ v: "settings" }) },
      ]}
    />
  );
}

/** The connection is lost: work here meanwhile? Or this Mac works alone and the other one is back: then the window changes by itself, unless
 * something was begun here or the owner has chosen this Mac. */
export function HostStatusBar() {
  const rs = remoteShell.value,
    [away, setAway] = useState(false),
    back = ready.value && !isPhone && isMacApp && !isRemote.value && !!rs?.configured && !rs.revoked && rs.hostOnline,
    free = back && !rs.preferLocal && !begun && !drafts.size && !modal.value && !palette.value;
  useEffect(() => {
    if (!back) setAway(false);
  }, [back]);
  useEffect(() => {
    if (!free) return;
    const t = setTimeout(() => !begun && !drafts.size && change("remote"), 600);
    return () => clearTimeout(t);
  }, [free]);
  if (ready.value && !online.value)
    return (
      <div class="lostbar">
        <span class="spin" />
        <span>Reconnecting{isRemote.value ? ` to ${hostInfo.value?.name}` : ""}</span>
        {isRemote.value && isMacApp && (
          <Btn sm onClick={() => change("local")}>
            Work on this Mac
          </Btn>
        )}
      </div>
    );
  if (!back || free || away || rs.preferLocal) return null;
  return (
    <div class="lostbar">
      <span>{rs.remote?.name} is back</span>
      <Btn sm onClick={() => change("remote")}>
        Connect
      </Btn>
      <Btn sm kind="quiet" icon="x" title="Stay on this Mac" onClick={() => setAway(true)} />
    </div>
  );
}

function MacCode({ url, stop }: { url: string; stop: () => void }) {
  const [c, set] = useState<{ code: string; until: number } | null>(null),
    left = c ? Math.max(0, Math.round((c.until - clock.value) / 1000)) : 0,
    show = () => act(rpc("pairStart", { scope: "mac" })).then((x) => x && set(x));
  useEffect(() => {
    show();
    return () => void rpc("pairCancel").catch(() => {});
  }, []);
  return (
    <div class="rh-code">
      <p>Enter both on the other Mac, under Settings › Devices › Another Mac:</p>
      <div class="row">
        <code>{url}</code>
        <Btn
          sm
          kind="quiet"
          icon="copy"
          title="Copy the address"
          onClick={() => navigator.clipboard.writeText(url).then(() => toast("Copied"))}
        />
      </div>
      <div class="pcode">{c && left ? `${c.code.slice(0, 4)} ${c.code.slice(4)}` : "–"}</div>
      <div class="row">
        <Btn sm onClick={() => (left ? stop() : show())}>
          {left ? "Cancel" : "New code"}
        </Btn>
        <span class="quiet">{left ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}` : ""}</span>
      </div>
    </div>
  );
}

/** Pairs this Mac to the one that holds the sessions. */
function Connect() {
  const [url, setUrl] = useState(""),
    [code, setCode] = useState(""),
    [busy, setBusy] = useState(false),
    [err, setErr] = useState(""),
    full = url.trim() && code.replace(/\D/g, "").length === 8;
  const pair = async () => {
    if (!full) return;
    setBusy(true);
    setErr("");
    const r = await nativeJson<{ ok?: boolean; error?: string }>("remotePair", { url: url.trim(), code: code.trim() });
    setBusy(false);
    if (!r?.ok) setErr(r?.error || "That did not work");
  };
  const enter = (e: KeyboardEvent) => e.key === "Enter" && pair();
  return (
    <div class="rh-connect">
      <div class="rh-form">
        <input
          class="field"
          placeholder="https://….ts.net"
          aria-label="Address of the other Mac"
          spellcheck={false}
          value={url}
          onInput={(e) => setUrl(e.currentTarget.value)}
          onKeyDown={enter}
        />
        <input
          class="field rh-cfield"
          placeholder="Code"
          aria-label="Code"
          inputMode="numeric"
          value={code}
          onInput={(e) => setCode(e.currentTarget.value)}
          onKeyDown={enter}
        />
        <Btn kind="solid" busy={busy} disabled={!full} onClick={pair}>
          Connect
        </Btn>
      </div>
      {err && <p class="need-t">{err}</p>}
    </div>
  );
}

export function RemoteHostSettings() {
  const rs = remoteShell.value,
    hi = hostInfo.value,
    [code, setCode] = useState(false),
    [busy, setBusy] = useState(false),
    [d, set] = useState<Door | null>(null);
  const macs = d?.devices.filter((x) => x.scope === "mac") || [],
    load = () =>
      rpc<Door>("phones").then(
        (x) =>
          set((old) => {
            if (old && x.devices.length > old.devices.length) setCode(false);
            return x;
          }),
        () => {},
      ),
    open = async () => {
      setBusy(true);
      const x = await act(rpc("phonesOn", { on: true }));
      if (x) set(x);
      setBusy(false);
      setCode(true);
    },
    pair = () =>
      d?.on
        ? setCode(true)
        : (modal.value = {
            m: "confirm",
            title: "Let your other devices reach this Mac?",
            text: "Only yours, through your own Tailscale network, and only after they were paired with a code. The switch is the same as for the iPhone.",
            ok: "Allow",
            run: () => void open(),
          });
  useEffect(() => {
    load();
    const t = setInterval(load, 6000);
    return () => clearInterval(t);
  }, [phonesTick.value]);
  const name = rs?.remote?.name;
  return (
    <section>
      <h2>
        Another Mac{" "}
        <Info>
          Your sessions, agents and files can live on a Mac that is always on, such as a Mac mini at home. This Mac then shows them from
          wherever you are, and you can close it while they work. If the other one cannot be reached, Baton works on this Mac until it is
          back.
        </Info>
      </h2>
      {isMacApp && rs?.configured && (
        <>
          <div class="dev">
            <Icon n="systems" s={18} />
            <div>
              <b>{name}</b>
              <small>
                {isRemote.value
                  ? "Your sessions run there"
                  : rs.revoked
                    ? "It does not know this Mac any more"
                    : rs.hostOnline
                      ? "Can be reached. You are working on this Mac"
                      : "Cannot be reached. You are working on this Mac"}
              </small>
            </div>
            {!rs.revoked && (
              <Btn sm onClick={() => change(isRemote.value ? "local" : "remote")}>
                {isRemote.value ? "Work on this Mac" : "Connect"}
              </Btn>
            )}
            <Btn
              sm
              kind="quiet"
              icon="x"
              title="Forget"
              onClick={() =>
                (modal.value = {
                  m: "confirm",
                  title: `Forget ${name}?`,
                  text: "Its sessions stay there and go on. What was planned on this Mac before it was paired is done here again, and there as well.",
                  ok: "Forget",
                  danger: true,
                  run: () => nativeJson("remoteForget"),
                })
              }
            />
          </div>
          {hi?.fallback && (
            <p class="quiet">
              Schedules from before the pairing, your phone and the second backup stay with {name}. They rest on this Mac.
            </p>
          )}
          {isRemote.value && rs.shellVersion !== version.value && (
            <p class="quiet">
              {name} has Baton {version.value}, this Mac {rs.shellVersion}. Update the older one when something does not work.
            </p>
          )}
        </>
      )}
      {isMacApp && !isRemote.value && (!rs?.configured || rs.revoked) && <Connect />}
      {d && !hi?.fallback && (
        <>
          {d.on && !d.ready && <p class="quiet">{d.why || "Starting"}</p>}
          {d.on && d.link && (
            <Btn sm onClick={() => web(d.link)}>
              Allow in Tailscale
            </Btn>
          )}
          {macs.map((x) => (
            <div class="dev" key={x.id}>
              <Icon n="laptop" s={18} />
              <div>
                <b>{x.name}</b>
                <small>{x.online ? "Connected" : `Seen ${ago(x.lastSeen)} ago`} · may do everything</small>
              </div>
              <Btn
                sm
                kind="quiet"
                icon="x"
                title="Remove"
                onClick={() =>
                  (modal.value = {
                    m: "confirm",
                    title: `Remove ${x.name}?`,
                    text: "It loses access at once and has to be paired again.",
                    ok: "Remove",
                    danger: true,
                    run: () => act(rpc("phoneRemove", { id: x.id })).then(load),
                  })
                }
              />
            </div>
          ))}
          {code && d.ready ? (
            <MacCode url={d.url} stop={() => setCode(false)} />
          ) : (
            <Btn icon="plus" busy={busy} onClick={pair}>
              Pair a Mac
            </Btn>
          )}
        </>
      )}
    </section>
  );
}
