// How a notice reads. One place for the Mac, the phone and the list on the Now page, so that they never say different things.
import type { Item, Pending } from "./types.ts";

/** The first line of what Baton or another agent writes into a session. The interface shows such messages apart from the owner's own. */
export const TAG = /^\[Baton: ([^\]\n]+)\]\n+/;
/** Before the list of files that the owner has attached. The interface shows them as files and not as this text. */
export const ATTACHED = "Attached files, read them from there:";
/** The files that were attached to a message, one line for each: "- /path/of/it (12 KB)". */
export const attachedTo = (s: string): string[] => {
  const n = s.lastIndexOf(ATTACHED);
  return n < 0
    ? []
    : s
        .slice(n + ATTACHED.length)
        .trim()
        .split("\n")
        .filter((l) => /^- .+ \([^()]+\)$/.test(l));
};
/** What stands in the first line of a conversation about an idea. */
export const TAG_IDEA = "your idea";
/** Where the rules begin that an agent gets after its task: those of a team, and those of a conversation about an idea. */
export const RULES_AT = /\n\n---\nYou (?:work for another agent|are my thinking partner)/;
/** The words of the owner or of another agent, without what Baton has put around them. Also for text that stands on one line. */
export const bare = (s: string) =>
  s
    .replace(/^\[Baton: [^\]]+\]\s+/, "")
    .split(ATTACHED)[0]
    .split(/\s+---\s+You (?:work for another agent|are my thinking partner)/)[0]
    .trim();
