"""What a short explainer video needs on top of Manim (community edition):  from explainer import *

* self.say("...")      narration that sets the pace of the picture, with a cue for every word
* tex(), TransformTex, FromCopy, dim(), focus_on()   formulas that change step by step and an eye that is led (borrowed.py)
* self.tag(kind, ...)  a small label on screen: data, theory or schematic; every tag and file goes into SOURCES.md
* a check after every animation for text that overlaps, leaves the picture or is crossed by a line
* load(), polyline(), plot_axes()  curves from files, any number of points, quiet axes
"""
from __future__ import annotations
import hashlib, json, os, re
from contextlib import contextmanager
from pathlib import Path
import numpy as np
from manim import *
from borrowed import *
import voice as _voice

# ---- look: three colours that stay apart for colour-blind viewers (checked for all pairs on BG), greys for the rest
BG, INK, MUTED, FAINT = "#14171c", "#f2f2f2", "#a3abb5", "#5b6570"
COL1, COL2, COL3 = "#338ced", "#e76624", "#00a888"          # blue, orange, aqua: give each THING one colour and keep it
CAPTION_TOP = -3.2                                          # below this height the picture belongs to the captions
MIN_SIZE = 24                                               # smallest font size that is still easy to read on a phone

config.background_color = BG
config.tex_template = TexTemplate(documentclass=r"\documentclass{article}",       # 'standalone' would need preview.sty
    preamble=r"\usepackage[english]{babel}\usepackage{amsmath,amssymb,bm}\usepackage[T1]{fontenc}\usepackage{lmodern}\pagestyle{empty}")
if os.environ.get("X_TEX"): config.tex_dir = os.environ["X_TEX"]                         # formulas are kept from run to run, one folder per scene
if os.environ.get("X_CRF"): config.video_encoder_options = {"crf": os.environ["X_CRF"]}
for _c in (Tex, MathTex): _c.set_default(color=INK)

VIDEO = dict(title="", voice="af_bella", speed=None, say_as={}, pause=0.35)
_read: dict = {}; _formulas: dict = {}; _outside: list = []


def video(**kw):
    """settings of the whole video, once at the top of scenes.py: title, voice, speed, say_as={"Huygens": "high-gens"}, pause (s after a line)"""
    bad = set(kw) - set(VIDEO)
    if bad: raise ValueError(f"video() does not know {sorted(bad)}; it knows {sorted(VIDEO)}")
    VIDEO.update(kw)


# ---- data
def load(path):
    """read a table (.csv, .txt; separated by comma, semicolon or blanks) or .npz file and remember it as a source: d = load("run.csv"); d["t"]
    Lines with # are left out. If the first line has no names, the columns are called c1, c2, ..."""
    p = Path(path).expanduser(); p = p if p.is_absolute() else Path(os.environ.get("X_PROJECT", ".")) / p
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for b in iter(lambda: f.read(1 << 22), b""): h.update(b)
    _read[str(p.resolve())] = h.hexdigest()
    if p.suffix == ".npz": return np.load(p, allow_pickle=False)
    if p.suffix == ".npy": return np.load(p, allow_pickle=False)
    rows = [l for l in p.read_text(encoding="utf-8").splitlines() if l.strip() and not l.lstrip().startswith("#")]
    cut = next((c for c in ",;\t" if c in rows[0]), None); first = [x.strip() for x in rows[0].split(cut)]
    def number(x):
        try: float(x); return True
        except ValueError: return False
    named = not any(number(x) for x in first)
    return np.genfromtxt(rows, delimiter=cut, names=True if named else [f"c{i + 1}" for i in range(len(first))], dtype=None, encoding="utf-8", autostrip=True)


def remember(path):
    """a file that holds a formula or a program, not data: it goes into SOURCES.md, and the scene needs no 'data' tag for it"""
    p = Path(path).expanduser(); p = p if p.is_absolute() else Path(os.environ.get("X_PROJECT", ".")) / p
    _formulas[str(p.resolve())] = hashlib.sha256(p.read_bytes()).hexdigest()


