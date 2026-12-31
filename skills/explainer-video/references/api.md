# The toolkit (`from explainer import *`)

Contents: settings · data and curves · narration · formulas and dimming · tags · scenes and camera · layout and sizes · what the report says · long films and quick looks · Manim traps

## Settings, once at the top of scenes.py

`video(title=, voice="af_bella", speed=None, say_as={}, pause=0.35)`: title gives the file its name, `speed` is best left alone (0.9 for the usual voices, 1 for the more natural ones), `pause` is the silence after a line in seconds. Within a line the voice pauses at commas and full stops by itself. The values are read without running the file, so write them out (no variables).

Colours: `BG` background, `INK` text and main lines, `MUTED` labels, `FAINT` axes and secondary lines, and three for things: `COL1` blue, `COL2` orange, `COL3` aqua. These three stay apart for colour-blind viewers. A fourth would not, so show a fourth thing in `INK` or as a dashed line, and give it a label.

## Data and curves

| | |
|---|---|
| `d = load("run.csv")`, `d["t"]` | a table (comma, semicolon, tab or blanks; lines with `#` are left out; without a line of names the columns are `c1`, `c2`, ...), `.npz` or `.npy`. The path is relative to the video folder or complete. Large or foreign data: read it in place, do not copy it. |
| `g = plot_axes(x, y, size=(10.5, 4.6), xlabel=, ylabel=, log=(False, False), decimals=(0, 0))` | `x`, `y` = (first, last, step); on a logarithmic axis these are exponents. `g` is the group with the labels, `g.ax` are the axes. |
| `polyline(g.ax, x, y, color=, width=4)` | a curve of any length. More than 2800 points are thinned so that every high and low stays. |
| `on_axes(g.ax, x, y)` | values -> points, for dots and labels: `Dot(on_axes(g.ax, 80, 0.15)[0])` |
| `span(g.ax, x1, x2, y, "11 years")` | a bracket between two values of x with a label above it: periods, delays, distances |
| `thin(x, y, n)` | the thinning alone |
| `remember("theory.py")` | names a file that holds a formula or program as a source |

Labels at the end of a curve are easier to read than a legend: `Tex("theory", color=THEORY, font_size=32).next_to(curve.get_end(), RIGHT)`.

## Narration

`with self.say("""One or two paragraphs.""", id=None, pause=None) as n:`   A cue is a phrase or the number of a sentence, counted from 0.

| | |
|---|---|
| `n.until(cue)`, `n.until("two words", n=2, early=0.1)` | waits until just before the cue (the second time it is said). If the picture is already later, the report says so. |
| `n.to(cue)` | seconds from now until the cue, for `run_time=`: the movement arrives with the word |
| `n.span(1)` | how long sentence 1 lasts |
| `n.rest`, `n.duration`, `n.at(cue)` | what is left; the whole length; the time of a cue in the paragraph |

Write the text directly into the call. Text put together in the code works, but `video voice` cannot list it.

## Formulas that grow, and leading the eye

| | |
|---|---|
| `eq = tex(r"\ddot E + \Omega^2 E = 0", isolate=[r"\Omega^2"], t2c={r"\delta": COL2})` | a formula whose named pieces are parts of their own; `parts(eq, r"\Omega^2")` finds them |
| `self.play(TransformTex(eq, new))` | equal pieces glide, the rest fades out and in. `key_map={"old piece": "new piece"}` turns one into the other. Go on with `new`. |
| `self.play(FromCopy(thing, target))` | a copy flies from where a term comes from to its place in the formula |
| `self.play(*dim(a, b))`, `*undim(a, b)` | into the background and back; every part keeps its own proportions |
| `self.play(*focus_on(eq, parts(eq, key)))` | dims everything in `eq` except these parts |
| `self.play(FlashAround(m))` | a light runs around `m` once |

Pieces are equal only if they are written exactly alike, so isolate the same strings in both formulas.

## Tags

