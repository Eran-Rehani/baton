// Pictures in a session: how one looks between the messages, the field in which one asks for it, and the large view with its versions. What is
// typed here goes to the owner's PC and to no agent; the core keeps it apart from the conversation (core/pictures/).
import { signal } from "@preact/signals";
import { memo } from "preact/compat";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { LONGEST, MODELS, SHAPES, STYLES, isOpen, modelOf, styleOf, type Picture, type Shape } from "../core/pictures/kinds.ts";
import type { Img, Session } from "../core/types.ts";
import { Btn, Menu } from "./bits.tsx";
import { span, time } from "./format.ts";
import { Icon } from "./icons.tsx";
import {
  acc,
  act,
  handed,
  isNative,
  isPhone,
  isRemote,
  mayAct,
  modal,
  nativeJson,
  paints,
  pictures,
  prefs,
  revealPathOnMac,
  rpc,
  saveDownloadOnMac,
  sessions,
  sure,
  toast,
  isMacApp,
} from "./store.ts";

export type Pic = Picture & { ts: number };
export const picsOf = (uid: string): Pic[] => pictures.value.get(uid) || [];
const src = (uid: string, n: number, small = false) => `/picture/${encodeURIComponent(uid)}/${n}${small ? "/s" : ""}`;
/** It can be looked at, or it will be there when its turn comes. */
const there = (p: Picture) => (p.state === "ok" && !p.gone) || isOpen(p);

// ---------------------------------------------------------------- what is being asked for
export interface PicDraft {
  text: string;
  /** The picture that the next message changes; null: a new one. */ from: number | null;
  model?: string;
  change?: string;
  shape?: Shape;
  style?: string;
}
/** Sessions whose message field asks for pictures right now. */
export const painting = signal<Map<string, PicDraft>>(new Map());
const setDraft = (uid: string, d: PicDraft | null) => {
  const m = new Map(painting.value);
  if (d) m.set(uid, d);
  else m.delete(uid);
  painting.value = m;
};
/** What was set when the field was closed comes back with it. */
const before = new Map<string, PicDraft>();
export function paint(uid: string, from?: number) {
  const newest = picsOf(uid).filter(there).at(-1)?.n ?? null;
  setDraft(uid, { text: "", ...before.get(uid), ...painting.value.get(uid), from: from ?? newest });
}
export function stopPainting(uid: string) {
  const d = painting.value.get(uid);
  if (d) before.set(uid, d);
  setDraft(uid, null);
}
export const togglePainting = (uid: string) => (painting.value.has(uid) ? stopPainting(uid) : paint(uid));

/** A photo as the PC should get it: upright, not larger than needed, and without what a camera has written into it. */
async function upright(blob: Blob, max = 2048): Promise<Blob> {
  const url = URL.createObjectURL(blob),
    i = new Image();
  try {
    i.src = url;
    await i.decode();
    const k = Math.min(1, max / Math.max(i.naturalWidth, i.naturalHeight)),
      c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(i.naturalWidth * k));
    c.height = Math.max(1, Math.round(i.naturalHeight * k));
    c.getContext("2d")!.drawImage(i, 0, 0, c.width, c.height);
    return await new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("empty"))), "image/png"));
  } finally {
    URL.revokeObjectURL(url);
  }
}
/** Pictures of the owner join those of the session, and the next message changes the last of them. */
export async function bring(uid: string, l: { blob: Blob; name: string }[]) {
  const priv = !!sessions.value.get(uid)?.private;
  let n: number | undefined;
  for (const x of l)
    try {
      const r = await fetch("/upload", {
          method: "POST",
          headers: { "content-type": "image/png", "x-name": encodeURIComponent(x.name), ...(priv ? { "x-private": "1" } : {}) },
          body: await upright(x.blob),
        }),
        j = await r.json();
      if (j.error) throw new Error(j.error);
      n = await rpc<number>("pictureOwn", { uid, image: j });
    } catch (e: any) {
      toast(`${x.name}: ${e?.message && e.name === "Error" ? e.message : "this is not a picture that can be read"}`, "error");
    }
  if (n) paint(uid, n);
}
/** A picture that stands somewhere in the conversation: attached, or shown by a tool. */
export const bringFrom = (uid: string, url: string) =>
  act(async () => {
    const r = await fetch(url);
    if (!r.ok) throw new Error("This picture is not there any more");
    await bring(uid, [{ blob: await r.blob(), name: "Picture from the conversation" }]);
    modal.value = null;
  });

