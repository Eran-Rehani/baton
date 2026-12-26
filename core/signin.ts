// Which agents are signed out. Baton reads no login: an agent is signed out when its own program says so, and signed in again when it
// answers. Without this, an agent that lost its login just did nothing, and only the log knew why.
import { account, accounts } from "./config.ts";
import { emit } from "./hub.ts";
import { now, oneLine } from "./util.ts";

const SAYS =
  /not (?:logged|signed) in|(?:log|sign) ?in (?:again|required|to continue)|run \/login|please (?:log|sign) ?in|authenticat\w* (?:is )?(?:required|failed|expired)|authentication_error|unauthori[sz]ed|(?:token|credentials?|session|login) (?:has |have )?(?:expired|been revoked)|codex login|invalid (?:authentication|credentials)|OAuth (?:token|session)/i;
export const aboutLogin = (m: string) => SAYS.test(m);
let tell: (id: string) => void = () => {};
/** Called once when an agent turns out to be signed out. */
export const whenSignedOut = (f: typeof tell) => {
  tell = f;
};
const NAP = Number(process.env.BATON_SIGNIN_WAIT) || 8000;
/** After the owner has opened the sign-in: asks again until the agent answers, for some minutes. */
export async function recheck(id: string, ask: () => Promise<unknown>) {
  for (let i = 0; i < 40 && account(id)?.signedOut; i++) {
    await Bun.sleep(NAP);
    await ask().catch(() => {});
  }
}
/** What an agent's program has answered: an error, or nothing when all is well. Other errors say nothing about the login. */
export function heard(id: string, error?: string | null) {
  const a = account(id);
  if (!a || a.provider === "local") return; // the owner's own machines ask for no login
  if ((error && !aboutLogin(error)) || !!error === !!a.signedOut) return;
  a.signedOut = error ? { since: now(), why: oneLine(error, 160) } : undefined;
  emit({ t: "accounts", list: accounts.map((x) => ({ ...x, accountFile: undefined })) });
  if (error) tell(id);
}