`self.tag("data" | "theory" | "schematic", "what it is")` takes no time, it fades in with the next animation. Several tags stand below each other. `self.untag()` removes them, `self.play(..., *self.change_tags(("data", "run B"), ("theory", "model")))` exchanges them in mid-scene, `self.clear_all()` empties the picture at the end of a scene. `fade=False` shows a tag at once, for a scene that continues the last one. The text is LaTeX: write `\%`, `$\delta$`.

## Scenes and camera

Scenes are shown in the order of the file. `ExplainerCamera` has `self.camera.frame`: `self.play(self.camera.frame.animate.scale(0.25).move_to(point))`. Lines keep their thickness on screen and tags stay in their corner. Save the view with `frame.save_state()` and return with `Restore(frame)`.

Time that runs through everything, for motion that must not stop between animations:
`clock = ValueTracker(0).add_updater(lambda m, dt: m.increment_value(dt)); self.add(clock)`, then updaters that use `clock.get_value()`.

## Layout and sizes

The picture is 14.2 wide and 8 high, with (0, 0) in the middle. Keep 0.3 from the edges and stay above y = -3.2. The tags use the top right corner.

| Text | font_size |
|---|---|
| title, main formula | 60-80 |
| statement | 40-48 |
| labels in the picture | 30-36 |
| numbers on axes (default) | 32 |
| smallest | 24 |

`layout_ok(m)` tells the check that an overlap is meant. A label that has to lie on a curve: `label.add_background_rectangle(color=BG, opacity=0.8, buff=0.05)`.

## What the report says

`OVERLAP`, `CROSSED`, `OUTSIDE`, `CAPTIONS`, `SMALL`, `CROWDED`: text and layout. `RANGE`: a curve leaves its axes. `TAG`, `NO TAG`: what is shown is not marked. `late`: an animation before the cue is too long; shorten it or start it earlier. `silence`: the picture goes on for more than 1.5 s after the voice. `picture at rest`, `AT REST`, `still`: measured on the film itself, 15 times a second. The share of a scene in which nothing moves (a point to look at above one half), and every stretch of more than 3 s with the words spoken over it: fine after an important moment, a slide show otherwise. Repair: give the movement the length of its words, `run_time=n.to("cue")`, `n.span(1)`, `n.rest`, or let something run on (a clock, a marker along the curve).

Below every still of a sheet stands the narration of that moment: white = said, yellow = being said, grey = to come, `|` = the voice pauses.

One picture in full size, for example when the user names a moment: `video frame FOLDER 0:12.4` (`--captions`: from the version with captions).

## Long films and quick looks

`self.chapter("Why it comes back")` in a scene: a chapter mark in the finished film, for films of five minutes or more.

`video check FOLDER` (`--only S2`): does every scene run to its end? It draws only the last picture of each, so it takes seconds; layout problems are listed. `video final FOLDER --only S2`: this scene is drawn anew in full size, the others are taken from the last final film. A name with a leading `_` is a base class for several scenes and not a scene.

## Manim traps

- `Tex(r"15\,\%")`: `%` starts a LaTeX comment. In an f-string, LaTeX braces are doubled: `rf"\frac{{{a}}}{{2}}"`.
- LaTeX packages that are missing here: `physics`, `dsfont`, `wasysym`, `calligra`. Write `\frac{\mathrm{d}x}{\mathrm{d}t}`.
- For formulas use `tex(...)` and `TransformTex` (above). Manim's own `TransformMatchingTex` with a `key_map` fails when the pieces have different numbers of characters.
- After `ReplacementTransform(a, b)` go on with `b`, after `Transform(a, b)` with `a`.
- Curves over time: `Create(c, rate_func=linear)`, otherwise time seems to speed up and slow down.
- `always_redraw` builds the object anew for every frame: good for a few arrows, slow for hundreds of objects or for formulas. For many points move them in one updater (recipe S5).
- `run_time` in `self.play(...)` holds for all animations in it. Different lengths: `AnimationGroup(Create(a, run_time=2), FadeIn(b, run_time=0.5))`.
- Each scene is rendered on its own and starts with an empty picture.
