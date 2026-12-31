# Baton: how it looks and moves

For whoever changes the interface. The sheets are in `ui/styles/`, in the order in which they are read: `base` (what everything is made of),
`frame` (the window, the list, a page), `session`, `pages`, `over` (sheets, search, notices), `phone`.

## What it is after

- **Calm first.** Paper in the light, graphite in the dark. One accent for everything that is alive: what works, what is new, what is chosen.
  Red says "needs you" and nothing else, amber "little is left". So a glance is enough.
- **Few words.** A word stands where a picture would be a riddle. Explanations hide behind (i) or a tooltip; a tooltip is never the only place
  where something important is said.
- **Depth means something.** The desk, the page on it, cards on the page, and glass above all of it. A thing that floats can be closed.
- **Nothing jumps.** What changes its place slides there, what goes away leaves softly. Nothing waits for a movement, and nothing moves that nobody
  sees.
- **Every number can be trusted.** Old readings are pale. What is worked out says so: "at this pace", "about".

## Colours

Every colour stands once in `base.css`, as `light-dark(…)`. In a style use the names, never a value:

| names | for |
|---|---|
| `--desk` `--bg` `--card` `--raise` `--float` | from the desk up to what floats |
| `--ink` `--ink2` `--ink3` | words: what one reads, what stands beside it, what may be overlooked |
| `--line` `--hover` `--press` `--on` | edges and states |
| `--accent` `--mark` `--mark-t` `--glow` | the accent as text, as a mark, what stands on the mark, and its light |
| `--need` `--low` `--add` `--del` | needs you, little left, added, removed |
| `--k` `--ki` | the hue of an account (`k-blue` …): its marks and its letters |

The owner chooses the accent (`ACCENTS` in `ui/look.ts`, `[data-accent]` in `base.css`, `Hue.marks` in `shell/panel.swift`: three places, the same
values). Whatever is drawn without a style sheet asks `colour()` and listens to `repaint`, as the terminals do.

## Numbers and charts

`ui/Charts.tsx` and `Ring` in `bits.tsx`. Rules: one axis for a chart; lines of 2 px, areas at 10 %, columns with a round end and a gap of 2 px;
words in the colours of text and never in that of the data; a legend from two series on; the same colour for the same account everywhere. The hues
of the accounts were checked for the common kinds of colour blindness in light and dark, neighbours in the order in which they stand.

- A **gauge** shows what is *left* of a quota: the week outside, the five hours inside, and as a number the smaller of both. For a machine it
  shows what is *in use*; there the number stands beside the word that says of what.
- **The week** (`Burn`): the line is what was, the dots go on at the pace the core has measured (`pace()` in `quota.ts`), the thin dashes are even use.
- **The line of time** (`ui/Day.tsx`, and `DayStrip` in `shell/panel.swift`): a lane for every account, sessions in rows where they overlap (`pack()` in
  `core/lanes.ts`). The body of a session is
  its account's hue at 15 %, with its title; the strip below says when it really worked. Red in it means that it waited for the owner, pale that
  the time is known only about. What comes next lies behind the line of now on hatched ground. It is laid out in points, not in percent, because
  whether a title fits and whether two sessions touch depends on them.
- **What is in use** on a machine (`Flow`): a line between 0 and 100 percent that ends at the last answer. Where nobody asked for longer than three
  minutes, and before the first answer, there are dots only. Memory is counted in powers of two (16 GB are 16), disks in powers of ten, as the
  systems themselves do.
- **What is wider than its column** (formulas, tables, code on the phone) fades on the side where it goes on (`--go-l`, `--go-r` in `session.css`).
- **An axis** gets its steps from `scale()`, and hours from `hours()`: both in `ui/axis.ts`, without a browser, and tested there.
- **The calendar** (`Heat`) colours days by rank and not by amount. One very long day would otherwise leave all others pale.

## Movement

Three curves, worked out from springs: `--glide` (pages, bars), `--spring` (nearly everything), `--bounce` (small marks). In script they are `SPRING`
and `GLIDE` of `ui/look.ts`, and these are the helpers:

| | |
|---|---|
| `moves()` | ask before anything is moved by script. False in a hidden window, and when the owner has switched movement off in macOS or iOS |
| `Slide` | a list whose rows slide when `order` changes. Only then is anything measured. Rows have a `data-key` |
| `useLeaving(ref)` | what goes away leaves a picture of itself behind that fades. The thing itself is gone at once |
| `useThumb(box)` | the mark behind the one of several that is chosen |
| `glide()` | one page over the other, on the phone |

A hidden window stops its frames. So a movement must never be what makes something happen.

Dragging a session (`ui/drag.tsx`) is made with pointer events and not with the drag and drop of the browser: so it looks the same everywhere, can be
taken back, and can be tested. A new place that takes sessions gets `data-drop` (list) or a case in `onPage()`. Whatever a drop does has an *Undo* or
can be closed again; a page with a private session takes nothing, because leaving it wipes it.

