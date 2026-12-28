// Lightweight local duplicate-task detection for New Session.
// Reuses live hub state, History entries (core/history.ts), and Suggest cards (core/suggest.ts) with zero model calls,
// zero persistence, and strict two-way isolation of private sessions.
import { basename } from "node:path";
import { LONG } from "./calls.ts";
import { db } from "./db.ts";
import { framed } from "./digest.ts";
import { allEntries, gitRoot, isSkippedSession } from "./history.ts";
import * as hub from "./hub.ts";
import * as suggest from "./suggest.ts";
import type { DuplicateMatch, HistoryEntry, Session, SuggestAction } from "./types.ts";
import { HOME, expand, now } from "./util.ts";
import { bare } from "./wording.ts";

export interface DuplicateCheckReq {
  prompt: string;
  cwd: string;
  place?: string;
  /** The ideas that it is to begin with. */ ideaIds?: string[];
  private?: boolean;
  limit?: number;
}

export interface DuplicateCandidate {
  uid: string;
  account: string;
  cwd: string;
  project: string;
  place?: string;
  title: string;
  firstPrompt: string;
  /** The first prompt as it was written, where `firstPrompt` is only its beginning. Asked only for sessions that can match. */
  wholePrompt?: () => string;
  created: number;
  updated: number;
  status: Session["status"];
  ctxUsed: number;
  warm?: number;
  hasLiveTimer?: boolean;
  hasLiveWork?: boolean;
  archived: boolean;
  pinned: boolean;
  private?: boolean;
  lead?: string;
  idea?: string;
  from?: string;
  ideas?: string[];
  next?: string;
  origin: string;
  history?: Pick<HistoryEntry, "uid" | "updated" | "summarizedAt" | "status" | "project" | "title" | "done" | "open" | "resolves">;
  suggest?: { title: string; why: string; prompt: string; action: SuggestAction; cwd: string };
}

// ---------------------------------------------------------------- text normalization & tokenization
const STOP = new Set([
  // English function words
  "a",
  "an",
  "the",
  "and",
  "or",
  "but",
  "if",
  "then",
  "else",
  "for",
  "of",
  "to",
  "in",
  "on",
  "at",
  "by",
  "as",
  "is",
  "am",
  "are",
  "was",
  "were",
  "be",
  "been",
  "being",
  "have",
  "has",
  "had",
  "do",
  "does",
  "did",
  "will",
  "would",
  "shall",
  "should",
  "can",
  "could",
  "may",
  "might",
  "must",
  "not",
  "no",
  "nor",
  "so",
  "too",
  "very",
  "just",
  "only",
  "also",
  "still",
  "yet",
  "now",
  "here",
  "there",
  "this",
  "that",
  "these",
  "those",
  "it",
  "its",
  "i",
  "me",
  "my",
  "mine",
  "we",
  "us",
  "our",
  "you",
  "your",
  "he",
  "him",
  "his",
  "she",
  "her",
  "they",
  "them",
  "their",
  "who",
  "whom",
  "whose",
  "which",
  "what",
  "when",
  "where",
  "why",
  "how",
  "all",
  "any",
  "both",
  "each",
  "every",
  "few",
  "more",
  "most",
  "other",
  "another",
  "some",
  "such",
  "than",
  "into",
  "onto",
  "from",
  "with",
  "without",
  "about",
  "above",
  "below",
  "between",
  "through",
  "during",
  "before",
  "after",
  "under",
  "over",
  "again",
  "further",
  "once",
  "same",
  "own",
  "while",
  "until",
  "against",
  "within",
  "across",
  "along",
  "since",
  "per",
  "via",
  "etc",
  // Common prompt filler / instruction glue
  "please",
  "want",
  "need",
  "needs",
  "like",
  "make",
  "made",
  "get",
  "got",
  "use",
  "using",
  "used",
  "work",
  "working",
  "based",
  "first",
  "last",
  "next",
  "new",
  "old",
  "current",
  "existing",
  "thing",
  "things",
  "way",
  "ways",
  "part",
  "one",
  "two",
  "three",
  "four",
  "five",
  "already",
  "dont",
  "don",
  "wont",
  "won",
  "cant",
  "isn",
  "aren",
  "doesn",
  "didn",
  "let",
  "lets",
  "tell",
  "ask",
  "asked",
  "say",
  "said",
  "show",
  "see",
  "look",
  "find",
  "give",
  "take",
  "keep",
  "put",
  "run",
  "running",
  "start",
  "started",
  "end",
  "stop",
  "check",
  "checked",
  "write",
  "written",
  "read",
  "change",
  "changed",
  "edit",
  "update",
  "updated",
  "add",
  "added",
  "file",
  "files",
  "folder",
  "folders",
  "session",
  "sessions",
  "agent",
  "agents",
  "prompt",
  "prompts",
  "task",
  "tasks",
  "message",
  "user",
  "owner",
  "model",
  "models",
  "instead",
  "rather",
  "whether",
  "actually",
  "really",
  "well",
  "good",
  "best",
  "short",
  "long",
  "small",
  "large",
  "main",
  "open",
  "done",
  "left",
  "off",
  "back",
  "up",
  "down",
  "out",
  // File extensions & generic path segments
  "ts",
  "tsx",
  "js",
  "jsx",
  "py",
  "md",
  "sh",
  "json",
  "css",
  "html",
  "txt",
  "yaml",
  "yml",
  "toml",
  "tex",
  "pdf",
  "csv",
  "log",
  "swift",
  "core",
  "ui",
  "src",
  "docs",
  "tests",
  "scripts",
  "ops",
]);

