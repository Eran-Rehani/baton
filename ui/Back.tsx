// Going back to an earlier message: rewinds the session in place so the message can be written anew.
// On Claude's first message (no earlier point in the same session ID), starts a fresh session and moves the old one to the trash.
// If the owner wants (default on when available), Claude's edited files go back as well.
import { useState } from "preact/hooks";
import type { Rewound } from "../core/driver.ts";
import { Btn, Toggle, useOnce } from "./bits.tsx";
import { Sheet } from "./Dialogs.tsx";
import { base, plural } from "./format.ts";
import { acc, act, drafts, go, guarded, handed, isBusy, isPhone, modal, openSession, rpc, sessions, trOf } from "./store.ts";

export function BackTo({ uid, item, text }: { uid: string; item: string; text: string }) {
  const s = sessions.value.get(uid),
    claude = acc(s?.account || "")?.provider === "claude",
    busy = !!s && isBusy(s),
    ext = s?.owner === "external",
    tr = trOf(uid),
    first = !!tr && !tr.more && tr.items.find((x) => x.k === "user")?.id === item,
    replaces = claude && first,
    phoneBlocked = replaces && isPhone,
    canCheckFiles = claude && !busy && !isPhone && !ext,
    [files, setFiles] = useState(true),
    [going, setGoing] = useState(false),
    // What would change on the disk. Asked only where there is something to know, and never from the phone.
    [r, rErr] = useOnce<Rewound | null>(
      () => (canCheckFiles ? rpc("rewindFiles", { uid, item, dry: true }) : Promise.resolve(null)),
      [uid, item, busy],
    ),
    checking = canCheckFiles && r === null && !rErr,
    blocked = busy || ext || phoneBlocked;
  const run = async () => {
    setGoing(true);
    const done = await act(async () => {
      if (files && r?.can && r.files.length > 0) await rpc("rewindFiles", { uid, item, dry: false });
      return guarded((confirm) => rpc<{ uid: string; text: string; replaced?: boolean }>("backTo", { uid, item, confirm }));
    });
    setGoing(false);
    if (!done) return;
    const nextText = text || done.text;
    drafts.set(done.uid, { text: nextText, images: [] });
    if (done.uid === uid) handed.value = { uid, text: nextText };
    modal.value = null;
    if (done.uid !== uid) go({ v: "session", uid: done.uid });
    else openSession(uid, true);
  };
  return (
    <Sheet
      title="Go back to this message"
      sub={
        replaces
          ? "Claude Code cannot rewind before the first message. Baton will start a fresh session with the same settings and move this one to the trash."
          : "Messages from here on are removed from this session, and you can write this message anew."
      }
      foot={
        <>
          <span class="sp" />
          <Btn onClick={() => (modal.value = null)}>Cancel</Btn>
          <Btn kind="solid" busy={going || checking} disabled={blocked} onClick={run}>
            Go back here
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
      {busy && <p class="quiet">The agent is working. Wait for this turn to finish, or stop it first.</p>}
      {!busy && ext && <p class="quiet">This session is open in a terminal. Take it over first.</p>}
      {!busy && !ext && phoneBlocked && (
        <p class="quiet">
          Going back to the first message of a Claude session moves the old one to the trash, which can only be done on the Mac.
        </p>
      )}
    </Sheet>
  );
}