## Parts to use

`Btn`, `Menu`, `Seg`, `Toggle`, `Ring`, `Steps`, `Meter`, `Badge`, `Empty`, `Skel`, `Info` in `ui/bits.tsx`; `Page` and `Scroll` in `ui/Pages.tsx`; `Sheet`
in `ui/Dialogs.tsx`.

- What an agent **asks** (`PendingCard`): its head and its buttons never leave the screen, and only the middle is scrolled, as one piece without boxes
  that scroll inside it. As long as something lies below, *More* says so. A yes is given to the whole of it, so nobody may be left to believe that
  there was no more. On the page *Now* the buttons float above the lower edge (`.pend-f`), on the phone above the bar, but only as far as at least a good
  part of the request is in sight.
- An answer as **one line** (rows, cards, the preview in the search): `strip()` in `ui/plain.ts`. It leaves out tables and code, keeps the signs that
  belong to names such as `test_cfl.py`, and writes formulas as in a message: Δt = 0.04.
- A **menu** lies in the top layer of the page (`popover`), so nothing cuts it off. A right click on a row opens the menu at its end where the pointer
  is (`byRight`). On the phone it is a sheet at the bottom.
- The **agents of a session** are opened and closed at its badge (`.kids` over `.fan`), so that the time stays in one line with that of the other rows. Closed,
  they lie below the badge like cards. When the row is pointed at, an arrow takes the place of the letters; the phone always shows it, below the badge.
- A **row of the list** has a card instead of a tooltip: `Peek` in `ui/Peek.tsx`. It comes after a moment and goes with the first thing that is done. What
  it shows (`Summary`) stands in the search as well.
- A **tooltip** is the `title` of a thing. Keys in brackets become caps: `title="New session (⌘N)"`. Where the title is looked for by its exact words,
  the keys stand in `data-keys`.
- A **page** has its title twice: large at its beginning, and in the bar as soon as it is scrolled. On the phone its buttons stand in the bar.
- A new **shortcut** goes into the menu in `shell/main.swift`, into `main.tsx` for a browser, into `KEYS` in `ui/Welcome.tsx` and into the guide. The
  tests look at the guide.
- A new group or setting: `ui/Settings.tsx`; give it words by which the search finds it (`GROUPS`).

## The window

A rail of 72 points with the places, over which the traffic lights stand (`Window.placeButtons()`), the list, and the page as a card on the desk. The
list can be put away (`sideOpen`). What depends on the room asks `pageW` and `narrow` of `store.ts`, and in a style sheet a container query, never
the width of the window: the same window has more or less room for a page.

## The phone

Lists stand on sheets with round corners (`--group`), one for each heading, and never bare on the page: rows of sessions, ideas, jobs, and what is watched.
A new kind of row gets the three rules for it: the first one, the last one, and the thin line between two.

Four places in a bar of glass, a round button for what one does most, and Control for everything else: a new page goes there as a tile that already
says what one would look up. Pages that lie on top of another have the way back at the left.

What a finger does is in `ui/touch.ts`: it follows directly, without the interface being drawn again. Touches that begin within 24 points of the edge
belong to iOS. Nothing that cannot be undone is done by a swipe. A tick can be felt only at a real switch
(`<input type="checkbox" switch>`): since iOS 26.5 a page cannot ask for one otherwise.

`tests/phone-fit.test.ts` looks whether every button is on the screen, on every size. Run it after each change of a bar or a sheet.

## Outside the window

`shell/panel.swift` is SwiftUI: the panel of the menu bar and the field that ⌃⌥⌘Space opens. `shell/inview.swift` is the panel for what is kept in
view. They get what they show from `core/glance.ts`, in one small answer, and only while somebody looks. **They approve nothing.** What an agent
wants to do has to be read as a whole, so they open the session.

What stands above other apps is in somebody's way as soon as it is there without need. So it goes when Baton comes to the front and when nothing
happens, it never takes the keyboard, and one press moves it or puts it away.

## Looking at it

- `dist/Baton.app/Contents/MacOS/Baton --snapshot <address> <png> <WxH> light|dark '<script>'` takes a picture without a window on the screen. In it
  nothing moves, and glass is only see-through: the blur is missing there and not in the app.
- `bun run tests/demo.ts` is a whole world for this, with agents that work, a week of quota, half a year of use, ideas and connected accounts. With
  `DEMO_QUIET=1` nobody works and nobody asks: that is what one sees most of the time. `scripts/screenshots.sh` makes the pictures of the documents from it.
- `bun tests/native-mac.ts` with `BATON_SHOTS=<folder>` keeps pictures of the native parts.
- Look at both lights, at 860 × 560, without the list, with two sessions, and at the phone at 320 and 440 points.
- Class names are global. `now` and `tile` each meant two things for an hour. Search for a name before you use it.