// ---------------------------------------------------------------- the field
const Chip = ({ children, title }: { children: any; title: string }) => (
  <button type="button" class="chip" title={title}>
    {children}
  </button>
);
/** Model, shape and style of a new picture, or the model that changes one. Also in the sheet for a new session. */
export function Choices({ d, set, up = true }: { d: PicDraft; set: (x: Partial<PicDraft>) => void; up?: boolean }) {
  const p = prefs.value!.pictures,
    edit = d.from !== null,
    id = edit ? (d.change ?? p.change) : (d.model ?? p.make),
    m = modelOf(id),
    shape = d.shape ?? p.shape,
    style = d.style ?? p.style;
  return (
    <>
      <Menu
        up={up}
        align="left"
        cls="models"
        button={<Chip title="Model on your PC">{m?.name}</Chip>}
        items={() =>
          MODELS.filter((x) => x.does === (edit ? "change" : "make")).map((x) => ({
            label: x.name,
            sub: x.note,
            on: x.id === id,
            run: () => set(edit ? { change: x.id } : { model: x.id }),
          }))
        }
      />
      {!edit && (
        <Menu
          up={up}
          align="left"
          button={<Chip title="Shape">{SHAPES[shape].name}</Chip>}
          items={() =>
            (Object.keys(SHAPES) as Shape[]).map((k) => ({ label: SHAPES[k].name, on: k === shape, run: () => set({ shape: k }) }))
          }
        />
      )}
      {!edit && m?.styles && (
        <Menu
          up={up}
          align="left"
          button={<Chip title="Style">{styleOf(style)?.name || "No style"}</Chip>}
          items={() => [
            { label: "No style", on: !style, run: () => set({ style: "" }) },
            "-",
            ...STYLES.map((s) => ({ label: s.name, on: s.id === style, run: () => set({ style: s.id }) })),
          ]}
        />
      )}
    </>
  );
}
/** Every version, the newest last. The marked one is what the next message changes. */
function Strip({ uid, on, set }: { uid: string; on: number | null; set?: (n: number | null) => void }) {
  const l = picsOf(uid).filter(there),
    ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => ref.current?.querySelector(".on")?.scrollIntoView({ block: "nearest", inline: "center" }), [on, l.length]);
  if (!l.length) return null;
  return (
    <div class="px-s" ref={ref} role="listbox" aria-label="Pictures of this session">
      {set && (
        <button
          type="button"
          role="option"
          aria-selected={on === null}
          class={`nu ${on === null ? "on" : ""}`}
          title="A new picture"
          onClick={() => set(null)}
        >
          <Icon n="plus" s={16} />
        </button>
      )}
      {l.map((p) => (
        <button
          type="button"
          role="option"
          key={p.id}
          aria-selected={p.n === on}
          class={p.n === on ? "on" : ""}
          title={p.text || `Picture ${p.n}`}
          onClick={() => (set ? set(p.n) : (modal.value = { m: "picture", uid, n: p.n }))}
        >
          {p.state === "ok" ? <img src={src(uid, p.n, true)} alt="" loading="lazy" /> : <span class="spin" />}
          <i>{p.n}</i>
        </button>
      ))}
    </div>
  );
}
/** Takes the place of the message field while pictures are asked for. */
export function PictureField({ s, quiet }: { s: Session; quiet?: boolean }) {
  const uid = s.uid,
    d = painting.value.get(uid)!,
    ref = useRef<HTMLTextAreaElement>(null),
    [busy, setBusy] = useState(false),
    [over, setOver] = useState(false),
    from = d.from !== null && picsOf(uid).some((p) => p.n === d.from && there(p)) ? d.from : null,
    set = (x: Partial<PicDraft>) => setDraft(uid, { ...painting.value.get(uid)!, ...x });
  useEffect(() => {
    if (!quiet && !isPhone) ref.current?.focus({ preventScroll: true });
  }, [from]);
  useLayoutEffect(() => {
    const e = ref.current;
    if (!e) return;
    const top = e.scrollTop;
    e.style.height = "0";
    e.style.height = `${Math.min(260, e.scrollHeight)}px`;
    if (top) e.scrollTop = top;
  }, [d.text]);
  const send = async () => {
    const text = d.text.trim();
    if (!text || busy) return;
    setBusy(true);
    try {
      const p = prefs.value!.pictures,
        n = await rpc<number>("pictureMake", {
          uid,
          text,
          ...(from === null
            ? { how: "new", model: d.model ?? p.make, shape: d.shape ?? p.shape, style: d.style ?? p.style }
            : { how: "edit", from, model: d.change ?? p.change }),
        });
      if (painting.value.has(uid)) set({ text: "", from: n });
    } catch (e: any) {
      toast(e.message, "error");
    }
    setBusy(false);
  };
  const add = (f: File[]) => {
    const l = f.filter((x) => x.type.startsWith("image/") || /\.(heic|heif)$/i.test(x.name));
    if (l.length)
      act(
        bring(
          uid,
          l.map((x) => ({ blob: x, name: x.name })),
        ),
      );
    else if (f.length) toast("Only pictures can be added here", "warn");
  };
  const agent = acc(s.account)?.label || "the agent";
  return (
    <div class="comp-w">
      <Strip uid={uid} on={from} set={(n) => set({ from: n })} />
      <div
        class={`comp px-c ${over ? "over" : ""}`}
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
        <div class="px-h">
          <Icon n="lock" s={12} />
          <span>{s.account === "local" ? "Goes to the picture models on your PC" : `Goes to your PC. ${agent} does not see it`}</span>
          <span class="sp" />
          <Btn sm kind="quiet" icon="x" title={`Back to the message field${isPhone ? "" : " (Esc)"}`} onClick={() => stopPainting(uid)} />
        </div>
        <div class="editor">
          <textarea
            ref={ref}
            rows={1}
            value={d.text}
            maxLength={LONGEST}
            dir="auto"
            spellcheck={true}
            aria-label={from === null ? "Description of the picture" : `Change to picture ${from}`}
            placeholder={from === null ? "Describe a picture" : `What should change in picture ${from}?`}
            onInput={(e) => set({ text: (e.target as HTMLTextAreaElement).value })}
            onKeyDown={(e) => {
              if (e.isComposing) return;
              if (e.key === "Enter" && !e.shiftKey && !isPhone) {
                e.preventDefault();
                send();
              }
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                stopPainting(uid);
              }
            }}
            onPaste={(e) => {
              const f = [...(e.clipboardData?.files || [])];
              if (!f.length) return;
              e.preventDefault();
              add(f);
            }}
          />
        </div>
        <div class="comp-f">
          <div class="comp-c">
            <Choices d={{ ...d, from }} set={set} />
          </div>
          <span class="sp" />
          <label class="btn quiet sm io" title="Change a picture of your own">
            <Icon n="clip" s={14} />
            <input
              type="file"
              accept="image/*"
              multiple
              hidden
              onChange={(e) => {
                const i = e.target as HTMLInputElement;
                add([...(i.files || [])]);
                i.value = "";
              }}
            />
          </label>
          <button
            type="button"
            class="go"
            title={from === null ? "Make it (⏎)" : "Change it (⏎)"}
            disabled={!d.text.trim() || busy}
            onClick={send}
          >
            <Icon n="send" s={16} />
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- one picture
const again = (uid: string, n: number, how: "again" | "vary") =>
  act(async () => {
    const to = await rpc<number>("pictureMake", { uid, how, from: n });
    if (painting.value.has(uid)) setDraft(uid, { ...painting.value.get(uid)!, from: to });
    if (modal.value?.m === "picture") modal.value = null;
  });
const edit = (uid: string, n: number) => {
  modal.value = null;
  paint(uid, n);
};
/** On the Mac into a folder; on the phone what the phone itself offers, for example its photos. */
async function save(uid: string, p: Pic) {
  if (!isPhone) {
    if (isRemote.value) {
      const name = `Picture ${p.n}.png`,
        saved = await saveDownloadOnMac(src(uid, p.n), name);
      if (saved) toast(`Saved as “${name}”`);
      return;
    }
    const f = await act(rpc<string>("pictureSave", { uid, n: p.n }));
    if (f) toast(`Saved as “${f.slice(f.lastIndexOf("/") + 1)}”`, "info", { label: "Show", run: () => revealPathOnMac(f) });
    return;
  }
  const b = await (await fetch(src(uid, p.n))).blob(),
    files = [new File([b], `Picture ${p.n}.png`, { type: "image/png" })];
  if (navigator.canShare?.({ files })) await navigator.share({ files }).catch(() => {});
  else toast("This phone cannot share it from here", "warn");
}
async function copy(uid: string, p: Pic) {
  try {
    if (isNative && (isRemote.value || !isMacApp)) {
      const r = await nativeJson<{ ok?: boolean; error?: string }>("copyRemotePicture", { url: src(uid, p.n) });
      if (r?.error) throw new Error(r.error);
    } else if (!isPhone && !isRemote.value) {
      await rpc("pictureCopy", { uid, n: p.n });
    } else {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": fetch(src(uid, p.n)).then((r) => r.blob()) })]);
    }
    toast("Copied");
  } catch (e: any) {
    toast(e.message || "The picture could not be copied", "error");
  }
}
const more = (uid: string, p: Pic) => {
  const s = sessions.value.get(uid),
    a = acc(s?.account || "");
  return [
    // The company's account gets no pictures from here.
    !!a &&
      a.group !== "institutional" &&
      p.state === "ok" && {
        label: `Show it to ${a.label}`,
        sub: a.provider === "local" ? undefined : "It goes into your message, and with that to its maker",
        icon: "eye",
        run: () =>
          act(async () => {
            handed.value = { uid, images: [await rpc<Img>("pictureGive", { uid, n: p.n })] };
            modal.value = null;
            stopPainting(uid);
          }),
      },
    !isPhone &&
      !!s &&
      !s.place &&
      p.state === "ok" && {
        label: s.private ? "Put in temporary folder" : "Put it into the project",
        sub: s.private ? "Wiped when you end this private session" : "Its agents can open every file there",
        icon: "folder",
        run: () =>
          act(async () => {
            const f = await rpc<string>("pictureInto", { uid, n: p.n });
            toast(
              s.private
                ? `“${f.slice(f.lastIndexOf("/") + 1)}” is in the temporary folder`
                : `“${f.slice(f.lastIndexOf("/") + 1)}” is in the folder of the project`,
              "info",
              s.private ? undefined : { label: "Show", run: () => revealPathOnMac(f) },
            );
          }),
      },
    !isPhone && {
      label: "Delete picture",
      icon: "trash",
      danger: true,
      run: async () => {
        if (await sure(`Delete picture ${p.n}?`, "It is gone for good. Versions that were made from it stay.", "Delete", true)) {
          modal.value = null;
          act(rpc("pictureDrop", { uid, n: p.n }));
        }
      },
    },
  ];
};
const facts = (p: Pic, short = false) =>
  [
    p.how === "own" ? p.text || "Your picture" : "",
    p.how === "vary" ? `varies ${p.from}` : p.from ? `from ${p.from}` : "",
    modelOf(p.model)?.name,
    p.style && !short ? styleOf(p.style)?.name : "",
    p.ms ? span(p.ms) : "",
  ]
    .filter(Boolean)
    .join(", ");
/** What stands between the messages: the request, and the picture or what one waits for. */
export const PictureCard = memo(function PictureCard({ uid, p }: { uid: string; p: Pic }) {
  const may = mayAct.value && (!isPhone || !!prefs.value?.pictures.phone),
    call = (m: string, x: any = {}) => act(rpc(m, { uid, n: p.n, ...x })),
    asked = p.how !== "own" && p.how !== "vary" && !p.same && !p.by;
  return (
    <div class="px" data-id={p.id}>
      {asked && (
        <div class="user">
          <div class="bub" dir="auto">
            <span class="px-l" title="This went to your PC and to no agent">
              <Icon n="picture" s={13} />
            </span>
            <div class="ut">{p.text}</div>
          </div>
          <div class="um">
            <time title={new Date(p.at).toLocaleString("en-GB")}>{time(p.at)}</time>
          </div>
        </div>
      )}
      {p.by && (
        <p class="px-by" dir="auto">
          <Icon n="picture" s={13} /> {p.by} asked for “{p.text}”
        </p>
      )}
      {isOpen(p) ? (
        <div class="px-w" role="status">
          {(p.done || []).map((x) => (
            <div key={x} class="st">
              <Icon n="check" s={14} />
              {x}
            </div>
          ))}
          <div class="st cur">
            <span class="spin" />
            <span>
              {p.say || (p.state === "wait" ? "Waiting for the picture before it" : "Working")}
              {p.step ? `, step ${p.step[0]} of ${p.step[1]}` : ""}
            </span>
          </div>
          <div class="bar-t">
            <i style={{ width: `${p.step ? (100 * p.step[0]) / p.step[1] : 0}%` }} />
          </div>
          <div class="ft">
            <span>{p.how === "own" ? "" : `Picture ${p.n}, ${facts(p)}`}</span>
            {may && (
              <Btn sm onClick={() => call("pictureStop")}>
                Stop
              </Btn>
            )}
          </div>
        </div>
      ) : p.state === "ask" ? (
        <div class="px-a">
          <header>
            <Icon n="warn" s={16} />
            <b>The graphics card of the PC is in use</b>
          </header>
          <p>{p.say}</p>
          {may && (
            <footer>
              <Btn sm kind="solid" onClick={() => call("pictureStop")}>
                Not now
              </Btn>
              <Btn sm onClick={() => call("pictureRetry", { anyway: true })}>
                Try anyway
              </Btn>
            </footer>
          )}
        </div>
      ) : p.state !== "ok" || p.gone ? (
        <div class={`limit ${p.state === "err" ? "" : "px-q"}`}>
          <Icon n={p.state === "err" ? "warn" : "picture"} s={16} />
          <span>{p.gone ? `Picture ${p.n} was deleted after the time that you have set` : p.state === "stop" ? "Stopped" : p.say}</span>
          {may && !p.gone && (
            <Btn sm icon="refresh" onClick={() => call("pictureRetry")}>
              Try again
            </Btn>
          )}
          {!isPhone && mayAct.value && <Menu button={<Btn sm kind="quiet" icon="more" title="More" />} items={() => more(uid, p)} />}
        </div>
      ) : (
        <div class="px-p">
          <img
            src={src(uid, p.n, true)}
            alt={p.text || `Picture ${p.n}`}
            width={p.w}
            height={p.h}
            loading="lazy"
            onClick={() => (modal.value = { m: "picture", uid, n: p.n })}
          />
          <div class="px-f">
            <b>{p.n}</b>
            <span class="px-i" title={facts(p)}>
              {facts(p, true)}
            </span>
            {may && (
              <Btn sm kind="quiet" icon="edit" title="Say what should change" onClick={() => edit(uid, p.n)}>
                Edit
              </Btn>
            )}
            {may && p.how !== "own" && (
              <Btn sm kind="quiet" icon="refresh" title="The same request once more" onClick={() => again(uid, p.n, "again")}>
                Again
              </Btn>
            )}
            {may && (
              <Btn sm kind="quiet" icon="spark" title="A little different" onClick={() => again(uid, p.n, "vary")}>
                Vary
              </Btn>
            )}
            <Btn sm kind="quiet" icon="download" title={isPhone ? "Share or save" : "Save"} onClick={() => act(save(uid, p))} />
            {!isPhone && <Btn sm kind="quiet" icon="copy" title="Copy" onClick={() => copy(uid, p)} />}
            {mayAct.value && <Menu button={<Btn sm kind="quiet" icon="more" title="More" />} items={() => more(uid, p)} />}
          </div>
        </div>
      )}
    </div>
  );
});

// ---------------------------------------------------------------- large
/** One picture as large as the window, with all versions below it. The arrows change it in place, so that a difference can be seen at once. */
export function Large({ uid, n }: { uid: string; n: number }) {
  const l = picsOf(uid).filter((p) => p.state === "ok" && !p.gone),
    i = l.findIndex((p) => p.n === n),
    p = l[i],
    off = () => (modal.value = null),
    to = (d: number) => l[i + d] && (modal.value = { m: "picture", uid, n: l[i + d].n }),
    may = mayAct.value && (!isPhone || !!prefs.value?.pictures.phone);
  // Before the first drawing: a key that comes right after the click is meant for this as well.
  useLayoutEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (!["ArrowLeft", "ArrowRight", "Escape"].includes(e.key) || document.querySelector(".pop:not(.out)")) return;
      // Nothing behind it hears of the key: there Escape would stop the agent.
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") off();
      else to(e.key === "ArrowLeft" ? -1 : 1);
    };
    document.addEventListener("keydown", k, true);
    // The neighbours are there before one asks for them.
    for (const x of [l[i - 1], l[i + 1]]) if (x) new Image().src = src(uid, x.n);
    return () => document.removeEventListener("keydown", k, true);
  }, [n, l.length]);
  useEffect(() => {
    if (!p) off();
  }, [!p]);
  if (!p) return null;
  return (
    <div class="px-big" role="dialog" aria-label={`Picture ${p.n}`} tabIndex={-1} onClick={(e) => e.target === e.currentTarget && off()}>
      <header>
        <b>{p.n}</b>
        <span class="px-i">{[facts(p), p.w && `${p.w} × ${p.h}`].filter(Boolean).join(", ")}</span>
        <span class="sp" />
        {may && (
          <Btn icon="edit" title="Say what should change" onClick={() => edit(uid, p.n)}>
            Edit
          </Btn>
        )}
        {may && p.how !== "own" && !isPhone && (
          <Btn icon="refresh" title="The same request once more" onClick={() => again(uid, p.n, "again")}>
            Again
          </Btn>
        )}
        {may && !isPhone && (
          <Btn icon="spark" title="A little different" onClick={() => again(uid, p.n, "vary")}>
            Vary
          </Btn>
        )}
        <Btn icon="download" title={isPhone ? "Share or save" : "Save"} onClick={() => act(save(uid, p))}>
          {isPhone ? "" : "Save"}
        </Btn>
        {!isPhone && (
          <Btn icon="copy" onClick={() => copy(uid, p)}>
            Copy
          </Btn>
        )}
        <Btn kind="quiet" icon="x" title="Close (Esc)" onClick={off} />
      </header>
      <div class="mid" onClick={(e) => e.target === e.currentTarget && off()}>
        <button type="button" title="Version before (←)" disabled={i < 1} onClick={() => to(-1)}>
          <Icon n="back" s={16} />
        </button>
        <img src={src(uid, p.n)} alt={p.text || `Picture ${p.n}`} />
        <button type="button" title="Next version (→)" disabled={i > l.length - 2} onClick={() => to(1)}>
          <Icon n="fwd" s={16} />
        </button>
      </div>
      {p.how !== "own" && p.text && (
        <p dir="auto" title={p.text}>
          {p.text}
        </p>
      )}
      <Strip uid={uid} on={p.n} />
    </div>
  );
}
/** A picture that was attached, or that a tool has shown. */
export function Plain({ at, uid }: { at: string; uid?: string }) {
  const may = !!uid && paints.value && mayAct.value && (!isPhone || !!prefs.value?.pictures.phone);
  return (
    <div class="veil img" onClick={() => (modal.value = null)}>
      <img src={at} />
      {may && (
        <Btn
          kind="solid"
          icon="picture"
          title="It joins the pictures of this session. No agent sees what is made of it"
          onClick={(e: MouseEvent) => {
            e.stopPropagation();
            bringFrom(uid!, at);
          }}
        >
          Change it on your PC
        </Btn>
      )}
    </div>
  );
}
