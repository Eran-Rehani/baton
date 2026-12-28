// What conversations about ideas may look up without asking. The owner keeps one list for all of them (Settings › Tools › Ideas); any other site asks.
// They read the owner's files as well, and a page can tell an agent to pass on what it has read, in an address for example. So a site belongs
// here only if nobody but its publisher gets to see what is asked for: no pastebins, link shorteners, forms, message services or shared hosting.

/** To begin with: places for papers, agents and programs, without shops and sites that take messages from anybody. */
export const SITES = [
  // Papers and data
  "arxiv.org",
  "export.arxiv.org",
  "ar5iv.labs.arxiv.org",
  "doi.org",
  "api.crossref.org",
  "ui.adsabs.harvard.edu",
  "articles.adsabs.harvard.edu",
  "scixplorer.org",
  "aanda.org",
  "iopscience.iop.org",
  "link.springer.com",
  "link.springer.de",
  "escholarship.org",
  "dspace.mit.edu",
  "osti.gov",
  "ntrs.nasa.gov",
  "bp-pub.pppl.gov",
  "cdsarc.cds.unistra.fr",
  "asu.cas.cz",
  "space.asu.cas.cz",
  "zotero.org",
  // Agents and models
  "claude.com",
  "code.claude.com",
  "support.claude.com",
  "privacy.claude.com",
  "learn.chatgpt.com",
  "developers.openai.com",
  "help.openai.com",
  "antigravity.google",
  "modelcontextprotocol.io",
  "agentclientprotocol.com",
  // Programs and services
  "github.com",
  "docs.github.com",
  "raw.githubusercontent.com",
  "developers.google.com",
  "support.google.com",
  "learn.microsoft.com",
  "apple.com",
  "developer.todoist.com",
  "developers.notion.com",
  "docs.ntfy.sh",
  "support.pushover.net",
];

const NAME = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])$/;
/** The name of a site as it stands in the list, also from a pasted address. Whole names only: "*.example.com" could be anybody's. */
export function siteOf(s: string): string | undefined {
  const name = s
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/[/?#].*$/, "")
    .replace(/:\d+$/, "")
    .replace(/^www\.(?=.+\.)/, "");
  return NAME.test(name) ? name : undefined;
}
/** The list as the owner has written it, one site a line. Says which line is no site. */
export function readSites(l: unknown): string[] {
  if (!Array.isArray(l) || l.length > 500) throw Object.assign(new Error("This is no list of sites"), { expected: true });
  const out = l
    .map(String)
    .filter((x) => x.trim())
    .map((x) => {
      const n = siteOf(x);
      if (!n)
        throw Object.assign(new Error(`Not the name of a site: ${x.trim().slice(0, 80)}. Write it like arxiv.org`), { expected: true });
      return n;
    });
  return [...new Set(out)];
}
/** For Claude Code's --allowedTools: searching, and reading pages of these sites. A rule holds for exactly one name. */
export const lookups = (sites: string[]) => [
  "WebSearch",
  ...new Set(sites.flatMap((s) => siteOf(s) ?? []).flatMap((s) => [`WebFetch(domain:${s})`, `WebFetch(domain:www.${s})`])),
];
