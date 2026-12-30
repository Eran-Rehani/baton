// Embedded terminals: a login shell in the session's folder, with the same clean environment and account as the agent.
import { existsSync } from "node:fs";
import { accountEnv, account } from "./config.ts";
import { loginShell } from "./os.ts";
import { HOME, agentEnv, rid } from "./util.ts";
interface T {
  p: any;
  term: any;
  buf: string;
  on: (d: string) => void;
}
const terms = new Map<string, T>();
/** The bit of a terminal's settings that shows what is typed. */
const ECHO = 0x8;
/** `cmd`: something else than the login shell, for example a connection to another machine. The end comes as `null`, with the exit code.
 * `hidden`: nothing that is typed is ever shown, also not what comes before the first question, which a terminal otherwise writes out. */
export function openTerm(
  cwd: string,
  acc: string | undefined,
  cols: number,
  rows: number,
  on: (id: string, d: string | null, code?: number) => void,
  cmd: string[] = loginShell(),
  hidden = false,
): string {
  const id = rid(),
    a = acc ? account(acc) : undefined,
    dec = new TextDecoder();
  const env = agentEnv({ ...(a ? accountEnv(a) : {}), TERM: "xterm-256color", COLORTERM: "truecolor", TERM_PROGRAM: "Baton" });
  const p = (Bun as any).spawn(cmd, {
    cwd: existsSync(cwd) ? cwd : HOME,
    env,
    terminal: {
      cols,
      rows,
      data(_t: any, d: Uint8Array) {
        on(id, dec.decode(d, { stream: true }));
      },
    },
  });
  if (hidden) p.terminal.localFlags &= ~ECHO;
  terms.set(id, { p, term: p.terminal, buf: "", on: () => {} });
  p.exited.then((code: number) => {
    terms.delete(id);
    on(id, null, code);
  });
  return id;
}
export const writeTerm = (id: string, d: string) => terms.get(id)?.term.write(d);
export const resizeTerm = (id: string, c: number, r: number) => terms.get(id)?.term.resize(c, r);
export function closeTerm(id: string) {
  const t = terms.get(id);
  if (t) {
    terms.delete(id);
    try {
      t.p.kill("SIGHUP");
      t.term.close();
    } catch {}
  }
}
export const termCount = () => terms.size;
