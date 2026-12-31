#!/usr/bin/python3 -I
"""Pictures and scripts for the tests of the interface, in the engine that Baton's window has on Linux. The same call as `Baton --snapshot` on a Mac:

  snapshot.py --snapshot <address> <png> <width>x<height> [light|dark] [script] [seconds]

It prints what the script returns. It needs a screen; without one: xvfb-run. Not part of the package."""
import os
import sys

# The pages of the phone ask for Apple's letters, which are not here. For "system-ui" the tests take Inter (the package needs it): it is the
# closest to them, and never narrower, so what fits with it fits on an iPhone. A bare system gives letters that are up to a sixth wider.
# As on a Mac the page keeps the clock of the computer when the tests run under another one (TZ=…), and so does the core.
os.environ.pop("TZ", None)
os.environ["FONTCONFIG_FILE"] = os.path.join(os.path.dirname(os.path.abspath(__file__)), "snapshot-fonts.conf")

import gi

gi.require_version("Gtk", "3.0")
gi.require_version("WebKit2", "4.1")
gi.require_foreign("cairo")
from gi.repository import GLib, Gtk, WebKit2

a = sys.argv
try:
    size = [int(x) for x in a[4].split("x")]
    assert a[1] == "--snapshot" and len(size) == 2
except (IndexError, ValueError, AssertionError):
    sys.exit(__doc__)
STILL = "var s=document.createElement('style');s.textContent='*,*:before,*:after{animation:none!important;transition:none!important}';document.head.append(s)"
state = {"begun": False}


def once(ms, f):
    GLib.timeout_add(ms, lambda: (f(), False)[1])


def late():
    print("snapshot timeout")
    Gtk.main_quit()
    state["code"] = 2


def shoot(web):
    def done(w, r):
        try:
            w.get_snapshot_finish(r).write_to_png(a[3])
            state["code"] = 0
        except GLib.Error as e:
            print("snapshot failed", e.message)
            state["code"] = 1
        Gtk.main_quit()

    web.get_snapshot(WebKit2.SnapshotRegion.VISIBLE, WebKit2.SnapshotOptions.NONE, None, done)


def loaded(web, e):
    """A page that loads itself anew runs the script once more, as on a Mac."""
    if e != WebKit2.LoadEvent.FINISHED:
        return
    web.evaluate_javascript(STILL, -1, None, None, None, None)
    stay = int(float(a[7]) * 1000) if len(a) > 7 else 900

    def end():
        once(stay, lambda: shoot(web))

    def ran(w, r):
        try:
            print(w.call_async_javascript_function_finish(r).to_string(), flush=True)
        except GLib.Error as x:
            print("js:", x.message, flush=True)
        end()

    def run():
        if len(a) > 6 and a[6]:
            web.call_async_javascript_function(a[6], -1, None, None, None, None, ran)
        else:
            end()

    once(1100, run)


Gtk.Settings.get_default().set_property("gtk-application-prefer-dark-theme", len(a) > 5 and a[5] == "dark")
win = Gtk.Window(type=Gtk.WindowType.POPUP)
win.set_default_size(*size)
view = WebKit2.WebView(web_context=WebKit2.WebContext.new_ephemeral())
view.get_settings().set_property("javascript-can-access-clipboard", True)
view.get_settings().set_property("enable-smooth-scrolling", False)
view.set_size_request(*size)
# Several of these windows lie on one screen at the same time, over the same pointer. Each of them is to see what its test does and nothing
# else: whoever opens or closes took the keyboard and the pointer from the others, and what closes on "blur" closed.
# (WebKit asks the window whether it has the keyboard, the view hears the pointer.)
for part in (win, view):
    for name in ("focus-out-event", "enter-notify-event", "leave-notify-event", "motion-notify-event"):
        part.connect(name, lambda *_: True)
view.connect("load-changed", loaded)
win.add(view)
win.show_all()
view.grab_focus()
view.load_uri(a[2])
once(int(40000 * max(1.0, float(os.environ.get("SLOW") or 1))), late)  # tests/slow.ts
Gtk.main()
sys.exit(state.get("code", 1))
