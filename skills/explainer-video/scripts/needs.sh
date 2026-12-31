#!/bin/bash
# What has to be on this computer before setup.sh can run, and is not: one line each, "name<tab>command that installs it". Silent if nothing is missing.
# These are programs of the system, so nobody installs them without the user's word.
set -uo pipefail
[ "$(uname)" != Darwin ] || export PATH="$PATH:/opt/homebrew/bin:/Library/TeX/texbin"       # a program without a terminal does not have them
has() { command -v "$1" >/dev/null 2>&1; }
need() { printf '%s\t%s\n' "$1" "$2"; }
if [ "$(uname)" = Darwin ]; then
  { has latex && has kpsewhich; } || need "LaTeX" "brew install --cask basictex"
  { has ffmpeg && has ffprobe; } || need "ffmpeg" "brew install ffmpeg"
  [ -f /opt/homebrew/lib/pkgconfig/cairo.pc ] || need "Cairo" "brew install cairo"
  xcode-select -p >/dev/null 2>&1 || need "Apple's command line tools" "xcode-select --install"
elif ! has apt-get; then
  # The names differ with every distribution, so what is needed is named, and not a command that may be wrong.
  { has latex && has kpsewhich && [ -n "$(kpsewhich lmodern.sty)" ] && [ -n "$(kpsewhich bm.sty)" ]; } || need "LaTeX" "with your package manager: TeX Live with latexextra, fontsrecommended and lmodern"
  has dvisvgm || need "dvisvgm" "with your package manager: dvisvgm, often a part of TeX Live"
  { has ffmpeg && has ffprobe; } || need "ffmpeg" "with your package manager: ffmpeg"
  { has cc && has pkg-config && pkg-config --exists cairo pangocairo; } || need "Cairo, Pango and a compiler" "with your package manager: gcc, pkg-config, and Cairo and Pango for development"
  { has python3 && python3 -c 'import ensurepip, venv' 2>/dev/null; } || need "Python's venv" "with your package manager: the venv module of Python"
  has curl || need "curl" "with your package manager: curl"
else
  { has latex && has kpsewhich && [ -n "$(kpsewhich lmodern.sty)" ] && [ -n "$(kpsewhich bm.sty)" ]; } || need "LaTeX" "sudo apt install texlive-latex-extra texlive-fonts-recommended lmodern"
  has dvisvgm || need "dvisvgm" "sudo apt install dvisvgm"
  { has ffmpeg && has ffprobe; } || need "ffmpeg" "sudo apt install ffmpeg"
  { has cc && has pkg-config && pkg-config --exists cairo pangocairo; } || need "Cairo, Pango and a compiler" "sudo apt install build-essential pkg-config libcairo2-dev libpango1.0-dev"
  { has python3 && python3 -c 'import ensurepip, venv' 2>/dev/null; } || need "Python's venv" "sudo apt install python3-venv"
  has curl || need "curl" "sudo apt install curl"
fi
exit 0