def thin(x, y, n=1400):
    """at most ~2n points, but the smallest and largest value of every stretch stay: fast oscillations keep their full height"""
    x, y = np.asarray(x, float), np.asarray(y, float); ok = np.isfinite(x) & np.isfinite(y); x, y = x[ok], y[ok]
    if len(x) <= 2 * n: return x, y
    e = np.linspace(0, len(x), n + 1).astype(int); i = [j for a, b in zip(e[:-1], e[1:]) for j in sorted({a + int(np.argmin(y[a:b])), a + int(np.argmax(y[a:b]))})]
    return x[i], y[i]


def on_axes(ax, x, y):
    """data values -> points of the picture, one row each; linear and logarithmic axes"""
    return ax.c2p(np.atleast_1d(np.asarray(x, float)), np.atleast_1d(np.asarray(y, float))).T


def polyline(ax, x, y, color=COL1, width=4, n=1400, **kw):
    """a curve through data points on the axes, straight from point to point (nothing is smoothed)"""
    x, y = np.asarray(x, float), np.asarray(y, float)
    for v, a, what in ((x, ax.x_axis, "x"), (y, ax.y_axis, "y")):               # the axes know their range as exponents if they are logarithmic
        lo, hi = (a.scaling.function(r) for r in a.x_range[:2]); e = 0.01 * (hi - lo) if isinstance(a.scaling, LinearBase) else 0.01 * lo; v = v[np.isfinite(v)]
        if len(v) and (v.min() < lo - e or v.max() > hi + e): _outside.append(f"a curve ({color}) leaves the axes: {what} goes from {v.min():.4g} to {v.max():.4g}, the axis from {lo:.4g} to {hi:.4g}")
    m = VMobject(stroke_color=color, stroke_width=width, **kw); m.set_points_as_corners(on_axes(ax, *thin(x, y, n))); m.joint_type = LineJointType.ROUND; return m


class PlotAxes(Axes):
    """axes as in a paper: both lines at the lower left edge of the plot, also when the values go below zero (Manim would put them through zero)"""
    def __init__(self, *a, **kw):
        super().__init__(*a, **kw); X, Y = self.x_axis, self.y_axis
        for A in (X, Y):                                                        # linear axes: number every step, also the zero, which Manim leaves out
            if isinstance(A.scaling, LinearBase):
                lo, hi, step = A.x_range; v = lo + step * np.arange(int(round((hi - lo) / step * 1e6) / 1e6 + 1e-9) + 1); A.ticks = VGroup(*[A.get_tick(x, A.tick_size) for x in v]); A.add(A.ticks); A.add_numbers(v, excluding=[])
        X.shift(UP * (Y.get_start()[1] - X.get_start()[1])); Y.shift(RIGHT * (X.get_start()[0] - Y.get_start()[0]))
    def coords_to_point(self, x, y=None, z=None):
        """values -> point; with two arrays one column per point, with an array of pairs one row per point, as in Manim"""
        pairs = y is None
        if pairs: x, y = np.asarray(x, float)[..., 0], np.asarray(x, float)[..., 1]
        x, y = np.broadcast_arrays(np.asarray(x, float), np.asarray(y, float)); shape = x.shape
        def along(axis, v, k):                                                  # position on one axis, from its two ends
            lo, hi = axis.x_range[0], axis.x_range[1]; u = axis.scaling.inverse_function(v) if not isinstance(axis.scaling, LinearBase) else v
            a, b = axis.get_start()[k], axis.get_end()[k]; return a + (u - lo) / (hi - lo) * (b - a)
        p = np.stack([along(self.x_axis, x, 0), along(self.y_axis, y, 1), np.zeros(shape)], -1); return p if pairs or not shape else p.T
    def c2p(self, *a): return self.coords_to_point(*a)


