// Fills packaging/arch/PKGBUILD with the version of package.json and the checksums of the archives that were built, into dist/linux/arch/.
//   bun scripts/linux/pkgbuild.ts                 from dist/linux (after bun scripts/linux/build.ts x64 arm64)
//   bun scripts/linux/pkgbuild.ts <from> <to>     the archives in <from>, the filled PKGBUILD into <to>
// It submits nothing anywhere.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = join(import.meta.dir, "../.."),
  from = resolve(process.argv[2] || join(root, "dist/linux")),
  to = resolve(process.argv[3] || join(root, "dist/linux/arch")),
  version: string = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
let text = readFileSync(join(root, "packaging/arch/PKGBUILD"), "utf8").replace(/^pkgver=.*$/m, `pkgver=${version}`);
for (const arch of ["x64", "arm64"]) {
  const f = join(from, `baton-${version}-linux-${arch}.tar.gz`);
  if (!existsSync(f)) {
    console.error(`Not there: ${f}. Build both first: bun scripts/linux/build.ts x64 arm64`);
    process.exit(1);
  }
  text = text.replace(`@SHA256_${arch.toUpperCase()}@`, new Bun.CryptoHasher("sha256").update(readFileSync(f)).digest("hex"));
}
mkdirSync(to, { recursive: true });
writeFileSync(join(to, "PKGBUILD"), text);
console.log(`Wrote ${join(to, "PKGBUILD")} for Baton ${version}`);
