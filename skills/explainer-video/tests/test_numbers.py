"""Do curves stand where the axes say?  Run: scripts/video test"""
from explainer import *
import explainer as X, tempfile
_tmp = tempfile.TemporaryDirectory(); os.environ["X_BUILD"] = _tmp.name; config.media_dir = _tmp.name; config.verbosity = "ERROR"


def test_ticks():
    for x, y, log in (((0, 300, 100), (0, 1, 0.5), (False, False)), ((-2, 3, 1), (-1, 1, 0.5), (False, False)), ((5, 9, 2), (-4, -1, 1), (False, False)), ((-1, 2, 1), (-1, 3, 1), (True, True)), ((0, 10, 5), (-3, 0, 1), (False, True))):
        g = plot_axes(x, y, log=log, decimals=(0, 1), xlabel="x", ylabel="y"); g.shift(LEFT * 1.3 + UP * 0.7).scale(0.8); ax = g.ax
        for axis, r, lg, k in ((ax.x_axis, x, log[0], 0), (ax.y_axis, y, log[1], 1)):
            v = r[0] + r[2] * np.arange(round((r[1] - r[0]) / r[2]) + 1); w = 10.0 ** v if lg else v; other = (10.0 ** y[0] if log[1] else y[0]) if k == 0 else (10.0 ** x[0] if log[0] else x[0])
            assert len(axis.ticks) == len(v), (x, y, k, len(axis.ticks)); num = axis.labels if lg else axis.numbers; assert len(num) == len(v), "every tick has its number"
            for t, a in zip(sorted(axis.ticks, key=lambda t: t.get_center()[k]), w):
                p = ax.c2p(a, other) if k == 0 else ax.c2p(other, a); assert abs(p[k] - t.get_center()[k]) < 1e-6 and abs(p[1 - k] - t.get_center()[1 - k]) < 1e-6, (x, y, a, p, t.get_center())
            if not lg:
                for n, a in zip(num, v): assert abs(n.number - a) < 1e-9 and abs(n.get_center()[k] - (ax.c2p(a, other) if k == 0 else ax.c2p(other, a))[k]) < 0.12, "number beside its tick"


def test_arrays():
    ax = plot_axes((-2, 3, 1), (0, 1, 1)).ax; x, y = np.array([-2, 0.5, 3]), np.array([0, 0.25, 1]); one = np.array([ax.c2p(a, b) for a, b in zip(x, y)])
    assert np.allclose(ax.c2p(x, y).T, one) and np.allclose(ax.c2p(np.column_stack([x, y])), one) and np.allclose(on_axes(ax, x, y), one)
    c = polyline(ax, x, y); assert np.allclose(c.get_start(), one[0]) and np.allclose(c.get_end(), one[-1]) and np.allclose(c.get_anchors()[1], one[1])


def test_span():
    ax = plot_axes((0, 300, 100), (0, 1, 1)).ax; s = span(ax, 80, 222, 0.5, "142 periods"); assert np.allclose(s[0].get_start(), ax.c2p(80, 0.5)) and np.allclose(s[0].get_end(), ax.c2p(222, 0.5)) and s[3].get_bottom()[1] > s[0].get_center()[1]


def test_thin():
    t = np.linspace(0, 1, 100000); y = np.sin(3000 * t) * np.exp(-t); y[41234] = 5; a, b = thin(t, y, 500); assert len(a) <= 1000 and b.max() == 5 and b.min() == y.min() and (np.diff(a) >= 0).all()
    u, v = thin([0, 1, np.nan, 3], [1, 2, 3, 4]); assert list(u) == [0, 1, 3] and list(v) == [1, 2, 4]


def test_load():
    d = Path(_tmp.name)
    for text, col, want in (("# note\nt,y\n1,2\n3,4\n", "y", [2, 4]), ("1700.5;   8.3; -1.0;1\n1701.5;  18.3; -1.0;1\n", "c2", [8.3, 18.3]), ("a b\n1 2\n3 4\n", "b", [2, 4]), ("planet,x\nMars,1.5\nEarth,1\n", "x", [1.5, 1])):
        (d / "x.csv").write_text(text); got = load(d / "x.csv")[col]; assert np.allclose(got, want), (text, got)
    assert load(d / "x.csv")["planet"][0] == "Mars"


