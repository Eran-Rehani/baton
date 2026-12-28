// Settings › Agents › Local models: the programs on the owner's machines that run models, and what Baton should know about them.
import { useEffect, useState } from "preact/hooks";
import type { ServerView } from "../core/local/types.ts";
import type { Machine } from "../core/machines/types.ts";
import { Btn, Info, Menu } from "./bits.tsx";
import { plural } from "./format.ts";
import { Icon } from "./icons.tsx";
import { act, machines, modal, rpc, toast } from "./store.ts";

const ICON: Record<Machine["kind"], string> = { mac: "laptop", windows: "desktop", linux: "handheld", slurm: "cluster" };
const WINDOWS = [4, 8, 16, 32, 64, 128, 256].map((k) => k * 1024);
export function LocalModels() {
  const [l, set] = useState<ServerView[] | null>(null),
    [finding, setFinding] = useState(false),
    [adding, setAdding] = useState(false),
    load = () => rpc<ServerView[]>("modelServers").then(set, () => {});
  useEffect(() => {
    load();
    const t = setInterval(() => document.visibilityState === "visible" && load(), 3000);
    return () => clearInterval(t);
  }, []);
  if (!l) return null;
  const find = async () => {
    setFinding(true);
    const r = await act(rpc("modelServerFind"));
    if (r) toast(r.found ? `Found ${plural(r.found, "model server")}` : "Nothing new found");
    setFinding(false);
    load();
  };
  return (
    <section>
      <h2>
        Local models
        <Info>
          Agents on models that run on your own machines, with Ollama, LM Studio or another model server. What you say to them does not
          leave your machines. Baton asks a server only while you look here or work with it.
        </Info>
      </h2>
      {l.map((s) => (
        <Server key={s.id} s={s} load={load} />
      ))}
      {adding ? (
        <Add
          done={() => {
            setAdding(false);
            load();
          }}
        />
      ) : (
        <div class="row lm-b">
          <Btn icon="search" busy={finding} title="Looks on all your machines that are on" onClick={find}>
            Find
          </Btn>
          <Btn icon="plus" onClick={() => setAdding(true)}>
            Add
          </Btn>
        </div>
      )}
    </section>
  );
}
function Server({ s, load }: { s: ServerView; load: () => void }) {
  const [busy, setBusy] = useState(false),
    [edit, setEdit] = useState<"name" | "key" | null>(null),
    m = machines.value.find((x) => x.id === s.place),
    set = (p: any) => act(rpc("modelServerSet", { id: s.id, ...p })).then(load),
    // LM Studio and other servers may have loaded a model with a window of their own.
    fixed = s.kind === "openai" && s.models.length > 0 && s.models.every((x) => x.now);
  const start = async () => {
    setBusy(true);
    await act(rpc("modelServerStart", { id: s.id }));
    setBusy(false);
    load();
  };
  return (
    <div class="dev">
      <Icon n={m ? ICON[m.kind] : "systems"} s={18} />
      <div title={s.models.map((x) => x.name).join("\n")}>
        {edit ? (
          <input
            class="field"
            autoFocus
            type={edit === "key" ? "password" : "text"}
            placeholder={edit === "key" ? "Key, or nothing to remove it" : "Name"}
            defaultValue={edit === "name" ? s.name : ""}
            onBlur={() => setEdit(null)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                set({ [edit]: (e.target as HTMLInputElement).value });
                setEdit(null);
              }
              if (e.key === "Escape") {
                e.stopPropagation();
                setEdit(null);
              }
            }}
          />
        ) : (
          <>
            <b dir="auto">{s.name}</b>
            <small>
              {s.where}
              {s.state === "off" ? `, ${(s.why || "off").toLowerCase()}` : s.models.length ? `, ${plural(s.models.length, "model")}` : ""}
            </small>
          </>
        )}
      </div>
      {s.busy && s.state === "new" ? (
        <span class="spin" />
      ) : (
        <span class={`dot ${s.state === "on" ? "up" : "down"}`} title={s.state === "on" ? "Running" : s.why || "Not asked yet"} />
      )}
      {s.start && s.state === "off" && (
        <Btn sm busy={busy} onClick={start}>
          Start
        </Btn>
      )}
      <Menu
        button={<Btn kind="quiet" icon="more" title="More" />}
        items={() => [
          !fixed && { label: "Window (a larger one needs more memory there)", head: true },
          ...(fixed ? [] : WINDOWS.map((n) => ({ label: `${n / 1024}K`, on: n === s.ctx, run: () => set({ ctx: n }) }))),
          "-",
          { label: "Rename", icon: "edit", run: () => setEdit("name") },
          { label: s.key ? "Change the key" : "Set a key", icon: "lock", run: () => setEdit("key") },
          {
            label: "Remove",
            icon: "x",
            danger: true,
            run: () =>
              (modal.value = {
                m: "confirm",
                title: `Remove ${s.name}?`,
                text: "Only Baton forgets it. The models and your conversations stay.",
                ok: "Remove",
                danger: true,
                run: () => act(rpc("modelServerRemove", { id: s.id })).then(load),
              }),
          },
        ]}
      />
    </div>
  );
}
function Add({ done }: { done: () => void }) {
  const places = machines.value.filter((m) => m.kind !== "slurm"),
    [at, setAt] = useState(places[0]?.id || ""),
    [f, setF] = useState<Record<string, string>>({ port: "11434" }),
    [busy, setBusy] = useState(false),
    [e, err] = useState("");
  const field = (k: string, ph: string, type = "text") => (
    <input
      class="field"
      type={type}
      autocomplete="off"
      spellcheck={false}
      placeholder={ph}
      value={f[k] || ""}
      onInput={(x) => {
        const v = (x.target as HTMLInputElement).value;
        setF((o) => ({ ...o, [k]: v })); // two fields can be filled in before the next drawing
      }}
      onKeyDown={(x) => x.key === "Enter" && add()}
    />
  );
  const add = async () => {
    setBusy(true);
    err("");
    try {
      await rpc("modelServerAdd", { ...(at ? { place: at, port: f.port } : { address: f.address }), name: f.name, key: f.key });
      done();
    } catch (x: any) {
      err(x.message);
    }
    setBusy(false);
  };
  return (
    <div class="lm-add">
      <div class="row">
        <Menu
          align="left"
          button={
            <button type="button" class="chip big" title="Where it runs">
              {places.find((m) => m.id === at)?.name || "Address"}
            </button>
          }
          items={() => [
            ...places.map((m) => ({ label: m.name, icon: ICON[m.kind], on: m.id === at, run: () => setAt(m.id) })),
            "-",
            { label: "Address", sub: "In your own network", icon: "systems", on: !at, run: () => setAt("") },
          ]}
        />
        {at ? field("port", "Port") : field("address", "192.168.1.20:8080")}
      </div>
      <div class="row">
        {field("name", "Name (optional)")}
        {field("key", "Key (only if it wants one)", "password")}
      </div>
      {e && <p class="need-t">{e}</p>}
      <div class="row">
        <Btn kind="solid" busy={busy} disabled={at ? !f.port?.trim() : !f.address?.trim()} onClick={add}>
          Connect
        </Btn>
        <Btn onClick={done}>Cancel</Btn>
      </div>
    </div>
  );
}
