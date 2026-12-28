#!/bin/bash
# Moves Baton, with the files and conversations it works on, to a Mac that is always on. Runs on the Mac that has them now; the other one is
# reached by its SSH name. The whole way is in docs/MAC_MINI_SETUP.md.
#   scripts/move.sh check <ssh name>         looks at both Macs and says what is missing; changes nothing
#   scripts/move.sh copy  <ssh name> [--try] files, conversations and settings of the agents; --try only says how much
#   scripts/move.sh data  <ssh name>         Baton's own data: pins, folders, notes, schedules, ideas, pictures
# "copy" and "data" can run again and again until the move is done: they take what is newer here, and delete nothing there.
# Logins, private keys and passwords are never copied. The owner signs in there.
set -euo pipefail
CMD="${1:-}" HOST="${2:-}" TRY="${3:-}"
case "$CMD" in check | copy | data) ;; *) HOST= ;; esac
if [ -z "$HOST" ] || [[ "$HOST" == -* ]] || { [ -n "$TRY" ] && [ "$TRY" != --try ]; }; then
  sed -n '4,6p' "$0" | cut -c3-
  exit 2
fi
SSH="${BATON_SSH:-/usr/bin/ssh}" # another one in tests
RSH="$SSH -o BatchMode=yes -o ConnectTimeout=8"
DATA="Library/Application Support/Baton"
CORE="Applications/Baton.app/Contents/MacOS/baton-core"
there() { $RSH "$HOST" "$@"; }
cd "$HOME"

PROJECTS=(workspace Overleaf)
# Of the agents only what the owner has written or said, by name. Whatever is not here stays: logins, caches, what runs right now.
AGENTS=(.gitconfig .ssh/config .ssh/known_hosts)
for d in .claude .claude-secondary .claude-work; do
  for f in projects file-history skills plugins agents commands CLAUDE.md settings.json history.jsonl; do AGENTS+=("$d/$f"); done
done
for f in sessions archived_sessions session_index.jsonl AGENTS.md config.toml rules skills prompts; do AGENTS+=(".codex/$f"); done
for f in conversations brain implicit annotations media_cas history.jsonl settings.json; do AGENTS+=(".gemini/antigravity-cli/$f"); done
AGENTS+=(.gemini/GEMINI.md .gemini/config .config/opencode)
for f in snapshot tool-output repos storage; do AGENTS+=(".local/share/opencode/$f"); done
# Should a login lie between them after all, it stays here.
NEVER=(--exclude .DS_Store --exclude auth.json --exclude '.credentials*' --exclude 'credentials*' --exclude 'oauth_creds*' --exclude 'google_accounts*' --exclude '*.pem' --exclude '*.key' --exclude 'id_*')
# Databases that may be in use: a copy in one piece is made first.
BASES=()
for f in .codex/state_*.sqlite .codex/thread_history_*.sqlite .gemini/antigravity-cli/conversation_summaries.db .local/share/opencode/opencode.db; do
  [ ! -f "$f" ] || BASES+=("$f")
done
# Of Baton's folder what is in no backup and cannot be made again.
OWN=(HISTORY.md ideas local pictures files attachments handoffs worktrees)