const GENERIC_SEG =
  /^(workspace|users|library|application|support|projects|research|simulations|automation|studies|core|ui|tests|scripts|docs|src|ops|baton)$/;

const IRREG: Record<string, string> = {
  repos: "repo",
  repository: "repo",
  repositories: "repo",
  backups: "backup",
  backing: "backup",
  backed: "backup",
  archives: "archive",
  archiving: "archive",
  archived: "archive",
  uploads: "upload",
  uploading: "upload",
  uploaded: "upload",
  verifies: "verifi",
  verified: "verifi",
  verifying: "verifi",
  verification: "verifi",
  verify: "verifi",
  simulations: "simul",
  simulation: "simul",
  simulating: "simul",
  duplicates: "duplic",
  duplicate: "duplic",
  duplicating: "duplic",
  duplication: "duplic",
  warnings: "warn",
  warning: "warn",
  warned: "warn",
  suggestions: "suggest",
  suggestion: "suggest",
  suggesting: "suggest",
  suggested: "suggest",
  summaries: "summari",
  summary: "summari",
  summarize: "summari",
  summarizing: "summari",
  summarized: "summari",
  guidelines: "guidelin",
  guideline: "guidelin",
  defences: "defenc",
  defence: "defenc",
  defense: "defenc",
  defenses: "defenc",
  particles: "particl",
  particle: "particl",
  checkpoints: "checkpoint",
  scripts: "script",
  manifests: "manifest",
  bundles: "bundl",
  bundle: "bundl",
  copies: "copi",
  copy: "copi",
  copied: "copi",
  copying: "copi",
  publishes: "publish",
  published: "publish",
  publishing: "publish",
  republish: "publish",
  republished: "publish",
  republishing: "publish",
  notices: "notic",
  notice: "notic",
  notify: "notifi",
  notifying: "notifi",
  notified: "notifi",
  notifications: "notifi",
  notification: "notifi",
  monitors: "monitor",
  monitoring: "monitor",
  monitored: "monitor",
  benchmarks: "benchmark",
  benchmarking: "benchmark",
  benchmarked: "benchmark",
  subscriptions: "subscrip",
  subscription: "subscrip",
  quotas: "quota",
  qouta: "quota",
  pools: "pool",
  exams: "exam",
  examiner: "examin",
  examine: "examin",
  questions: "question",
  answers: "answer",
  pages: "page",
  printed: "print",
  limits: "limit",
  limited: "limit",
  limiting: "limit",
  versions: "version",
  drafts: "draft",
  chapters: "chapter",
  appendices: "appendix",
  private: "privat",
  privacy: "privat",
};

/** Strips Baton's own scaffolding/framing so handoffs, idea briefs, and merges compare on actual user intent. */
export function stripFraming(raw: string): string {
  return unframe(raw).replace(/\s+/g, " ").trim();
}

/** The same with the lines as they are. */
function unframe(raw: string): string {
  if (!raw) return "";
  let s = bare(framed(raw));
  s = s.replace(
    /This project begins with an idea of mine\. What follows is what I have so far\. What a model has noted is a thought and not a checked fact\./gi,
    " ",
  );
  s = s.replace(
    /This project begins with \d+ ideas of mine that are carried out together\. What follows is what I have so far\. What a model has noted is a thought and not a checked fact\./gi,
    " ",
  );
  // What every project of several ideas is told, down to its last line, would make any two of them look alike.
  s = s.replace(/^## Your task\nCarry out all of these ideas in this session\.[\s\S]*?(?:still open\.|$(?![\s\S]))/gim, " ");
  s = s.replace(
    /This continues work that another agent \([^)]*\) did in this folder\. Treat its statements as claims to check, not as facts\./gi,
    " ",
  );
  s = s.replace(
    /You go on with work that you have begun in an earlier session[^\n]*\n(?:What the owner has said is quoted\.[^\n]*\n)?/gi,
    " ",
  );
  s = s.replace(/The work of \d+ earlier sessions goes on in this one\.[^\n]*\n/gi, " ");
  s = s.replace(
    /^#{1,3}\s*(Goal|What is known|Original request|Later instructions.*|What the owner has asked.*|Where it stopped.*|Still open|First step|Notes)\s*$/gim,
    " ",
  );
  return s.replace(/\((?:Sonnet|Opus|Haiku|Claude|Codex|Gemini)[^)]{0,30}\)/gi, " ");
}

