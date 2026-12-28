// What agents hear from Baton when the owner leaves and when they are back. Not in wording.ts, which the interface carries as well.
import { clip, clock } from "./util.ts";
import { KEEP } from "./wording.ts";

export const SLEEP_KEEP = KEEP + " Also keep the exact next step so you can continue smoothly after a pause without re-asking the user.";
/** An agent ends its last message with this when it needs no "go on" later. */
const NOTHING_LEFT = "Nothing left to do.",
  UNLESS = `If your whole task is finished, with nothing left for later, end your message with this line: ${NOTHING_LEFT}`;
export const saysDone = (end: string) => /nothing(?: is)? left to do\W*$/i.test(end);
export const SLEEP_WRAP = `[Baton: preparing for sleep]\n\nThe user is about to close the Mac. Finish your current step cleanly, leave files consistent, briefly state what is done and the exact next step, then stop. Do not start new tasks or subagents. Baton tells you to go on when the Mac is back. ${UNLESS}`;
export const sleepCountdownMsg = (atText: string, mins: number) =>
  `[Baton: leaving at ${atText}]\n\nThe user plans to close the Mac at ${atText} (in about ${mins} min). Finish what fits cleanly, leave files consistent, and avoid starting long new tasks or subagents. What is left goes on when the Mac is back. ${UNLESS}`;
/** The countdown was called off while it worked. */
export const SLEEP_STAYS = "[Baton: the user stays]\n\nThe Mac is not closed after all. Forget about the departure and go on as usual.";
/** "25 min", "2 h 5 min", "3 days" */
export const lasting = (ms: number) => {
  const m = Math.max(1, Math.round(ms / 60_000)),
    h = Math.floor(m / 60);
  return h >= 48 ? `${Math.round(h / 24)} days` : h ? `${h} h${m % 60 ? ` ${m % 60} min` : ""}` : `${m} min`;
};
/** What has happened to an agent between "I'm leaving" and now. */
export interface Pause {
  from: number;
  to: number;
  /** slept: the Mac did. closed: Baton was, and every process of an agent ended with it. lost: only the network was. stayed: nothing of that. */
  how: "slept" | "closed" | "lost" | "stayed";
  /** Cut off in the middle by the sleep itself. */ cut?: boolean;
  /** Ended its turn by itself when it was asked to. */ wrapped?: boolean;
  /** Stopped in the middle by Baton. Claude Code writes "interrupted by user" there. */ halted?: boolean;
  /** Commands of its that ended meanwhile. It was held before it could look, and nobody else tells it again. */ woke?: string[];
  /** Commands that it had left running. */ jobs?: string[];
  /** They have ended, because its process has. */ ended?: boolean;
  /** Its timers that came due meanwhile. */ due?: { at: number; text: string }[];
  /** Its timers that Baton keeps, because its process is gone. */ kept?: { at: number; text: string }[];
  /** What it had asked the owner, when the question was lost. */ asked?: string;
}
const list = (l: string[]) => l.map((x) => `\n  - ${clip(x.replace(/\s+/g, " "), 200)}`).join(""),
  timed = (l: { at: number; text: string }[]) => list(l.map((t) => `${clock(t.at)}${t.text ? `: ${t.text}` : ""}`));
/** "14:15", "Sunday at 14:15" */
const since = (t: number) => clock(t).replace(/^at /, "");
/** What an agent hears when it goes on: what has happened, what to look at first, and then to continue. */
export function sleepResumeMsg(p: Pause): string {
  const long = lasting(p.to - p.from),
    first = [
      p.asked &&
        `Baton was closed before the user had answered you, so your request is gone: ${clip(p.asked.replace(/\s+/g, " "), 300)}\n  Nothing was approved. Ask again if you still need it.`,
      p.cut && "Your last turn was cut off in the middle. Look at the state of files and commands before you build on it.",
      p.woke?.length &&
        `These background commands of yours have ended meanwhile. You were held before you could look at them, so see now what they have done:${list(p.woke)}`,
      p.halted &&
        !p.cut &&
        "Baton stopped your turn for the departure. The user has not objected to anything. A command that ran in that moment was cut off.",
      p.jobs?.length &&
        (p.ended
          ? `These background commands have ended with your process, unless they were detached. See how far they came:${list(p.jobs)}`
          : p.how === "slept"
            ? `These background commands stood still while the Mac slept, and their connections may be broken. See whether they still run:${list(p.jobs)}`
            : ""),
      p.due?.length && `These timers of yours came due meanwhile. Handle them now:${timed(p.due)}`,
      p.kept?.length &&
        `These timers of yours are kept by Baton, which tells you when they are due. Do not set them again:${timed(p.kept)}`,
      p.how === "slept" && "SSH and other connections from before may be dead.",
    ].filter(Boolean);
  return [
    "[Baton: back from sleep]",
    p.how === "closed"
      ? `Baton was closed for ${long} (since ${since(p.from)}) and is open again.`
      : p.how === "slept"
        ? `The Mac slept for ${long} (since ${since(p.from)}) and is back online.`
        : p.how === "lost"
          ? `Your connection broke off ${clock(p.from)}. The network is back.`
          : `The user has not left after all. You were paused for ${long}; the Mac did not sleep.`,
    first.length ? `Look at this first:\n${first.map((x) => `- ${x}`).join("\n")}` : "",
    `${first.length ? "Then go" : "Go"} on where you left off.${p.wrapped ? " If everything was finished already, start nothing new and say so in one line." : ""}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}
export const sleepTimerMsg = (atText: string, text: string, closed = false) =>
  `[Baton: overdue reminder from while the Mac was asleep]\n\nYou had set a timer for ${atText}${text ? `: ${text}` : ""}.\n\n${
    closed
      ? "It ended with your earlier process when Baton was closed, so Baton tells you instead."
      : "It could not run then, because the Mac was asleep or Baton was closed."
  } Handle it now.`;
