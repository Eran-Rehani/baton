#!/bin/bash
# Builds everything this skill needs in ONE folder and writes nothing outside it (about 3 GB, of which 0.8 GB are models). For a Mac and for Ubuntu.
# Run it again at any time: finished steps are skipped.   Usage: setup.sh [full path of the folder]
# What has to be there already (LaTeX, ffmpeg, Cairo, a compiler): needs.sh lists what is missing, and how one gets it.
set -euo pipefail
HERE="$(cd "$(dirname "$(readlink -f "$0")")" && pwd -P)"
[ -z "${1:-}" ] || export EXPLAINER_ENV="$1"
source "$HERE/env.sh"
step() { printf '\n== %s\n' "$*"; }
echo "Folder: $X_ENV"
missing="$("$HERE/needs.sh")"
[ -z "$missing" ] || { printf 'Not found on this computer:\n%s\nThese are programs of the system: ask the user before you install them.\n' "$missing"; exit 1; }

step "1/5 Python $PYVER, a copy of its own"
if [ ! -x "$X_ENV/bootstrap/bin/uv" ]; then
  /usr/bin/python3 -m venv "$X_ENV/bootstrap"; "$X_ENV/bootstrap/bin/python" -m pip install --no-cache-dir --disable-pip-version-check -q "uv==$UVVER"
fi
UV="$X_ENV/bootstrap/bin/uv"
"$UV" python install -q --no-bin "$PYVER"                       # --no-bin: uv would also write to ~/.local/bin
[ -x "$X_ENV/venv/bin/python" ] || "$UV" venv -q --managed-python --python "$PYVER" "$X_ENV/venv"
"$X_ENV/venv/bin/python" --version

step "2/5 dvisvgm (formulas)"
if [ "$(uname)" = Darwin ] && [ ! -x "$X_ENV/bin/dvisvgm" ]; then      # from the TeX Live archive; Ubuntu has a package of it
  T="$(mktemp -d "$X_ENV/tmp/dvisvgm.XXXX")"; A=systems/texlive/tlnet
  U="$(curl -fsSL --max-time 120 -o "$T/d.tar.xz" -w '%{url_effective}' "https://mirror.ctan.org/$A/archive/dvisvgm.universal-darwin.tar.xz")"
  curl -fsSL --max-time 120 -o "$T/db.xz" "${U%/archive/*}/tlpkg/texlive.tlpdb.xz"          # the same mirror publishes the checksum
  "$X_ENV/venv/bin/python" - "$T" <<'PY'
import hashlib, lzma, re, sys
t = sys.argv[1]; db = lzma.open(t + "/db.xz", "rt", encoding="utf-8").read(); entry = db[db.index("\nname dvisvgm.universal-darwin\n"):]
want = re.search(r"^containerchecksum (\w+)", entry, re.M).group(1); got = hashlib.sha512(open(t + "/d.tar.xz", "rb").read()).hexdigest()
sys.exit(0 if want == got else "dvisvgm: the checksum is not the published one")
PY
  mkdir "$T/x" && tar -xJf "$T/d.tar.xz" -C "$T/x" && install -m 755 "$T/x/bin/universal-darwin/dvisvgm" "$X_ENV/bin/dvisvgm"
  rm -r "${T:?}"
fi
dvisvgm --version

step "3/5 Python packages, the exact versions of requirements.lock"
"$UV" pip install -q --python "$X_ENV/venv/bin/python" "$(grep '^pkgconf==' "$HERE/requirements.lock")"       # pycairo is compiled in the next line and needs it
if [ "$(uname)" = Darwin ]; then "$UV" pip sync -q --python "$X_ENV/venv/bin/python" "$HERE/requirements.lock"
else                                                            # without the libraries for graphics cards, which are several GB and not used here
  grep -vE '^(cuda|nvidia)-|^ ' "$HERE/requirements.lock" >"$X_ENV/tmp/linux.lock"
  "$UV" pip sync -q --torch-backend cpu --python "$X_ENV/venv/bin/python" "$X_ENV/tmp/linux.lock"
fi

step "4/5 Models: voice (Kokoro) and speech recognizer (Whisper)"
"$HERE/fetch_models.sh"

step "5/5 Test"
"$HERE/video" doctor
