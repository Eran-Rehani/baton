// baton-core notify --title … --body … [--from …] [--key …]
// The way for scripts on this Mac to tell the owner something: on the phone, and on the Now page. Works also when Baton is not running;
// then this process rings the phones itself. Prints what was reached. Exit code 0: a phone has it. 3: only the Mac. 1: nobody.
import { join } from "node:path";
import { beginDevices } from "./devices.ts";
import { openDb } from "./db.ts";
import { beginNotices, keep } from "./notices.ts";
import { DATA, readJson, run } from "./util.ts";

const USE = 'Usage: baton-core notify --title "…" [--body "…"] [--from "…"] [--key "…"]';
export async function notifyFrom(argv: string[]): Promise<number> {
  const o: Record<string, string> = {};
  for (let i = 0; i < argv.length; i += 2) {
    const k = /^--(title|body|from|key)$/.exec(argv[i])?.[1];
    if (!k || argv[i + 1] === undefined) {
      console.error(USE);
      return 2;
    }
    o[k] = argv[i + 1];
  }
  if (!o.title && !o.body) {
    console.error(USE);
    return 2;
  }
  const m = { title: o.title || o.body, body: o.title ? o.body : "", who: o.from, key: o.key },
    c = readJson<{ port?: number; token?: string }>(join(DATA, "core.json"));
  if (c?.port && c.token)
    try {
      const r = await fetch(`http://127.0.0.1:${c.port}/notify`, {
        method: "POST",
        headers: { "x-baton-token": c.token, "content-type": "application/json" },
        body: JSON.stringify(m),
        signal: AbortSignal.timeout(20_000),
      });
      if (r.ok) {
        const { phones } = (await r.json()) as { phones: number };
        console.log(`phones ${phones}, mac 1`);
        return phones ? 0 : 3;
      }
    } catch {} // nobody listens: go on without the core
  openDb();
  beginDevices();
  beginNotices();
  const n = keep(m),
    { deliver } = await import("./away.ts"),
    phones = await deliver(n),
    mac = await run([
      "/usr/bin/osascript",
      "-e",
      "on run a",
      "-e",
      "display notification (item 2 of a) with title (item 1 of a) subtitle (item 3 of a)",
      "-e",
      "end run",
      n.title,
      n.body || " ",
      n.who || "Baton",
    ]);
  console.log(`phones ${phones}, mac ${mac.code ? 0 : 1} (Baton is not running)`);
  return phones ? 0 : mac.code ? 1 : 3;
}
