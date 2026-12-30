// Commands for the Mac that holds the sessions, for example a Mac mini without a screen, and for the move to it. They only talk to the core
// that runs on the same Mac:
//   baton-core host-status [--json]          is it reachable for paired Macs and phones?
//   baton-core pair-mac [--enable] [--json]  shows a code for one Mac; --enable first turns the access on (an entry in Tailscale Serve)
//   baton-core move-copy                     writes a copy of Baton's own data for another Mac and prints where it lies
//   baton-core take-up <name>                puts back a copy that lies in the folder `backups`
// and one that needs no core:
//   baton-core disk-access                   has macOS given "Full Disk Access" to whoever is responsible for this process?
import { closeSync, openSync } from "node:fs";
import { join } from "node:path";
import { LINUX } from "./os.ts";
import { DATA, HOME, alive, readJson } from "./util.ts";

const COMMANDS = ["host-status", "pair-mac", "move-copy", "take-up", "disk-access"];
export const hostCommand = (argv: string[]) => argv.some((a) => COMMANDS.includes(a));

/** Opening this file needs Full Disk Access. Trying it asks nobody anything. */
export const diskAccess = (): "on" | "off" => {
  if (LINUX) return "on"; // there is no such permission
  try {
    closeSync(openSync(join(HOME, "Library/Application Support/com.apple.TCC/TCC.db"), "r"));
    return "on";
  } catch {
    return "off";
  }
};
function ask(c: { port: number; token: string }) {
  return (m: string, p: unknown = {}) =>
    new Promise<any>((ok, no) => {
      const ws = new WebSocket(`ws://127.0.0.1:${c.port}/ws`, { headers: { "x-baton-token": c.token } } as any),
        end = (f: () => void) => {
          clearTimeout(t);
          ws.onerror = ws.onmessage = null;
          ws.close();
          f();
        },
        t = setTimeout(() => end(() => no(new Error("Baton does not answer"))), 30_000);
      ws.onopen = () => ws.send(JSON.stringify({ id: 1, m, p }));
      ws.onerror = () => end(() => no(new Error("Baton does not answer")));
      ws.onmessage = (e) => {
        const d = JSON.parse(String(e.data));
        if (d.id === 1) end(() => (d.e ? no(new Error(d.e)) : ok(d.r)));
      };
    });
}
export async function hostCli(argv: string[]): Promise<number> {
  const what = COMMANDS.find((c) => argv.includes(c))!,
    json = argv.includes("--json"),
    c = readJson<{ port?: number; token?: string; pid?: number }>(join(DATA, "core.json"));
  if (what === "disk-access") {
    console.log(diskAccess());
    return 0;
  }
  if (!c?.port || !c.token || !c.pid || !alive(c.pid)) {
    console.error("Baton does not run on this Mac");
    return 1;
  }
  const rpc = ask({ port: c.port, token: c.token });
  try {
    if (what === "move-copy") {
      const r = await rpc("moveCopy");
      console.log(json ? JSON.stringify(r) : r.path);
      return 0;
    }
    if (what === "take-up") {
      const r = await rpc("backupRestore", { name: argv[argv.indexOf(what) + 1] || "" });
      console.log(json ? JSON.stringify(r) : `${r.entries} entries taken up`);
      return 0;
    }
    let st = await rpc("phones");
    if (what === "pair-mac" && !st.on && argv.includes("--enable")) st = await rpc("phonesOn", { on: true });
    if (what === "host-status") {
      const { on, ready, url, host, why } = st,
        macs = st.devices.filter((d: any) => d.scope === "mac").length;
      if (json) console.log(JSON.stringify({ on, ready, url, host, why, macs, phones: st.devices.length - macs }));
      else
        console.log(
          `${ready ? "ready" : on ? "not ready" : "off"} · ${host} · ${url || "no address"} · Macs: ${macs}${why ? ` · ${why}` : ""}`,
        );
      return ready ? 0 : 1;
    }
    if (!st.ready) {
      console.error(
        [st.why || "Access from other devices is off. Turn it on in Baton › Settings › Devices › Another Mac, or add --enable.", st.link]
          .filter(Boolean)
          .join("\n"),
      );
      return 1;
    }
    const r = await rpc("pairStart", { scope: "mac" });
    if (json) console.log(JSON.stringify({ url: st.url, host: st.host, code: r.code, until: r.until }));
    else console.log(`Address: ${st.url}\nCode:    ${r.code.slice(0, 4)} ${r.code.slice(4)} (for five minutes)`);
    return 0;
  } catch (e: any) {
    console.error(e?.message || String(e));
    return 1;
  }
}
