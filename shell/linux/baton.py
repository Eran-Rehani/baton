#!/usr/bin/python3 -I
"""Baton's native shell on Linux: one window around the interface, plus what only a program of the desktop can do (notices, an icon in the top
bar, quick entry, folder dialogs, sleep and network). It says and hears the same words as shell/main.swift, so the page and the core need not
know which of the two they talk to. Everything it needs comes with the system: Python, GTK 3 and WebKitGTK.

  baton                       opens the window, or brings it to the front
  baton <folder>              a new session there; also baton://… links
  baton --quick               the field above other windows
  baton --toggle              shows or hides the window
  baton --background          without a window, for the start at login
  baton --safe-graphics       draws without the graphics card, for a window that stays empty
  baton core <command …>      the commands of the core, for example: baton core notify --title "Done"
  baton --version
"""
import glob
import json
import os
import signal
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.realpath(__file__))
HOME = os.path.expanduser("~")
#: What the core and its agents get. What this window sets for itself below is none of their business.
ENV = dict(os.environ)
#: Nothing draws but the processor. Blurring all that lies behind a sheet would then take a second (measured in a virtual machine).
PLAIN = False
APP_ID = "io.github.muzzybear54.baton"


def core_program():
    """The core, as a command. BATON_CORE is for tests and for work on Baton itself."""
    own = os.environ.get("BATON_CORE")
    return json.loads(own) if own else [os.path.join(HERE, "baton-core")]


def read_json(path):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


BUILD = read_json(os.path.join(HERE, "build.json")) or {}
#: How the desktop starts Baton by itself (at the login, by a shortcut). A package puts "baton" where every program finds it; installed for one
#: person it lies in ~/.local, which the programs of a desktop often do not have in their PATH.
PROGRAM = os.path.join(HERE, "baton") if BUILD.get("how") == "user" else "baton"


def entry_word(s):
    """One word of an `Exec=` line of a desktop file."""
    if all(c.isascii() and (c.isalnum() or c in "/._+-") for c in s):
        return s
    quoted = "".join("\\" + c if c in '"`$\\' else c for c in s)
    return '"' + quoted.replace("\\", "\\\\").replace("%", "%%") + '"'

if __name__ == "__main__":
    if sys.argv[1:2] == ["--version"]:
        print(BUILD.get("version") or "from source")
        sys.exit(0)
    if sys.argv[1:2] in (["--help"], ["-h"]):
        print(__doc__.strip())
        sys.exit(0)
    if sys.argv[1:2] == ["core"]:
        cmd = core_program() + sys.argv[2:]
        os.execvp(cmd[0], cmd)
    # The driver of NVIDIA and WebKit's newer way to hand over pictures do not get along everywhere: the window stays empty.
    PLAIN = not glob.glob("/dev/dri/renderD*")
    if "--safe-graphics" in sys.argv:
        sys.argv.remove("--safe-graphics")
        os.environ["WEBKIT_DISABLE_COMPOSITING_MODE"] = "1"
        os.environ["WEBKIT_DISABLE_DMABUF_RENDERER"] = "1"
        PLAIN = True
    elif PLAIN or os.path.exists("/proc/driver/nvidia/version"):
        os.environ.setdefault("WEBKIT_DISABLE_DMABUF_RENDERER", "1")

try:
    import gi

    gi.require_version("Gdk", "3.0")
    gi.require_version("Gtk", "3.0")
    gi.require_version("WebKit2", "4.1")
    gi.require_version("Soup", "3.0")
    from gi.repository import Gdk, GdkPixbuf, Gio, GLib, Gtk, Soup, WebKit2
except (ImportError, ValueError) as e:
    sys.exit(
        f"Baton's window needs GTK 3 and WebKitGTK 4.1 for Python ({e}).\n"
        "On Ubuntu: sudo apt install python3-gi gir1.2-gtk-3.0 gir1.2-webkit2-4.1\n"
        "Elsewhere the installer says which packages these are: ~/.local/lib/baton/install --check"
    )
Indicator = None
for name in ("AyatanaAppIndicator3", "AppIndicator3"):
    try:
        gi.require_version(name, "0.1")
        Indicator = getattr(__import__("gi.repository", fromlist=[name]), name)
        break
    except (ImportError, ValueError, AttributeError):
        pass

#: BATON_SELFTEST=drive:<folder>: a test leads the window (`drive` below). What would open elsewhere is written down there.
_t = os.environ.get("BATON_SELFTEST", "")
DRIVEN = _t[6:] if _t.startswith("drive:") else None


def data_folder():
    """The same place as in core/os.ts."""
    own = os.environ.get("BATON_DATA")
    if own:
        return own
    x = os.environ.get("XDG_DATA_HOME", "")
    return os.path.join(x if os.path.isabs(x) else os.path.join(HOME, ".local/share"), "baton")


DATA = data_folder()


# ---------------------------------------------------------------- waiting without standing still
class Wait:
    """Something that calls back once. `await` it inside a function that was started with go()."""

    def __init__(self, start):
        self.start = start

    def __await__(self):
        return (yield self)


def go(co):
    """Runs an `async def` on the loop of GTK."""

    def step(v=None):
        try:
            w = co.send(v)
        except StopIteration:
            return
        w.start(step)

    step()


def later(ms, f):
    """Once, after so many milliseconds."""

    def once():
        f()
        return False

    return GLib.timeout_add(ms, once)


def sleep(ms):
    return Wait(lambda done: later(ms, lambda: done(None)))


_http = None


def http():
    global _http
    if not _http:
        _http = Soup.Session(timeout=10)
        _http.set_proxy_resolver(None)  # only ever to this computer
    return _http


def get(url, token, timeout=2000):
    """(status, bytes) of a page of the core; (0, b"") when nobody answers."""

    def start(done):
        try:
            m = Soup.Message.new("GET", url)
        except TypeError:  # that is no address
            return done((0, b""))
        m.get_request_headers().append("x-baton-token", token)
        c = Gio.Cancellable()
        t = GLib.timeout_add(timeout, lambda: c.cancel())

        def end(s, r):
            GLib.source_remove(t) if not c.is_cancelled() else None
            try:
                b = s.send_and_read_finish(r)
                done((int(m.get_status()), b.get_data() or b""))
            except GLib.Error:
                done((0, b""))

        http().send_and_read_async(m, GLib.PRIORITY_DEFAULT, c, end)

    return Wait(start)


