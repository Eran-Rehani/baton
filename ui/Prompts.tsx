// Saved prompts: the menu in every message field, the gaps that are filled in after inserting one, and the list in Settings.
import { signal } from "@preact/signals";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { MOST, gaps, nameFor, type Prompt } from "../core/prompt.ts";
import { Btn, Info, Menu } from "./bits.tsx";
import { Sheet } from "./Dialogs.tsx";
import { act, go, isPhone, modal, prompts, rpc, toast } from "./store.ts";

/** How the text begins, on one line. */
export const begins = (p: Prompt) => p.text.slice(0, 200).replace(/\s+/g, " ");
/** The prompt that is being changed, on top of whatever is open. Without an id it is a new one. */
const editing = signal<{ id?: string } | null>(null);
const names = (not?: string) => prompts.value.filter((p) => p.id !== not).map((p) => p.name);

/**
 * Saved prompts in a text field. `put` replaces a part of the text by a prompt and selects its first gap; Tab goes to the next one. `fill`:
 * the text is a prompt from the start.
 */
export function usePrompts(box: { current: HTMLTextAreaElement | null }, value: string, set: (v: string) => void, fill?: boolean) {
  // A ref: an effect that ends the filling in could run after the click that has begun it.
  const filling = useRef(!!fill),
    [, draw] = useState(0),
    fills = (on: boolean) => {
      filling.current = on;
      draw((n) => n + 1);
    };
  if (!value && !box.current?.value) filling.current = false; // sent, or begun anew
  const left = filling.current ? gaps(value) : [];
  /** Entering the field is what makes WebKit scroll to the place. */
  const select = (at: number, end: number) => {
    const e = box.current!;
    e.blur();
    e.setSelectionRange(at, end);
    e.focus();
  };
  useEffect(() => {
    const g = fill && !isPhone && gaps(value)[0];
    if (g) select(g.at, g.end);
  }, []);
  const put = (text: string, from: number, to: number) => {
    const e = box.current!,
      g = gaps(text)[0] || { at: text.length, end: text.length },
      all = e.value.slice(0, from) + text + e.value.slice(to);
    e.value = all; // at once: a phone shows its keyboard only for a field that is entered during the tap
    set(all);
    fills(g.end > g.at);
    select(from + g.at, from + g.end);
  };
  const insert = (p: Prompt) => {
    const e = box.current!,
      from = e.selectionStart,
      to = e.selectionEnd,
      line = (s: string, rest: RegExp) => (s && !rest.test(s) ? "\n" : "");
    put(line(e.value.slice(0, from), /\s$/) + p.text + line(e.value.slice(to), /^\s/), from, to);
  };
  const key = (e: KeyboardEvent) => {
    if (e.key !== "Tab" || !filling.current || e.altKey || e.ctrlKey || e.metaKey) return false;
    const x = box.current!,
      l = gaps(x.value),
      before = l.filter((g) => g.end <= x.selectionStart),
      // The next one, then those that were passed over; after the last one the end of the text, and from there Tab leaves the field.
      g = e.shiftKey ? before.at(-1) : (l.find((y) => y.at >= x.selectionEnd) ?? before[0]);
    if (!g) {
      if (e.shiftKey) return false;
      fills(false);
      if (x.selectionStart === x.value.length) return false;
    }
    e.preventDefault();
    e.stopPropagation(); // a sheet moves its focus with this key
    g ? select(g.at, g.end) : select(x.value.length, x.value.length);
    return true;
  };
  const save = () => {
    const text = value.trim();
    act(
      rpc<Prompt>("promptSave", { name: nameFor(text, names()), text }).then((p) =>
        toast(`Saved as “${p.name}”`, "info", isPhone ? undefined : { label: "Rename", run: () => (editing.value = { id: p.id }) }),
      ),
    );
  };
  const tools = (
    <>
      <Menu
        cls="prm"
        button={<Btn sm kind="quiet" icon="prompts" title="Saved prompts" />}
        items={() => [
          !!value.trim() && { label: "Save this text", sub: `“${nameFor(value, names())}”`, icon: "plus", run: save },
          "-",
          ...prompts.value.map((p) => ({ label: p.name, sub: begins(p), run: () => insert(p) })),
          !prompts.value.length && { label: "Save a request here to use it again. Type // to insert it.", note: true },
          "-",
          !isPhone &&
            prompts.value.length > 0 && {
              label: "Edit saved prompts",
              icon: "edit",
              run: () => {
                modal.value = null;
                go({ v: "settings" });
              },
            },
        ]}
      />
      {left.length > 0 && (
        <div class="gaps" title={isPhone ? undefined : "Tab goes to the next one"}>
          Fill in
          {left.map((g) => (
            <button type="button" key={g.at} dir="auto" onMouseDown={(e) => e.preventDefault()} onClick={() => select(g.at, g.end)}>
              {g.name}
            </button>
          ))}
        </div>
      )}
    </>
  );
  return { put, key, tools };
}