def test_captions():
    import cli
    say = lambda s: dict(duration=20, lines=[dict(start=1.0, text=s, words=[[w, 0.3 * i, 0.3 * i + 0.25] for i, w in enumerate(s.split())])])
    c = cli.captions([say("In 1973 it was theory. Today both codes agree to 0.02 in every run that was made with them, and nobody knows why it took so long.")])
    assert [x[2] for x in c][0] == "In 1973 it was theory." and all(len(r) <= 46 for x in c for r in cli.rows(x[2])) and all(len(cli.rows(x[2])) <= 2 for x in c) and all(a[1] <= b[0] for a, b in zip(c, c[1:])), c
    assert " ".join(x[2] for x in c).split() == say("x")["lines"][0]["text"].split() or len(" ".join(x[2] for x in c).split()) == 27, c


def test_range():
    X._outside.clear(); g = plot_axes((0, 10, 5), (0, 1, 1)); polyline(g.ax, [0, 10], [0, 1]); assert not X._outside; polyline(g.ax, [0, 11], [0, 1]); assert len(X._outside) == 1; X._outside.clear()
    g = plot_axes((-1, 2, 1), (-1, 3, 1), log=(True, True)); polyline(g.ax, [0.1, 100], [0.1, 1000]); assert not X._outside; polyline(g.ax, [0.05, 100], [0.1, 1000]); assert len(X._outside) == 1; X._outside.clear()


def test_crosses():
    l = Line([-3, 0, 0], [3, 0.01, 0]); assert X._crosses(l, np.array([-1, -1]), np.array([1, 1])) and not X._crosses(l, np.array([-1, 0.5]), np.array([1, 1])) and not X._crosses(l, np.array([4, -1]), np.array([5, 1]))
    d = Line([-3, -3, 0], [3, 3, 0]); assert X._crosses(d, np.array([1, 0.5]), np.array([2, 1.6])) and not X._crosses(d, np.array([1, -2]), np.array([2, 0.5]))


def test_formula():
    """equal pieces glide, nothing old stays behind, dimming comes back exactly"""
    class Silent(Explainer):
        def play(self, *a, **k): Scene.play(self, *a, **{**k, "run_time": 0.05})
        def construct(self):
            a = tex(r"\ddot E + ", r"\Omega^2", "E", "=0"); b = tex(r"\ddot E + ", r"\Omega^2", r"(1+\delta)", "E", "=0", t2c={r"(1+\delta)": COL2}); assert len(parts(b, r"(1+\delta)")) == 1 and len(parts(b, "E")) == 1
            self.add(a); self.play(TransformTex(a, b)); assert self.mobjects == [b], self.mobjects
            look = lambda: [(m.get_fill_opacity(), m.get_stroke_opacity()) for m in b.family_members_with_points()]; before = look(); self.play(*focus_on(b, parts(b, "E"))); now = look()
            assert abs(max(x[0] for x in now) - 1) < 1e-6 and abs(min(x[0] for x in now) - 0.25) < 1e-6; self.play(*undim(b)); assert np.allclose(look(), before)
            c = Circle(color=COL1, stroke_width=4); self.add(c); self.play(*dim(c)); assert c.get_fill_opacity() == 0 and abs(c.get_stroke_opacity() - 0.25) < 1e-6; self.ok = True
    with tempconfig(dict(quality="low_quality", dry_run=True, verbosity="ERROR", progress_bar="none")): x = Silent(); x.render(); assert x.ok


def test_sentences():
    import voice as V, style
    p = "It dies away after about 0.146 periods, e.g. here. But then, it comes back! Why?"; w = [[x, i * 1.0, i + 0.9] for i, x in enumerate(p.split())]; t = V.sentence_times(p, w); assert len(t) == 3 and t[1][0] == 9.0 and t[2][0] == 14.0 and t[0][1] == 8.9, t
    out = "\n".join(style.lint(["In this video we will delve into it.", "Furthermore, it is amazing!"])); assert "agenda opener" in out and "delve" in out and "essay register" in out
    assert not [l for l in style.lint(["You might blame friction for this, since the ringing has almost died away after about eighty periods and nothing pushes it from outside."]) if "hype" in l or "agenda" in l]


def test_words():
    import voice as V
    assert V.respell("Mathieu and Mathieus", {"Mathieu": "matt-yuh"}) == "matt-yuh and Mathieus" and V.respell("Mathieu", {"Mathieu": "/mˈætjə/"}) == "[Mathieu](/mˈætjə/)"
    assert V._plain("At 1% it falls to 0.02, not 2,500.") == "at one percent it falls to zero point zero two not two thousand five hundred".split()
    m = V._match("one two three four", [["one", 0.0, 0.5], ["four", 2.0, 2.5]], 3); assert m[0][1:] == [0.0, 0.5] and m[3][1:] == [2.0, 2.5] and m[1][1:] == [0.5, 1.25] and m[2][1:] == [1.25, 2.0]


