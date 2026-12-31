const P: Record<string, any> = {
  now: (
    <>
      <circle cx="8" cy="8" r="5.75" />
      <path d="M8 4.8V8l2.2 1.6" />
    </>
  ),
  relay: (
    <>
      <path d="M2.5 5.5h8.2M8.4 3l2.6 2.5L8.4 8M13.5 10.5H5.3M7.6 8 5 10.5 7.6 13" />
    </>
  ),
  capacity: (
    <>
      <path d="M2.6 11.6a5.9 5.9 0 1 1 10.8 0" />
      <path d="m8 9.2 2.6-3" />
      <circle cx="8" cy="9.4" r=".9" />
    </>
  ),
  insights: (
    <>
      <path d="M2.5 13.5h11M4.5 11V7.5M8 11V3.5M11.5 11V6" />
    </>
  ),
  ideas: <path d="M5.9 10.6c0-1-.5-1.6-1.1-2.3a4.2 4.2 0 1 1 6.4 0c-.6.7-1.1 1.3-1.1 2.3zM6.4 13.3h3.2" />,
  circle: <circle cx="8" cy="8" r="5.6" />,
  talk: (
    <path d="M4.4 3.2h7.2a1.9 1.9 0 0 1 1.9 1.9v3.8a1.9 1.9 0 0 1-1.9 1.9H8.3l-3 2.6v-2.6h-.9a1.9 1.9 0 0 1-1.9-1.9V5.1a1.9 1.9 0 0 1 1.9-1.9Z" />
  ),
  done: (
    <>
      <circle cx="8" cy="8" r="5.6" />
      <path d="m5.6 8.2 1.7 1.7 3.2-3.6" />
    </>
  ),
  question: (
    <>
      <circle cx="8" cy="8" r="5.6" />
      <path d="M6.4 6.5a1.7 1.7 0 1 1 2.4 1.6c-.6.3-.8.6-.8 1.1M8 11h.01" />
    </>
  ),
  thought: <path d="M5 11.6a2.6 2.6 0 0 1-.3-5.2 3.5 3.5 0 0 1 6.7-.3 2.8 2.8 0 0 1-.2 5.5z" />,
  systems: (
    <>
      <rect x="2.5" y="3" width="11" height="4" rx="1.2" />
      <rect x="2.5" y="9" width="11" height="4" rx="1.2" />
      <path d="M5 5h.01M5 11h.01" />
    </>
  ),
  connections: (
    <>
      <path d="M6.6 9.4 9.4 6.6M7.2 4.9l1.4-1.4a2.75 2.75 0 0 1 3.9 3.9l-1.4 1.4M8.8 11.1l-1.4 1.4a2.75 2.75 0 0 1-3.9-3.9l1.4-1.4" />
    </>
  ),
  settings: (
    <>
      <circle cx="8" cy="8" r="2.1" />
      <path d="M6.76 3.36 7.03 1.88h1.94l.27 1.48 1.16.48 1.24-.86 1.38 1.38-.86 1.24.48 1.16 1.48.27v1.94l-1.48.27-.48 1.16.86 1.24-1.38 1.38-1.24-.86-1.16.48-.27 1.48H7.03l-.27-1.48-1.16-.48-1.24.86-1.38-1.38.86-1.24-.48-1.16-1.48-.27V7.03l1.48-.27.48-1.16-.86-1.24 1.38-1.38 1.24.86Z" />
    </>
  ),
  search: (
    <>
      <circle cx="7" cy="7" r="4.2" />
      <path d="m10.2 10.2 3.3 3.3" />
    </>
  ),
  plus: <path d="M8 3v10M3 8h10" />,
  shell: <path d="m3 4.5 3.5 3.5L3 11.5M8 11.5h5" />,
  picture: (
    <>
      <rect x="2.3" y="3" width="11.4" height="10" rx="1.6" />
      <circle cx="5.7" cy="6.2" r="1.1" />
      <path d="m2.8 11.6 3.3-3 2.1 1.9 2.6-2.7 2.7 2.6" />
    </>
  ),
  edit: <path d="M3 13l.7-2.9 6.9-6.9a1.3 1.3 0 0 1 1.8 0l.4.4a1.3 1.3 0 0 1 0 1.8L5.9 12.3 3 13Z" />,
  write: (
    <>
      <path d="M4 2.5h5l3 3v8H4z" />
      <path d="M8 7v4M6 9h4" />
    </>
  ),
  read: (
    <>
      <path d="M4 2.5h5l3 3v8H4z" />
      <path d="M6 7.5h4M6 10h4" />
    </>
  ),
  web: (
    <>
      <circle cx="8" cy="8" r="5.5" />
      <path d="M2.5 8h11M8 2.5c2 1.8 2 9.2 0 11M8 2.5c-2 1.8-2 9.2 0 11" />
    </>
  ),
  agent: (
    <>
      <circle cx="5" cy="4.5" r="1.8" />
      <circle cx="11.5" cy="8" r="1.6" />
      <circle cx="5" cy="11.8" r="1.6" />
      <path d="M5 6.3v3.9M6.6 5.3l3.4 1.9" />
    </>
  ),
  todo: (
    <>
      <path d="m2.8 4.4 1.1 1.1 1.8-2M2.8 10.6l1.1 1.1 1.8-2M8 4.5h5.2M8 11h5.2" />
    </>
  ),
  plan: (
    <>
      <path d="M3 3.5h10M3 7h7M3 10.5h8.5M3 14h4" />
    </>
  ),
  ask: (
    <>
      <circle cx="8" cy="8" r="5.7" />
      <path d="M6.3 6.4a1.75 1.75 0 1 1 2.5 1.6c-.6.3-.8.6-.8 1.2M8 11.2h.01" />
    </>
  ),
  mcp: (
    <>
      <path d="M6 2.5v3M10 2.5v3M4 5.5h8V8a4 4 0 0 1-8 0zM8 12v2" />
    </>
  ),
  other: (
    <>
      <circle cx="8" cy="8" r="2.4" />
    </>
  ),
  think: (
    <>
      <path d="M5.6 11.2A4 4 0 1 1 10.4 11.2V12.6H5.6zM6.6 14.3h2.8" />
    </>
  ),
  send: <path d="M8 13V3.4M4 7.2 8 3.2l4 4" />,
  stop: <rect x="4.5" y="4.5" width="7" height="7" rx="1.4" fill="currentColor" stroke="none" />,
  check: <path d="m3.2 8.4 3 3 6.6-7" />,
  x: <path d="m4 4 8 8M12 4l-8 8" />,
  chev: <path d="m6 4 4 4-4 4" />,
  down: <path d="m4 6 4 4 4-4" />,
  up: <path d="m4 10 4-4 4 4" />,
  more: (
    <>
      <circle cx="3.5" cy="8" r=".9" fill="currentColor" />
      <circle cx="8" cy="8" r=".9" fill="currentColor" />
      <circle cx="12.5" cy="8" r=".9" fill="currentColor" />
    </>
  ),
  pin: <path d="M9.6 2.6 13.4 6.4 10.6 7.6 8.2 12 4 7.8 8.4 5.4zM6 10l-3.4 3.4" />,
  /** The research lead, wherever it is shown. */ lead: <path d="M2.7 5.2 5.3 8 8 3.4 10.7 8l2.6-2.8-1.1 7.4H3.8z" />,
  quote: (
    <>
      <path d="M6.6 4.2C4.4 4.9 3.2 6.5 3.2 8.8v2.6h3.6V8.2H4.9M12.8 4.2c-2.2.7-3.4 2.3-3.4 4.6v2.6H13V8.2h-1.9" />
    </>
  ),
  below: (
    <>
      <rect x="2.2" y="2.8" width="11.6" height="10.4" rx="2" />
      <path d="M2.4 9.4h11.2" />
    </>
  ),
  undo: (
    <>
      <path d="M5.8 3.2 2.8 6.2l3 3M3 6.2h6.4a3.6 3.6 0 0 1 0 7.2H6.6" />
    </>
  ),
  pip: (
    <>
      <path d="M13.8 6.6V4.8c0-.9-.7-1.6-1.6-1.6H3.8c-.9 0-1.6.7-1.6 1.6v5.4c0 .9.7 1.6 1.6 1.6h1.8" />
      <rect x="8" y="8.8" width="6" height="4.4" rx="1.2" />
    </>
  ),
  columns: (
    <>
      <rect x="2" y="3" width="5.2" height="10" rx="1.3" />
      <rect x="8.8" y="3" width="5.2" height="10" rx="1.3" />
    </>
  ),
  side: (
    <>
      <rect x="2.3" y="3" width="11.4" height="10" rx="1.8" />
      <path d="M10 3v10" />
    </>
  ),
  list: (
    <>
      <rect x="2.3" y="3" width="11.4" height="10" rx="2.2" />
      <path d="M6.2 3v10" />
    </>
  ),
  control: (
    <>
      <rect x="2.6" y="2.6" width="4.6" height="4.6" rx="1.5" />
      <rect x="8.8" y="2.6" width="4.6" height="4.6" rx="2.3" />
      <rect x="2.6" y="8.8" width="4.6" height="4.6" rx="2.3" />
      <rect x="8.8" y="8.8" width="4.6" height="4.6" rx="1.5" />
    </>
  ),
  keys: (
    <>
      <rect x="1.9" y="4" width="12.2" height="8" rx="1.8" />
      <path d="M4.6 6.6h.01M7 6.6h.01M9.4 6.6h.01M11.6 6.6h.01M5.4 9.5h5.2" />
    </>
  ),
  brush: (
    <path d="M12.9 2.8c-3 1.4-5.2 3.4-6.6 5.7l1.4 1.4c2.3-1.4 4.2-3.6 5.6-6.6zM5.5 9.3c-1.5 0-2 1-2.1 2.1-.1.9-.5 1.4-1.1 1.7 2.6.7 4.9-.2 4.7-2.4" />
  ),
  menubar: (
    <>
      <rect x="2" y="3" width="12" height="10" rx="1.9" />
      <path d="M2 5.9h12M10.4 4.5h1.6" />
    </>
  ),
  handoff: (
    <>
      <path d="M2.5 8h9M8.3 4.8 11.5 8l-3.2 3.2" />
      <path d="M13.8 3.5v9" />
    </>
  ),
  shield: (
    <>
      <path d="M8 2.3 13 4v4c0 3-2.2 4.9-5 5.8C5.2 12.9 3 11 3 8V4z" />
      <path d="m5.9 8 1.5 1.5 2.8-3" />
    </>
  ),
  branch: (
    <>
      <circle cx="4.5" cy="3.8" r="1.5" />
      <circle cx="4.5" cy="12.2" r="1.5" />
      <circle cx="11.5" cy="5.6" r="1.5" />
      <path d="M4.5 5.3v5.4M11.5 7.1c0 2.4-3.5 2-6 3.8" />
    </>
  ),
  merge: (
    <>
      <circle cx="4.5" cy="3.8" r="1.5" />
      <circle cx="4.5" cy="12.2" r="1.5" />
      <circle cx="11.5" cy="8.9" r="1.5" />
      <path d="M4.5 5.3v5.4M4.5 5.3c.4 2.2 2.4 3.6 5.5 3.6" />
    </>
  ),
  trash: <path d="M3 4.4h10M6.3 4.2V2.8h3.4v1.4M4.3 4.4l.6 8c0 .5.4.9.9.9h4.4c.5 0 .9-.4.9-.9l.6-8M6.8 6.8v4M9.2 6.8v4" />,
  term: (
    <>
      <rect x="2" y="3" width="12" height="10" rx="1.8" />
      <path d="m4.8 6.3 1.9 1.8-1.9 1.8M8.3 10h2.6" />
    </>
  ),
  folder: <path d="M2.3 4.4c0-.7.5-1.2 1.2-1.2h2.7l1.4 1.6h4.9c.7 0 1.2.5 1.2 1.2v5.8c0 .7-.5 1.2-1.2 1.2h-9c-.7 0-1.2-.5-1.2-1.2z" />,
  clock: (
    <>
      <circle cx="8" cy="8" r="5.7" />
      <path d="M8 4.7V8l2.3 1.4" />
    </>
  ),
  compare: (
    <>
      <rect x="2.3" y="3" width="4.6" height="10" rx="1.2" />
      <rect x="9.1" y="3" width="4.6" height="10" rx="1.2" />
    </>
  ),
  warn: (
    <>
      <path d="M8 2.8 14 13H2z" />
      <path d="M8 6.6v3M8 11.3h.01" />
    </>
  ),
  info: (
    <>
      <circle cx="8" cy="8" r="5.7" />
      <path d="M8 7.4v3.4M8 5.2h.01" />
    </>
  ),
  copy: (
    <>
      <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" />
      <path d="M10.5 5.5v-2c0-.6-.4-1-1-1h-6c-.6 0-1 .4-1 1v6c0 .6.4 1 1 1h2" />
    </>
  ),
  archive: (
    <>
      <rect x="2.3" y="3" width="11.4" height="3" rx=".8" />
      <path d="M3.3 6v6c0 .6.4 1 1 1h7.4c.6 0 1-.4 1-1V6M6.5 8.6h3" />
    </>
  ),
  ext: <path d="M6.5 3.5h-3v9h9v-3M9 3h4v4M13 3 7.5 8.5" />,
  clip: <path d="m12.6 7.4-4.8 4.8a2.9 2.9 0 0 1-4.1-4.1l5.2-5.2a1.9 1.9 0 0 1 2.7 2.7L6.5 10.7a1 1 0 0 1-1.4-1.4l4.4-4.4" />,
  refresh: <path d="M13 8a5 5 0 1 1-1.5-3.6M13 2.6v2.6h-2.6" />,
  back: <path d="M9.8 3.5 5.3 8l4.5 4.5" />,
  fwd: <path d="M6.2 3.5 10.7 8l-4.5 4.5" />,
  spark: <path d="M8 2.2c.5 3.4 2.4 5.3 5.8 5.8-3.4.5-5.3 2.4-5.8 5.8-.5-3.4-2.4-5.3-5.8-5.8C5.6 7.5 7.5 5.6 8 2.2Z" />,
  eye: (
    <>
      <path d="M1.8 8S4 3.8 8 3.8 14.2 8 14.2 8 12 12.2 8 12.2 1.8 8 1.8 8Z" />
      <circle cx="8" cy="8" r="1.9" />
    </>
  ),
  laptop: <path d="M3.4 3.6h9.2v6.6H3.4zM1.6 12.6h12.8" />,
  desktop: <path d="M2.4 3h11.2v7.4H2.4zM6 13.4h4M8 10.4v3" />,
  handheld: (
    <>
      <rect x="1.4" y="4.4" width="13.2" height="7.2" rx="2.4" />
      <path d="M5 6.4h6v3.2H5zM3.2 7h.01M12.8 9h.01" />
    </>
  ),
  cluster: <path d="M2.6 2.8h4.2v4.2H2.6zM9.2 2.8h4.2v4.2H9.2zM2.6 9.2h4.2v4.2H2.6zM9.2 9.2h4.2v4.2H9.2z" />,
  home: <path d="M2.8 7.4 8 3l5.2 4.4M4.2 6.6v6.2h7.6V6.6" />,
  download: <path d="M8 2.8v7.4M5 7.4l3 3 3-3M3 13.2h10" />,
  film: (
    <>
      <rect x="2.4" y="3.4" width="11.2" height="9.2" rx="1.6" />
      <path d="M5.2 3.4v9.2M10.8 3.4v9.2M2.4 6.5h2.8M2.4 9.5h2.8M10.8 6.5h2.8M10.8 9.5h2.8" />
    </>
  ),
  screen: <path d="M2.4 3.4h11.2v7.8H2.4zM6.8 5.7v3.2l2.8-1.6zM5.6 13.4h4.8" />,
  lock: (
    <>
      <rect x="3.6" y="7" width="8.8" height="6.4" rx="1.4" />
      <path d="M5.6 7V5.2a2.4 2.4 0 0 1 4.8 0V7" />
    </>
  ),
  sessions: <path d="M2.6 4h10.8M2.6 8h10.8M2.6 12h6.8" />,
  share: <path d="M8 9.6V2.4M5.4 4.8 8 2.2l2.6 2.6M5 7H3.6v6.4h8.8V7H11" />,
  phone: (
    <>
      <rect x="4.6" y="1.8" width="6.8" height="12.4" rx="1.7" />
      <path d="M7.2 12.2h1.6" />
    </>
  ),
  lanes: <path d="M2.4 4h5.4M6.2 8h7.4M3.4 12h4.4M10.8 12h1.8" />,
  carry: (
    <path d="M7.4 7.4 13.6 9.8l-2.7 1.1-1.1 2.7zM5.4 11H3.6a1.2 1.2 0 0 1-1.2-1.2V3.6a1.2 1.2 0 0 1 1.2-1.2h6.2A1.2 1.2 0 0 1 11 3.6v1.8" />
  ),
  prompts: <path d="M4.4 2.8h7.2v10.6L8 10.5l-3.6 2.9z" />,
  repeat: <path d="M3 7.6V7a3 3 0 0 1 3-3h6.4M10.4 1.8 12.6 4l-2.2 2.2M13 8.4V9a3 3 0 0 1-3 3H3.6M5.6 9.8 3.4 12l2.2 2.2" />,
  pause: <path d="M5.8 4v8M10.2 4v8" />,
  play: <path d="M5.4 3.6 12 8l-6.6 4.4z" />,
  bell: <path d="M4 11V7.4a4 4 0 0 1 8 0V11l1.1 1.4H2.9zM6.7 14h2.6" />,
  filter: <path d="M2.5 4.5h11M4.8 8h6.4M6.8 11.5h2.4" />,
  moon: <path d="M13 9.6A5.4 5.4 0 0 1 6.4 3 5.4 5.4 0 1 0 13 9.6Z" />,
  bolt: <path d="M9 2 3.8 9H8l-1 5 5.2-7H8z" />,
  cpu: (
    <>
      <rect x="4" y="4" width="8" height="8" rx="1.4" />
      <path d="M6.3 1.8V4M9.7 1.8V4M6.3 12v2.2M9.7 12v2.2M1.8 6.3H4M1.8 9.7H4M12 6.3h2.2M12 9.7h2.2" />
    </>
  ),
};
export const Icon = ({ n, s = 16, c = "" }: { n: string; s?: number; c?: string }) => (
  <svg
    class={`ic ${c}`}
    width={s}
    height={s}
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    stroke-width="1.35"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    {P[n] || P.other}
  </svg>
);
/** The mark: a relay baton in motion. */
export const Mark = ({ s = 20 }: { s?: number }) => (
  <svg class="mark" width={s} height={s} viewBox="0 0 24 24" aria-hidden="true">
    <path d="M3 15.8C5.4 8.6 10.6 4.6 17.4 4.4" fill="none" stroke-width="2.6" stroke-linecap="round" />
    <path d="M7.6 19 19 7.6" stroke="currentColor" stroke-width="4.8" stroke-linecap="round" />
  </svg>
);
