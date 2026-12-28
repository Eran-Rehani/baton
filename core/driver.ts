import type { Access, Account, AccountCaps, Img, Item, Job, Pending, Prefs, Status } from "./types.ts";
import type { Stop } from "./flagged.ts";
import type { Place } from "./machines/types.ts";
import type { Transcript } from "./transcript.ts";

/** What a live agent reports. The hub implements this once for all providers. */
export interface Sink {
  items(list: Item[]): void;
  drop(id: string): void;
  status(s: Status, text?: string): void;
  pending(list: Pending[]): void;
  info(p: {
    model?: string;
    effort?: string;
    access?: Access;
    ctxUsed?: number;
    ctxMax?: number;
    /** When the provider last had it ready, and for how long. */ cachedAt?: number;
    ttl?: number;
    cost?: number;
    nativeId?: string;
    cwd?: string;
    title?: string;
    background?: number;
  }): void;
  caps(c: Partial<AccountCaps>): void;
  limits(l: {
    windows: { id: string; used: number; resetsAt: number | null; span: number }[];
    overage?: boolean;
    blocked?: boolean;
    resetsAt?: number | null;
  }): void;
  /** "stop": a safety check of the model has ended it, and the owner was not asked what to do. */
  turnEnd(r: { error?: string; limit?: boolean; resetsAt?: number | null; cancelled?: boolean; stop?: Stop }): void;
  exit(reason: string | null): void;
}
/** Lets the process of one session reach the owner's connected accounts through Baton, and only as far as the owner allows it. */
export interface Pass {
  url: string;
  token: string;
  account: string;
  uid: string;
}
export interface DriverOpts {
  account: Account;
  cwd: string;
  model?: string;
  effort?: string;
  access?: Access;
  title?: string;
  addDirs?: string[];
  readOnly?: boolean;
  /** A conversation about an idea: what it may look up without asking. Its commands get no network and see no logins. */ lookup?: Prefs["ideaWeb"];
  /** Existing native session to continue. */ resume?: string;
  fork?: boolean;
  /** Where a fork or in-place rewind ends: the last message (Claude Code) or turn (Codex) that belongs to it. */ at?: string;
  newId?: string;
  accountSwitch?: boolean;
  /** A single question (oneshot.ts): no tools, nothing of the owner's setup, nothing is kept. This text takes the place of the agent's own instructions. */ once?: string;
  /** The owner leads this session: when a safety check stops a message, the owner is asked. Otherwise the agent's program chooses another model. */
  asks?: boolean;
  /** Ephemeral private session: no local history, no connected accounts, pure chatbot + web search + one self-cleaning folder. */ private?: boolean;
  pass?: Pass;
  /** The machine on which the agent's program runs; absent: this Mac. */ place?: Place;
  /** Asked before every command and every message to a helper: why it may not run, or nothing. Baton can refuse here, but never allow. */
  guard?: (tool: string, input: any) => string | undefined;
  /** Something the agent, or one of its helpers, should know now. */ hint?: (helper?: string) => string | undefined;
  /** From how many tokens on the conversation is summarized by itself; 0: as the owner has set it. */ compactAt?: number;
  transcript: Transcript;
  sink: Sink;
}
export interface Rewound {
  can: boolean;
  why?: string;
  files: string[];
  add: number;
  del: number;
}
export interface Answer {
  choice: string;
  text?: string;
  answers?: Record<string, string>;
}
export interface Driver {
  start(): Promise<void>;
  /** Helpers inside the agent that work now. */ helpers?(): Job[];
  /** From how many tokens on it summarizes itself, from the next step on; null: as before. */ window?(
    tokens: number | null,
  ): Promise<void>;
  /** Summarizes an idle conversation now. */ compact?(keep: string): Promise<void>;
  send(text: string, images: Img[] | undefined, id: string): Promise<void>;
  interrupt(): Promise<void>;
  answer(id: string, a: Answer): Promise<void>;
  /** Apply settings to the running agent. Returns false when it must be restarted (resumed) to take effect. */
  configure(c: { model?: string; effort?: string; access?: Access }): Promise<boolean>;
  close(): Promise<void>;
  readonly alive: boolean;
  readonly pid?: number;
  /** Extra detail for the inspector (context breakdown). */ context?(): Promise<any>;
  /** Puts files back as they were when this message was sent. "dry" only says what would change. */
  rewind?(message: string, dry: boolean): Promise<Rewound>;
  /** What runs in the background, and the way to stop one of them. */ jobs?(): Job[];
  stopJob?(id: string): Promise<void>;
}
