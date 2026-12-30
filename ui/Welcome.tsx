// What is new, once after an update, and all shortcuts at one glance.
import { Btn } from "./bits.tsx";
import { Sheet } from "./Dialogs.tsx";
import { Icon, Mark } from "./icons.tsx";
import { isNative, isPhone, modal } from "./store.ts";

/** The version whose news these are. Whoever comes from an older one sees them once. */
export const NEWS_OF = "4.0";
const NEWS: [icon: string, title: string, text: string][] = [
  ["list", "A window with room", "Your places at the left edge, the sessions beside them. ⌃⌘S gives their room to the page."],
  ["lanes", "The day on one line", "Who worked when, what stood still waiting for you, and what comes next. Under Relay."],
  ["capacity", "Where the week is going", "A gauge for every account, its pace until the reset, and which one to use first."],
  ["search", "Search that shows", "⌘K tells you what a session was about before you open it."],
  ["insights", "Half a year at a glance", "What your agents used, day by day, against the time before."],
  ["pip", "Beside your other work", "The menu bar says who needs you. An agent you keep in view shows above other apps how far it is."],
  ["bolt", "Quick entry", "⌃⌥⌘Space above any other app: start a session, or keep an idea."],
  ["phone", "A new Baton on the iPhone", "Swipe a session away, pull to refresh, and find everything else in Control."],
  ["carry", "Sessions you can carry", "Drag one into a folder, or onto the page beside another."],
  ["brush", "Your colour", "Seven accents, two densities, light and dark. In Settings, Appearance."],
];
export const Welcome = () => (
  <Sheet
    wide
    title="What is new"
    foot={
      <>
        <Btn kind="quiet" icon="keys" onClick={() => (modal.value = { m: "keys" })}>
          Shortcuts
        </Btn>
        <span class="sp" />
        <Btn kind="solid" onClick={() => (modal.value = null)}>
          Continue
        </Btn>
      </>
    }
  >
    <div class="wel">
      <Mark s={74} />
      <h2>Baton Studio</h2>
      <p>Version {NEWS_OF}. The same agents, a new place to work with them.</p>
    </div>
    <div class="wel-l">
      {NEWS.map(([icon, title, text]) => (
        <div key={title}>
          <Icon n={icon} s={20} />
          <b>{title}</b>
          <span>{text}</span>
        </div>
      ))}
    </div>
  </Sheet>
);

const KEYS: [group: string, keys: [what: string, keys: string][]][] = [
  [
    "Begin",
    [
      ["New session", "⌘N"],
      ["New private session", "⇧⌘N"],
      ["Search, or do anything", "⌘K"],
      ["Quick entry above other apps", "⌃⌥⌘Space"],
      ["Show or hide Baton", "⌃⌥⌘B"],
    ],
  ],
  [
    "Go to",
    [
      ["Now, Relay, Capacity, Insights …", "⌘1 – ⌘8"],
      ["What needs me", "⇧⌘A"],
      ["Next and previous session", "⌥⌘↓ ⌥⌘↑"],
      ["Back and forward", "⌘[ ⌘]"],
      ["Settings", "⌘,"],
    ],
  ],
  [
    "In a session",
    [
      ["Send now", "⏎"],
      ["Send after this turn", "⌥⏎"],
      ["New line", "⇧⏎"],
      ["Stop the agent", "⌘."],
      ["Next and previous request", "⌃⌘↓ ⌃⌘↑"],
      ["Find in the conversation", "⌘F"],
      ["Quote what is selected", "⌘'"],
      ["Make a picture", "⌘P"],
    ],
  ],
  [
    "The window",
    [
      ["Hide or show the sessions", "⌃⌘S"],
      ["Details", "⌘I"],
      ["Two sessions side by side", "⌘\\"],
      ["Terminal", "⌃`"],
      ["Suggestions and history", "⇧⌘S"],
      ["Prepare for sleep", "⇧⌘L"],
      ["This list", "⌘/"],
    ],
  ],
];
export const Keys = () => (
  <Sheet wide title="Keyboard shortcuts">
    <div class="keys-l">
      {KEYS.map(([g, l]) => (
        <section key={g}>
          <h3>{g}</h3>
          {l
            .filter(([, k]) => isNative || !/(⌥⌘|Alt\+)(Space|B)/.test(k))
            .map(([what, keys]) => (
              <div key={what}>
                <span>{what}</span>
                {keys.split(" ").map((k) => (k === "–" ? "–" : <kbd>{k}</kbd>))}
              </div>
            ))}
        </section>
      ))}
    </div>
    {isPhone && <p>For a keyboard at the Mac.</p>}
  </Sheet>
);