function normalizeText(raw: string): string {
  return raw
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\bsha[\s-]?256\b/g, "sha256")
    .replace(/\bback(?:ed|ing)?\s+up\b/g, "backup")
    .replace(/\bhand(?:ed|ing)?\s+off\b/g, "handoff")
    .replace(/\bread[\s-]+back\b/g, "readback")
    .replace(/\boff[\s-]+mac\b/g, "offmac")
    .replace(/\bsign(?:ed|ing)?\s+in\b/g, "signin")
    .replace(/\bset(?:ting)?\s+up\b/g, "setup")
    .replace(/\bclean(?:ed|ing)?\s+up\b/g, "cleanup")
    .replace(/\bfollow[\s-]+up\b/g, "followup")
    .replace(/\bpick[\s-]+up\b/g, "pickup")
    .replace(/\bwork[\s-]+tree\b/g, "worktree")
    .replace(/\bnon[\s-]+blocking\b/g, "nonblocking")
    .replace(/\bmac\s*os\b/g, "macos")
    .replace(/\bgoogle\s+drive\b/g, "googledrive drive")
    .replace(/\bwindows\s+pc\b/g, "windowspc windows pc")
    .replace(/['’]s\b/g, "");
}

function stem(w: string): string {
  if (IRREG[w]) return IRREG[w];
  if (w.length <= 3 || !/^[a-z]+$/.test(w)) return w;
  if (w.length > 5 && w.endsWith("ies")) return w.slice(0, -3) + "y";
  if (w.length > 6 && w.endsWith("ation")) return w.slice(0, -5);
  if (w.length > 5 && w.endsWith("ing")) return w.slice(0, -3);
  if (w.length > 5 && w.endsWith("ied")) return w.slice(0, -3) + "y";
  if (w.length > 5 && w.endsWith("ed") && !w.endsWith("eed")) return w.slice(0, -2);
  if (w.length > 5 && w.endsWith("es") && /(s|x|z|ch|sh)es$/.test(w)) return w.slice(0, -2);
  if (w.length > 4 && w.endsWith("s") && !w.endsWith("ss") && !w.endsWith("us") && !w.endsWith("is")) return w.slice(0, -1);
  return w;
}

interface Tokenized {
  norm: string;
  tf: Map<string, number>;
  surface: Map<string, string>;
  bigrams: Set<string>;
}

function tokenize(raw: string, leadBoost = true): Tokenized {
  const cleaned = stripFraming(raw);
  const norm = normalizeText(cleaned);
  const tf = new Map<string, number>();
  const surface = new Map<string, string>();
  const seq: string[] = [];

  const slugRe = /(?:~\/)?(?:[\p{L}\p{N}_.-]+\/)+[\p{L}\p{N}_.-]+|[\p{L}\p{N}]+(?:[-_][\p{L}\p{N}]+)+/gu;
  const slugs = new Set<string>();
  for (const m of norm.matchAll(slugRe)) {
    const full = m[0]
      .replace(/[.,;:!?)\]]+$/, "")
      .replace(/^~\//, "")
      .replace(/^users\/[^/]+\//, "");
    if (/^\d{4}-\d{2}-\d{2}$/.test(full)) continue;
    for (const seg0 of full.split("/").filter(Boolean)) {
      const seg = seg0.replace(/[.,;:!?)\]]+$/, "").replace(/^\d{4}-\d{2}-\d{2}[_-]/, "");
      if (seg.length >= 4 && (seg.includes("-") || seg.includes("_")) && !GENERIC_SEG.test(seg) && !/^\d/.test(seg)) {
        slugs.add(seg);
      }
    }
  }

  const wordRe = /[\p{L}\p{N}]+/gu;
  const leadCutoff = Math.min(240, Math.max(120, Math.floor(norm.length * 0.45)));

  for (const m of norm.matchAll(wordRe)) {
    const w = m[0];
    if (w.length < 2) continue;
    if (/^(202\d|19\d\d)$/.test(w)) continue;
    if (/^\d+$/.test(w) && w.length === 1) continue;
    const st = stem(w);
    if (STOP.has(w) || STOP.has(st)) continue;
    const pos = m.index ?? 0;
    const weight = leadBoost && pos < leadCutoff ? 1.3 : 1.0;
    tf.set(st, (tf.get(st) || 0) + weight);
    if (!surface.has(st)) surface.set(st, w);
    seq.push(st);
  }

  for (const sl of slugs) {
    const k = `#${sl}`;
    tf.set(k, (tf.get(k) || 0) + 0.85);
    surface.set(k, sl);
  }

  const bigrams = new Set<string>();
  for (let i = 0; i < seq.length - 1; i++) {
    if (seq[i] !== seq[i + 1]) bigrams.add(`${seq[i]} ${seq[i + 1]}`);
  }

  return { norm, tf, surface, bigrams };
}

