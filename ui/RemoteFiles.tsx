// What this Mac has no Finder and no Terminal for: files, folders and command lines of the other Mac (store.ts, `isRemote`).
import { useEffect, useMemo, useState } from "preact/hooks";
import type { BrowseDir, BrowseEntry } from "../core/types.ts";
import { Btn } from "./bits.tsx";
import { Sheet } from "./Dialogs.tsx";
import { ago, tilde } from "./format.ts";
import { Icon } from "./icons.tsx";
import { Term, end, type TermSpec } from "./Terminal.tsx";
import { acc, act, dirPicker, home, hostInfo, modal, openFileOnMac, rpc, saveDownloadOnMac, toast } from "./store.ts";

const size = (n: number) =>
  n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : n >= 1e3 ? `${Math.round(n / 1e3)} KB` : `${n} B`;

function Breadcrumbs({ path, onGo }: { path: string; onGo: (p: string) => void }) {
  const h = home.value,
    inHome = h && (path === h || path.startsWith(h + "/")),
    rel = inHome ? path.slice(h.length).replace(/^\/+/, "") : path.replace(/^\/+/, ""),
    parts = rel ? rel.split("/") : [];
  return (
    <div class="crumbs rf-crumbs">
      <button type="button" onClick={() => onGo(inHome ? h : "/")}>
        {inHome ? "~" : "/"}
      </button>
      {parts.map((part, i) => {
        const target = (inHome ? h : "") + "/" + parts.slice(0, i + 1).join("/");
        return (
          <>
            <span>/</span>
            <button type="button" key={target} onClick={() => onGo(target)}>
              {part}
            </button>
          </>
        );
      })}
    </div>
  );
}

/** The files of the other Mac. A click opens one here, or saves it if it is a program. */
export function RemoteFileBrowser({ path: start, highlight }: { path: string; highlight?: string }) {
  const [cur, setCur] = useState(start || home.value || "~"),
    [dir, setDir] = useState<BrowseDir | null>(null),
    [err, setErr] = useState(""),
    [busy, setBusy] = useState(false),
    [hidden, setHidden] = useState(false),
    [q, setQ] = useState("");

  const load = async (p: string, showHidden = hidden) => {
    setBusy(true);
    setErr("");
    try {
      const r = await rpc<BrowseDir>("browseDir", { path: p, showHidden });
      setDir(r);
      setCur(r.path);
    } catch (e: any) {
      setErr(e?.message || "Could not open folder");
    }
    setBusy(false);
  };
  useEffect(() => {
    load(cur, hidden);
  }, [hidden]);

  const host = hostInfo.value?.name || "the other Mac",
    items = (dir?.entries || []).filter((e) => !q.trim() || e.name.toLowerCase().includes(q.trim().toLowerCase()));

  const download = async (e: BrowseEntry) => {
    const saved = await saveDownloadOnMac(`/open-file?path=${encodeURIComponent(e.path)}`, e.name);
    if (saved) toast(`Saved ${e.name} to Downloads`);
  };

  return (
    <Sheet
      wide
      title={`Files on ${host}`}
      sub={dir ? tilde(dir.path) : tilde(cur)}
      foot={
        <>
          <Btn
            sm
            kind="quiet"
            onClick={() => {
              navigator.clipboard.writeText(dir?.path || cur).catch(() => {});
              toast("Path copied");
            }}
          >
            Copy path
          </Btn>
          <Btn sm kind="quiet" onClick={() => setHidden(!hidden)}>
            {hidden ? "Hide dotfiles" : "Show dotfiles"}
          </Btn>
          <span class="sp" />
          <Btn onClick={() => (modal.value = null)}>Close</Btn>
        </>
      }
    >
      <div class="rf-bar">
        <Btn sm kind="quiet" icon="back" title="Up" disabled={!dir?.parent || busy} onClick={() => dir?.parent && load(dir.parent)} />
        <Breadcrumbs path={dir?.path || cur} onGo={(p) => load(p)} />
        <input class="field rf-find" placeholder="Filter" value={q} onInput={(e) => setQ((e.target as HTMLInputElement).value)} />
      </div>
      {err ? (
        <p class="need-t">{err}</p>
      ) : busy && !dir ? (
        <span class="spin" />
      ) : (
        <div class="rf-list">
          {items.map((e) => (
            <div key={e.path} class={`file rf-row ${highlight === e.path ? "rf-hi" : ""}`}>
              <Icon n={e.isDir ? "folder" : "read"} s={14} />
              <button
                type="button"
                title={e.isDir ? e.path : e.mode === "open" ? `Open ${e.name} on this Mac` : `${e.name} (download to inspect)`}
                onClick={() => (e.isDir ? load(e.path) : e.mode === "open" ? openFileOnMac(e.path) : download(e))}
              >
                {e.name}
              </button>
              <span>{e.isDir ? "" : size(e.size)}</span>
              <time>{e.mtime ? ago(e.mtime) : ""}</time>
              {!e.isDir ? (
                <Btn sm kind="quiet" icon="download" title="Save to Downloads on this Mac" onClick={() => download(e)} />
              ) : (
                <span />
              )}
            </div>
          ))}
          {!items.length && <p class="quiet">Empty</p>}
        </div>
      )}
    </Sheet>
  );
}

/** Remote folder picker overlay (sits above open sheets like New Session or Merge). */
export function RemoteFolderPicker() {
  const pick = dirPicker.value;
  if (!pick) return null;
  return <FolderPickerInner start={pick.path} done={pick.done} />;
}