# ---------------------------------------------------------------- the core
class Link:
    """The direct line to the core, independent of the page."""

    def __init__(self):
        self.ws, self.n, self.waits, self.on, self.lost, self.turn = None, 0, {}, None, None, 0

    @property
    def up(self):
        return self.ws is not None

    def open(self, core, on, lost=None):
        """The answer: does it stand?"""
        self.close()
        turn = self.turn

        def start(done):
            m = Soup.Message.new("GET", f"ws://127.0.0.1:{core['port']}/ws")
            m.get_request_headers().append("x-baton-token", core["token"])

            def opened(s, r):
                try:
                    ws = s.websocket_connect_finish(r)
                except GLib.Error:
                    return done(False)
                if turn != self.turn:  # closed, or opened anew, meanwhile
                    ws.close(Soup.WebsocketCloseCode.NORMAL, None)
                    return done(False)
                ws.set_max_incoming_payload_size(64 << 20)
                ws.connect("message", self._said)
                ws.connect("closed", self._closed)
                self.ws, self.on, self.lost = ws, on, lost
                self._send({"m": "hello", "p": {"kind": "shell"}})
                done(True)

            http().websocket_connect_async(m, None, None, GLib.PRIORITY_DEFAULT, None, opened)

        return Wait(start)

    def _send(self, o):
        if self.ws and self.ws.get_state() == Soup.WebsocketState.OPEN:
            self.ws.send_text(json.dumps(o))
            return True
        return False

    def _said(self, ws, kind, data):
        if ws is not self.ws:
            return
        try:
            j = json.loads(data.get_data().decode("utf-8"))
        except ValueError:
            return
        if "t" in j:
            if self.on:
                self.on(j)
        elif j.get("id") in self.waits:
            self.waits.pop(j["id"])(j.get("r"))

    def _closed(self, ws):
        if ws is not self.ws:
            return
        lost = self.lost
        self._end()
        if lost:
            lost()

    def _end(self):
        self.ws = None
        for f in list(self.waits.values()):
            f(None)
        self.waits = {}

    def call(self, m, p=None, timeout=5000):
        """The answer of the core. None: none, or an error."""

        def start(done):
            self.n += 1
            i = self.n
            self.waits[i] = done
            if not self._send({"id": i, "m": m, "p": p or {}}):
                self.waits.pop(i)
                return done(None)
            later(timeout, lambda: self.waits.pop(i)(None) if i in self.waits else None)

        return Wait(start)

    def tell(self, m, p=None):
        async def f():
            await self.call(m, p)

        go(f())

    def close(self):
        ws = self.ws
        self.turn += 1
        self.lost = None
        self._end()
        if ws:
            ws.close(Soup.WebsocketCloseCode.NORMAL, None)


def core_info():
    """The core that runs, as it says itself, or None. After a crash and a restart its number may belong to any other program, and a core that has ended
    but was not collected yet has a number too, and no command line any more."""
    c = read_json(os.path.join(DATA, "core.json"))
    try:
        with open(f"/proc/{int(c['pid'])}/cmdline", "rb") as f:
            line = f.read()
        return c if c["port"] and c["token"] and (b"baton-core" in line or b"core/main.ts" in line) else None
    except (TypeError, KeyError, ValueError, OSError):
        return None


async def answers(c):
    return (await get(f"http://127.0.0.1:{c['port']}/index.html", c["token"]))[0] == 200


async def is_free(c):
    """Would nothing be lost if this core ended? The same questions as in scripts/busy.ts."""
    k = Link()
    if not await k.open(c, None):
        return False
    s = await k.call("status")
    k.close()
    return isinstance(s, dict) and not (s.get("working") or s.get("timers") or s.get("paints") or s.get("terms"))


def begin(cmd):
    """Starts a program that has nothing more to do with this one, and collects it when it ends."""
    p = subprocess.Popen(
        cmd,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        start_new_session=True,  # agents go on working when the window ends
        cwd=HOME,
        env=ENV,
    )
    GLib.child_watch_add(GLib.PRIORITY_DEFAULT, p.pid, lambda *_: None)


class Silent(Exception):
    """There is a core, and it does not answer."""


async def ready_core():
    """A core that answers, started if there is none. After an update the old one goes on until its agents are done."""
    c = core_info()
    for _ in range(8):  # one that is busy for a moment must not get a second one beside it
        if not c or await answers(c):
            break
        await sleep(700)
        c = core_info()
    if c and await answers(c):
        if not BUILD.get("built") or c.get("built") == BUILD["built"] or not await is_free(c):
            return c
        try:
            os.kill(int(c["pid"]), signal.SIGTERM)
        except ProcessLookupError:
            pass
        end = time.monotonic() + 12  # it takes up to nine seconds to say goodbye to everybody (`stop` in core/api.ts)
        while core_info() and time.monotonic() < end:
            await sleep(100)
        c = core_info()
    if c:
        raise Silent(c["pid"])
    try:
        begin(core_program())
    except OSError as e:
        print("baton:", e, file=sys.stderr)
        return None
    end = time.monotonic() + 20
    while time.monotonic() < end:
        await sleep(100)
        c = core_info()
        if c and await answers(c):
            return c
    return None


# ---------------------------------------------------------------- opening things
def note(what):
    if DRIVEN:
        with open(os.path.join(DRIVEN, "opened.log"), "a", encoding="utf-8") as f:
            f.write(what + "\n")


def open_uri(uri, parent=None):
    if DRIVEN:
        return note(f"open {uri}")
    try:
        Gtk.show_uri_on_window(parent, uri, Gtk.get_current_event_time())
    except GLib.Error as e:
        print("baton:", e.message, file=sys.stderr)


def open_external(uri, parent=None):
    if (GLib.uri_parse_scheme(uri) or "").lower() in ("http", "https", "mailto"):
        open_uri(uri, parent)


