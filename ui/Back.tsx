// Going back to an earlier message: a copy of the conversation ends before it, and the message can be written anew. If the owner wants, the
// files go back as well, as far as Claude Code has kept copies of them.
import { useState } from "preact/hooks";
import type { Rewound } from "../core/driver.ts";
import { Btn, Toggle, useOnce } from "./bits.tsx";
import { Sheet } from "./Dialogs.tsx";
import { base, plural } from "./format.ts";
import { acc, act, drafts, go, guarded, isBusy, isPhone, modal, rpc, sessions } from "./store.ts";

export function BackTo({ uid, item, text }: { uid: string; item: string; text: string }) {
  const s = sessions.value.get(uid),
    claude = acc(s?.account || "")?.provider === "claude",
    busy = !!s && isBusy(s),
    [files, setFiles] = useState(false),
    [going, setGoing] = useState(false),
    // What would change on the disk. Asked only where there is something to know, and never from the phone.
    [r] = useOnce<Rewound | null>(
      () => (claude && !busy && !isPhone && s?.owner !== "external" ? rpc("rewindFiles", { uid, item, dry: true }) : Promise.resolve(null)),
      [uid, item, busy],
    );
  const run = async () => {
    setGoing(true);
    const done = await act(async () => {
      if (files && r?.can) await rpc("rewindFiles", { uid, item, dry: false });
      return guarded((confirm) => rpc<{ uid: string; text: string }>("backTo", { uid, item, confirm }));
    });
    setGoing(false);
    if (!done) return;
    drafts.set(done.uid, { text: text || done.text, images: [] });
    modal.value = null;
    go({ v: "session", uid: done.uid });
  };
  return (
    <Sheet
      title="Go back to this message"
      sub="A copy of the conversation ends before it, and you can write the message anew. This session stays as it is."
      foot={
        <>
          <span class="sp" />
          <Btn onClick={() => (modal.value = null)}>Cancel</Btn>
          <Btn kind="solid" busy={going} onClick={run}>
            Continue from here
          </Btn>
        </>
      }
    >
      <blockquote class="cited" dir="auto">
        {text}
      </blockquote>
      {r?.can && r.files.length > 0 && (
        <Toggle
          label="Put the files back as they were then"
          sub={
            <span title={r.files.join("\n")}>
              {plural(r.files.length, "file")}: {r.files.slice(0, 4).map(base).join(", ")}
              {r.files.length > 4 ? " …" : ""} (+{r.add} −{r.del}). Only what Claude edited itself; what commands have changed stays.
            </span>
          }
          on={files}
          set={setFiles}
        />
      )}
      {claude && busy && <p class="quiet">The agent is working. The files can be put back when it has finished.</p>}
    </Sheet>
  );
}
