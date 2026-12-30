// The login to the cluster with the real ssh, through a real gateway. A pretend ssh only does what somebody believed: with it everything
// worked, while the real one lost every connection at the moment of success. Gateway and cluster are two servers on this Mac that only this
// test can reach; keys and settings are made for it, and neither the owner's nor the Keychain are used. It needs sshd (openssh-server).
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import { call, down, events, extra, home, restart, until, up } from "./harness.ts";

const dir = mkdtempSync("/tmp/bt-gate-"), // short: the path of a connection has little room
  at = (f: string) => join(dir, f),
  PASS = "correct horse",
  servers: any[] = [];
const run = (...cmd: string[]) => {
  const r = Bun.spawnSync(cmd, { stdout: "pipe", stderr: "pipe" });
  if (r.exitCode) throw new Error(`${cmd[0]}: ${r.stderr}`);
};
const freePort = () => {
  const l = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } }),
    p = l.port;
  l.stop(true);
  return p;
};
const answers = (port: number) =>
  Bun.connect({ hostname: "127.0.0.1", port, socket: { data() {} } }).then(
    (s) => (s.end(), true),
    () => false,
  );
beforeAll(async () => {
  run("/usr/bin/ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-f", at("host"));
  // With a passphrase, so that ssh asks in the terminal on both legs, as for a one-time code and a password.
  run("/usr/bin/ssh-keygen", "-q", "-t", "ed25519", "-N", PASS, "-f", at("key"));
  const gate = freePort(),
    goal = freePort();
  for (const [name, port, ...more] of [
    ["gate", gate, `PermitOpen 127.0.0.1:${goal}`],
    ["goal", goal, "AllowTcpForwarding no"],
  ] as [string, number, string][]) {
    writeFileSync(
      at(`${name}.conf`),
      [
        `Port ${port}`,
        "ListenAddress 127.0.0.1",
        `HostKey ${at("host")}`,
        `AuthorizedKeysFile ${at("key.pub")}`,
        "PidFile none",
        "StrictModes no",
        "UsePAM no",
        "PasswordAuthentication no",
        "KbdInteractiveAuthentication no",
        "MaxSessions 0", // a login leads to no shell and no command
        ...more,
        "",
      ].join("\n"),
    );
    servers.push(
      Bun.spawn(["/usr/sbin/sshd", "-D", "-e", "-f", at(`${name}.conf`)], { stdin: "ignore", stdout: "ignore", stderr: "ignore" }),
    );
    for (let i = 0; !(await answers(port)); i++) {
      if (i > 100) throw new Error(`${name} does not answer`);
      await Bun.sleep(50);
    }
  }
  writeFileSync(
    at("config"),
    `Host cluster
  Port ${goal}
  ProxyJump gate
Host gate
  Port ${gate}
Host *
  HostName 127.0.0.1
  User ${userInfo().username}
  IdentityFile ${at("key")}
  IdentitiesOnly yes
  IdentityAgent none
  AddKeysToAgent no
  IgnoreUnknown UseKeychain
  UseKeychain no
  UserKnownHostsFile ${at("known")}
  GlobalKnownHostsFile /dev/null
  StrictHostKeyChecking accept-new
`,
  );
  // The app's own command line, to the letter: the real ssh with these settings, and its connection in this folder.
  const socket = String.raw`\/tmp\/cluster-%r.sock`;
  writeFileSync(at("ssh"), `#!/bin/bash\nexec /usr/bin/ssh -F ${at("config")} "\${@//${socket}/${at("m.sock")}}"\n`, { mode: 0o755 });
  // Where the owner's shell looks: zsh on a Mac, bash on Linux, which reads .profile when it is a login shell.
  if (process.platform === "linux") Object.assign(extra, { SHELL: "/bin/bash" });
  writeFileSync(
    join(home, process.platform === "linux" ? ".profile" : ".zshrc"),
    process.platform === "linux" ? `PATH=${dir}:$PATH\n` : `path=(${dir} $path)\n`,
  );
  Object.assign(extra, { BATON_SSH: at("ssh"), BATON_SCP: "/usr/bin/false", BATON_SSH_CONFIG: at("config") });
  await up();
}, 30000);
afterAll(async () => {
  Bun.spawnSync([at("ssh"), "-S", "/tmp/cluster-%r.sock", "-O", "exit", "cluster"], { stdout: "ignore", stderr: "ignore" });
  await down();
  for (const s of servers) s.kill();
  await Promise.all(servers.map((s) => s.exited));
  rmSync(dir, { recursive: true, force: true });
});
const seen = (id: string) =>
    events
      .filter((e) => e.t === "term" && e.id === id && e.d)
      .map((e) => e.d)
      .join(""),
  ended = (id: string) => events.find((e) => e.t === "term" && e.id === id && e.d === null),
  begin = (): Promise<string> => call("term", { login: "cluster", cols: 80, rows: 12 }),
  connected = () => call("machineConnected", { id: "cluster" }),
  /** What of ssh still runs with the settings of this test. */
  left = () =>
    Bun.spawnSync(["/bin/ps", "-axo", "command="])
      .stdout.toString()
      .split("\n")
      .filter((l) => l.includes(at("config")));
/** Types this at every question until the terminal ends; what is typed `early` comes before the first question. */
const login = async (pass: string, early = "") => {
  const id = await begin();
  if (early) await call("termIn", { id, d: `${early}\r` });
  for (let n = 1; ; n++) {
    await until(() => ended(id) || seen(id).split("Enter passphrase").length > n, 15000);
    if (ended(id)) return { id, code: ended(id).code as number, asked: n - 1 };
    await call("termIn", { id, d: `${pass}\r` });
  }
};

test("a login through the gateway stands after the terminal has ended, and outlives Baton", async () => {
  expect(await connected()).toBe(false);
  const no = await login("wrong");
  expect(no.code).not.toBe(0);
  expect(seen(no.id)).toContain("Connection closed"); // no more than that: ssh keeps to itself what the gateway says
  expect(await connected()).toBe(false);

  const yes = await login(PASS, "typed too early");
  expect(yes).toMatchObject({ code: 0, asked: 2 }); // once for the gateway, once for the cluster
  expect(seen(yes.id)).not.toMatch(/early|horse/); // ssh forgets what came too early, and the terminal does not write it out
  expect(await connected()).toBe(true);
  await Bun.sleep(1200);
  expect(await connected()).toBe(true);
  await restart();
  expect(await connected()).toBe(true);
}, 45000);

test("a login that is given up halfway leaves nothing behind", async () => {
  Bun.spawnSync([at("ssh"), "-S", "/tmp/cluster-%r.sock", "-O", "exit", "cluster"], { stdout: "ignore", stderr: "ignore" });
  await until(() => !left().length);
  const id = await begin();
  await until(() => seen(id).includes("Enter passphrase"), 9000);
  expect(left().length).toBeGreaterThan(1); // ssh, and the second one for the gateway
  // A stray Ctrl-Z does not freeze it: once that is taken back, the right words lead on to the second question.
  await call("termIn", { id, d: "\x1a" });
  await Bun.sleep(150);
  await call("termIn", { id, d: `\x7f${PASS}\r` });
  await until(() => seen(id).split("Enter passphrase").length > 2, 9000);
  await call("termEnd", { id });
  await until(() => !left().length);
  expect(await connected()).toBe(false);
}, 30000);