def test_spoken():
    import cli
    m = dict(lines=[dict(start=1.0, words=[["One", 0.0, 0.4], ["two", 0.5, 0.9], ["three.", 1.5, 2.0]])])
    assert cli.spoken(m, 1.6) == (["One"], ["two"], ["three."]) and cli.spoken(m, 2.2) == (["One", "two"], [], ["three."]) and cli.spoken(m, 0.5) == ([], [], ["One", "two", "three."]) and cli.spoken(m, 3.5, before=2) == (["...", "two", "three."], [], [])


def test_standing():
    import cli, subprocess
    w, h = 854, 480; film = Path(_tmp.name) / "move.mp4"; frames = np.zeros((90, h, w), np.uint8)       # a square of 6 x 6 points moves for 2 s, then stands for 4 s
    for i in range(90): x = 100 + 6 * min(i, 30); frames[i, 200:206, x:x + 6] = 255
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "gray", "-s", f"{w}x{h}", "-r", "15", "-i", "-", "-c:v", "libx264", "-pix_fmt", "yuv420p", str(film)], input=frames.tobytes(), check=True)
    move, runs = cli.standing(film); assert len(move) == 90 and move[1:31].all() and not move[31:].any(), move.astype(int)
    assert len(runs) == 1 and abs(runs[0][0] - 31 / 15) < 0.01 and abs(runs[0][1] - 6) < 0.01, runs


def test_ming_text():
    import voice as V
    for a, b in (("In 1992 it was 2.8 times.", "In nineteen ninety-two it was two point eight times."), ("2,465 km, and 63 percent", "two thousand four hundred and sixty-five km, and sixty-three percent"), ("about 1992 stars", "about one thousand nine hundred and ninety-two stars")): assert V.in_words(a) == b, V.in_words(a)
    say = {"Kepler": "/kˈɛplɚ/ Keppler", "Mathieu": "/mˈætjə/", "Huygens": "high-gens"}; t = "Kepler, Mathieu and Huygens."
    assert V._for_ming(t, say) == "Keppler, Mathieu and high-gens." and V.respell(t, say) == "[Kepler](/kˈɛplɚ/), [Mathieu](/mˈætjə/) and high-gens.", (V._for_ming(t, say), V.respell(t, say))


def test_heard():
    import voice as V
    c = lambda a, b: V._compare([V.Clip(a, "", 0, [], "")], b, {})[0]
    assert c("The brake is 80 centimetres wide.", "The break is 80 cm wide.") == [] and c("Two processors.", "Two processes.") == [], "what sounds the same is right"
    assert c("the green fields", "the green feels") == [("fields", "feels")] and c("We go.", "We go home.") == [("(nothing)", "home")]


def test_snap():
    import voice as V
    near = lambda a, b: np.allclose([x[1:] for x in a], b)
    assert near(V.snap([["one", 0.0, 0.5], ["two", 0.7, 1.4]], [[0.5, 1.0]]), [[0, 0.5], [1.0, 1.4]]) and near(V.snap([["one", 0.0, 0.9], ["two", 1.0, 1.4]], [[0.5, 1.0]]), [[0, 0.5], [1.0, 1.4]])
    x = np.r_[np.ones(4800), np.zeros(4800), np.ones(4800)].astype(np.float32); assert np.allclose(V.silences(x, 48000), [[0.1, 0.2]])


def test_timed():
    import voice as V
    text = "word " * 60; good = [["word", 0.4 * i, 0.4 * i + 0.3] for i in range(60)]; lost = [["word", 0.0, 20.0]] + [["word", 20.0, 20.0]] * 45 + good[46:]; real, x = V.listen, np.zeros(24 * V.RATE, np.float32)
    try:
        V.listen = lambda sound, hint=None: lost if hint else good
        assert V._rush(good) <= 16 < V._rush(lost) and [w[1:] for w in V._timed(text, x)] == [w[1:] for w in good], "times that were lost with the hint come from listening without it"
        V.listen = lambda sound, hint=None: good if hint else lost
        assert [w[1:] for w in V._timed(text, x, lost)] == [w[1:] for w in good], "otherwise the ones with the hint are taken"
    finally: V.listen = real


if __name__ == "__main__":
    import sys, traceback
    bad = 0
    for n, f in list(globals().items()):
        if n.startswith("test_"):
            try: f(); print("ok     ", n)
            except Exception: bad += 1; print("FAILED ", n); traceback.print_exc(limit=2)
    sys.exit(bad)