// ---------------------------------------------------------------- what two prompts have in common
// Prompts from one template share their opening and their rules. Those say nothing about the task, so what both have is left out before
// they are compared. When that leaves next to nothing on one side, it is the same prompt again, and the two are compared as a whole.

/** A sentence or a line of a prompt. */
interface Segment {
  text: string;
  words: number;
  /** All its words in their order, and how often each comes. */
  key: string;
  count: Map<string, number>;
  /** Those of its words that mean something. */
  content: string[];
  /** Ends in the middle, as a stored prompt or a title does. */
  cut: boolean;
  /** Says what the task is, by its label. */
  task: boolean;
}

// Not after a single letter or a usual abbreviation: "Sect. 6.1", "e.g. the".
const SENTENCE_END = /(?<=[.!?…])(?<!(?<![\p{L}\p{N}'’])(?:e\.g|i\.e|vs|cf|al|sect|figs?|eqs?|refs?|ch|approx|\p{L})\.)\s+/iu;
const BULLET = /^\s*(?:[-*•>]|#{1,6}|\d{1,2}[.)])\s+/;
const LABEL = /^\s*(\p{Lu}{3,}(?:[ \t]+\p{Lu}{2,}){0,3})[ \t]*:\s*/u;

function segments(raw: string): Segment[] {
  const out: Segment[] = [];
  for (const line of unframe(raw).split(/\n+/)) {
    for (const part of line.split(SENTENCE_END)) {
      let text = part.replace(BULLET, "");
      const label = LABEL.exec(text)?.[1];
      if (label) text = text.replace(LABEL, "");
      text = text.trim();
      const all = normalizeText(text).match(/[\p{L}\p{N}]+/gu);
      if (!all) continue;
      const words = all.map(stem);
      const count = new Map<string, number>();
      for (const w of words) count.set(w, (count.get(w) || 0) + 1);
      out.push({
        text,
        words: words.length,
        key: words.join(" "),
        count,
        content: words.filter((w, i) => w.length > 1 && !STOP.has(w) && !STOP.has(all[i]) && !/^(19|20)\d\d$/.test(w)),
        cut: /(?:…|\.\.\.)$/.test(text),
        task: /^(QUESTION|TASK|PROBLEM)$/.test(label || ""),
      });
    }
  }
  return out;
}

/** How many of their words two sentences must share to count as the same one. */
const NEAR = 0.8;

/** A stored prompt or a title breaks off, mostly in the middle of a word. */
const begins = (x: Segment, y: Segment) => x.cut && x.words >= 4 && `${y.key} `.startsWith(x.key.slice(0, x.key.lastIndexOf(" ") + 1));

function sameSegment(a: Segment, b: Segment): boolean {
  if (a.key === b.key || begins(a, b) || begins(b, a)) return true;
  const least = Math.min(a.words, b.words),
    need = NEAR * (a.words + b.words);
  if (least < 4 || 2 * least < need) return false;
  // As many of the words of `a` may be missing in `b`. Two different sentences are told apart after a few.
  let spare = a.words - need / 2;
  for (const [w, n] of a.count) {
    spare -= n - Math.min(n, b.count.get(w) || 0);
    if (spare < 0) return false;
  }
  return true;
}

/** Fewer words that mean something than this is "next to nothing". */
const SPECIFIC = 3;
function little(list: Segment[]): boolean {
  const seen = new Set<string>();
  for (const s of list) {
    for (const w of s.content) if (seen.add(w).size >= SPECIFIC) return false;
  }
  return true;
}

/**
 * What the two prompts, and the candidate's title, say beyond what both say. Null when they have to be compared as a whole: they share
 * nothing, too little is left on one side, or they state the same task in so many words.
 */
function ownParts(q: Segment[], d: Segment[], title: Segment[]): { q: Segment[]; d: Segment[]; title: Segment[] } | null {
  const inD = new Array<boolean>(q.length).fill(false),
    inQ = new Array<boolean>(d.length).fill(false);
  const byKey = new Map(d.map((b, j) => [b.key, j]));
  for (let i = 0; i < q.length; i++) {
    const at = byKey.get(q[i].key);
    if (at !== undefined) inD[i] = inQ[at] = true;
  }
  for (let i = 0; i < q.length; i++) {
    for (let j = 0; j < d.length; j++) if (!(inD[i] && inQ[j]) && sameSegment(q[i], d[j])) inD[i] = inQ[j] = true;
  }
  if (!inD.includes(true) || q.some((a, i) => inD[i] && a.task && a.words >= 5)) return null;
  const own = { q: q.filter((_, i) => !inD[i]), d: d.filter((_, j) => !inQ[j]) };
  if (little(own.q) || little(own.d)) return null;
  return { ...own, title: title.filter((t) => !q.some((a) => sameSegment(a, t))) };
}

// ---------------------------------------------------------------- lightweight in-memory caches
/** The longest beginning of a prompt that is looked at sentence by sentence. */
const LOOK = 12_000;
interface Tokens {
  sig: string;
  pt: Tokenized;
  ht?: Tokenized;
  /** Made when the session can match: from the whole prompt. */
  whole?: { pt: Tokenized; segs: Segment[]; title: Segment[] };
}
const tokCache = new Map<string, Tokens>();
const rootCache = new Map<string, string>();

function cachedGitRoot(p: string): string {
  if (!p || !p.startsWith("/")) return "";
  const hit = rootCache.get(p);
  if (hit !== undefined) return hit;
  const r = gitRoot(p);
  if (rootCache.size > 1000) rootCache.clear();
  rootCache.set(p, r);
  return r;
}

function getTokens(c: DuplicateCandidate): Tokens {
  const sig = `${c.updated}|${c.title.length}|${c.firstPrompt.length}|${c.history?.summarizedAt || 0}|${c.history?.title.length || 0}`;
  const hit = tokCache.get(c.uid);
  if (hit && hit.sig === sig) return hit;
  const pt = tokenize(`${c.title}\n${c.firstPrompt || ""}`, true);
  const ht = c.history ? tokenize(`${c.history.title}\n${c.history.done}\n${c.history.open}`, false) : undefined;
  if (tokCache.size > 2000) tokCache.clear();
  const rec = { sig, pt, ht };
  tokCache.set(c.uid, rec);
  return rec;
}

function getWhole(c: DuplicateCandidate, rec: Tokens): NonNullable<Tokens["whole"]> {
  if (rec.whole) return rec.whole;
  const full = c.wholePrompt?.() || c.firstPrompt || "";
  const pt = full === c.firstPrompt ? rec.pt : tokenize(`${c.title}\n${full}`, true);
  return (rec.whole = { pt, segs: segments(full.slice(0, LOOK)), title: segments(c.title) });
}

function buildIdf(docs: Tokenized[]): (term: string) => number {
  const df = new Map<string, number>();
  const N = Math.max(1, docs.length);
  for (const d of docs) {
    for (const t of d.tf.keys()) df.set(t, (df.get(t) || 0) + 1);
  }
  return (term: string) => Math.log((N + 2) / ((df.get(term) || 0) + 1)) + 1;
}

function similarity(
  q: Tokenized,
  d: Tokenized,
  idf: (t: string) => number,
): {
  cosine: number;
  coverage: number;
  bigramSim: number;
  exactNorm: number;
  sharedTerms: string[];
  sharedIdfMass: number;
  sharedCount: number;
} {
  if (!q.tf.size || !d.tf.size) {
    return { cosine: 0, coverage: 0, bigramSim: 0, exactNorm: 0, sharedTerms: [], sharedIdfMass: 0, sharedCount: 0 };
  }

  let exactNorm = 0;
  if (q.norm.length >= 24 && d.norm.length >= 24) {
    if (q.norm === d.norm) exactNorm = 1;
    else {
      const shorter = q.norm.length <= d.norm.length ? q.norm : d.norm;
      const longer = q.norm.length <= d.norm.length ? d.norm : q.norm;
      if (longer.includes(shorter) && shorter.length >= 40) exactNorm = 0.95;
    }
  }

  let dot = 0,
    qNormSq = 0,
    dNormSq = 0,
    qIdfSum = 0,
    hitIdfSum = 0;
  const shared: [string, number][] = [];

  for (const [t, f] of q.tf) {
    const it = idf(t);
    const wq = (1 + Math.log(f)) * it;
    qNormSq += wq * wq;
    qIdfSum += it;
    const dfVal = d.tf.get(t);
    if (dfVal) {
      const wd = (1 + Math.log(dfVal)) * it;
      dot += wq * wd;
      hitIdfSum += it;
      shared.push([t, wq * wd]);
    }
  }
  for (const [t, f] of d.tf) {
    const wd = (1 + Math.log(f)) * idf(t);
    dNormSq += wd * wd;
  }

  const cosine = qNormSq > 0 && dNormSq > 0 ? dot / (Math.sqrt(qNormSq) * Math.sqrt(dNormSq)) : 0;
  const lenRatio = Math.max(1, d.tf.size / Math.max(12, q.tf.size));
  const lengthDamp = 1 / (1 + 0.25 * Math.log(lenRatio));
  const coverage = qIdfSum > 0 ? (hitIdfSum / qIdfSum) * lengthDamp : 0;

  let biHit = 0;
  for (const b of q.bigrams) if (d.bigrams.has(b)) biHit++;
  const bigramSim =
    q.bigrams.size && d.bigrams.size
      ? ((2 * biHit) / (q.bigrams.size + d.bigrams.size)) * 0.6 + (biHit / Math.min(q.bigrams.size, d.bigrams.size)) * 0.4
      : 0;

  shared.sort((a, b) => b[1] - a[1]);
  const plainShared = shared.filter(([t]) => !t.startsWith("#"));
  const labels: string[] = [];
  for (const [t] of shared) {
    const lbl = q.surface.get(t) || d.surface.get(t) || t.replace(/^#/, "");
    if (labels.some((x) => x === lbl || x.includes(lbl))) continue;
    labels.push(lbl);
    if (labels.length >= 6) break;
  }

  return {
    cosine,
    coverage,
    bigramSim,
    exactNorm,
    sharedTerms: labels,
    sharedIdfMass: hitIdfSum,
    sharedCount: plainShared.length,
  };
}

const viewScore = (m: ReturnType<typeof similarity>) => Math.max(m.exactNorm, 0.58 * m.cosine + 0.24 * m.coverage + 0.18 * m.bigramSim);

// ---------------------------------------------------------------- folder relationship
const UMBRELLA = () => new Set([HOME, `${HOME}/workspace`]);

function folderRelation(
  qCwd: string,
  qPlace: string,
  qNormPrompt: string,
  c: DuplicateCandidate,
): { rel: "same" | "related" | "different"; specific: boolean } {
  const cPlace = c.place || "";
  if (qPlace !== cPlace) return { rel: "different", specific: false };
  const qProj = (!qPlace && cachedGitRoot(qCwd)) || qCwd.replace(/\/+$/, "");
  const cProj = (c.history?.project || (!cPlace && cachedGitRoot(c.cwd)) || c.project || c.cwd || "").replace(/\/+$/, "");
  if (!qProj || !cProj) return { rel: "different", specific: false };
  const umbrella = UMBRELLA();
  if (qProj === cProj || qCwd.replace(/\/+$/, "") === c.cwd.replace(/\/+$/, "")) {
    return { rel: "same", specific: !umbrella.has(qProj) };
  }
  if (qProj.startsWith(cProj + "/") || cProj.startsWith(qProj + "/")) {
    return { rel: "related", specific: false };
  }
  const cBase = basename(cProj).toLowerCase();
  if (cBase.length >= 4 && !umbrella.has(cProj) && qNormPrompt.includes(cBase)) {
    return { rel: "related", specific: false };
  }
  return { rel: "different", specific: false };
}

// ---------------------------------------------------------------- pure matching engine
const OPEN_HIST = new Set(["open-next-steps", "waiting-on-user", "paused-or-interrupted"]);
const CLOSED_HIST = new Set(["done", "superseded", "one-off", "idea-started"]);
const RECENT_OPEN_MS = 14 * 86400_000;
const RECENT_NOHIST_MS = 3 * 86400_000;

export function findDuplicates(
  query: { prompt: string; cwd: string; place?: string; ideaIds?: string[]; private?: boolean; nowMs?: number },
  allCandidates: DuplicateCandidate[],
  opts: { excludeUids?: Set<string>; limit?: number } = {},
): DuplicateMatch[] {
  // Hard privacy rule: never match when composing a private session.
  if (query.private) return [];
  const t = query.nowMs ?? now();
  const qTok = tokenize(query.prompt || "", true);
  if (qTok.norm.length < 12 || qTok.tf.size < 2) return [];

  const resolved = new Set<string>();
  for (const s of allCandidates) {
    if (s.private) continue;
    for (const r of s.history?.resolves || []) resolved.add(r);
  }

  const eligible: DuplicateCandidate[] = [];
  for (const s of allCandidates) {
    if (s.private) continue; // Hard privacy rule: private sessions never enter the candidate pool.
    if (opts.excludeUids?.has(s.uid)) continue;
    if (s.lead || s.idea || s.origin === "automated") continue;
    if (s.cwd?.startsWith("/tmp/") || s.cwd?.startsWith("/private/tmp/")) continue;
    if (query.ideaIds?.some((id) => s.from === id || s.ideas?.includes(id))) continue;

    const isActive = s.status === "working" || s.status === "waiting" || s.status === "starting" || !!s.hasLiveTimer || !!s.hasLiveWork;
    const isSuggested = !!s.suggest;
    if (!isActive && !isSuggested) {
      if (s.archived || s.next || resolved.has(s.uid)) continue;
      const h = s.history;
      if (h) {
        const freshAfterHist = s.updated > h.updated + 60_000;
        if (CLOSED_HIST.has(h.status) && !freshAfterHist) continue;
        if (!OPEN_HIST.has(h.status) && !freshAfterHist) continue;
        if (t - s.updated > RECENT_OPEN_MS && !s.pinned) continue;
      } else {
        if (t - s.updated > RECENT_NOHIST_MS && !s.pinned) continue;
      }
    }
    eligible.push(s);
  }

  if (!eligible.length) return [];

  const corpusDocs: Tokenized[] = [];
  const candToks = new Map<string, { rec: Tokens; st?: Tokenized }>();
  for (const s of allCandidates) {
    if (s.private || s.lead || s.origin === "automated") continue;
    const rec = getTokens(s);
    const { pt, ht } = rec;
    corpusDocs.push(pt);
    if (ht) corpusDocs.push(ht);
    const st = s.suggest ? tokenize(`${s.suggest.title}\n${s.suggest.why}\n${s.suggest.prompt}`, true) : undefined;
    candToks.set(s.uid, { rec, st });
  }
  const idf = buildIdf(corpusDocs);

  const results: DuplicateMatch[] = [];
  const qSegs = segments((query.prompt || "").slice(0, LOOK));
  // Candidates from one template leave the same sentences over, and a long text is not read twice.
  const lefts = new Map<string, Tokenized>();
  const left = (list: Segment[]) => {
    const text = list.map((s) => s.text).join("\n");
    let t = lefts.get(text);
    if (!t) lefts.set(text, (t = tokenize(text, true)));
    return t;
  };
  for (const c of eligible) {
    const toks = candToks.get(c.uid);
    if (!toks) continue;
    const whole = getWhole(c, toks.rec);
    const own = ownParts(qSegs, whole.segs, whole.title);
    // The start of what is left gets the extra weight.
    const q = own ? left(own.q) : qTok;
    let sp = similarity(q, own ? left([...own.title, ...own.d]) : whole.pt, idf);
    // A few words about a very long prompt can be nearer to its beginning than to all of it.
    if (!own && whole.pt !== toks.rec.pt) {
      const begin = similarity(q, toks.rec.pt, idf);
      if (viewScore(begin) > viewScore(sp)) sp = begin;
    }
    const sh = toks.rec.ht ? similarity(q, toks.rec.ht, idf) : null;
    const ss = toks.st ? similarity(q, toks.st, idf) : null;

    const sPrompt = viewScore(sp);
    const sHist = sh ? viewScore(sh) : 0;
    const sSug = ss ? viewScore(ss) : 0;

    const bestView = sPrompt >= sHist && sPrompt >= sSug ? sp : sHist >= sSug ? sh! : ss!;
    const bestRaw = Math.max(sPrompt, sHist, sSug);
    const secondRaw = [sPrompt, sHist, sSug].sort((a, b) => b - a)[1] || 0;
    const consensus = secondRaw >= 0.22 ? 0.08 * secondRaw : 0;
    const bestText = Math.min(1, bestRaw + consensus);

    const minTokensOk =
      bestView.exactNorm >= 0.9 || bestView.sharedCount >= 3 || (bestView.sharedCount >= 2 && bestView.sharedIdfMass >= 7.0);

    const { rel: folderRel, specific } = folderRelation(query.cwd, query.place || "", qTok.norm, c);
    const folderBonus = folderRel === "same" ? (specific ? 0.09 : 0.06) : folderRel === "related" ? 0.04 : 0;

    const isActive = c.status === "working" || c.status === "waiting" || c.status === "starting";
    const ageMs = Math.max(0, t - c.updated);
    const livenessBonus = isActive ? 0.08 : ageMs < 2 * 3600_000 ? 0.05 : ageMs < 24 * 3600_000 ? 0.02 : 0;

    const textFloor = folderRel === "same" ? 0.26 : folderRel === "related" ? 0.3 : 0.38;
    const finalScore = Math.min(1, bestText + (bestText >= 0.22 ? folderBonus + livenessBonus : 0));

    if (!minTokensOk || bestText < textFloor || finalScore < 0.36) continue;

    const confidence: "high" | "medium" = bestView.exactNorm >= 0.9 || finalScore >= 0.58 ? "high" : "medium";
    const coldLarge = (c.ctxUsed || 0) >= LONG && (!c.warm || c.warm <= t);
    const recommendedAction: "open" | "handoff" = isActive
      ? "open"
      : c.suggest?.action === "handoff" || coldLarge || c.hasLiveTimer
        ? "handoff"
        : "open";

    const whyParts: string[] = [];
    if (bestView.exactNorm >= 0.9) whyParts.push("same opening prompt");
    else if (bestView.sharedTerms.length) whyParts.push(`matches ${bestView.sharedTerms.slice(0, 4).join(", ")}`);
    if (folderRel === "same") whyParts.push("same folder");
    else if (folderRel === "related") whyParts.push("related folder");
    if (isActive) whyParts.push(c.status === "waiting" ? "waiting for you" : "active now");
    else if (c.history?.status === "waiting-on-user") whyParts.push("waiting on you");
    else if (c.history?.status === "open-next-steps") whyParts.push("open next steps");
    if (!isActive && coldLarge) whyParts.push(`~${Math.round(c.ctxUsed / 1000)}k cold cache`);

    results.push({
      uid: c.uid,
      title: c.history?.title || c.title,
      account: c.account,
      project: c.history?.project || c.project,
      status: c.status,
      historyStatus: c.history?.status,
      updated: c.updated,
      ctxUsed: c.ctxUsed || 0,
      coldLarge,
      score: Number(finalScore.toFixed(3)),
      confidence,
      folderRel,
      reason: whyParts.join(" · "),
      sharedTerms: bestView.sharedTerms,
      recommendedAction,
    });
  }

  results.sort((a, b) => b.score - a.score);
  return results.slice(0, opts.limit ?? 2);
}

// ---------------------------------------------------------------- live core integration
/** The stored first prompt ends after 1,200 characters. The search index has all of it. */
function wholePrompt(s: Pick<Session, "uid" | "firstPrompt">): string {
  if (!s.firstPrompt.endsWith("…")) return s.firstPrompt;
  const begin = s.firstPrompt.slice(0, -1);
  const said = db
    .query(
      "SELECT fts.text AS text FROM ftsmap JOIN fts ON fts.rowid=ftsmap.rowid WHERE ftsmap.uid=? AND ftsmap.role='user' ORDER BY ftsmap.ts LIMIT 5",
    )
    .all(s.uid) as { text: string }[];
  return said.map((x) => bare(x.text)).find((x) => x.startsWith(begin)) || s.firstPrompt;
}

export function checkDuplicates(req: DuplicateCheckReq): DuplicateMatch[] {
  if (req.private === true) return [];
  const prompt = String(req.prompt || "").trim();
  if (prompt.length < 12) return [];

  const t = now();
  const histByUid = new Map<string, HistoryEntry>();
  for (const e of allEntries()) histByUid.set(e.uid, e);

  const sugByUid = new Map<string, DuplicateCandidate["suggest"]>();
  const sg = suggest.state();
  for (const c of sg.continue || []) {
    for (const uid of c.uids || []) {
      if (!sugByUid.has(uid)) {
        sugByUid.set(uid, { title: c.title, why: c.why, prompt: c.prompt, action: c.action, cwd: c.cwd });
      }
    }
  }

  const candidates: DuplicateCandidate[] = [];
  for (const s of hub.all()) {
    if (s.private || hub.isPrivate(s.uid) || isSkippedSession(s)) continue;
    const h = histByUid.get(s.uid);
    candidates.push({
      uid: s.uid,
      account: s.account,
      cwd: s.cwd,
      project: s.project,
      place: s.place,
      title: s.title,
      firstPrompt: s.firstPrompt,
      wholePrompt: () => wholePrompt(s),
      created: s.created,
      updated: s.updated,
      status: s.status,
      ctxUsed: s.ctxUsed,
      warm: s.warm,
      hasLiveTimer: !!s.timers?.some((x) => x.at >= t - 60_000),
      hasLiveWork: !!(s.shells || s.jobs?.length),
      archived: s.archived,
      pinned: s.pinned,
      private: false,
      lead: s.lead,
      idea: s.idea,
      from: s.from,
      ideas: s.ideas,
      next: s.next,
      origin: s.origin,
      history: h,
      suggest: sugByUid.get(s.uid),
    });
  }

  const place = String(req.place || "").trim();
  const cwd = place ? String(req.cwd || "").trim() : expand(String(req.cwd || "").trim());
  const limit = Math.min(3, Math.max(1, Number(req.limit) || 2));
  return findDuplicates({ prompt, cwd, place, ideaIds: req.ideaIds, private: false, nowMs: t }, candidates, { limit });
}

export function beginDuplicate() {
  hub.onEvent((e) => {
    if (e.t === "gone") tokCache.delete(e.uid);
  });
}

/** For tests: clears in-memory tokenization and git-root caches. */
export function resetDuplicate() {
  tokCache.clear();
  rootCache.clear();
}
