// What lies beside the files of a release: latest.json, which Baton and install.sh read, and SHA256SUMS. Also the text of the release, NOTES.md.
//   bun scripts/manifest.ts <folder with the finished files> [tag]
// The text is the part of CHANGELOG.md about this version. Without one there is no release, and neither when the tag names another version.
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [dir, tag] = process.argv.slice(2),
  root = join(import.meta.dir, ".."),
  stop = (s: string): never => {
    console.error(s);
    process.exit(1);
  };
if (!dir) stop("Usage: bun scripts/manifest.ts <folder> [tag]");
const version: string = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version,
  core = readFileSync(join(root, "core/version.ts"), "utf8").match(/VERSION = "([^"]+)"/)?.[1];
if (core !== version) stop(`package.json says ${version}, core/version.ts says ${core}`);
if (tag && tag !== `v${version}`) stop(`The tag is ${tag}, but this is version ${version}`);
const notes = readFileSync(join(root, "CHANGELOG.md"), "utf8")
  .split(/^## /m)
  .find((x) => x.split(/\s/)[0] === version)
  ?.replace(/^.*\n/, "")
  .trim();
if (!notes) stop(`CHANGELOG.md has nothing about ${version}`);
/** What has to be there, so that nobody finds a release without a file for their computer. */
const need = [
    `Baton-${version}-mac-arm64.zip`,
    ...["x64", "arm64"].map((a) => `baton-${version}-linux-${a}.tar.gz`),
    ...["amd64", "arm64"].map((a) => `baton_${version}_${a}.deb`),
    "PKGBUILD", // for Arch, with the checksums of the two archives
  ],
  own = ["latest.json", "SHA256SUMS", "NOTES.md"],
  names = readdirSync(dir)
    .filter((n) => !own.includes(n))
    .sort(),
  lacks = need.filter((n) => !names.includes(n)),
  more = names.filter((n) => !need.includes(n));
if (lacks.length || more.length) stop(`Missing: ${lacks.join(", ") || "nothing"}. Not expected: ${more.join(", ") || "nothing"}`);
const files = Object.fromEntries(
  names.map((n) => {
    const data = readFileSync(join(dir, n));
    return [n, { sha256: new Bun.CryptoHasher("sha256").update(data).digest("hex"), size: data.length }];
  }),
);
writeFileSync(join(dir, "latest.json"), JSON.stringify({ version, notes, files }, null, 2) + "\n");
writeFileSync(join(dir, "SHA256SUMS"), names.map((n) => `${files[n].sha256}  ${n}\n`).join(""));
writeFileSync(
  join(dir, "NOTES.md"),
  `${notes}

## Install or update

\`\`\`sh
curl -fsSL https://raw.githubusercontent.com/MuzzyBear54/baton/main/install.sh | bash
\`\`\`

For a Mac with Apple silicon (macOS 14 or later), Ubuntu, Debian and other Linux. Baton from a release also updates itself. A file that you load here in
a browser is stopped by macOS, because Apple does not know its maker; the line above avoids that.
`,
);
console.log(`Baton ${version}: ${names.length} files, latest.json, SHA256SUMS and NOTES.md in ${dir}`);