def reveal(path):
    if DRIVEN:
        return note(f"reveal {path}")
    uri = GLib.filename_to_uri(path, None)

    def done(bus, r):
        try:
            bus.call_finish(r)
        except GLib.Error:
            open_uri(GLib.filename_to_uri(os.path.dirname(path), None))

    try:
        bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
    except GLib.Error:
        return open_uri(GLib.filename_to_uri(os.path.dirname(path), None))
    bus.call(
        "org.freedesktop.FileManager1",
        "/org/freedesktop/FileManager1",
        "org.freedesktop.FileManager1",
        "ShowItems",
        GLib.Variant("(ass)", ([uri], "")),
        None,
        Gio.DBusCallFlags.NONE,
        4000,
        None,
        done,
    )


def download_path(name):
    """A free name in Downloads."""
    d = GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DOWNLOAD) if not DRIVEN else None
    d = d or os.path.join(HOME, "Downloads")
    os.makedirs(d, exist_ok=True)
    clean = "".join("_" if c in '/\0' or ord(c) < 32 else c for c in os.path.basename(name)).strip(". ") or "file"
    stem, ext = os.path.splitext(clean)
    ext = ext if len(ext.encode()) < 20 else ""
    stem = stem.encode("utf-8", "replace")[:200].decode("utf-8", "ignore")  # a name has 255 bytes, and a Hebrew letter two
    for i in range(1, 500):
        p = os.path.join(d, f"{stem}{ext}" if i == 1 else f"{stem} {i}{ext}")
        try:
            os.close(os.open(p, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600))
            return p
        except FileExistsError:
            pass
    raise OSError("Downloads is full of files with this name")


# ---------------------------------------------------------------- how it looks
DARK, LIGHT = ("#08090b", "#a8b0bd"), ("#e8eaee", "#4a5261")
CSS = """
.baton-bar, .baton-bar:backdrop { background: %(desk)s; color: %(ink)s; border: 0; box-shadow: none; min-height: 34px; padding: 0 6px; }
.baton-bar button.titlebutton { min-height: 24px; min-width: 24px; padding: 0; margin: 0 2px; color: %(ink)s; }
.baton-veil { background: transparent; }
.baton-quick { background: %(card)s; border-radius: 14px; border: 1px solid alpha(%(ink)s, 0.25); }
.baton-quick entry { background: transparent; border: 0; box-shadow: none; outline: none; font-size: 17px; color: %(text)s; caret-color: %(text)s; padding: 14px 16px; }
.baton-quick label { font-size: 12px; color: %(ink)s; padding: 0 18px 12px 18px; }
"""


def system_dark():
    """What the owner has chosen for the whole desktop."""
    src = Gio.SettingsSchemaSource.get_default()
    s = src and src.lookup("org.gnome.desktop.interface", True)
    if s and s.has_key("color-scheme"):
        v = Gio.Settings.new("org.gnome.desktop.interface").get_string("color-scheme")
        if v != "default":
            return v == "prefer-dark"
    t = Gtk.Settings.get_default().get_property("gtk-theme-name") or ""
    return t.lower().endswith("dark")