def plot_axes(x, y, size=(10.5, 4.6), xlabel="", ylabel="", log=(False, False), decimals=(0, 0), font_size=32):
    """quiet axes with few numbers.  x, y = (first, last, step), for a logarithmic axis the exponents.  Returns a group: g.ax are the axes."""
    def one(lg, dec): return dict(scaling=LogBase(10) if lg else LinearBase(), include_numbers=lg, include_ticks=lg, decimal_number_config=dict(num_decimal_places=dec, color=MUTED, group_with_commas=False))
    ax = PlotAxes(x_range=list(x), y_range=list(y), x_length=size[0], y_length=size[1], tips=False,
                  axis_config=dict(color=FAINT, stroke_width=2, font_size=font_size, tick_size=0.06, line_to_number_buff=0.14),
                  x_axis_config=one(log[0], decimals[0]), y_axis_config=one(log[1], decimals[1]))
    num = [a.numbers if hasattr(a, "numbers") else a.labels for a in (ax.x_axis, ax.y_axis)]          # logarithmic axes call them labels
    for n in num: n.set_color(MUTED)
    g = VGroup(ax); g.ax = ax
    if not log[1] and y[0] < 0 < y[1]: g.add(Line(ax.c2p(x[0], 0), ax.c2p(x[1], 0), color=FAINT, stroke_width=1) if not log[0] else Line(ax.c2p(10.0 ** x[0], 0), ax.c2p(10.0 ** x[1], 0), color=FAINT, stroke_width=1))
    if xlabel: g.add(Tex(xlabel, font_size=font_size + 4, color=MUTED).next_to(num[0], DOWN, buff=0.18).set_x((ax.x_axis.get_start()[0] + ax.x_axis.get_end()[0]) / 2))
    if ylabel: g.add(Tex(ylabel, font_size=font_size + 4, color=MUTED).next_to(ax.y_axis.get_top(), UP, buff=0.2).align_to(num[1], LEFT))      # upright, above the axis
    return g


def span(ax, x1, x2, y, label="", color=INK, font_size=32):
    """|---| from x1 to x2 at the height y, with a label above it: for periods, delays, distances"""
    a, b = ax.c2p(x1, y), ax.c2p(x2, y); t = UP * 0.09; g = VGroup(Line(a, b), Line(a - t, a + t), Line(b - t, b + t)).set_stroke(color, 3)
    return g.add(Tex(label, font_size=font_size, color=color).next_to(g, UP, buff=0.12)) if label else g


def layout_ok(m):
    """this overlap is meant (a crossed-out word, a label inside a filled shape): leave it out of the check"""
    m._x_ok = True; return m


# ---- narration
class Narration:
    """what self.say() hands out. A cue is a phrase ("dies away") or the number of a sentence (0, 1, 2 ...).
    n.until(cue)  waits for it        n.to(cue)  seconds until then, for run_time=        n.span(1)  length of sentence 1
    n.rest        seconds left        n.at(cue)  its time in the paragraph                n.duration"""
    def __init__(self, scene, clip): self.scene, self.clip, self.start, self.duration, self.words, self.sentences = scene, clip, scene.now, clip.duration, clip.words, clip.sentences
    @property
    def rest(self): return max(self.start + self.duration - self.scene.now, 1 / config.frame_rate)
    def at(self, cue, n=1):
        if isinstance(cue, int):
            if not -len(self.sentences) <= cue < len(self.sentences): raise ValueError(f"there is no sentence {cue}, the paragraph has {len(self.sentences)}")
            return self.sentences[cue][0]
        want = [_voice.norm(w) for w in _voice.respell(cue, {k: v for k, v in VIDEO["say_as"].items() if not v.startswith("/")}).split()]; have = [_voice.norm(w[0]) for w in self.words]
        hits = [i for i in range(len(have) - len(want) + 1) if have[i:i + len(want)] == want]
        if len(hits) < n: raise ValueError(f"cue {cue!r} (number {n}) is not in the line: {' '.join(w[0] for w in self.words)}")
        return self.words[hits[n - 1]][1]
    def span(self, i): a, b = self.sentences[i]; return b - a
    def to(self, cue, n=1, early=0.0):
        """seconds from now until the cue, at least a short moment: self.play(Create(c), run_time=n.to("comes back"))"""
        gap = self.start + self.at(cue, n) - early - self.scene.now
        if gap < -0.4: self.scene._note("late", f"the picture reaches the cue '{cue}' {-gap:.1f} s after the word")
        return max(gap, 0.25)
    def until(self, cue, n=1, early=0.1):
        """wait until just before the cue is spoken, so that picture and word come together"""
        gap = self.start + self.at(cue, n) - early - self.scene.now
        if gap < -0.4: self.scene._note("late", f"the picture reaches the cue '{cue}' {-gap:.1f} s after the word")
        self.scene._hold(gap)
        return self


