import DOMPurify from "dompurify";
import { Marked } from "marked";
import katex from "katex";
import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import c from "highlight.js/lib/languages/c";
import cpp from "highlight.js/lib/languages/cpp";
import css from "highlight.js/lib/languages/css";
import diff from "highlight.js/lib/languages/diff";
import fortran from "highlight.js/lib/languages/fortran";
import go from "highlight.js/lib/languages/go";
import ini from "highlight.js/lib/languages/ini";
import java from "highlight.js/lib/languages/java";
import js from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import latex from "highlight.js/lib/languages/latex";
import makefile from "highlight.js/lib/languages/makefile";
import md from "highlight.js/lib/languages/markdown";
import matlab from "highlight.js/lib/languages/matlab";
import python from "highlight.js/lib/languages/python";
import rust from "highlight.js/lib/languages/rust";
import sql from "highlight.js/lib/languages/sql";
import swift from "highlight.js/lib/languages/swift";
import ts from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";
for (const [n, l] of Object.entries({
  bash,
  c,
  cpp,
  css,
  diff,
  fortran,
  go,
  ini,
  java,
  javascript: js,
  json,
  latex,
  makefile,
  markdown: md,
  matlab,
  python,
  rust,
  sql,
  swift,
  typescript: ts,
  xml,
  yaml,
}))
  hljs.registerLanguage(n, l as any);
hljs.registerAliases(["sh", "zsh", "shell", "console"], { languageName: "bash" });
hljs.registerAliases(["tsx", "ts"], { languageName: "typescript" });
hljs.registerAliases(["jsx"], { languageName: "javascript" });
hljs.registerAliases(["toml", "conf"], { languageName: "ini" });
hljs.registerAliases(["html", "svg"], { languageName: "xml" });
hljs.registerAliases(["metal", "cuda", "h"], { languageName: "cpp" });
hljs.registerAliases(["tex"], { languageName: "latex" });
hljs.registerAliases(["f90"], { languageName: "fortran" });
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
export function highlight(code: string, lang?: string): string {
  const l = lang && hljs.getLanguage(lang) ? lang : "";
  if (!l || code.length > 60000) return esc(code);
  try {
    return hljs.highlight(code, { language: l, ignoreIllegals: true }).value;
  } catch {
    return esc(code);
  }
}
let math: string[] = [],
  /** What was written, for quoting. */ tex_: string[] = [];