class App(Gtk.Application):
    def __init__(self):
        flags = Gio.ApplicationFlags.HANDLES_COMMAND_LINE
        # Another folder for the data is another Baton, which has nothing to do with the one that runs.
        if os.environ.get("BATON_DATA"):
            flags |= Gio.ApplicationFlags.NON_UNIQUE
        super().__init__(application_id=APP_ID, flags=flags)
        self.window = self.web = self.tray = self.field = self.core = None
        self.link = Link()
        self.queued, self.loaded, self.quitting = [], False, False
        self.gen = self.restarts = 0
        self.connecting = False
        self.theme, self.look = "system", {"bar": True, "quick": True}
        self.online, self.hold_logout, self.needs, self.busy, self.glance = None, 0, -1, 0, {}

    # ------------------------------------------------------------ life
    def do_startup(self):
        Gtk.Application.do_startup(self)
        GLib.set_application_name("Baton")
        Gtk.Window.set_default_icon_name("baton")
        self.css = Gtk.CssProvider()
        screen = Gdk.Screen.get_default()
        if screen:
            Gtk.StyleContext.add_provider_for_screen(screen, self.css, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION)
        self.wear()
        src = Gio.SettingsSchemaSource.get_default()
        if src and src.lookup("org.gnome.desktop.interface", True):
            self.desk = Gio.Settings.new("org.gnome.desktop.interface")
            self.desk.connect("changed", lambda *_: self.wear())
        for n, f in (("open", self.act_open), ("machine", self.act_machine)):
            a = Gio.SimpleAction.new(n, GLib.VariantType.new("s"))
            a.connect("activate", f)
            self.add_action(a)
        for n, f in (("quit", lambda *_: self.ask_quit()), ("show", lambda *_: self.show())):
            a = Gio.SimpleAction.new(n, None)
            a.connect("activate", f)
            self.add_action(a)
        self.set_accels_for_action("app.quit", ["<Primary>q"])
        for s in (signal.SIGTERM, signal.SIGINT):
            GLib.unix_signal_add(GLib.PRIORITY_DEFAULT, s, self.end)
        self.watch_system()
        self.hold()  # the window may be closed while the icon in the top bar stays
        go(self.connect_core())

    def do_command_line(self, cl):
        a = cl.get_arguments()[1:]
        if "--quick" in a:
            self.quick().toggle()
        elif "--toggle" in a:
            w = self.window
            if w and w.is_visible() and w.is_active():
                w.hide()
            else:
                self.show()
        elif "--background" not in a:
            self.show()
        for x in a:
            if x.startswith("baton://"):
                self.command("link", x)
            elif not x.startswith("--"):
                if x.startswith("file://"):
                    try:
                        x = GLib.filename_from_uri(x)[0]
                    except GLib.Error:
                        continue
                p = os.path.realpath(os.path.join(cl.get_cwd() or HOME, x))
                if os.path.exists(p):
                    d = p if os.path.isdir(p) else os.path.dirname(p)
                    self.command("link", "baton://new?dir=" + GLib.uri_escape_string(d, "/", True))
        return 0

    def end(self, *_):
        """The core goes on if it has a reason to."""
        self.quitting = True
        self.link.close()
        self.release()
        self.quit()
        return False

    async def connect_core(self):
        if self.connecting:  # asked for twice, for example with Ctrl+R while it starts
            return
        self.connecting = True
        self.gen += 1
        gen, silent, c = self.gen, None, None
        try:
            c = await ready_core()
        except Silent as e:
            silent = e.args[0]
        finally:
            self.connecting = False
        if gen != self.gen or self.quitting:
            return
        if not c:
            return self.no_core(silent)
        if not await self.link.open(c, self.event, lambda: self.lost(gen)):
            return self.no_core(c["pid"]) if self.restarts > 6 else self.lost(gen)
        self.core = c
        go(self.ask_glance())
        if self.online is not None:
            self.link.tell("systemEvent", {"kind": "network", "online": self.online})
        self.load()
        later(20000, lambda: setattr(self, "restarts", 0))

    def lost(self, gen):
        """The core has ended without being told to. It is started again."""
        if self.quitting or gen != self.gen:
            return
        self.restarts += 1
        later(int(min(8000, 400 * self.restarts)), lambda: go(self.connect_core()))

    def no_core(self, silent=None):
        """`silent`: the process of a core that is there and does not answer. Its agents may still work, so only a person ends it."""
        text = "Baton's core does not answer" if silent else "Baton's core did not start"
        d = Gtk.MessageDialog(transient_for=self.window, modal=True, message_type=Gtk.MessageType.ERROR, text=text)
        more = "It still runs. If you end it, agents that work are cut off.\n\n" if silent else ""
        d.format_secondary_text(f"{more}The log is in {DATA.replace(HOME, '~')}/logs.")
        d.add_button("Quit", 0)
        if silent:
            d.add_button("End It and Start Anew", 2)
        d.add_button("Try Again", 1)
        d.set_default_response(1)
        self.restarts = 0

        def said(_, r):
            d.destroy()
            if r == 2 and (core_info() or {}).get("pid") == silent:
                os.kill(int(silent), signal.SIGKILL)
            if r in (1, 2):
                later(300, lambda: go(self.connect_core()))
            else:
                self.end()

        d.connect("response", said)
        d.show()

    # ------------------------------------------------------------ the window
    def build(self):
        w = Gtk.ApplicationWindow(application=self, title="Baton")
        self.window = w
        was = read_json(os.path.join(DATA, "window.json")) or {}
        w.set_default_size(int(was.get("w") or 1320), int(was.get("h") or 860))
        w.set_size_request(860, 560)
        if was.get("max"):
            w.maximize()
        # Tiling window managers draw no bar, and need none.
        if any(x in os.environ.get("XDG_CURRENT_DESKTOP", "").lower() for x in ("i3", "sway", "hyprland", "river", "qtile", "bspwm")):
            w.set_decorated(False)
        else:
            bar = Gtk.HeaderBar(show_close_button=True, custom_title=Gtk.Box())
            bar.get_style_context().add_class("baton-bar")
            bar.show_all()
            w.set_titlebar(bar)
        ctx = WebKit2.WebContext.new_ephemeral()
        ctx.set_spell_checking_enabled(True)
        ctx.set_spell_checking_languages([x for x in GLib.get_language_names() if "_" in x and "." not in x] or ["en_US"])
        ctx.connect("download-started", lambda _, d: d.cancel())
        ucm = WebKit2.UserContentManager()
        ucm.register_script_message_handler("baton")
        if PLAIN:
            at = (WebKit2.UserContentInjectedFrames.TOP_FRAME, WebKit2.UserScriptInjectionTime.START)
            ucm.add_script(WebKit2.UserScript.new("document.documentElement.classList.add('plain')", *at, None, None))
        ucm.connect("script-message-received::baton", self.heard)
        self.web = web = WebKit2.WebView(web_context=ctx, user_content_manager=ucm)
        s = web.get_settings()
        s.set_property("enable-developer-extras", bool(os.environ.get("BATON_DEV")))
        s.set_property("enable-write-console-messages-to-stdout", bool(os.environ.get("BATON_DEV") or DRIVEN))
        s.set_property("enable-smooth-scrolling", True)
        s.set_property("enable-page-cache", False)
        s.set_property("javascript-can-access-clipboard", True)
        web.connect("decide-policy", self.decide)
        web.connect("create", lambda _, a: open_external(a.get_request().get_uri() or "", w))
        web.connect("context-menu", self.menu)
        web.connect("load-changed", self.load_changed)
        web.connect("permission-request", lambda _, r: r.deny() or True)
        web.connect("web-process-terminated", lambda *_: self.load())
        w.add(web)
        web.show()
        w.connect("delete-event", self.closing)
        w.connect("key-press-event", self.key)
        w.connect("window-state-event", self.state)
        self.wear()

    def show(self):
        if not self.window:
            self.build()
            if self.core and self.link.up:
                self.load()
        self.window.show()
        self.window.present_with_time(Gtk.get_current_event_time() or Gdk.CURRENT_TIME)
        self.web.grab_focus()

    def state(self, w, e):
        if e.changed_mask & Gdk.WindowState.FULLSCREEN:
            self.command("full", bool(e.new_window_state & Gdk.WindowState.FULLSCREEN))
        return False

    def key(self, w, e):
        """What belongs to the window and not to the page. All other keys are the page's own (ui/main.tsx)."""
        mods = e.state & Gtk.accelerator_get_default_mod_mask()
        k = Gdk.keyval_name(Gdk.keyval_to_lower(e.keyval))
        if mods == Gdk.ModifierType.CONTROL_MASK and k == "w":
            w.close()
        elif mods == Gdk.ModifierType.CONTROL_MASK and k == "r":
            go(self.connect_core())
        elif not mods and k == "F11":
            full = w.get_window().get_state() & Gdk.WindowState.FULLSCREEN
            w.unfullscreen() if full else w.fullscreen()
        else:
            return False
        return True

    def closing(self, w, _):
        """With an icon in the top bar Baton stays there. Without one nobody would know that it still runs, so only the core goes on, and only
        for as long as it has a reason."""
        if not DRIVEN and not os.environ.get("BATON_DATA"):
            (x, y), full = w.get_size(), w.is_maximized()
            old = read_json(os.path.join(DATA, "window.json")) or {}
            try:
                os.makedirs(DATA, 0o700, exist_ok=True)
                with open(os.path.join(DATA, "window.json"), "w", encoding="utf-8") as f:
                    json.dump({"w": old.get("w", 1320) if full else x, "h": old.get("h", 860) if full else y, "max": full}, f)
            except OSError:
                pass
        self.command("windowClosed")
        if self.tray and self.tray.seen():
            w.hide()
        else:
            # As with "Stay in Background": otherwise the core would take it for the end of everything that is planned.
            self.link.tell("quit", {"mode": "background"})
            later(300, self.end)  # the page has a word to say first
        return True

    # ------------------------------------------------------------ the page
    @property
    def origin(self):
        return f"http://127.0.0.1:{self.core['port']}" if self.core else "none:"

    def ours(self, uri):
        return bool(uri) and (uri == self.origin or uri.startswith(self.origin + "/"))

    def load(self):
        self.loaded = False
        if self.web and self.core:
            self.web.load_uri(f"{self.origin}/?t={self.core['token']}")

    def load_changed(self, web, e):
        if e != WebKit2.LoadEvent.FINISHED or not self.ours(web.get_uri()):
            return

        def done():
            self.loaded = True
            q, self.queued = self.queued, []
            for c, a in q:
                self.command(c, *a)

        later(250, done)

    def js(self, code):
        if self.web:
            self.web.evaluate_javascript(code, -1, None, None, None, None)

    def command(self, c, *a):
        if not self.loaded:
            if c not in ("full", "windowClosed", "wake"):
                self.queued.append((c, a))
            return
        self.js(f"window.baton&&baton.command({json.dumps(c)},...{json.dumps(list(a))})")

    def reply(self, i, v):
        if isinstance(i, int) and not isinstance(i, bool):
            self.js(f"baton.reply({i},{json.dumps(v if v is None or isinstance(v, str) else json.dumps(v))})")

    def decide(self, web, d, kind):
        if kind == WebKit2.PolicyDecisionType.RESPONSE:
            return False
        uri = d.get_navigation_action().get_request().get_uri() or ""
        if kind == WebKit2.PolicyDecisionType.NAVIGATION_ACTION and (uri == "about:blank" or self.ours(uri)):
            d.use()
        else:
            d.ignore()
            open_external(uri, self.window)
        return True

    def menu(self, web, menu, event, hit):
        """Only what one does with text. "Reload" and "Back" are for a browser."""
        a = WebKit2.ContextMenuAction
        keep = {a.CUT, a.COPY, a.PASTE, a.DELETE, a.SELECT_ALL, a.SPELLING_GUESS, a.NO_GUESSES_FOUND, a.IGNORE_SPELLING, a.LEARN_SPELLING}
        keep |= {a.COPY_LINK_TO_CLIPBOARD, a.COPY_IMAGE_TO_CLIPBOARD}
        if os.environ.get("BATON_DEV"):
            keep.add(a.INSPECT_ELEMENT)
        for i in menu.get_items():
            if i.get_stock_action() not in keep:
                menu.remove(i)
        return menu.get_n_items() == 0

    def heard(self, _, result):
        if not self.ours(self.web.get_uri()):
            return
        try:
            b = json.loads(result.get_js_value().to_json(0))
        except (ValueError, TypeError):
            return
        f = getattr(self, "on_" + str(b.get("m")), None) if isinstance(b, dict) else None
        if f:
            f(b)

    # what the page asks for; the names are those of shell/main.swift
    def on_openUrl(self, b):
        open_external(str(b.get("url") or ""), self.window)

    def on_theme(self, b):
        self.theme = b.get("theme") or "system"
        self.wear()

    def on_front(self, b):
        self.show()

    def on_pickFolder(self, b):
        d = Gtk.FileChooserNative.new("Choose a folder", self.window, Gtk.FileChooserAction.SELECT_FOLDER, "Choose", "Cancel")
        d.set_create_folders(True)
        p = os.path.expanduser(str(b.get("path") or "~").replace("\0", ""))
        while p and not os.path.isdir(p):
            p = os.path.dirname(p)
        d.set_current_folder(p or HOME)

        def said(_, r):
            self.reply(b.get("id"), d.get_filename() if r == Gtk.ResponseType.ACCEPT else None)
            self.dialog = None

        d.connect("response", said)
        self.dialog = d  # nobody else holds it
        d.show()

    def on_notifyState(self, b):
        self.reply(b.get("id"), "on" if notices_allowed() else "off")

    on_notifyAsk = on_notifyState

    def on_notifySettings(self, b):
        try:
            begin(["gnome-control-center", "notifications"])
        except OSError:
            self.command("toast", "Notifications are set in your desktop's settings")

    def on_diskState(self, b):
        self.reply(b.get("id"), "on")

    def on_loginItem(self, b):
        f = os.path.join(GLib.get_user_config_dir(), "autostart", APP_ID + ".desktop")
        if "set" in b and not DRIVEN:
            try:
                if b["set"]:
                    os.makedirs(os.path.dirname(f), exist_ok=True)
                    with open(f + ".new", "w", encoding="utf-8") as o:
                        o.write("[Desktop Entry]\nType=Application\nName=Baton\nExec=" + entry_word(PROGRAM) + " --background\nIcon=baton\nX-GNOME-Autostart-enabled=true\n")
                    os.replace(f + ".new", f)
                elif os.path.exists(f):
                    os.remove(f)
            except OSError as e:
                self.command("toast", str(e))
        self.reply(b.get("id"), "on" if os.path.exists(f) else "off")

    def on_shortcuts(self, b):
        """The two shortcuts that work in every program. GNOME keeps them; Baton only enters its own, and only by the owner's hand."""
        if "set" in b and not DRIVEN:
            set_shortcuts(bool(b["set"]))
        self.reply(b.get("id"), shortcuts_state())

    def on_remoteState(self, b):
        self.reply(b.get("id"), {"configured": False, "connected": False, "preferLocal": False, "revoked": False, "hostOnline": False, "shellVersion": BUILD.get("version", "")})

    def on_openRemoteFile(self, b):
        async def f():
            url = str(b.get("url") or "")
            if not url.startswith("/"):
                return self.reply(b.get("id"), {"error": "Invalid file path"})
            st, data = await get(self.origin + url, self.core["token"], 120000)
            if st != 200:
                return self.reply(b.get("id"), {"error": f"File could not be opened ({st})"})
            self.reply(b.get("id"), self.save(str(b.get("filename") or "file"), data))

        go(f())

    def on_saveTextDownload(self, b):
        self.reply(b.get("id"), self.save(str(b.get("filename") or "session.md"), str(b.get("text") or "").encode()))

    def save(self, name, data):
        p = None
        try:
            p = download_path(name)
            with open(p, "wb") as o:
                o.write(data)
        except OSError:
            if p and os.path.exists(p):
                os.remove(p)  # half a file, because the disk is full
            return {"error": "Could not save file to Downloads"}
        reveal(p)
        return {"ok": True, "path": p}

    def on_copyRemotePicture(self, b):
        async def f():
            url = str(b.get("url") or "")
            st, data = await get(self.origin + url, self.core["token"], 30000) if url.startswith("/") else (0, b"")
            try:
                load = GdkPixbuf.PixbufLoader()
                load.write(data)
                load.close()
                c = Gtk.Clipboard.get(Gdk.SELECTION_CLIPBOARD)
                c.set_image(load.get_pixbuf())
                c.store()
                self.reply(b.get("id"), {"ok": True})
            except (GLib.Error, TypeError):
                self.reply(b.get("id"), {"error": "The picture could not be copied"})

        go(f())

    # ------------------------------------------------------------ what the core says
    def event(self, e):
        t = e.get("t")
        if t == "badge":
            n, self.busy = int(e.get("n") or 0), int(e.get("busy") or 0)
            self.badge(n)
            self.guard_logout()
            if n != self.needs:
                self.needs = n
                go(self.ask_glance())
            elif self.tray:
                self.tray.show(self.needs, self.busy, self.glance)
        elif t == "prefs":
            self.choose((e.get("prefs") or {}).get("look"))
        elif t == "notify":
            self.notify_owner(e)
        elif t == "quit":
            # "Quit Baton when ready": the core ends now because the owner wants it, so it is not started again as after a crash.
            self.end()

    async def ask_glance(self):
        g = await self.link.call("glance")
        if isinstance(g, dict):
            self.glance = g
            self.choose(g.get("look"))
            if self.tray:
                self.tray.show(max(self.needs, 0), self.busy, g)

    def choose(self, look):
        """The owner's choice in Settings."""
        if isinstance(look, dict):
            self.look = {"bar": look.get("bar", True), "quick": look.get("quick", True)}
        if self.look["bar"] and Indicator and not self.tray and not DRIVEN:
            self.tray = Tray(self)
        if self.tray:
            self.tray.on(self.look["bar"])

    def badge(self, n):
        """The number at the icon in the dock, as Ubuntu's dock and others understand it."""
        bus = self.get_dbus_connection()
        if bus:
            v = {"count": GLib.Variant("x", n), "count-visible": GLib.Variant("b", n > 0)}
            uri = f"application://{APP_ID}.desktop"
            bus.emit_signal(None, "/" + APP_ID.replace(".", "/"), "com.canonical.Unity.LauncherEntry", "Update", GLib.Variant("(sa{sv})", (uri, v)))

    def guard_logout(self):
        """Whoever logs out while agents work is told so by the desktop, and decides there."""
        if self.hold_logout:
            self.uninhibit(self.hold_logout)
            self.hold_logout = 0
        if self.busy and not DRIVEN:
            why = f"{self.busy} agent{'s are' if self.busy > 1 else ' is'} still working"
            self.hold_logout = self.inhibit(self.window, Gtk.ApplicationInhibitFlags.LOGOUT, why)

    def notify_owner(self, e):
        need, said = e.get("kind") == "needs", e.get("mac") or {}
        title = said.get("title") or e.get("title") or "Baton"
        uid = e.get("uid") or ("note-" + e["id"] if e.get("id") else "job-" + title)
        if DRIVEN:
            return note(f"notice {title} | {said.get('line') or ''} | {said.get('body') or ''}")
        n = Gio.Notification.new(title)
        n.set_body(" · ".join(x for x in (said.get("line"), said.get("body")) if x))
        n.set_priority(Gio.NotificationPriority.HIGH if need else Gio.NotificationPriority.NORMAL)
        if e.get("machine"):
            n.set_default_action_and_target("app.machine", GLib.Variant("s", str(e["machine"])))
        else:
            n.set_default_action_and_target("app.open", GLib.Variant("s", uid))
        self.send_notification(uid + ("-need" if need else "-done"), n)

    def act_open(self, _, v):
        self.show()
        self.command("open", v.get_string())

    def act_machine(self, _, v):
        self.show()
        self.command("machine", v.get_string())

    # ------------------------------------------------------------ the system
    def watch_system(self):
        """Tells the core when the computer sleeps, wakes, and loses or finds the network."""
        m = Gio.NetworkMonitor.get_default()

        def net(*_):
            up = m.get_network_available()
            if up != self.online:
                first, self.online = self.online is None, up
                if self.link.up and not first:
                    self.link.tell("systemEvent", {"kind": "network", "online": up})

        net()
        m.connect("network-changed", net)
        try:
            bus = Gio.bus_get_sync(Gio.BusType.SYSTEM, None)
        except GLib.Error:
            return

        def slept(_c, _s, _p, _i, _n, v):
            if self.link.up:
                self.link.tell("systemEvent", {"kind": "sleep" if v.unpack()[0] else "wake"})
            if not v.unpack()[0]:
                self.command("wake")

        bus.signal_subscribe(
            "org.freedesktop.login1", "org.freedesktop.login1.Manager", "PrepareForSleep", "/org/freedesktop/login1", None, Gio.DBusSignalFlags.NONE, slept
        )

    def wear(self):
        dark = self.theme == "dark" or (self.theme == "system" and system_dark())
        Gtk.Settings.get_default().set_property("gtk-application-prefer-dark-theme", dark)
        desk, ink = DARK if dark else LIGHT
        c = {"desk": desk, "ink": ink, "card": "#1a1d23" if dark else "#ffffff", "text": "#f2f4f7" if dark else "#0b0e14"}
        self.css.load_from_data((CSS % c).encode())
        if self.web:
            rgba = Gdk.RGBA()
            rgba.parse(desk)
            self.web.set_background_color(rgba)

    # ------------------------------------------------------------ quick entry
    def quick(self):
        if not self.field:
            self.field = Quick(self)
        return self.field

    def new_session(self, text):
        self.show()
        self.command("new", *([{"prompt": text}] if text else []))

    # ------------------------------------------------------------ the end
    def ask_quit(self):
        async def f():
            st = await self.link.call("status") if self.link.up else None
            if not isinstance(st, dict):
                return self.end()
            busy, timers, armed, watches = st.get("working") or [], st.get("timers") or 0, st.get("armed") or 0, st.get("watches") or 0
            phones, mode = bool(st.get("phones")), "stop"
            if busy or timers or armed or watches or phones:
                mode = await self.which_end(busy, timers, armed, watches, phones)
                if not mode:
                    return
            self.quitting = True
            await self.link.call("quit", {"mode": mode})
            self.end()

        go(f())

    def which_end(self, busy, timers, armed, watches, phones):
        def many(n, one, more):
            return f"{n} {one if n == 1 else more}"

        if busy:
            text = many(len(busy), "agent is still working", "agents are still working")
        elif timers:
            text = many(timers, "agent waits for a timer", "agents wait for a timer")
        elif armed:
            text = many(armed, "scheduled message is waiting", "scheduled messages are waiting")
        elif watches:
            text = many(watches, "job is being watched", "jobs are being watched")
        else:
            text = "Your phone will not reach Baton after this"
        more = "\n".join("• " + str(x.get("title")) for x in busy[:4] if x.get("title"))
        more += "\n\nBaton can stay in the background without its window." + ("" if phones else " It ends by itself when everything is done.")

        def start(done):
            self.show()
            d = Gtk.MessageDialog(transient_for=self.window, modal=True, message_type=Gtk.MessageType.QUESTION, text=text)
            d.format_secondary_text(more.strip())
            d.add_button("Stop and Quit" if busy else "Quit", 1)
            d.add_button("Cancel", 2)
            d.add_button("Stay in Background", 3)
            d.set_default_response(3)

            def said(_, r):
                d.destroy()
                done({1: "stop", 3: "background"}.get(r))

            d.connect("response", said)
            d.show()

        return Wait(start)


