"""Building blocks that work: copy the one you need into your scenes.py.   Try them: video new FOLDER --recipes; video preview FOLDER
S1 fast oscillation and its envelope | S2 rotating arrows whose sum is drawn as a curve | S3 camera zoom | S4 a formula that grows with the story while the rest is dimmed
S5 many particles | S6, S7 a cut that nobody sees: S7 begins with exactly the picture that S6 ends with"""
from explainer import *
video(title="recipes", say_as={"Mathieu": "matt-yuh"})
ONE, TWO, SUM = COL1, COL2, INK


class S1_FastCurve(Explainer):
    """a fast oscillation from many samples, drawn from left to right, then its envelope"""
    def construct(self):
        t = np.linspace(0, 200, 60000); y = np.cos(6 * t) * np.cos(0.0314 * t); g = plot_axes((0, 200, 50), (-1, 1, 1), size=(11, 4.4), xlabel="time", ylabel="signal").shift(UP * 0.2)
        fast = polyline(g.ax, t, y, color=FAINT, width=1.5); env = polyline(g.ax, t, np.abs(np.cos(0.0314 * t)), color=ONE, width=5)
        self.tag("theory", "sum of two tones")
        with self.say("The fast wobble is only the carrier. What counts is its envelope.") as n:
            self.play(FadeIn(g), run_time=0.5); self.play(Create(fast, rate_func=linear), run_time=1.6); n.until("envelope"); self.play(Create(env, rate_func=linear), run_time=1.2)
        self.clear_all()


class S2_Arrows(Explainer):
    """rotating arrows added head to tail; their sum is drawn as a curve at the same time"""
    def construct(self):
        c = LEFT * 4.2 + UP * 0.2; clock = ValueTracker(0); L = (1.0, 0.8); w = (0.0, 1.1)                       # seen from a frame that turns with the first arrow
        def tips(): a = c + L[0] * np.array([np.cos(w[0] * clock.get_value()), np.sin(w[0] * clock.get_value()), 0]); return a, a + L[1] * np.array([np.cos(w[1] * clock.get_value()), np.sin(w[1] * clock.get_value()), 0])
        arrow = lambda a, b, col: Arrow(a, b, buff=0, color=col, stroke_width=6, max_tip_length_to_length_ratio=0.18)
        first = always_redraw(lambda: arrow(c, tips()[0], ONE)); second = always_redraw(lambda: arrow(tips()[0], tips()[1], TWO)); total = always_redraw(lambda: DashedLine(c, tips()[1], color=SUM, stroke_width=3))
        g = plot_axes((0, 12, 4), (0, 2, 1), size=(5.6, 3.6), xlabel="time", ylabel="length of the sum").move_to(RIGHT * 3 + UP * 0.1)
        T = np.linspace(0, 12, 400); S = np.abs(L[0] + L[1] * np.exp(1j * w[1] * T)); trace = always_redraw(lambda: polyline(g.ax, T[T <= clock.get_value() + 0.04], S[T <= clock.get_value() + 0.04], color=SUM))
        self.tag("theory", "two arrows")
        with self.say("Two arrows turn at slightly different speeds. When they point the same way, the sum is long.", id="arrows") as n:
            self.play(FadeIn(g), run_time=0.4); self.add(first, second, total, trace); self.play(clock.animate(rate_func=linear).set_value(12), run_time=max(n.rest, 4))
        self.clear_all()


class S3_Zoom(ExplainerCamera):
    """the camera goes into a small part of a curve and back; tags stay in their corner"""
    def construct(self):
        x = np.linspace(0, 10, 3000); y = 0.5 + 0.35 * np.sin(x) * np.exp(-((x - 7) / 3) ** 2) + 0.02 * np.sin(60 * x)
        g = plot_axes((0, 10, 5), (0, 1, 1), size=(11, 4.6), xlabel="position", ylabel="density").shift(UP * 0.2); c = polyline(g.ax, x, y, color=ONE, n=3000); view = self.camera.frame; view.save_state()
        self.tag("schematic", "ripple drawn larger")
        with self.say("Seen from close by, the smooth line has a ripple.") as n:
            self.play(FadeIn(g), Create(c), run_time=0.8); n.until("ripple", early=1.2); self.play(view.animate.scale(0.25).move_to(g.ax.c2p(2.2, 0.55)), run_time=1.2)
        self.wait(0.5); self.play(Restore(view), run_time=0.8); self.clear_all()


