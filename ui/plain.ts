// An answer as one line of plain words, for the places where there is room for a glance only: rows, cards, the preview in the search.

import { spoken } from "../core/math.ts";

/** Marked text as plain words on one line. Tables and blocks of code are left out: without their columns they say nothing. */
export function strip(s: string) {
  const code: string[] = [],
    keep = (c: string) => `\u0001${code.push(c) - 1}\u0001`;
  return (
    spoken(
      s
        .replace(/```[\s\S]*?(?:```|$)/g, " ")
        .replace(/^[ \t]*\|.*$|^[ \t]*[-:|][-:| \t]{2,}$/gm, " ")
        .replace(/(`+)([^`]+)\1/g, (_, __, c) => keep(c)),
      keep,
    )
      .replace(/!?\[([^\]\n]*)\]\([^()\s]*\)/g, "$1")
      .replace(/<\/?(?:br|b|i|u|p|a|em|strong|sub|sup|kbd|code|span|div|details|summary|hr|img)(?:\s[^<>\n]*)?\/?>/gi, " ")
      // A title and the points of a list stand apart from what follows them.
      .replace(/^[ \t]*#{1,6}[ \t]+(.+?)[ \t#]*$/gm, "$1 · ")
      .replace(/^[ \t]*>[ \t]?/gm, "")
      .replace(/(^|\n)[ \t]*[-*+][ \t]+(?:\[[ xX]\][ \t]+)?/g, " · ")
      // Emphasis stands around words. In the middle of a name, as in test_cfl.py, the same signs belong to it.
      .replace(/(\*{1,3}|~~)(?=\S)([\s\S]*?\S)\1/g, "$2")
      .replace(/(^|[\s([{"'“‘])(_{1,3})(?=\S)([^\n]*?\S)\2(?=$|[\s)\]}"'”’.,;:!?…])/gm, "$1$3")
      .replace(/`/g, "")
      .replace(/\u0001(\d+)\u0001/g, (_, i) => code[+i] ?? "")
      .replace(/\s+/g, " ")
      .replace(/([.:!?…]|^)(?: ·)+ /g, "$1 ")
      .replace(/(?: ·)+(?= · |$)|(?: ·)+ ?$/g, "")
      .replace(/ ([.,;:!?])(?= |$)/g, "$1")
      .trim()
  );
}