def notices_allowed():
    src, name = Gio.SettingsSchemaSource.get_default(), "org.gnome.desktop.notifications.application"
    if not src or not src.lookup(name, True):
        return True
    path = f"/org/gnome/desktop/notifications/application/{APP_ID.replace('.', '-').lower()}/"
    return Gio.Settings.new_with_path(name, path).get_boolean("enable")


# ---------------------------------------------------------------- shortcuts of the whole desktop
KEYS_SCHEMA = "org.gnome.settings-daemon.plugins.media-keys"
KEYS_PATH = "/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/"
OURS = {"baton-quick": ("Baton: quick entry", "--quick", "<Control><Alt>space"), "baton-show": ("Baton: show or hide", "--toggle", "<Control><Alt>b")}


def gnome_keys():
    src = Gio.SettingsSchemaSource.get_default()
    return Gio.Settings.new(KEYS_SCHEMA) if src and src.lookup(KEYS_SCHEMA, True) and src.lookup(KEYS_SCHEMA + ".custom-keybinding", True) else None


def shortcuts_state():
    """"on", "off", or "none" on a desktop that has no such list."""
    s = gnome_keys()
    return "none" if not s else "on" if KEYS_PATH + "baton-quick/" in s.get_strv("custom-keybindings") else "off"


def set_shortcuts(on):
    s = gnome_keys()
    if not s:
        return
    mine = [KEYS_PATH + k + "/" for k in OURS]
    rest = [p for p in s.get_strv("custom-keybindings") if p not in mine]
    for k, (name, option, keys) in OURS.items():
        cmd = f"{PROGRAM if PROGRAM == 'baton' else GLib.shell_quote(PROGRAM)} {option}"
        x = Gio.Settings.new_with_path(KEYS_SCHEMA + ".custom-keybinding", KEYS_PATH + k + "/")
        for key, v in (("name", name), ("command", cmd), ("binding", keys)):
            x.set_string(key, v) if on else x.reset(key)
    s.set_strv("custom-keybindings", rest + (mine if on else []))
    Gio.Settings.sync()


