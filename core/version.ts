import type { Build } from "./types.ts";
export const VERSION = "4.3.0";
/** Put in by scripts/build.sh. A core that runs from source has none. */
declare const BATON_BUILD: Omit<Build, "version">;
export const BUILD: Build = { version: VERSION, ...(typeof BATON_BUILD === "undefined" ? { built: 0 } : BATON_BUILD) };
