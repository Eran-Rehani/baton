// Settings › Data › Backup: when the last copy was made, a second folder for it, and the way back.
import { useState } from "preact/hooks";
import { Btn, Menu, useOnce } from "./bits.tsx";
import { ago } from "./format.ts";
import { act, isNative, isRemote, modal, pickFolderOnMac, rpc, toast } from "./store.ts";

interface State {
  copies: { name: string; day: string; size: number }[];
  last: number | null;
  to: string | null;
  trouble: string;
}
export function Backup() {
  const [first, , again] = useOnce<State>(() => rpc("backup"), []),
    [now_, set] = useState<State | null>(null),
    s = now_ || first;
  if (!s) return null;
  const choose = async () => {
    const p = isNative || isRemote.value ? await pickFolderOnMac(s.to || "~") : prompt("Folder for the second copy", s.to || "~/");
    if (p) set((await act(rpc("backupTo", { path: p }))) || null);
  };
  return (
    <section>
      <h2>Backup</h2>
      <div class="toggle">
        <span>
          <b>Daily copy</b>
          <small>
            Pins, names, folders, notes, schedules, prompts, ideas and settings; conversations stay with the agents.{" "}
            {s.last ? `Last ${ago(s.last) === "now" ? "just now" : `${ago(s.last)} ago`}` : "None yet"}
          </small>
        </span>
        <Btn sm onClick={() => act(rpc("backupNow"), "Copied").then((x) => x && set(x))}>
          Copy now
        </Btn>
      </div>
      <div class="toggle">
        <span>
          <b>Second folder</b>
          <small class={s.trouble ? "need-t" : ""}>
            {s.trouble ||
              (s.to
                ? `Also in ${s.to}`
                : "The copy lies on this Mac only. A folder in Google Drive or on another disk also survives the Mac")}
          </small>
        </span>
        {s.to && (
          <Btn sm kind="quiet" onClick={() => act(rpc("backupTo", { path: null })).then((x) => x && set(x))}>
            None
          </Btn>
        )}
        <Btn sm onClick={choose}>
          {s.to ? "Change" : "Choose"}
        </Btn>
      </div>
      {s.copies.length > 0 && (
        <Menu
          align="left"
          button={
            <button type="button" class="tl">
              Put a copy back
            </button>
          }
          items={() =>
            s.copies.map((c) => ({
              label: c.day,
              sub: `${Math.max(1, Math.round(c.size / 1000))} KB`,
              run: () =>
                (modal.value = {
                  m: "confirm",
                  title: `Put back the copy of ${c.day}?`,
                  text: "Pins, names, folders, notes, schedules and the rest get the state of that day again. What was added since stays. Then Baton has to be opened again.",
                  ok: "Put back",
                  run: () =>
                    act(rpc("backupRestore", { name: c.name })).then((r) => {
                      if (r) toast(`${r.entries} entries put back. Quit Baton and open it again`, "warn");
                      again();
                    }),
                }),
            }))
          }
        />
      )}
    </section>
  );
}
