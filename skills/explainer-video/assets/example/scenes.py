"""Kepler's third law in 20 seconds: a small complete example. Every scene is one class; they are shown in this order."""
from explainer import *

video(title="Kepler's third law", voice="af_bella")
SUN, PLANET, LAW = COL2, COL1, INK                       # one colour per thing, in all scenes


class S1_Orbits(Explainer):
    def construct(self):
        radius = np.array([1.0, 1.7, 2.7]); period = 2.2 * radius ** 1.5          # sizes on screen; the periods follow T^2 = a^3
        centre = LEFT * 3 + DOWN * 0.1
        clock = ValueTracker(0).add_updater(lambda m, dt: m.increment_value(dt)); self.add(clock)      # runs through every animation and pause
        orbits = VGroup(*[Circle(radius=r, color=FAINT, stroke_width=2).move_to(centre) for r in radius])
        planets = VGroup(*[Dot(radius=0.11, color=PLANET) for _ in radius])
        def move(g):
            for dot, r, T in zip(g, radius, period): w = 2 * PI * clock.get_value() / T + 0.6; dot.move_to(centre + r * np.array([np.cos(w), np.sin(w), 0]))
        planets.add_updater(move)
        near = Tex("near: short year", font_size=36).move_to(RIGHT * 3.6 + UP * 0.6)
        far = Tex("far: long year", font_size=36).next_to(near, DOWN, buff=0.5, aligned_edge=LEFT)
        self.tag("schematic", "distances not to scale")
        with self.say("The farther a planet is from the Sun, the longer it needs for one round.") as n:
            self.play(FadeIn(Dot(centre, radius=0.22, color=SUN)), Create(orbits), FadeIn(planets), run_time=1)
            n.until("longer"); self.play(FadeIn(near), FadeIn(far), run_time=0.8)
        self.wait(1); self.clear_all()


class S2_Law(Explainer):
    def construct(self):
        d = load("planets.csv"); g = plot_axes((-1, 2, 1), (-1, 3, 1), size=(7.6, 5), log=(True, True),
                                              xlabel="distance from the Sun (Earth = 1)", ylabel="period (years)").move_to(LEFT * 2.2 + UP * 0.25)
        a, T = d["distance"] / 149.6, d["period"] / 365.2
        dots = VGroup(*[Dot(p, radius=0.09, color=PLANET) for p in on_axes(g.ax, a, T)])
        names = VGroup(*[Tex(d["planet"][i], font_size=30, color=MUTED).next_to(dots[i], RIGHT + DOWN * 0.4, buff=0.14) for i in (0, 2, 4, 7)])
        line = polyline(g.ax, [0.23, 90], [0.23 ** 1.5, 90 ** 1.5], color=LAW, width=3)
        law = MathTex("T^2", "=", "a^3", font_size=80).move_to(RIGHT * 4.6 + UP * 0.4)
        with self.say("Take the period and the distance of all eight planets, and the points fall on one line.") as n:      # every movement lasts as long as its words:
            self.play(Write(g), run_time=n.to("all eight")); self.tag("data", "NASA fact sheet")                           # the picture never stands and waits for the voice
            self.play(LaggedStart(*[FadeIn(p, scale=0.4) for p in dots], lag_ratio=0.3), FadeIn(names), run_time=n.to("the points"))
            self.play(Create(line, rate_func=linear), run_time=n.rest)
        self.tag("theory", "slope 3/2 through the Earth")
        with self.say("The square of the period grows as the cube of the distance.") as n:
            self.play(Write(law[0]), run_time=n.to("grows")); self.play(Write(law[1:]), run_time=n.rest)
        self.wait(1); self.clear_all()                                                                                     # rest after the main point
