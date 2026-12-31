// The "tar" of the Linux package and of the archive for every other Linux (build.ts). Written here, because a Mac's tar would bring its own extras.
import { chmodSync, cpSync, readFileSync, readdirSync, readlinkSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export interface Entry {
  name: string;
  mode: number;
  data?: Uint8Array;
  link?: string;
}
/** `built`: the time of every file. */
export function tar(l: Entry[], built: number): Uint8Array {
  const parts: Uint8Array[] = [];
  for (const e of l) {
    const h = Buffer.alloc(512),
      oct = (n: number, at: number, len: number) => h.write(n.toString(8).padStart(len - 1, "0") + "\0", at, "latin1"),
      size = e.data?.length ?? 0,
      dir = !e.data && !e.link;
    if (Buffer.byteLength(e.name) > 99) throw new Error(`Too long for a package: ${e.name}`);
    h.write(e.name, 0, "utf8");
    oct(e.mode, 100, 8);
    oct(0, 108, 8); // root
    oct(0, 116, 8);
    oct(size, 124, 12);
    oct(Math.floor(built / 1000), 136, 12);
    h.write("        ", 148, "latin1");
    h.write(e.link ? "2" : dir ? "5" : "0", 156, "latin1");
    if (e.link) h.write(e.link, 157, "utf8");
    h.write("ustar\0" + "00", 257, "latin1");
    h.write("root", 265, "latin1");
    h.write("root", 297, "latin1");
    h.write(
      h
        .reduce((a, b) => a + b, 0)
        .toString(8)
        .padStart(6, "0") + "\0 ",
      148,
      "latin1",
    );
    parts.push(h);
    if (e.data) parts.push(e.data, Buffer.alloc((512 - (size % 512)) % 512));
  }
  return Buffer.concat([...parts, Buffer.alloc(1024)]);
}
/** Everything below a folder, folders first, in the order of the names. */
export function entries(dir: string, at = "."): Entry[] {
  return readdirSync(join(dir, at), { withFileTypes: true })
    .sort((a, b) => (a.name < b.name ? -1 : 1))
    .flatMap((f): Entry[] => {
      const name = `${at}/${f.name}`,
        p = join(dir, name);
      if (f.isSymbolicLink()) return [{ name, mode: 0o777, link: readlinkSync(p) }];
      if (f.isDirectory()) return [{ name: name + "/", mode: 0o755 }, ...entries(dir, name)];
      return [{ name, mode: statSync(p).mode & 0o111 ? 0o755 : 0o644, data: readFileSync(p) }];
    });
}

/**
 * The archive: the files that the package puts into /usr (laid out in `laid`), in one folder "baton" with the script that puts them into one
 * person's home. `dir` is where it is put together; `about` goes into build.json and says which processor it is for.
 */
export function archive(laid: string, dir: string, about: { version: string; built: number; arch: string }): Uint8Array {
  const top = join(dir, "baton");
  rmSync(dir, { recursive: true, force: true });
  cpSync(join(laid, "usr/lib/baton"), join(top, "lib"), { recursive: true });
  cpSync(join(laid, "usr/share"), join(top, "share"), { recursive: true });
  writeFileSync(join(top, "lib/build.json"), JSON.stringify({ ...about, how: "user" }));
  writeFileSync(join(top, "install"), readFileSync(join(import.meta.dir, "portable-install.sh")));
  chmodSync(join(top, "install"), 0o755);
  const l = entries(dir).map((e) => ({ ...e, name: e.name.slice(2) })); // "baton/…", without "./"
  return Bun.gzipSync(new Uint8Array(tar(l, about.built)), { level: 9 });
}
