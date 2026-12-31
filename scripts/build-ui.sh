#!/bin/bash
# Bundles the interface into dist/ui (no network, no CDN). OUT: another folder. WORDS=linux: with what things are called there (scripts/linux/words.ts).
set -euo pipefail; cd "$(dirname "$0")/.."; . scripts/env.sh; OUT="${OUT:-dist/ui}"; rm -rf "$OUT"; mkdir -p "$OUT/fonts"
if [ "${WORDS:-}" = linux ]; then "$BUN" scripts/linux/build.ts app.js "$OUT"
else "$BUN" build ui/main.tsx --outdir "$OUT" --entry-naming app.js --minify --target browser --define 'process.env.NODE_ENV="production"' >/dev/null; fi
cp node_modules/katex/dist/fonts/*.woff2 "$OUT"/fonts/
# KaTeX lists woff2, woff and ttf; only woff2 is shipped.
{ sed -E 's/,url\(fonts\/[^)]*\.(woff|ttf)\) format\("(woff|truetype)"\)//g; s#url\(fonts/#url(/fonts/#g' node_modules/katex/dist/katex.min.css; cat node_modules/@xterm/xterm/css/xterm.css ui/styles/{base,frame,session,pages,over,phone}.css; } > "$OUT"/app.css
# Linux has no San Francisco. Inter is drawn in the same proportions, so that the layout holds; without it the font of the desktop is taken.
if [ "${WORDS:-}" = linux ]; then
  sed -E 's/-apple-system(, ?BlinkMacSystemFont)?(, ?"SF Pro Text")?/Inter, "Inter Variable", "Ubuntu Sans", Ubuntu, Cantarell/g; s/ui-monospace(, ?"SF Mono")?, ?Menlo/"Ubuntu Sans Mono", "Ubuntu Mono", "JetBrains Mono", "DejaVu Sans Mono"/g' "$OUT"/app.css >"$OUT"/app.css.new
  mv "$OUT"/app.css.new "$OUT"/app.css
fi
cp ui/index.html "$OUT"/index.html
# The phone: script and style carry their version, so that its stored copy is always the right one.
# With Bun and not with shasum, which not every Linux has in its PATH (on Arch it lies in /usr/bin/core_perl). The same SHA-1 as before.
V=$("$BUN" -e 'const h = new Bun.CryptoHasher("sha1"); for (const f of process.argv.slice(1)) h.update(require("fs").readFileSync(f)); console.log(h.digest("hex").slice(0, 12))' "$OUT"/app.js "$OUT"/app.css)
sed "s/BUILD/$V/g" ui/phone.html > "$OUT"/phone.html
cp ui/sw.js ui/manifest.webmanifest "$OUT"/
if [ "$(uname)" = Darwin ]; then
  [ -f dist/icon ] && [ dist/icon -nt shell/icon.swift ] || swiftc -O shell/icon.swift -o dist/icon
  dist/icon --phone "$OUT"
else
  "$BUN" scripts/linux/icon.ts --phone "$OUT"
fi
du -sh "$OUT" | cut -f1