const put = (tex: string, display: boolean) => {
  let h: string;
  try {
    h = katex.renderToString(tex, {
      displayMode: display,
      throwOnError: false,
      strict: "ignore",
      trust: false,
      output: "html",
      maxExpand: 500,
      maxSize: 40,
    });
  } catch {
    h = esc(tex);
  }
  tex_.push(tex);
  math.push(h);
  return `<span data-math="${math.length - 1}"${display ? ' class="mb"' : ""}></span>`;
};
/** "$5 and $10" is money; "$v_0$" is math. */ const mathy = (t: string) =>
  /[\\^_=<>]|^[A-Za-z]$|^[A-Za-z]['′]?$|[A-Za-z]\s*[+\-*/]\s*[A-Za-z0-9]|^\d+(\.\d+)?\s*[+\-*/×]/.test(t);
/**
 * The path in a piece of text that is nothing but a path, without the line it points to: a full one, one with a slash, or a name with an ending.
 * Whether it exists only the core knows: the text gets an <a> without an address, and Transcript.tsx gives it one if there is such a file.
 */
export function pathIn(s: string): string | null {
  const p = s.trim().replace(/(?::\d+(?:[-:]\d+)?|#L\d+(?:-L?\d+)?)$/, "");
  if (!p || p.length > 1023 || /[\n\0]/.test(p)) return null;
  if (/^~?\//.test(p)) return /^~?\/[^/\s]/.test(p) ? p : null;
  return !/^[-~]|:\/\/|[*?"'`<>|\\$]/.test(p) && /\/|\.[A-Za-z][A-Za-z0-9]{0,9}$/.test(p) ? p : null;
}
/** Inside a link nothing else is one. */ let inLink = false;
const maybe = (p: string | null, html: string) => (p && !inLink ? `<a data-path="${esc(p)}">${html}</a>` : html);
const m = new Marked({ gfm: true, breaks: false });
m.use({
  extensions: [
    {
      name: "mathBlock",
      level: "block",
      start: (s: string) => s.match(/\$\$|\\\[/)?.index,
      tokenizer(s: string) {
        const x = /^(?:\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\])[ \t]*(?:\n|$)/.exec(s);
        if (x) return { type: "mathBlock", raw: x[0], tex: (x[1] ?? x[2]).trim() };
      },
      renderer: (t: any) => `<p>${put(t.tex, true)}</p>`,
    },
    {
      name: "mathInline",
      level: "inline",
      start: (s: string) => s.match(/\$|\\\(|\\\[/)?.index,
      tokenizer(s: string) {
        let x = /^\$\$([^$]+?)\$\$/.exec(s) || /^\\\[([\s\S]+?)\\\]/.exec(s);
        if (x) return { type: "mathInline", raw: x[0], tex: x[1].trim(), d: true };
        x = /^\\\(([\s\S]+?)\\\)/.exec(s);
        if (x) return { type: "mathInline", raw: x[0], tex: x[1] };
        x = /^\$(?![\s$])((?:\\.|[^$\\\n])+?)(?<!\s)\$(?![\dA-Za-z])/.exec(s);
        if (x && mathy(x[1])) return { type: "mathInline", raw: x[0], tex: x[1] };
      },
      renderer: (t: any) => put(t.tex, !!t.d),
    },
    {
      name: "path",
      level: "inline",
      start: (s: string) => {
        const x = /[\s("'“‘](?:~?\/[^/\s]|[\w.][\w.+@-]*(?:\/|\.[A-Za-z]))/.exec(s);
        return x ? x.index + 1 : undefined;
      },
      tokenizer(s: string) {
        // Two names at least: "/compact" and "/5" are no paths. What ends the sentence does not belong to it.
        const x = /^~?(?:\/[^\s/"'`“”‘’<>()[\]{}|*$\\]+)+\/?/.exec(s)?.[0].replace(/[.,;:!?…]+$/, "");
        if (x) return /^(?:~\/.|\/[^/]+\/.)/.test(x) ? { type: "path", raw: x } : undefined;
        // From the folder of the session: "core/api.ts", "figures/", "notes.md". Addresses of the web and of people stay what they are.
        const y = /^(?!www\.)[\w.][\w.+-]*(?:\/[\w.+@-]+)*\/?(?::\d+(?:[-:]\d+)?)?/.exec(s)?.[0].replace(/[.+-]+$/, "");
        if (!y || !pathIn(y) || /^_.*_$/.test(y) || !/^(?:$|[\s.,;:!?…)\]"'”’—–])/.test(s.slice(y.length, y.length + 1))) return;
        return { type: "path", raw: y };
      },
      renderer: (t: any) => maybe(pathIn(t.raw), esc(t.raw)),
    },
  ] as any,
  renderer: {
    code({ text, lang }: any) {
      const l = (lang || "").split(/\s/)[0].toLowerCase();
      return `<div class="code"><div class="code-h"><span>${esc(l || "text")}</span><button data-copy type="button">Copy</button></div><pre><code>${highlight(text, l)}</code></pre></div>`;
    },
    link({ href, tokens }: any) {
      inLink = true;
      try {
        return `<a href="${esc(href)}" title="${esc(href)}">${(this as any).parser.parseInline(tokens)}</a>`;
      } finally {
        inLink = false;
      }
    },
    codespan({ text }: any) {
      return maybe(pathIn(text), `<code>${esc(text)}</code>`);
    },
    image({ href, text }: any) {
      return `<a href="${esc(href)}">${esc(text || "image")}</a>`;
    },
    html({ text }: any) {
      return esc(text);
    },
    table(t: any) {
      const cell = (x: any, h: string) =>
        `<${h}${x.align ? ` align="${x.align}"` : ""} dir="auto">${(this as any).parser.parseInline(x.tokens)}</${h}>`;
      return `<div class="tw"><table><thead><tr>${t.header.map((x: any) => cell(x, "th")).join("")}</tr></thead><tbody>${t.rows.map((r: any) => `<tr>${r.map((x: any) => cell(x, "td")).join("")}</tr>`).join("")}</tbody></table></div>`;
    },
    paragraph({ tokens }: any) {
      return `<p dir="auto">${(this as any).parser.parseInline(tokens)}</p>\n`;
    },
  },
});
const cache = new Map<string, string>();
export function markdown(src: string, live = false): string {
  const hit = cache.get(src);
  if (hit) return hit;
  math = [];
  tex_ = [];
  let h: string;
  try {
    h = DOMPurify.sanitize(m.parse(src) as string, {
      ADD_ATTR: ["data-math", "data-copy", "data-path", "dir"],
      FORBID_TAGS: ["style", "form", "input", "img", "iframe"],
      ALLOWED_URI_REGEXP: /^(?:https?:|mailto:|file:|\/|\.|#|~|[\w.-]+(?:\/|$))/i,
    });
  } catch {
    h = `<pre>${esc(src)}</pre>`;
  }
  const parts = math,
    written = tex_;
  h = h.replace(
    /<span data-math="(\d+)"([^>]*)><\/span>/g,
    (_, i, a) => `<span${a} data-tex="${esc(written[+i] ?? "")}">${parts[+i] ?? ""}</span>`,
  ); // KaTeX output is generated here, never taken from the text
  if (!live) {
    cache.set(src, h);
    if (cache.size > 400) cache.delete(cache.keys().next().value!);
  }
  return h;
}
