// Files that the owner gives to an agent. Pictures go to the model as pictures. Anything else is laid into a folder of that session, and the
// agent is told where: every agent can open files, and a data file or a long PDF does not belong into the conversation itself.
import { constants, copyFileSync, existsSync, lstatSync, readdirSync, rmSync, statSync } from "node:fs";
import { basename, extname, join } from "node:path";
import type { Img } from "./types.ts";
import { DATA, ensureDir } from "./util.ts";
import { ATTACHED } from "./wording.ts";

export const isPicture = (mime: string) => /^image\/(png|jpeg|gif|webp)$/.test(mime);
const ROOT = join(DATA, "files");
/** Every session has its own, so that no agent finds what was given to another. */
export const folderOf = (uid: string) => join(ROOT, uid.replace(/[^\w.-]+/g, "_"));
/** A name that is safe in a path and still says what it is. */
export const safeName = (n: string) => {
  const clean = basename(n.replace(/\\/g, "/"))
      .replace(/[\u0000-\u001f\u007f/:]+/g, " ")
      .replace(/^[.\s]+/, "")
      .trim(),
    ext = extname(clean).slice(0, 16);
  return `${clean.slice(0, clean.length - extname(clean).length).slice(0, 90) || "file"}${ext}`;
};
const size = (n: number) => (n < 1e3 ? `${n} bytes` : n < 1e6 ? `${Math.round(n / 1e3)} KB` : `${(n / 1e6).toFixed(1)} MB`);
/** What goes to the agent: the pictures as they are, and the text with the places of the other files. */
export function give(uid: string, text: string, list?: Img[], destDir?: string): { text: string; images?: Img[] } {
  const files = (list || []).filter((i) => !isPicture(i.mime) && i.path),
    images = (list || []).filter((i) => isPicture(i.mime));
  if (!files.length) return { text, images: images.length ? images : undefined };
  const dir = ensureDir(destDir || folderOf(uid)),
    at = files.map((f) => {
      const name = safeName(f.name || basename(f.path!)),
        ext = extname(name),
        stem = name.slice(0, name.length - ext.length);
      let p = join(dir, name);
      for (let n = 2; ; n++)
        try {
          copyFileSync(f.path!, p, constants.COPYFILE_FICLONE | constants.COPYFILE_EXCL);
          break;
        } catch (e: any) {
          if (e.code !== "EEXIST" || n > 999) throw e;
          p = join(dir, `${stem} ${n}${ext}`);
        }
      return `- ${p} (${size(statSync(p).size)})`;
    });
  return { text: `${text}${text ? "\n\n" : ""}${ATTACHED}\n${at.join("\n")}`, images: images.length ? images : undefined };
}
/** These are copies; the originals stay where they were. The oldest go when there is too much of them. */
export function tidyFiles(max = 3e9) {
  if (!existsSync(ROOT)) return;
  const l = readdirSync(ROOT)
    .map((d) => {
      const p = join(ROOT, d),
        s = statSync(p);
      return { p, at: s.mtimeMs, n: s.isDirectory() ? readdirSync(p).reduce((n, f) => n + lstatSync(join(p, f)).size, 0) : 0 };
    })
    .sort((a, b) => b.at - a.at);
  let n = 0;
  for (const x of l) if ((n += x.n) > max) rmSync(x.p, { recursive: true, force: true });
}