class ExplainerMixin:
    def setup(self):
        super().setup(); self._x = dict(lines=[], tags=[], notes=[], problems={}, marks=[]); self._tags = VGroup()

    @property
    def now(self): return self.renderer.time               # counted in written frames, so it is the time in the finished film

    def _note(self, kind, text): self._x["notes"].append(dict(kind=kind, t=round(self.now, 2), text=text))

    def _hold(self, seconds):
        if seconds >= 1 / config.frame_rate: self.wait(seconds + 1e-6)

    # -- voice
    @contextmanager
    def say(self, text, id=None, pause=None):
        """with self.say(a whole paragraph) as n: ...animations...   The block lasts at least as long as the voice.
        A paragraph is spoken in one breath and sounds like a person; single sentences sound like a list. Cues: see Narration.
        id="ring" uses your own recording recorded/ring.m4a if there is one."""
        clip = _voice.get(text, id=id, voice=VIDEO["voice"], speed=VIDEO["speed"], say_as=VIDEO["say_as"]); n = Narration(self, clip)
        if self._x["lines"] and n.start < self._x["lines"][-1]["start"] + self._x["lines"][-1]["duration"] - 0.02: raise RuntimeError(f"two lines at the same time: {text}")
        self._x["lines"].append(dict(text=clip.text, start=n.start, duration=clip.duration, wav=clip.wav, words=clip.words, source=clip.source, id=id))
        yield n
        over = self.now - n.start - n.duration
        if over > 1.5: self._note("silence", f"the picture goes on for {over:.1f} s after the voice has ended: '{clip.text[:50]}'")
        self._hold(n.start + n.duration + (VIDEO["pause"] if pause is None else pause) - self.now)

    def chapter(self, name):
        """a chapter begins with this scene: players show the name on their line of time. For films of five minutes or more"""
        self._x["chapter"] = name

    # -- what is shown: data, theory, sketch
    def tag(self, kind, what, fade=True):
        """kind: 'data' (measured or simulated), 'theory' (calculated from a formula), 'schematic' (a drawing, not to scale).
        Takes no time: it fades in while the next animation or pause runs. fade=False: it is there at once, for a scene that continues the last one."""
        mark = {"data": lambda: Dot(radius=0.08, color=MUTED), "theory": lambda: Line(LEFT * 0.14, RIGHT * 0.14, color=MUTED, stroke_width=4),
                "schematic": lambda: Circle(radius=0.085, color=MUTED, stroke_width=2.5)}
        if kind not in mark: raise ValueError(f"tag: {kind!r} is not one of {list(mark)}")
        t = VGroup(mark[kind](), Tex(rf"\textsf{{{kind}: {what}}}", font_size=28, color=MUTED)).arrange(RIGHT, buff=0.13)
        t.to_corner(UR, buff=0.28).shift(DOWN * 0.4 * len(self._tags)); self._tags.add(t); t._key = (kind, what); full, none = t.copy(), t.copy().fade(1); t._age = 0.0 if fade else 1.0
        if fade: t.become(none)
        def grow(m, dt):
            m._age += dt / 0.4
            for x, y, z in zip(m.get_family(), none.get_family(), full.get_family()): x.interpolate(y, z, min(m._age, 1))       # one by one: a group alone does not pass it on
            self._place(m)
        t._grow = grow; t.add_updater(grow); self.add(t); self._x["tags"].append(dict(kind=kind, what=what, start=round(self.now, 2), end=None)); return t

    def change_tags(self, *wanted):
        """from now on exactly these tags: self.play(FadeOut(x), *self.change_tags(("data", "run A"), ("theory", "model B")))
        Tags that stay keep their place in the record, the others end here, new ones fade in."""
        old, self._tags, moves = list(self._tags), VGroup(), []
        for t in old:
            if t._key not in wanted:
                t.clear_updaters(); moves.append(FadeOut(t)); next(r for r in reversed(self._x["tags"]) if (r["kind"], r["what"]) == t._key and r["end"] is None)["end"] = round(self.now, 2)
        for kind, what in wanted:
            stay = next((t for t in old if t._key == (kind, what)), None)
            if stay is None: self.tag(kind, what); continue
            if stay._age >= 1: stay.remove_updater(stay._grow)                    # otherwise it holds the tag at its old place
            row = len(self._tags); self._tags.add(stay); goal = stay.copy().clear_updaters().to_corner(UR, buff=0.28).shift(DOWN * 0.4 * row)
            if abs(goal.get_y() - stay.get_y()) > 1e-3: moves.append(stay.animate.move_to(goal))
        return moves or [Wait(0.1)]

    camera_moves = False
    def _place(self, t): pass

    def untag(self, run_time=0.3, animate=True):
        for r in self._x["tags"]: r["end"] = r["end"] or round(self.now, 2)
        t, self._tags = self._tags, VGroup()
        if animate and len(t): self.play(FadeOut(t), run_time=run_time)

    def clear_all(self, run_time=0.5):
        """fade everything out, at the end of a scene"""
        self.untag(animate=False)
        if self.mobjects: self.play(*[FadeOut(m) for m in self.mobjects], run_time=run_time)

    # -- check of the picture
    def play(self, *a, **kw):
        t0 = self.now; still = len(a) == 1 and isinstance(a[0], Wait)
        super().play(*a, **kw); d = self.now - t0
        for t in self._tags:
            if t._age >= 1 and not self.camera_moves: t.remove_updater(t._grow)                                  # otherwise every later pause would be drawn frame by frame
        while _outside: self._bad("range", _outside.pop())
        if still and d > 3 and self.is_current_animation_frozen_frame(): self._x["notes"].append(dict(kind="still", t=round(t0, 2), text=f"nothing moves for {d:.1f} s"))
        self._look(); self._x["marks"].append(round(self.now, 3))

    def _look(self):
        texts, lines = [], []
        kinds = (SingleStringMathTex, Text, MarkupText, DecimalNumber)
        def shown(m): return any(s.get_fill_opacity() > 0.1 or (s.get_stroke_width() > 0.4 and s.get_stroke_opacity() > 0.1) for s in m.family_members_with_points())
        def walk(m):
            if getattr(m, "_x_ok", False): return
            if isinstance(m, kinds):
                if shown(m): texts.append(m)
                return
            if isinstance(m, VMobject) and len(m.points) and ((m.get_stroke_width() > 0.4 and m.get_stroke_opacity() > 0.15) or m.get_fill_opacity() > 0.3): lines.append(m)
            for s in m.submobjects: walk(s)
        for t in self._tags:
            if t._age >= 1 and not (shown(t) and t in self.mobjects): self._bad("tag", "a tag that is in the record cannot be seen on screen")
        seen = set()
        for m in self.mobjects:
            if id(m) not in seen: seen.add(id(m)); walk(m)
        texts = list({id(m): m for m in texts}.values())
        def name(m): s = getattr(m, "tex_string", None) or getattr(m, "text", None) or (f"{m.number:g}" if isinstance(m, DecimalNumber) else type(m).__name__); return re.sub(r"\\(textsf|text|mathrm)|[{}$]", "", str(s)).strip()[:48]
        def box(m): p = np.concatenate([s.points for s in m.family_members_with_points()]); return p[:, 0].min(), p[:, 0].max(), p[:, 1].min(), p[:, 1].max()
        frame = getattr(self.camera, "frame", None); cx, cy = (frame.get_center()[:2] if frame is not None else (0, 0)); w, h = (frame.width, frame.height) if frame is not None else (config.frame_width, config.frame_height); z = h / config.frame_height
        B = [box(m) for m in texts]
        moved = abs(cx) + abs(cy) + abs(z - 1) > 1e-3
        for i, (m, b) in enumerate(zip(texts, B)):
            if moved and (b[1] < cx - w / 2 or b[0] > cx + w / 2 or b[3] < cy - h / 2 or b[2] > cy + h / 2): continue      # the camera has left it behind
            if b[0] < cx - w / 2 + 0.1 * z or b[1] > cx + w / 2 - 0.1 * z or b[2] < cy - h / 2 + 0.1 * z or b[3] > cy + h / 2 - 0.1 * z: self._bad("outside", f"'{name(m)}' touches or leaves the edge of the picture")
            elif b[2] < cy + CAPTION_TOP * z: self._bad("captions", f"'{name(m)}' stands where the captions go (below y = {CAPTION_TOP})")
            fs = getattr(m, "font_size", 99) / z
            if fs < MIN_SIZE - 0.5: self._bad("small", f"'{name(m)}' has font size {fs:.0f}, smaller than {MIN_SIZE}")
            for n, c in zip(texts[i + 1:], B[i + 1:]):
                dx, dy = min(b[1], c[1]) - max(b[0], c[0]), min(b[3], c[3]) - max(b[2], c[2])
                if dx > 0.02 and dy > 0.02: self._bad("overlap", f"'{name(m)}' and '{name(n)}' overlap")
            if getattr(m, "background_rectangle", None) is not None: continue
            mx, my = 0.02 * (b[1] - b[0]), 0.02 * (b[3] - b[2]); lo, hi = np.array([b[0] + mx, b[2] + my]), np.array([b[1] - mx, b[3] - my])
            for l in [l for l in lines if _crosses(l, lo, hi)][:3]:
                self._bad("crossed", f"the edge of a {type(l).__name__} ({(l.get_stroke_color() if l.get_stroke_width() > 0.4 else l.get_fill_color()).to_hex()}) runs through '{name(m)}'")
        words = sum(len(name(m).split()) for m in texts if not isinstance(m, DecimalNumber))
        if words > 45: self._bad("crowded", f"about {words} words on screen at once")

    def _bad(self, kind, text):
        p = self._x["problems"].setdefault(f"{kind}|{text}", dict(kind=kind, text=text, first=round(self.now, 2), last=0.0)); p["last"] = round(self.now, 2)

    def tear_down(self):
        super().tear_down(); d = self._x
        for r in d["tags"]: r["end"] = r["end"] or round(self.now, 2)
        d.update(scene=type(self).__name__, duration=self.now, fps=config.frame_rate, height=config.pixel_height, files=_read, formulas=_formulas, problems=list(d["problems"].values()))
        out = Path(os.environ.get("X_BUILD", "build")) / "meta" / f"{config.pixel_height}p"; out.mkdir(parents=True, exist_ok=True)
        (out / f"{type(self).__name__}.json").write_text(json.dumps(d, indent=1))