# ---------------------------------------------------------------- the icon in the top bar
class Tray:
    def __init__(self, app):
        self.app = app
        self.i = Indicator.Indicator.new("baton", "baton-symbolic", Indicator.IndicatorCategory.APPLICATION_STATUS)
        own = os.path.join(HERE, "icons")
        if os.path.isdir(own):
            self.i.set_icon_theme_path(own)
        self.i.set_title("Baton")
        self.menu = Gtk.Menu()
        self.i.set_menu(self.menu)
        self.show(0, 0, {})
        self.shown = False

    def on(self, yes):
        self.shown = yes
        self.i.set_status(Indicator.IndicatorStatus.ACTIVE if yes else Indicator.IndicatorStatus.PASSIVE)

    def seen(self):
        """Is there a place on this desktop that shows such icons? Plain GNOME has none; Ubuntu does."""
        if not self.shown:
            return False
        try:
            r = Gio.bus_get_sync(Gio.BusType.SESSION, None).call_sync(
                "org.kde.StatusNotifierWatcher",
                "/StatusNotifierWatcher",
                "org.freedesktop.DBus.Properties",
                "Get",
                GLib.Variant("(ss)", ("org.kde.StatusNotifierWatcher", "IsStatusNotifierHostRegistered")),
                None,
                Gio.DBusCallFlags.NO_AUTO_START,
                500,
                None,
            )
            return bool(r.unpack()[0])
        except GLib.Error:
            return False

    def show(self, needs, busy, g):
        a = self.app
        self.i.set_icon_full("baton-attention-symbolic" if needs else "baton-symbolic", "Baton")
        self.i.set_label(str(needs) if needs else "", "9")
        for x in self.menu.get_children():
            self.menu.remove(x)

        def add(text, f=None):
            m = Gtk.MenuItem(label=text)
            m.set_sensitive(f is not None)
            if f:
                m.connect("activate", lambda *_: f())
            self.menu.append(m)

        def line():
            self.menu.append(Gtk.SeparatorMenuItem())

        head = " · ".join(x for x in (f"{needs} need you" if needs > 1 else "1 needs you" if needs else "", f"{busy} working" if busy else "") if x)
        add(head or "Nothing is waiting")
        rows = [r for r in (g.get("needs") or []) if isinstance(r, dict)][:6]
        for r in rows:
            add(str(r.get("title") or "A session")[:60], lambda u=r.get("uid") or r.get("id"): (a.show(), a.command("open", u)))
        line()
        add("Open Baton", a.show)
        add("New Session…", lambda: a.new_session(""))
        add("Quick Entry", lambda: a.quick().open())
        line()
        add("Quit Baton", a.ask_quit)
        self.menu.show_all()


