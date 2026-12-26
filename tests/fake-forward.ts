// What `ssh -N -L …` does, for the scripted SSH: fake-forward.ts <map of the machine's ports> <listen:port:host:port> …
import { closeSync, existsSync, readFileSync, writeSync } from "node:fs";
import { connect, createServer } from "node:net";
const [map, ...specs] = process.argv.slice(2),
  to = (port: string): number | undefined => (existsSync(map) ? JSON.parse(readFileSync(map, "utf8"))[port] : undefined);
await Promise.all(
  specs.map((s) => {
    const [host, here, , there] = s.split(":");
    return new Promise<void>((ok) =>
      createServer((a) => {
        const port = to(there);
        if (!port) return void a.destroy(); // nothing listens there
        const b = connect(port, "127.0.0.1"),
          // When the program that listens there ends, its connections end with it.
          t = setInterval(() => to(there) !== port && (a.destroy(), b.destroy()), 25);
        b.on("close", () => clearInterval(t));
        a.pipe(b).pipe(a);
        for (const [x, y] of [
          [a, b],
          [b, a],
        ] as const)
          x.on("error", () => y.destroy()).on("close", () => y.destroy());
      })
        .on("error", (e) => {
          console.error(`bind [127.0.0.1]:${here}: ${e.message}`);
          process.exit(255);
        })
        .listen(+here, host, ok),
    );
  }),
);
writeSync(1, "up\n"); // ssh's local command, once the ports stand
closeSync(1); // the real one does not keep its output open for as long as it lives
