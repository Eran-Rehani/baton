// Models that run on the owner's own machines, as Baton sees them. Shared with the interface; no runtime imports here.
export type Kind = "ollama" | "lmstudio" | "openai";
/** What a model server offers. Baton does not run models, it talks to the programs that do. */
export interface LocalModel {
  /** Its name on the server. */ id: string;
  name: string;
  /** "9.7B" */ size?: string;
  /** The longest text it can take, in tokens. */ max?: number;
  /** Its window as it is loaded now, where the server decides that. */ now?: number;
  /** False: it can only talk. Unknown for plain servers. */ tools?: boolean;
  vision?: boolean;
  /** How it can think: "switch" on or off, "levels" low to high. */ think?: "switch" | "levels";
  /** Its server knows it by another name. */ as?: string;
}
/** Where a model server is and how to talk to it. The place is a property like any other: nothing takes it for granted. */
export interface ModelServer {
  id: string;
  name: string;
  /** A machine of core/machines. Its server is asked on its own loopback address, through SSH if it is another machine. */ place?: string;
  port?: number;
  /** Or an address in the owner's own network. */ address?: string;
  kind: Kind;
  /** The window that Baton asks for, in tokens. Longer ones need more memory on that machine. */ ctx: number;
  /** A key for it lies in the keychain. */ key?: boolean;
  /** As it was last seen. */ models: LocalModel[];
}
/** A model that Baton starts itself on the PC, with a script of the owner. The server there has one model at a time. */
export interface Starter {
  id: string;
  name: string;
  script: string;
  args: Record<string, string>;
  /** Part of the name that the server gives it. */ like: string;
  /** Its window, as the script starts it. */ ctx: number;
}
/** The same for the interface, with how it is right now. */
export interface ServerView extends ModelServer {
  /** The machine in words. */ where: string;
  state: "new" | "on" | "off";
  why?: string;
  busy?: boolean;
  /** Baton can start it: LM Studio on the machine that Baton runs on. */ start?: boolean;
  /** Baton starts and ends its models by itself, when somebody writes to one. */ auto?: boolean;
}
export const KINDS: Record<Kind, string> = { ollama: "Ollama", lmstudio: "LM Studio", openai: "Model server" };