# ---------------------------------------------------------------- the field above other windows
class Quick:
    def __init__(self, app):
        self.app = app
        # On Wayland no program may say where its window goes. So the window is as large as the screen and nobody sees it, with the field in the middle.
        self.wide = "Wayland" in type(Gdk.Display.get_default()).__name__
        w = Gtk.Window(type_hint=Gdk.WindowTypeHint.DIALOG, decorated=False, resizable=self.wide, skip_taskbar_hint=True, title="Baton")
        w.set_position(Gtk.WindowPosition.CENTER_ALWAYS)
        w.set_keep_above(True)
        w.set_default_size(620, -1)
        w.get_style_context().add_class("baton-veil")
        v = w.get_screen().get_rgba_visual()
        if v:
            w.set_visual(v)
        w.set_app_paintable(True)
        box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL)
        box.get_style_context().add_class("baton-quick")
        self.e = Gtk.Entry(placeholder_text="Start something", width_chars=60, has_frame=False)
        self.e.connect("activate", lambda *_: self.begin())
        box.pack_start(self.e, True, True, 0)
        box.pack_start(Gtk.Label(label="Enter starts a session   ·   Ctrl+Enter keeps it as an idea   ·   Esc closes", xalign=0), False, False, 0)
        if self.wide:
            w.maximize()
            box.set_size_request(620, -1)
            box.set_halign(Gtk.Align.CENTER)
            box.set_valign(Gtk.Align.START)
            box.set_margin_top(190)
            w.add_events(Gdk.EventMask.BUTTON_PRESS_MASK)
            w.connect("button-press-event", self.beside)
        self.box = box
        w.add(box)
        w.connect("key-press-event", self.key)
        w.connect("focus-out-event", lambda *_: w.hide())
        w.connect("delete-event", lambda *_: w.hide() or True)
        self.w = w

    def open(self):
        self.w.show_all()
        self.w.present_with_time(Gtk.get_current_event_time() or Gdk.CURRENT_TIME)
        self.e.grab_focus()

    def toggle(self):
        self.w.hide() if self.w.is_visible() else self.open()

    def beside(self, w, e):
        """A click on what looks like the desktop."""
        a = self.box.get_allocation()
        if not (a.x <= e.x <= a.x + a.width and a.y <= e.y <= a.y + a.height):
            w.hide()
        return False

    def key(self, _, e):
        k = Gdk.keyval_name(e.keyval)
        if k == "Escape":
            self.w.hide()
        elif k in ("Return", "KP_Enter") and e.state & Gdk.ModifierType.CONTROL_MASK:
            go(self.keep())
        else:
            return False
        return True

    def begin(self):
        t = self.e.get_text().strip()
        self.w.hide()
        self.e.set_text("")
        self.app.new_session(t)

    async def keep(self):
        """What was typed stays in the field until the core has it."""
        t = self.e.get_text().strip()
        if t and await self.app.link.call("ideaPour", {"text": t}) is not None:
            self.e.set_text("")
            self.w.hide()


