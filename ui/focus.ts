// A field with `autoFocus` takes the focus whenever it appears. By the standard a page does that only once, for the first of them, and WebKit on Linux
// keeps to it (2.52): from the second sheet on, what was typed went nowhere. WebKit on a Mac still gives it to each. Should that change with an
// update, the field gets it here too, but only when nothing else has it.
import { options, type VNode } from "preact";
import { onMac } from "./keys.ts";

type Ref = ((e: any) => void) | { current: any } | null | undefined;
const had = new WeakSet<Element>(),
  /** The same function for the same ref: Preact takes another one for a change and calls both, at every turn. */
  made = new WeakMap<object, (e: any) => void>(),
  plain = (e: any) => take(e),
  before = options.vnode;
function take(e: any) {
  if (!e || had.has(e)) return;
  had.add(e);
  if (!onMac) return document.activeElement === e ? undefined : e.focus();
  setTimeout(() => e.isConnected && (!document.activeElement || document.activeElement === document.body) && e.focus(), 80);
}
options.vnode = (v: VNode<any>) => {
  if (typeof v.type === "string" && v.props.autoFocus) {
    const own = v.ref as Ref;
    if (!own) v.ref = plain;
    else {
      let f = made.get(own);
      if (!f)
        made.set(
          own,
          (f = (e: any) => {
            take(e);
            if (typeof own === "function") own(e);
            else own.current = e;
          }),
        );
      v.ref = f;
    }
  }
  before?.(v);
};