def _crosses(m, lo, hi):
    """does the drawn line m pass through the box lo..hi?"""
    a, b = m.get_start_anchors()[:, :2], m.get_end_anchors()[:, :2]
    if not len(a) or (np.maximum(a, b).max(0) < lo).any() or (np.minimum(a, b).min(0) > hi).any(): return False
    d = b - a; e = np.where(np.abs(d) < 1e-9, 1e-9, d); t1, t2 = (lo - a) / e, (hi - a) / e
    near, far = np.minimum(t1, t2).max(1), np.maximum(t1, t2).min(1)
    return bool(((near <= far) & (far >= 0) & (near <= 1)).any())


class Explainer(ExplainerMixin, Scene): """one scene of the video; the class name gives its place: S1_Ring, S2_Collapse ..."""
class _SteadyCamera(MovingCamera):
    """lines keep their thickness on screen when the camera zooms (Manim would make them thicker, and a fine ripple would drown in the line)"""
    @property
    def cairo_line_width_multiple(self): return 0.01 * self.frame.height / config.frame_height
    @cairo_line_width_multiple.setter
    def cairo_line_width_multiple(self, value): pass


class ExplainerCamera(ExplainerMixin, MovingCameraScene):
    """the same with a camera that can move and zoom: self.camera.frame.animate.scale(0.3).move_to(...).  Tags stay in their corner."""
    def __init__(self, *a, **kw): kw.setdefault("camera_class", _SteadyCamera); super().__init__(*a, **kw)
    camera_moves = True
    def _place(self, t): f = self.camera.frame; t.scale(f.height / config.frame_height, about_point=ORIGIN).shift(f.get_center())