# ---------------------------------------------------------------- for tests
def drive(app, n=1):
    """Runs 1.js, 2.js … from the folder in the page, one after the other, and writes 1.out, 2.out … One that begins with "native:" is for this
    program itself. The same as in shell/main.swift, for tests/native-linux.ts."""
    f = os.path.join(DRIVEN, f"{n}.js")
    if not os.path.exists(f):
        return later(100, lambda: drive(app, n))
    with open(f, encoding="utf-8") as o:
        js = o.read().strip()

    def done(s):
        p = os.path.join(DRIVEN, f"{n}.out")
        with open(p + ".tmp", "w", encoding="utf-8") as o:
            o.write(s if isinstance(s, str) else json.dumps(s))
        os.rename(p + ".tmp", p)
        later(20, lambda: drive(app, n + 1))

    if js == "native:state":
        w = app.window
        uri = app.web.get_uri() if app.web else None
        return done({"link": app.link.up, "loaded": app.loaded, "ours": app.ours(uri), "seen": bool(w and w.is_visible()), "core": (app.core or {}).get("pid"), "dark": Gtk.Settings.get_default().get_property("gtk-application-prefer-dark-theme")})
    if js == "native:quit":
        done("ok")
        return app.ask_quit()
    if js == "native:close":
        done("ok")
        return app.window.close()
    if js == "native:start":
        app.quick().e.set_text("Compare the two runs")
        app.quick().begin()
        return done("ok")
    if js == "native:keep":

        async def f():
            app.quick().e.set_text("Try a finer grid near the wall")
            await app.quick().keep()
            done("kept" if not app.quick().e.get_text() else "not kept")

        return go(f())
    if js.startswith("native:open "):
        app.do_command_line(type("L", (), {"get_arguments": lambda _: ["baton", *js[12:].split("\n")], "get_cwd": lambda _: HOME})())
        return done("ok")

    def ran(web, r):
        try:
            v = web.call_async_javascript_function_finish(r)
            done(v.to_string() if v.is_string() else "")
        except GLib.Error as e:
            done("js: " + e.message)

    if not app.loaded:  # what is begun before the page is there ends with it
        return later(100, lambda: drive(app, n))
    app.web.call_async_javascript_function(js, -1, None, None, None, None, ran)


if __name__ == "__main__":
    GLib.set_prgname(APP_ID)  # the name by which the desktop knows whose window this is
    app = App()
    if DRIVEN:
        later(300, lambda: drive(app))
    sys.exit(app.run(sys.argv))
