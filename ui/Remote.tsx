// Agents on the owner's other machines: where a new session works, and what a machine still needs before that is possible.
import { useState } from "preact/hooks";
import type { Machine } from "../core/machines/types.ts";
import type { There } from "../core/machines/agents.ts";
import { Badge, Btn, Empty, Menu, useOnce } from "./bits.tsx";
import { Sheet } from "./Dialogs.tsx";
import { base } from "./format.ts";
import { Icon } from "./icons.tsx";
import { accounts, machines, modal, rpc, sessions } from "./store.ts";
import { end, Term } from "./Terminal.tsx";

export const machineName = (id?: string) => (id ? machines.value.find((m) => m.id === id)?.name || id : "This Mac");
/** Machines on which Claude Code can work, and that can be reached now. */
const able = () => machines.value.filter((m) => m.can.agents && m.id !== "mac" && m.state !== "off");
/** Where it works: this Mac, or one of the others with a folder there. */
export function Where({ place, set }: { place: string; set: (p: string) => void }) {
  const l = able();
  if (!l.length && !place) return null;
  return (
    <Menu
      align="left"
      button={
        <button type="button" class="chip big" title="The machine on which the agent works">
          <Icon n="systems" s={14} />
          {machineName(place)}
        </button>
      }
      items={() => [
        { label: "This Mac", on: !place, run: () => set("") },
        ...l.map((m) => ({
          label: m.name,
          sub: m.state === "locked" ? "Waits for your login" : m.kind === "slurm" ? "Nothing is changed without your yes" : undefined,
          on: place === m.id,
          off: m.state === "locked",
          run: () => set(m.id),
        })),
      ]}
    />
  );
}
/** A folder on another machine: typed, or one in which an agent has worked there before. */
export function FolderThere({ place, cwd, set }: { place: string; cwd: string; set: (p: string) => void }) {
  const had = [...new Set([...sessions.value.values()].filter((s) => s.place === place).map((s) => s.cwd))].slice(0, 12);
  return (
    <>
      <input
        class="field path"
        value={cwd}
        spellcheck={false}
        placeholder={`Folder on ${machineName(place)}, for example ~/runs`}
        onInput={(e) => set((e.target as HTMLInputElement).value)}
      />
      {had.length > 0 && (
        <Menu
          button={<Btn sm kind="quiet" icon="folder" title="Folders used there before" />}
          items={() => had.map((d) => ({ label: base(d) || d, sub: d, on: d === cwd, run: () => set(d) }))}
        />
      )}
    </>
  );
}
/** What is missing before an agent can work on that machine, for the new-session sheet. */
export function Missing({ place, account }: { place: string; account?: string }) {
  const [t] = useOnce<There>(() => rpc("agentsThere", { id: place }), [place]);
  if (!t) return <p class="quiet">Looking whether Claude Code is there …</p>;
  const say = t.why
    ? t.why
    : !t.installed
      ? `Claude Code is not installed on ${machineName(place)} yet`
      : account && t.accounts[account] === "out"
        ? "This account is not signed in there yet"
        : account && t.accounts[account] === "other"
          ? "There somebody else is signed in as this account"
          : "";
  return say ? (
    <div class="limit">
      <Icon n="warn" s={16} />
      <span>{say}</span>
      <Btn sm onClick={() => (modal.value = { m: "agents", id: place })}>
        Set up
      </Btn>
    </div>
  ) : null;
}
/** Installed? Signed in? Both happen in a terminal, by the owner's hand. */
export function AgentsThere({ m }: { m: Machine }) {
  const [t, e, again] = useOnce<There>(() => rpc("agentsThere", { id: m.id }), [m.id]),
    [step, set] = useState("");
  if (step)
    return (
      <Term
        id={`setup-${m.id}`}
        full
        spec={{ machine: m.id, setup: step }}
        title={step === "install" ? "Claude Code" : accounts.value.find((a) => a.id === step)?.label || ""}
        hide={() => {
          end(`setup-${m.id}`);
          set("");
          again();
        }}
      />
    );
  if (e || t?.why) return <Empty icon="warn" title={e || t!.why!} />;
  if (!t)
    return (
      <div class="skel">
        <i />
        <i />
      </div>
    );
  return (
    <div class="there">
      <p class="quiet">
        Claude can work on {m.name} itself, in a folder there. It uses the login it has on that machine, which has to be the same account as
        on this Mac.{" "}
        {m.kind === "slurm" &&
          "The cluster is shared: there nothing is changed without your yes, only the research lead may submit jobs, and folders with closed results cannot be opened."}
      </p>
      <div class="toggle">
        <span>
          <b>Claude Code</b>
          <small>{t.installed ? `Installed${t.version ? `, version ${t.version}` : ""}` : "Not installed"}</small>
        </span>
        {!t.installed && <Btn onClick={() => set("install")}>Install …</Btn>}
      </div>
      {t.installed &&
        accounts.value
          .filter((a) => t.accounts[a.id])
          .map((a) => (
            <div class="toggle" key={a.id}>
              <span class="row">
                <Badge a={a.id} name />
                <small>
                  {{ in: "Signed in", out: "Not signed in", other: "Another account is signed in here than on this Mac" }[t.accounts[a.id]]}
                </small>
              </span>
              {t.accounts[a.id] !== "in" && <Btn onClick={() => set(a.id)}>Sign in …</Btn>}
            </div>
          ))}
    </div>
  );
}
export function AgentsSheet({ id }: { id: string }) {
  const m = machines.value.find((x) => x.id === id);
  return m ? (
    <Sheet wide title={`Agents on ${m.name}`}>
      <AgentsThere m={m} />
    </Sheet>
  ) : null;
}
