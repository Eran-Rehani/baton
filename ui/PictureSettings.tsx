// Settings › Tools › Pictures: the picture models on the PC, how pictures are made, and how long they are kept. In a session only model, shape and
// style can be chosen; everything else is here.
import { useEffect, useState } from "preact/hooks";
import type { CardView } from "../core/pictures/card.ts";
import { MODELS, SHAPES, STYLES, modelOf, styleOf, type PicPrefs, type Shape } from "../core/pictures/kinds.ts";
import { Btn, Info, Menu, Seg, Toggle } from "./bits.tsx";
import { plural, tilde } from "./format.ts";
import { Icon } from "./icons.tsx";
import { act, isNative, paints, pickFolderOnMac, prefs, rpc } from "./store.ts";

type View = CardView & { bytes: number; n: number };
const mb = (n: number) => (n < 1e9 ? `${Math.max(1, Math.round(n / 1e6))} MB` : `${(n / 1e9).toFixed(1)} GB`);
export function PictureSettings() {
  const [v, setV] = useState<View | null>(null),
    [busy, setBusy] = useState(false),
    p = prefs.value!.pictures,
    set = (x: Partial<PicPrefs>) => act(rpc("prefs", { pictures: { ...prefs.value!.pictures, ...x } })),
    server = async (what: "look" | "start" | "stop") => {
      if (what !== "look") setBusy(true);
      const r = await (what === "look"
        ? rpc<View>("pictureServer", { do: what }).catch(() => null)
        : act(rpc<View>("pictureServer", { do: what })));
      if (r) setV(r);
      setBusy(false);
    };
  useEffect(() => {
    if (paints.value) server("look");
  }, [paints.value]);
  if (!paints.value) return null;
  const pick = (label: string, items: () => any[]) => (
    <Menu
      button={
        <button type="button" class="chip big">
          {label}
          <Icon n="chev" s={10} c="r90" />
        </button>
      }
      items={items}
    />
  );
  return (
    <section>
      <h2>
        Pictures
        <Info>
          Pictures are made and changed by models on your PC. What you ask for goes only there. The agent of a session does not see your
          words or the pictures, unless you show it one.
        </Info>
      </h2>
      <div class="dev">
        <Icon n="desktop" s={18} />
        <div>
          <b>ComfyUI</b>
          <small>
            {!v
              ? "Looking at the PC"
              : v.state === "gone"
                ? v.why
                : `${v.place}, ${v.state === "on" ? `running${v.own ? "" : ", not started by Baton"}` : v.state === "busy" ? "starting" : "off. Baton starts it when you want a picture"}`}
          </small>
        </div>
        {!v || busy ? <span class="spin" /> : <span class={`dot ${v.state === "on" ? "up" : "down"}`} />}
        {v?.state === "off" && (
          <Btn sm busy={busy} onClick={() => server("start")}>
            Start
          </Btn>
        )}
        {v?.state === "on" && v.own && (
          <Btn sm busy={busy} onClick={() => server("stop")}>
            Stop
          </Btn>
        )}
        {v?.state === "gone" && (
          <Btn sm busy={busy} onClick={() => server("look")}>
            Look again
          </Btn>
        )}
      </div>
      {(["make", "change"] as const).map((k) => (
        <div class="toggle" key={k}>
          <span>
            <b>{k === "make" ? "Create with" : "Edit with"}</b>
            <small>{modelOf(p[k])?.note}</small>
          </span>
          {pick(modelOf(p[k])?.name || "Choose", () =>
            MODELS.filter((m) => m.does === k).map((m) => ({
              label: m.name,
              sub: m.note,
              on: m.id === p[k],
              run: () => set({ [k]: m.id }),
            })),
          )}
        </div>
      ))}
      <div class="toggle">
        <span>
          <b>Shape and size</b>
          <small>Large has four times as many pixels and takes about 45 s. Only Krea 2 can do that</small>
        </span>
        {pick(SHAPES[p.shape].name, () =>
          (Object.keys(SHAPES) as Shape[]).map((k) => ({ label: SHAPES[k].name, on: k === p.shape, run: () => set({ shape: k }) })),
        )}
        <Seg
          value={p.large ? "l" : "n"}
          options={[
            ["n", "Normal"],
            ["l", "Large"],
          ]}
          on={(x) => set({ large: x === "l" })}
        />
      </div>
      <div class="toggle">
        <span>
          <b>Style</b>
          <small>For Krea 2. You can change it for each picture</small>
        </span>
        {pick(styleOf(p.style)?.name || "None", () => [
          { label: "None", on: !p.style, run: () => set({ style: "" }) },
          "-",
          ...STYLES.map((s) => ({ label: s.name, on: s.id === p.style, run: () => set({ style: s.id }) })),
        ])}
        <Seg
          value={String(p.strength)}
          options={[
            ["0.5", "Light"],
            ["0.8", "Normal"],
            ["1.1", "Strong"],
          ]}
          on={(x) => set({ strength: +x })}
        />
      </div>
      <Toggle
        label="Let FLUX write out short descriptions"
        sub="A helper on the PC turns a few words into a full description. Takes about 6 s more"
        on={p.helper}
        set={(x) => set({ helper: x })}
      />
      <div class="toggle">
        <span>
          <b>End the picture server</b>
          <small>While it runs it holds the graphics card. Baton ends only a server that it has started itself</small>
        </span>
        <Seg
          value={String(p.idle)}
          options={[
            ["5", "After 5 min"],
            ["15", "15 min"],
            ["60", "1 hour"],
            ["0", "With Baton"],
          ]}
          on={(x) => set({ idle: +x })}
        />
      </div>
      <div class="toggle">
        <span>
          <b>Keep pictures</b>
          <small>
            {v?.n ? `${plural(v.n, "picture")}, ${mb(v.bytes)}. ` : ""}
            {p.keep
              ? "After that the files are deleted; what you asked for stays"
              : "They go with their session, and come back with it for 30 days"}
          </small>
        </span>
        <Seg
          value={String(p.keep)}
          options={[
            ["0", "With the session"],
            ["365", "1 year"],
            ["90", "90 days"],
          ]}
          on={(x) => set({ keep: +x })}
        />
      </div>
      <div class="toggle">
        <span>
          <b>A copy of each in a folder</b>
          <small>{p.folder ? tilde(p.folder) : "None. Baton keeps them in its own folder"}</small>
        </span>
        {p.folder && <Btn onClick={() => set({ folder: "" })}>None</Btn>}
        {isNative && (
          <Btn
            icon="folder"
            onClick={async () => {
              const f = await pickFolderOnMac(p.folder || "");
              if (f) set({ folder: f });
            }}
          >
            Choose
          </Btn>
        )}
      </div>
      <Toggle
        label="Agents may ask for pictures"
        sub="They get only a number. To see one, or to have it in the project, they ask you each time. Not for an account that you keep apart. Holds for agents that start from now on"
        on={p.agents}
        set={(x) => set({ agents: x })}
      />
      <Toggle
        label="Make pictures from the iPhone"
        sub="Looking at them is always possible there"
        on={p.phone}
        set={(x) => set({ phone: x })}
      />
    </section>
  );
}