class S4_Formula(Explainer):
    """a formula that grows step by step; the new term is in the light, the rest steps back"""
    def construct(self):
        ripple, tension = r"(1+\delta\cos kx)", r"-\;c^2\,\partial_x^2u"; col = {ripple: TWO, tension: COL3}
        form = lambda *extra: tex(r"\ddot u\;+\;", r"\Omega^2", *([ripple] if "r" in extra else []), "u", *([tension] if "p" in extra else []), r"\;=0", t2c=col, font_size=64).move_to(UP)
        a, b, c = form(), form("r"), form("r", "p"); note = lambda eq, key, text: Tex(text, font_size=36, color=MUTED).next_to(parts(eq, key), DOWN, buff=0.35)
        with self.say("""Every pendulum in this row is an oscillator. But their lengths have a small ripple, so this frequency changes from place to place,
                         and because a spring joins the neighbours, its tension ties each place to the next.""") as n:
            self.play(Write(a), run_time=n.to(1, early=0.3)); n.until("ripple", early=0.6); self.play(TransformTex(a, b, run_time=1.0)); one = note(b, ripple, "ripple of the lengths")
            self.play(*focus_on(b, parts(b, ripple)), FadeIn(one), run_time=0.5); n.until("because"); self.play(*undim(b), FadeOut(one), run_time=0.4); self.play(TransformTex(b, c, run_time=1.0)); two = note(c, tension, "tension of the spring")
            self.play(*focus_on(c, parts(c, tension)), FadeIn(two), run_time=0.5)
        self.play(*undim(c), run_time=0.4); self.clear_all()


class S5_Particles(Explainer):
    """many moving points in a periodic box: what leaves on one side comes back on the other"""
    def construct(self):
        rng = np.random.default_rng(1); W, H, m = 12, 3.8, 160; box = Rectangle(width=W, height=H, color=FAINT, stroke_width=2)
        clock = ValueTracker(0).add_updater(lambda t, dt: t.increment_value(dt)); self.add(clock)
        place = lambda: (rng.uniform(-W / 2, W / 2, m), rng.uniform(-H / 2 + 0.1, H / 2 - 0.1, m)); (xi, yi), (xe, ye) = place(), place()
        heavy = VGroup(*[Dot([x, y, 0], radius=0.045, color=TWO, fill_opacity=0.8) for x, y in zip(xi, yi)]); light = VGroup(*[Dot([x, y, 0], radius=0.035, color=ONE) for x, y in zip(xe, ye)])
        def slosh(group):
            for dot, x in zip(group, (xe + 0.45 * np.sin(3 * clock.get_value()) + W / 2) % W - W / 2): dot.set_x(x)
        light.add_updater(slosh); self.tag("schematic", "motion drawn much larger")
        with self.say("The light particles slosh back and forth. The heavy ones hardly move.") as n: self.play(FadeIn(box, heavy, light), run_time=0.8)
        self.clear_all()


def stage():
    """what two scenes share: the same call gives the same picture"""
    g = plot_axes((0, 10, 5), (0, 1, 1), size=(9, 3.6), xlabel="time", ylabel="strength").move_to(DOWN * 0.4); x = np.linspace(0, 10, 300); return g, polyline(g.ax, x, np.exp(-x / 4), color=ONE)


class S6_BeforeTheCut(Explainer):
    def construct(self):
        g, c = stage(); self.tag("theory", "exponential decay")
        with self.say("Here is something that fades away, and it keeps on fading.") as n: self.play(FadeIn(g), run_time=0.6); self.play(Create(c, rate_func=linear), run_time=n.rest)
        # no clear_all(): the last picture stays


class S7_AfterTheCut(Explainer):
    def construct(self):
        g, c = stage(); self.add(g, c); self.tag("theory", "exponential decay", fade=False)      # the same picture, at once
        with self.say("And now the same picture goes on, without a visible cut, while the old curve steps back.") as n:
            n.until("while"); self.play(*dim(c), Create(polyline(g.ax, [0, 10], [0, 1], color=TWO)), run_time=1)
        self.clear_all()