export function SavedPrompts() {
  const l = prompts.value;
  return (
    <section>
      <h2>
        Saved prompts
        <Info>
          {
            "Requests that you use again. Insert one with the bookmark in a message field, with // at the start of a message, or from ⌘K as a new session. A name in braces that stands by itself, like {paper}, is a gap: the first one is selected when you insert the prompt, and Tab goes to the next. Braces in code and formulas stay as they are."
          }
        </Info>
        <Btn sm kind="quiet" icon="plus" title="New prompt" onClick={() => (editing.value = {})} />
      </h2>
      {l.map((p, i) => (
        <div class="ln" key={p.id}>
          <button type="button" class="ln-m" title="Edit" onClick={() => (editing.value = { id: p.id })}>
            <span class="ln-t">
              <b dir="auto">{p.name}</b>
              <span dir="auto">{begins(p)}</span>
            </span>
          </button>
          <Btn sm kind="quiet" icon="up" title="Move up" disabled={!i} onClick={() => act(rpc("promptMove", { id: p.id, by: -1 }))} />
          <Btn
            sm
            kind="quiet"
            icon="down"
            title="Move down"
            disabled={i === l.length - 1}
            onClick={() => act(rpc("promptMove", { id: p.id, by: 1 }))}
          />
          <Btn
            sm
            kind="quiet"
            icon="x"
            title="Delete"
            onClick={() =>
              (modal.value = {
                m: "confirm",
                title: "Delete this prompt?",
                text: p.name,
                ok: "Delete",
                danger: true,
                run: () => act(rpc("promptRemove", { id: p.id })),
              })
            }
          />
        </div>
      ))}
      {!l.length && <p class="quiet">None yet. The bookmark in a message field saves what is written there.</p>}
    </section>
  );
}

/** Shown on top of everything else, so that a sheet below keeps what was chosen in it. */
export const PromptSheet = () => (editing.value ? <Edit key={editing.value.id} id={editing.value.id} /> : null);
function Edit({ id }: { id?: string }) {
  const p = prompts.value.find((x) => x.id === id),
    [name, setName] = useState(p?.name || ""),
    [text, setText] = useState(p?.text || ""),
    [busy, setBusy] = useState(false),
    first = useRef<HTMLInputElement>(null),
    asks = [...new Set(gaps(text).map((g) => g.name))],
    size = text.trim().length,
    much = size > MOST.text,
    off = () => (editing.value = null);
  useLayoutEffect(() => {
    if (!id) return;
    first.current!.focus(); // renaming is the most common change: what is typed replaces the name
    first.current!.select();
  }, []);
  const save = async () => {
    if (busy || !size || much) return;
    setBusy(true);
    if (await act(rpc("promptSave", { id, name: name.trim() || nameFor(text, names(id)), text }))) off();
    setBusy(false);
  };
  return (
    <Sheet
      wide
      title={id ? "Edit prompt" : "New prompt"}
      close={off}
      foot={
        <>
          <span class="sp" />
          <Btn onClick={off}>Cancel</Btn>
          <Btn kind="solid" busy={busy} disabled={!size || much} onClick={save}>
            Save
          </Btn>
        </>
      }
    >
      <input
        ref={first}
        class="field"
        dir="auto"
        aria-label="Name"
        placeholder={size ? nameFor(text, names(id)) : "Name"}
        value={name}
        onInput={(e) => setName((e.target as HTMLInputElement).value)}
        onKeyDown={(e) => e.key === "Enter" && !e.isComposing && save()}
      />
      <textarea
        class="field"
        rows={9}
        dir="auto"
        aria-label="Text"
        placeholder="What should be done? {paper} is a gap to fill in."
        value={text}
        autoFocus={!id}
        onInput={(e) => setText((e.target as HTMLTextAreaElement).value)}
      />
      {much ? (
        <p class="need-t">
          {size.toLocaleString("en-US")} characters, {MOST.text.toLocaleString("en-US")} at most
        </p>
      ) : (
        asks.length > 0 && <p class="quiet">To fill in: {asks.join(", ")}</p>
      )}
    </Sheet>
  );
}
