# Shared settings: every tool, cache and model stays below $X_ENV.  Sourced by setup.sh and video.
# Only for bash: in zsh BASH_SOURCE is empty and the folder would be guessed wrongly.
if [ -z "${BASH_VERSION:-}" ] || [ ! -f "${BASH_SOURCE[0]:-/nonexistent}" ]; then echo "env.sh: use the 'video' command instead of sourcing this file" >&2; return 1 2>/dev/null || exit 1; fi
PYVER=3.12; UVVER=0.14.0
_H="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")" && pwd -P)"
# Where everything is: EXPLAINER_ENV, or what Baton has written down in env.path, or the folder "env" two levels above this skill.
X_ENV="${EXPLAINER_ENV:-$(cat "$_H/env.path" 2>/dev/null || true)}"; [ -n "$X_ENV" ] || X_ENV="$(cd "$_H/../../.." && pwd -P)/env"
case "$X_ENV" in /*) ;; *) echo "The folder of the installation has to be a full path: $X_ENV" >&2; return 1;; esac
mkdir -p "$X_ENV"/{bin,tmp,cache,models}; X_ENV="$(cd "$X_ENV" && pwd -P)"; export X_ENV
# The more natural voices have a folder of their own (setup_ming.sh): X_MING, or what Baton has written down in ming.path.
X_MING="${X_MING:-$(cat "$_H/ming.path" 2>/dev/null || true)}"; export X_MING="${X_MING:-$X_ENV/ming}"
export TMPDIR="$X_ENV/tmp" XDG_CACHE_HOME="$X_ENV/cache" XDG_CONFIG_HOME="$X_ENV/cache/config" XDG_DATA_HOME="$X_ENV/cache/data"
export UV_CACHE_DIR="$X_ENV/cache/uv" UV_PYTHON_INSTALL_DIR="$X_ENV/python" UV_TOOL_DIR="$X_ENV/cache/uv-tools" UV_NO_CONFIG=1
export HF_HOME="$X_ENV/models/hf" HF_HUB_DISABLE_TELEMETRY=1 HF_HUB_OFFLINE="${HF_HUB_OFFLINE:-1}" MPLCONFIGDIR="$X_ENV/cache/mpl" PYTHONPYCACHEPREFIX="$X_ENV/cache/pyc"
export CT2_VERBOSE=-1 PYTHONWARNINGS=ignore::SyntaxWarning TOKENIZERS_PARALLELISM=false      # no tips and warnings of the packages
export PATH="$X_ENV/venv/bin:$X_ENV/bin:$PATH" PYTHONPATH="$_H/../lib"
if [ "$(uname)" = Darwin ]; then
  export PATH="$PATH:/opt/homebrew/bin:/Library/TeX/texbin"       # a program that was not started from a terminal does not have them
  _B=/opt/homebrew/Library/Homebrew/os/mac/pkgconfig; _P="$_B/$(sw_vers -productVersion | cut -d. -f1)"; [ -d "$_P" ] || _P="$(ls -d "$_B"/* 2>/dev/null | sort -V | tail -1)"
  export PKG_CONFIG_PATH="/opt/homebrew/lib/pkgconfig:/opt/homebrew/share/pkgconfig:$_P"
  if command -v kpsewhich >/dev/null; then                        # lets our own dvisvgm find the fonts of the installed TeX
    TEXMFROOT="$(kpsewhich -var-value=TEXMFROOT)"; TEXMFCNF="$(kpsewhich -all texmf.cnf | while read -r f; do dirname "$f"; done | paste -sd: -)"; export TEXMFROOT TEXMFCNF
  fi
fi