function FolderPickerInner({ start, done }: { start: string; done: (p: string | null) => void }) {
  const [cur, setCur] = useState(start || home.value || "~"),
    [dir, setDir] = useState<BrowseDir | null>(null),
    [err, setErr] = useState(""),
    [busy, setBusy] = useState(false),
    [making, setMaking] = useState(false),
    [newName, setNewName] = useState(""),
    [typed, setTyped] = useState(false),
    [manual, setManual] = useState(start || "");

  const close = (p: string | null) => {
    dirPicker.value = null;
    done(p);
  };
  const load = async (p: string) => {
    setBusy(true);
    setErr("");
    try {
      const r = await rpc<BrowseDir>("browseDir", { path: p, dirsOnly: true });
      setDir(r);
      setCur(r.path);
      setManual(r.path);
    } catch (e: any) {
      if (p !== (home.value || "~")) {
        load(home.value || "~");
        return;
      }
      setErr(e?.message || "Could not open folder");
    }
    setBusy(false);
  };
  useEffect(() => {
    load(cur);
  }, []);

  const create = async () => {
    if (!dir || !newName.trim()) return;
    const r = await act(rpc<{ path: string }>("makeDir", { parent: dir.path, name: newName.trim() }));
    if (r?.path) {
      setMaking(false);
      setNewName("");
      load(r.path);
    }
  };

  const host = hostInfo.value?.name || "the other Mac";
  return (
    <Sheet
      wide
      title={`Choose folder on ${host}`}
      sub={dir ? tilde(dir.path) : tilde(cur)}
      close={() => close(null)}
      foot={
        <>
          <Btn sm kind="quiet" icon="plus" onClick={() => setMaking(!making)}>
            New folder
          </Btn>
          <Btn sm kind="quiet" icon="edit" onClick={() => setTyped(!typed)}>
            {typed ? "Browse" : "Type path"}
          </Btn>
          <span class="sp" />
          <Btn onClick={() => close(null)}>Cancel</Btn>
          <Btn kind="solid" disabled={!dir} onClick={() => close(dir?.path || cur)}>
            Choose
          </Btn>
        </>
      }
    >
      <div class="rf-bar">
        <Btn sm kind="quiet" icon="back" title="Up" disabled={!dir?.parent || busy} onClick={() => dir?.parent && load(dir.parent)} />
        <Breadcrumbs path={dir?.path || cur} onGo={(p) => load(p)} />
        {home.value && (
          <Btn sm kind="quiet" onClick={() => load(home.value + "/workspace")}>
            workspace
          </Btn>
        )}
      </div>
      {typed && (
        <div class="row">
          <input
            class="field path"
            autoFocus
            value={manual}
            spellcheck={false}
            placeholder="~/workspace/…"
            onInput={(e) => setManual((e.target as HTMLInputElement).value)}
            onKeyDown={async (e) => {
              if (e.key === "Enter") {
                const r = await rpc("folder", { path: manual });
                if (r?.ok) load(r.path);
                else toast("That folder does not exist on " + host, "warn");
              }
            }}
          />
          <Btn
            sm
            onClick={async () => {
              const r = await rpc("folder", { path: manual });
              if (r?.ok) load(r.path);
              else toast("That folder does not exist on " + host, "warn");
            }}
          >
            Go
          </Btn>
        </div>
      )}
      {making && (
        <div class="row">
          <input
            class="field"
            autoFocus
            placeholder="New folder name"
            value={newName}
            onInput={(e) => setNewName((e.target as HTMLInputElement).value)}
            onKeyDown={(e) => e.key === "Enter" && create()}
          />
          <Btn sm kind="solid" disabled={!newName.trim()} onClick={create}>
            Create
          </Btn>
        </div>
      )}
      {err ? (
        <p class="need-t">{err}</p>
      ) : busy && !dir ? (
        <span class="spin" />
      ) : (
        <div class="rf-list">
          {(dir?.entries || []).map((e) => (
            <div key={e.path} class="file rf-row">
              <Icon n="folder" s={14} />
              <button type="button" onClick={() => load(e.path)}>
                {e.name}
              </button>
              <span />
              <time>{e.mtime ? ago(e.mtime) : ""}</time>
              <span />
            </div>
          ))}
          {dir && !dir.entries.length && <p class="quiet">No subfolders</p>}
        </div>
      )}
    </Sheet>
  );
}

/** *Open in Terminal* and *Sign in*, on the other Mac. */
export function CliTermSheet({ uid, account, cwd, title }: { uid?: string; account?: string; cwd?: string; title?: string }) {
  const host = hostInfo.value?.name || "the other Mac",
    spec: TermSpec = uid ? { resume: uid } : { signIn: account!, cwd: cwd || "~" },
    key = useMemo(() => `cli:${uid || account}:${Date.now()}`, [uid, account]), // one for as long as the sheet is open
    label = title || (uid ? `Terminal on ${host}` : `${acc(account || "")?.label || account} on ${host}`);
  useEffect(() => () => end(key), [key]); // nothing goes on there that nobody sees
  return (
    <Sheet
      wide
      title={label}
      foot={
        <>
          <span class="sp" />
          <Btn onClick={() => (modal.value = null)}>Close</Btn>
        </>
      }
    >
      <div class="rf-term">
        <Term id={key} spec={spec} title={label} full hide={() => (modal.value = null)} />
      </div>
    </Sheet>
  );
}