export interface Telling {
  kind: "needs" | "done" | "job" | "note";
  /** The session, the job, or what a script says. */ title: string;
  /** Who: "Claude 1", "Cluster", "Run watcher". */ sub?: string;
  /** What has happened, after the name of who it was: "wants to run a command", "finished after 12 min". */ line?: string;
  body: string;
}
/** Markdown as plain lines, for places that show no formatting. */
export function plain(s: string, max = 500): string {
  const t = s
    .replace(/```[\s\S]*?(```|$)/g, " ")
    .replace(/^\s*\|.*\|\s*$/gm, "") // tables are unreadable there
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^(\s*)[-*+]\s+/gm, "$1• ")
    .replace(/(\*\*|__|`)/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max),
    end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("\n"), cut.lastIndexOf("? "));
  return end > max * 0.6 ? cut.slice(0, end + 1).trim() : `${cut.slice(0, cut.lastIndexOf(" ")).trim()} …`;
}
const base = (p: string) => p.slice(p.lastIndexOf("/") + 1);
/** A request for a decision: what the agent wants, and the thing itself. */
export function wants(p: Pending): { line: string; body: string } {
  if (p.type === "question") {
    const q = p.questions?.[0],
      o = (q?.options || []).map((x) => x.label).join(" / ");
    return { line: "has a question", body: [q?.question || p.title, o].filter(Boolean).join("\n") };
  }
  if (p.type === "plan") return { line: "has a plan for you to review", body: plain(p.plan || p.title, 400) };
  const f = p.files || [],
    pm = f.length ? `+${f.reduce((n, x) => n + x.add, 0)} −${f.reduce((n, x) => n + x.del, 0)}` : "",
    body = [
      p.title,
      p.detail && p.detail !== p.title ? p.detail : "",
      ...(p.fields || []).slice(0, 6).map(([k, v]) => `${k}: ${v}`),
      pm,
      p.reason || "",
    ]
      .filter(Boolean)
      .join("\n");
  if (/^(Bash|Shell)$/.test(p.tool || "")) return { line: "wants to run a command", body: p.detail || body };
  if (/^(Edit|MultiEdit|Write|Edit files)$/.test(p.tool || ""))
    return { line: f.length > 1 ? `wants to change ${f.length} files` : `wants to change ${base(f[0]?.path || p.title)}`, body };
  if (/^(WebFetch|Web|WebSearch)$/.test(p.tool || "")) return { line: "wants to look something up", body };
  return { line: p.from ? `: ${p.from} asks` : `wants to use ${p.tool || "a tool"}`, body };
}
const span = (ms: number) => {
  const m = Math.round(ms / 60_000);
  return ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))} s` : m < 90 ? `${m} min` : `${(m / 60).toFixed(1).replace(/\.0$/, "")} h`;
};
/** A turn that is over: how long, what was changed, and the beginning of the answer. */
export function finished(items: Item[], ms: number, error?: string, goesOn?: string): { line: string; body: string } {
  let from = items.length - 1;
  while (from > 0 && items[from].k !== "user") from--;
  const turn = items.slice(Math.max(0, from)),
    files = new Set(turn.flatMap((i) => (i.k === "tool" && i.status === "ok" ? (i.files || []).map((f) => f.path) : []))),
    said = turn.filter((i) => i.k === "text").at(-1),
    how = [
      error ? `stopped after ${span(ms)}` : ms > 1500 ? `finished after ${span(ms)}` : "finished",
      files.size ? `${files.size} file${files.size > 1 ? "s" : ""} changed` : "",
    ];
  return {
    line: how.filter(Boolean).join(", "),
    body: [error ? `${error}${goesOn ? `. Goes on by itself ${goesOn}` : ""}` : "", said?.k === "text" ? plain(said.text) : ""]
      .filter(Boolean)
      .join("\n"),
  };
}
const join = (who = "", line = "") => (line.startsWith(":") ? `${who}${line}` : `${who} ${line}`).trim();
/** The two texts a phone shows. Without "details" they say who and that something is there, and nothing about what. */
export function forPhone(e: Telling, details: boolean): { title: string; body: string } {
  const who = e.sub || (e.kind === "job" ? "A machine" : e.kind === "note" ? "Baton" : "An agent");
  if (!details)
    return {
      title:
        e.kind === "needs"
          ? `${who} needs you`
          : e.kind === "job"
            ? `${who}: a job is over`
            : e.kind === "note"
              ? `Message from ${who}`
              : `${who} is done`,
      body: "",
    };
  const t =
    e.kind === "needs"
      ? { title: join(who, e.line || "needs you"), body: [e.title, e.body] }
      : e.kind === "job"
        ? { title: `${e.title}: ${e.body}`, body: [join(who, e.line)] }
        : e.kind === "note"
          ? { title: e.title, body: [e.body, e.sub ? `From ${e.sub}` : ""] }
          : { title: e.title, body: [join(who, e.line || "is done"), e.body] };
  return { title: t.title.slice(0, 160), body: t.body.filter(Boolean).join("\n").slice(0, 900) };
}
/** Title, line below it and text, as macOS shows them. */
export const forMac = (e: Telling) => ({
  title: e.title,
  line:
    e.kind === "job"
      ? join(e.sub, e.body)
      : e.kind === "note"
        ? e.sub || ""
        : join(e.sub, e.line || (e.kind === "needs" ? "needs you" : "finished")),
  body: e.kind === "job" ? e.line || "" : e.body,
});

/** What Baton asks for when it has a conversation summarized. It is not the owner's message, and nothing shows it as one. */
export const KEEP =
  "Keep word for word what the user has asked for, decided and ruled out. Keep completely: open tasks and their state; file paths; uncommitted changes and worktrees; every helper, what it has done and what is left of its part; commands that still run and where they write; results with their numbers and how they were checked.";
export const SLEEP_KEEP = KEEP + " Also keep the exact next step so you can continue smoothly after a pause without re-asking the user.";
export const summarizes = (text: string) => text.startsWith("/compact Keep word for word what the user has asked for");
export const SLEEP_WRAP =
  "[Baton: preparing for sleep]\n\nThe user is about to close the Mac. Finish your current step cleanly, leave files consistent, briefly state what is done and the exact next step, then stop. Do not start new tasks or subagents.";
export const sleepCountdownMsg = (atText: string, mins: number) =>
  `[Baton: leaving at ${atText}]\n\nThe user plans to close the Mac at ${atText} (in about ${mins} min). Finish what fits cleanly, leave files consistent, and avoid starting long new tasks or subagents.`;
export const SLEEP_RESUME = "[Baton: back from sleep]\n\nThe Mac is awake and back online. Continue where you left off.";
export const SLEEP_UNPLANNED =
  "[Baton: back from sleep]\n\nThe Mac slept or lost network during your last turn and is now back online. Check the current state of files/commands first, then continue where you left off.";
export const sleepTimerMsg = (atText: string, text: string) =>
  `[Baton: overdue reminder from while the Mac was asleep]\n\nScheduled for ${atText}${text ? `: ${text}` : ""}.\n\nThe Mac was asleep when this came due. Handle it now.`;
