// What it costs to go on with a long conversation, said before it happens. All shares are estimates: nobody publishes how the quota weighs
// tokens, so they are taken from what this Mac has used and what the readings of the account did meanwhile.
import { LONG } from "../core/calls.ts";
import type { Session, Trigger } from "../core/types.ts";
import { Btn, Info } from "./bits.tsx";
import { when } from "./format.ts";
import { Icon } from "./icons.tsx";
import { act, clock, mayAct, prefs, rpc } from "./store.ts";

export const tokens = (n: number) => `${Math.round(n / 1000).toLocaleString("en-US")}k`;
export const isLong = (s: Session) => s.ctxUsed >= LONG;
/** Will the provider probably have dropped it by then? */
const gone = (s: Session, at: number) => !!s.warm && s.warm < at;
const share = (s: Session) => (s.reread === undefined ? "" : s.reread < 1 ? "1% or less" : `about ${Math.round(s.reread)}%`);
/** "888k tokens, about 8% of a 5-hour window (estimate)" */
export const whole = (s: Session) => `${tokens(s.ctxUsed)} tokens${costs(s)}`;
/** ", about 8% of a 5-hour window (estimate)" */
const costs = (s: Session) => (share(s) ? `, ${share(s)} of a 5-hour window (estimate)` : "");
/** Above the message field: what the next message costs, and the cheaper way. It never holds anybody up. */
export function ColdHint({ s, anew }: { s: Session; anew: () => void }) {
  if (!isLong(s) || !gone(s, clock.value)) return null;
  return (
    <div class="limit cold">
      <Icon n="capacity" s={16} />
      <span>
        <b>{tokens(s.ctxUsed)} tokens, probably no longer in the cache.</b> A message here reads all of it again{costs(s)}.
      </span>
      <Btn
        sm
        icon="plus"
        title="The same agent goes on in a new session, from a hand-over that costs nothing. This one stays as it is"
        onClick={anew}
      >
        New session
      </Btn>
    </div>
  );
}
/** In which way a planned message goes into this session, and the other choice. */
export function Way({ s, t }: { s: Session; t: Trigger }) {
  const way = wayOf(s, t.dueAt, t.way);
  if (!way) return null;
  return (
    <Btn
      sm
      title={
        way === "new"
          ? `Read all ${tokens(s.ctxUsed)} tokens of this conversation again${costs(s)}`
          : "Go on in a new session, from a hand-over that costs nothing"
      }
      onClick={() => act(rpc("setWay", { id: t.id, way: way === "new" ? "here" : "new" }))}
    >
      {way === "new" ? "Here instead" : "New session instead"}
    </Btn>
  );
}
/** "new", "here" when the owner has said so although it is dear, or nothing: then there is no difference. */
export function wayOf(s: Session, at?: number | null, chosen?: "here" | "new"): "new" | "here" | null {
  if (!isLong(s) || (at && !gone(s, at))) return null;
  return chosen === "here" || (chosen !== "new" && prefs.value?.anew === false) ? "here" : "new";
}
export const wayText = (s: Session, way: "new" | "here" | null) =>
  way === "new"
    ? `, in a new session with a hand-over. Here ${tokens(s.ctxUsed)} tokens would be read again${costs(s)}`
    : way === "here"
      ? `, and reads ${tokens(s.ctxUsed)} tokens again${costs(s)}`
      : "";
/** In the details: how long the conversation is, until when it is cheap to go on, and what it costs after that. */
export function Load({ s }: { s: Session }) {
  if (!isLong(s) || !s.warm) return null;
  const cold = gone(s, clock.value),
    idle = s.status === "idle" && s.owner === "baton" && s.statusText !== "Usage limit reached";
  return (
    <p class="load">
      {cold ? (
        <>The cache has probably expired. The next message reads all of it again{costs(s)}.</>
      ) : (
        <>
          In the cache until about {when(s.warm).replace(/^at /, "")}. After that the next message reads all of it again{costs(s)}.
        </>
      )}
      <Info>
        The provider keeps a conversation ready for about an hour after its last step. Until then each step reads it at a small part of the
        price. The share is an estimate from your own use in the last weeks: how the quota weighs tokens is not published.
      </Info>
      {!cold && idle && mayAct.value && (
        <Btn sm title="The agent writes a summary and goes on from that" onClick={() => act(rpc("shrink", { uid: s.uid }))}>
          Summarize now
        </Btn>
      )}
    </p>
  );
}
/** On a question that has waited for long: the answer sets the whole conversation in motion again. */
export const LateNote = ({ s }: { s: Session }) =>
  isLong(s) && gone(s, clock.value) ? (
    <p class="late">
      This has waited for long. After your answer all {tokens(s.ctxUsed)} tokens are read again{costs(s)}.
    </p>
  ) : null;