not_moved() {
  [ ! -f "$DATA/client.json" ] || {
    echo "This Mac is paired to another one already. What lies there is newer now, so nothing is copied."
    exit 1
  }
}
have() { for f in "$@"; do [ ! -e "$f" ] || printf './%s\0' "$f"; done; }
send() { # the names come in, ended by a zero byte
  local l=() f
  while IFS= read -r -d '' f; do l+=("$f"); done
  [ ${#l[@]} -gt 0 ] || return 0
  rsync -auR ${TRY:+-n} --stats "$@" -e "$RSH" "${l[@]}" "$HOST:" | grep -E '^(Number of (regular )?files transferred|Total transferred file size)' || true
}

# What the other Mac says about itself. Not inside $( ): the bash of macOS cannot read a text like this there.
asked() {
  there bash -s <<'THERE'
say() { printf '%s=%s\n' "$1" "$2"; }
say user "$(id -un)"; say home "$HOME"; say arch "$(uname -m)"; say macos "$(sw_vers -productVersion)"
say free "$(df -g "$HOME" | awk 'NR==2{print $4}')"
say console "$(stat -f %Su /dev/console)"
say vault "$(fdesetup status 2>/dev/null | head -1)"
say auto "$(defaults read /Library/Preferences/com.apple.loginwindow autoLoginUser 2>/dev/null)"
say sleep "$(pmset -g custom 2>/dev/null | awk '/AC Power/{a=1} a&&$1=="sleep"{print $2; exit}')"
say restart "$(pmset -g custom 2>/dev/null | awk '/AC Power/{a=1} a&&$1=="autorestart"{print $2; exit}')"
P=$(zsh -ilc 'print -r -- "__P__$PATH"' 2>/dev/null </dev/null | sed -n 's/.*__P__//p'); [ -z "$P" ] || PATH="$P:$PATH"
for t in git bun claude codex agy opencode; do say "tool_$t" "$(command -v $t)"; done
T=$(command -v tailscale || ls /Applications/Tailscale.app/Contents/MacOS/Tailscale 2>/dev/null)
say tail "$([ -n "$T" ] && "$T" status --json 2>/dev/null | sed -n 's/.*"BackendState": *"\([^"]*\)".*/\1/p' | head -1)"
say clt "$(xcode-select -p 2>/dev/null)"
# Only whether the file is there that a sign-in leaves behind.
in_() { [ -f "$HOME/$2" ] && say "in_$1" yes; }
in_ claude-1 .claude.json; in_ claude-2 .claude-secondary/.claude.json; in_ claude-work .claude-work/.claude.json; in_ codex .codex/auth.json; in_ opencode .local/share/opencode/auth.json
say drive "$(ls -d "$HOME"/Library/CloudStorage/GoogleDrive-* 2>/dev/null | wc -l | tr -d ' ')"
C="$HOME/Applications/Baton.app/Contents/MacOS/baton-core"
say baton "$([ -x "$C" ] && "$C" --version)"
say disk "$([ -x "$C" ] && "${C%-core}" --host disk-access 2>/dev/null)"
say paired "$([ -f "$HOME/Library/Application Support/Baton/client.json" ] && echo yes)"
THERE
}
case "$CMD" in
  check)
    BAD=0
    yes() { echo "ok       $1"; }
    no() { echo "missing  $1"; BAD=1; }
    look() { echo "look     $1"; }
    OUT=$(asked) || {
      echo "missing  SSH to that Mac without a password: Remote Login there, a key of this Mac, and its name in ~/.ssh/config"
      exit 1
    }
    get() { printf '%s\n' "$OUT" | sed -n "s/^$1=//p" | head -1; }
    yes "SSH ($(get macos), $(get arch))"
    [ "$(get arch)" = arm64 ] && yes "Apple silicon" || no "Apple silicon: Baton is built for it only"
    [ "$(get home)" = "$HOME" ] && yes "the same user name and home folder" || no "the same home folder: here $HOME, there $(get home). Paths in conversations, rules and settings would lead nowhere"
    NEED=0
    for f in "${PROJECTS[@]}" "${AGENTS[@]}" ${BASES[@]+"${BASES[@]}"}; do [ ! -e "$f" ] || NEED=$((NEED + $(du -sk "$f" 2>/dev/null | cut -f1))); done
    NEED=$((NEED / 1048576 + 1))
    [ "$(get free)" -gt $((NEED + 30)) ] && yes "room: $NEED GB to copy, $(get free) GB free" || no "room: $NEED GB to copy and 30 GB to work with, $(get free) GB free"
    [ -n "$(get clt)" ] && yes "Command Line Tools" || no "Command Line Tools: xcode-select --install"
    for t in git bun claude codex agy opencode; do [ -n "$(get "tool_$t")" ] && yes "$t" || no "$t"; done
    for a in claude-1 claude-2 claude-work codex opencode; do [ -n "$(get "in_$a")" ] && yes "signed in: $a" || no "signed in: $a"; done
    look "signed in to Antigravity: it leaves nothing to look for. Start agy there once"
    [ "$(get tail)" = Running ] && yes "Tailscale is connected" || no "Tailscale, signed in to the same account"
    [ "$(get drive)" -gt 0 ] && yes "Google Drive" || no "Google Drive, signed in"
    [ "$(get sleep)" = 0 ] && yes "never sleeps" || no "stays awake: sudo pmset -c sleep 0"
    [ "$(get restart)" = 1 ] && yes "starts again after a power cut" || no "starts again after a power cut: sudo pmset -a autorestart 1"
    [ "$(get console)" = "$(get user)" ] && yes "$(get user) is logged in at its screen" || no "somebody logged in at its screen: the keychain and Baton need that"
    if [ -n "$(get auto)" ]; then
      yes "logs in by itself after a start"
    elif [[ "$(get vault)" == *"is On"* ]]; then
      look "FileVault is on: after a power cut it waits for the password (docs/MAC_MINI_SETUP.md, After a power cut)"
    else
      look "it does not log in by itself after a start: System Settings › Users & Groups"
    fi
    [ -n "$(get baton)" ] && yes "Baton $(get baton)" || no "Baton in ~/Applications"
    [ -z "$(get baton)" ] || { [ "$(get disk)" = on ] && yes "Full Disk Access for Baton" || no "Full Disk Access for Baton: System Settings › Privacy & Security"; }
    [ -z "$(get paired)" ] || no "it is paired to another Mac itself: forget that one there first"
    MINE=$("$CORE" --version 2>/dev/null || true)
    [ -z "$(get baton)" ] || [ "$(get baton)" = "$MINE" ] || look "Baton is $MINE here and $(get baton) there"
    [ $BAD = 0 ] && echo "Everything is there." || echo "Something is missing."
    exit $BAD
    ;;
  copy)
    not_moved
    [ -n "$TRY" ] || there mkdir -p .ssh
    echo "Projects"
    have "${PROJECTS[@]}" | send --exclude .DS_Store
    echo "Conversations and settings of the agents"
    have "${AGENTS[@]}" | send "${NEVER[@]}" --exclude node_modules
    if [ ${#BASES[@]} -gt 0 ] && [ -n "$TRY" ]; then
      echo "Their databases: $(du -ch "${BASES[@]}" | tail -1 | cut -f1)"
    elif [ ${#BASES[@]} -gt 0 ]; then
      echo "Their databases"
      T=$(mktemp -d)
      trap 'rm -rf "$T"' EXIT
      for f in "${BASES[@]}"; do
        mkdir -p "$T/$(dirname "$f")"
        /usr/bin/sqlite3 "$f" ".timeout 10000" ".backup '$T/$f'"
        touch -r "$f" "$T/$f"
      done
      (cd "$T" && have "${BASES[@]}" | send)
    fi
    ;;
  data)
    not_moved
    P=$("$CORE" move-copy) || { echo "Baton has to run here for this."; exit 1; }
    N=$(basename "$P")
    N=${N#move-}
    there "umask 077 && mkdir -p '$DATA/backups' && cat > '$DATA/backups/$N'" <"$P"
    for f in "${OWN[@]}"; do [ ! -e "$DATA/$f" ] || printf './%s\0' "$DATA/$f"; done | send --exclude .DS_Store
    # A Baton that has started there before does not take a copy up by itself.
    if there "[ -f '$DATA/baton.db' ]"; then
      there "'$CORE' take-up '$N'" || { echo "Baton has data there already and does not run. Start it (scripts/host-daemon.sh install), then run this again."; exit 1; }
    else
      echo "Baton takes this up there when it starts for the first time."
    fi
    ;;
esac
