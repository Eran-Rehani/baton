// Which key gives orders. On a Mac it is ⌘, everywhere else Ctrl. What counts is the computer in front of the owner, not the one Baton runs on.
export const onMac = /Mac|iP(hone|ad|od)/.test(navigator.platform || navigator.userAgent);
type Held = Pick<KeyboardEvent, "metaKey" | "ctrlKey">;
/** Is that key held? Elsewhere ⌘ counts too: some people bring the keyboard of a Mac. */
export const cmd = (e: Held): boolean => e.metaKey || (!onMac && e.ctrlKey);

const SIGNS: Record<string, string> = {
  Comma: ",",
  Period: ".",
  Slash: "/",
  Backslash: "\\",
  BracketLeft: "[",
  BracketRight: "]",
  Quote: "'",
  Backquote: "`",
};
/**
 * The key as it stands on a Latin keyboard, also while Hebrew or another script is switched on. A Mac sees to that itself as long as ⌘ is held.
 * Letters go by what they write, so AZERTY and Dvorak keep theirs, unless they write no Latin letter at all.
 */
export function letter(e: Pick<KeyboardEvent, "key" | "code">): string {
  const k = e.key.toLowerCase(),
    c = e.code || "",
    l = /^Key([A-Z])$/.exec(c)?.[1].toLowerCase(),
    d = /^(?:Digit|Numpad)(\d)$/.exec(c)?.[1];
  if (l) return /^[a-z]$/.test(k) ? k : l;
  if (d) return d;
  return k.length === 1 && k.charCodeAt(0) > 127 ? SIGNS[c] || k : k;
}
/**
 * What an order is called where the desktop has another habit than a Mac: the place of ⌃⌘S and of the arrows with ⌘. The names in the menus and in
 * the list of shortcuts come from scripts/linux/words.ts.
 */
export function elsewhere(e: KeyboardEvent): string | undefined {
  if (onMac || e.metaKey) return;
  const plain = !e.ctrlKey && !e.altKey && !e.shiftKey;
  if (plain && e.key === "F9") return "sidebar";
  if (plain && e.key === "F1") return "help";
  if (e.ctrlKey && !e.altKey && !e.shiftKey) return { PageDown: "next", PageUp: "prev" }[e.key];
  if (e.altKey && !e.ctrlKey && !e.shiftKey)
    return { ArrowDown: "nextTurn", ArrowUp: "prevTurn", ArrowLeft: "back", ArrowRight: "forward" }[e.key];
}
