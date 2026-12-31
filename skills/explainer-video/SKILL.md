---
name: explainer-video
description: Makes short animated explainer videos in the style of 3Blue1Brown (3b1b) with Manim - storyboard, animated scenes with formulas, curves from real data and schematic drawings, a computer voice that runs on this computer or the user's own recording, captions, automatic checks and the finished MP4. Use it whenever the user wants something explained or shown as a video or animation - "a 3b1b animation", "a 3Blue1Brown video about ...", "a Manim animation", "animate this result / formula / derivation", a narrated version of a paper, a chapter or a figure, a video abstract, an animation for a talk or lecture. Use it also to change, narrate, caption or re-render a video made with it. Not for cutting filmed footage, slide decks or static figures.
---

# Explainer video

You write the scenes in Python (Manim, community edition), and one command does the rest: it speaks the narration, renders, checks the picture, makes sheets of stills for you to look at, and puts the film together.

```bash
V="<folder of this skill>/scripts/video"      # keep the quotes, here and below: the path can hold a blank
"$V" doctor          # is everything installed and working?
```

Below, `$V` stands for this command. Run `doctor` when the storyboard is approved, not earlier. It takes a few seconds and prints the folder where everything is; only its answer counts, not what you see on the disk (the skill is often a link). If it says "Not set up yet": where Baton is, the user can set it up with one click (*Make a 3b1b video* in the menu of a session, then *Set up*), so say that. Otherwise ask the user first: `scripts/setup.sh` puts about 3 GB into one folder and nothing anywhere else, and takes some minutes; `scripts/needs.sh` lists the programs that it needs from the system. Later the program also keeps its temporary files and caches in that folder.

## The order of work

**1. Understand the job.** The request is often one line: "make me a 3b1b animation about ...". What a good film needs is for you to know, not for the user to remember. Fill in this brief yourself, from the conversation and, if the subject is the user's own work, from the project and its files (for a textbook subject there is nothing to search):

| | If the user has not said |
|---|---|
| **Question**: the one thing the film answers | a chapter or a paper holds several films: choose the result with the best puzzle and say so. Only if the words fit several works ("my research"), ask which |
| **Viewer** | for research a scientist from another field, otherwise a curious adult with school mathematics |
| **Source** of facts and curves | find it: the newest version of the paper or chapter, the stored data. For textbook knowledge calculate the curves |
| **Length** | what the one question needs, mostly 2 to 4 minutes. If it gets longer, narrow the question, do not hurry the voice |
| **Sound** | narrated, with the default voice. `references/voice.md` also has more natural ones |
| **Folder** | a new one for this film: `~/Movies/Baton/<name>`, on Linux `~/Videos/Baton/<name>`, with a name without blanks. Never in the skill itself or in a repository that you should only read |

**Ask only if something is missing that you could not find out and that would change the film**: which of several works, which source if two disagree, an occasion or audience that the words hint at, what must not be shown. Then ask once, at most three questions in one message, and wait. Name the candidates, one line each, and which one you propose, so that "yes" is an answer. Everything else you decide.

When nothing is open any more, and for research only, write `facts.md` in the film's folder: every claim and number you may use, with unit, file and line; its limits; what must not be said. Load the stored data and compare it with the numbers in the text (a Python with numpy is `venv/bin/python` in the folder that `doctor` prints). A wrong number in a film is much harder to find later.

**2. Plan and storyboard, then wait for the user's OK.** Read `references/writing.md` and fill in its plan for yourself: question, aha, the one example, the naive attempt, the thread, the last sentence. Then one row per scene, each with one idea, said in one sentence without "and"; 5 to 8 scenes carry 2 to 4 minutes, 4 to 6 a film of 90 seconds. Changing a table costs a minute, changing finished scenes an hour, so show it before you animate. The message to the user: the question and the answer of the film in two sentences; one line with what you assumed (viewer, source, length, sound, folder); the table; what does not fit in the source, if you found something; whether it is OK so. If the user has told you to go ahead alone, neither ask nor wait: decide, and say at the end what you assumed.

| Scene | Length | The one idea | What is shown | Rests on |
|---|---|---|---|---|
| S1_Ring | 12 s | the ringing dies away | what moves, and which part is **data**, **theory** or **schematic** | section, equation, file; or the law it follows from |

**3. Narration first, in paragraphs.** The voice sets the pace of everything else. Write one or two flowing paragraphs per scene as `references/writing.md` describes, not a line per sentence: a paragraph spoken in one go has a melody, single sentences sound like a list. Run `$V voice FOLDER`: it shows how long each paragraph lasts, what a speech recognizer understood, and how the text compares with 3Blue1Brown's own. 100 words last about 37 seconds. For a film without sound do the same: the sentences become the captions and still set the pace.

**4. Scenes.** One class per scene in `scenes.py`. Start from `$V new FOLDER` (a complete 17-second example; your own data may already be in the folder) and look into `assets/recipes/scenes.py` for blocks that already work: a fast oscillation with its envelope, rotating arrows, a zoom, a formula that grows with the story while the rest is dimmed, many particles, a cut that nobody sees. Keep each video in its own folder, not in the skill.

**5. Preview, look, repair, again.** `$V check FOLDER` says within seconds whether every scene runs, `$V preview FOLDER` makes the small film (`--only S2` for one scene). Then:
- Read the report. It finds text that overlaps, leaves the picture or is crossed by a line, curves that leave their axes, late cues, silence and scenes without a tag, and it measures on the film how much of each scene stands still and which words are spoken over a standing picture. A picture that waits while the voice talks is a slide show.
- Open **every** sheet in `out/stills/`. The report cannot see a missing object, a wrong label or a wrong sign. "0 points" only means that nothing it knows about is wrong. Below every still are the words spoken at that moment (yellow: the word being said): is the picture showing what the voice is talking about?
- Compare each picture with the source: does the right thing move, in the right direction, at the right time? Are numbers, units and names those of the source? Does the narration claim more than the picture or the source shows?

**6. Have the facts checked by somebody else**, before the final film. `references/factcheck.md` says who can do it and has the task ready to send: another model compares every sentence, number and picture with the source. This is part of every film, not an extra to ask about. Verify what it finds, repair what would mislead a viewer, preview the changed scenes once more.

**7. Final film.** `$V final FOLDER` (1080p, 60 pictures per second; after a late change `--only S2` draws only that scene anew), with `--captions` also a silent version that has the text written in. Look at the sheets once more: they are made anew from the final film, with `--captions` from the version with captions.

**8. Tell the user** where the film is, what in it is data, theory and schematic (`out/SOURCES.md` lists it by time, with the files), what the fact check found and who made it, what you could not check, and that the voice is a computer voice if it is one. You cannot hear: the recognizer finds wrong words, but tone and emphasis are for the user to judge, so ask them to listen once.

## The code

```python
from explainer import *                       # everything of Manim, too
video(title="The bell that comes back", voice="af_bella", say_as={"Mathieu": "matt-yuh"})
MEASURED, THEORY = COL1, COL2                      # one colour per thing, the same in every scene

class S1_Ring(Explainer):                     # ExplainerCamera if the camera has to move
    def construct(self):
        d = load("run.csv")                   # remembers file and checksum for SOURCES.md
        g = plot_axes((0, 300, 100), (0, 1, 0.5), xlabel="seconds", ylabel="loudness", decimals=(0, 1))
        c = polyline(g.ax, d["t"], d["amp"], color=MEASURED)          # straight from point to point, nothing smoothed
        self.tag("data", "recording of the bell") # or "theory", "schematic"; stays in the corner until clear_all()
        eq = tex(r"\ddot E + \Omega^2 E = 0", isolate=[r"\Omega^2"], font_size=56).to_corner(UL)
        with self.say("""Leave this bell alone, and after eighty seconds its ringing has almost died away, as if by friction.
                         But then, with no push from outside, it comes back.""") as n:
            self.play(FadeIn(g), Write(eq), run_time=1)
            self.play(Create(c, rate_func=linear), run_time=n.to("comes back"))    # ends exactly with these words
            self.play(*focus_on(eq, parts(eq, r"\Omega^2")), run_time=0.5)          # everything else in the formula steps back
        self.clear_all()                      # an empty picture at the end, or leave it for the next scene (recipe S7)
```

The block `with self.say(...)` never ends before the voice does. `n.until("phrase")` waits for a phrase, `n.until(1)` for the second sentence. Keep the picture above y = -3.2, where the captions go. Details, sizes and Manim's own traps: `references/api.md`.

## What makes such a film good

The long version is `references/writing.md`. In short:

- **A question first, then the answer.** Show the puzzle, let the obvious explanation fail, then give the one that works.
- **One example that stays.** One plot or object in the centre, and every idea acts on it. The thread, a formula or a plot, grows step by step in front of the viewer.
- **See it before you name it.** Picture, word, formula. Terms come from somewhere: `TransformTex`, `FromCopy`.
- **Lead the eye.** Dim what is not being talked about (`dim`, `undim`, `focus_on`); at most three bright things at a time. Only movement that means something, and a second of rest after the most important moment.
- **Voice and picture share the work.** The voice explains, the screen shows. Do not write on screen what is being said. A movement lasts as long as the words it belongs to (`run_time=n.to("cue")`): not a quick fade and then a wait.
- **No visible seams.** The same thing keeps its colour and its place. A scene can begin with exactly the picture the last one ended with.
- **Say what is what.** Curves come from the data or from a formula you evaluate, never drawn by feel. What is only a sketch, and every exaggeration ("ripple drawn 20 times larger"), carries the tag "schematic". Compared curves have the same normalization. "Nothing fitted" is not the same as "predicted".

## References

- `references/writing.md`: plan, structure and narration. Read it before the storyboard.
- `references/api.md`: all functions, sizes, Manim traps. Read it before you write the first scene.
- `references/voice.md`: the voices, numbers, pronunciation, the user's own recording, other languages.
- `references/factcheck.md`: the independent check before the final film, with the task to send.
- `references/troubleshooting.md`: when something fails, and what is unusual about this installation.

Formula morphs, dimming and the narration check (`lib/borrowed.py`, `lib/style.py`) come from [3brown1blue](https://github.com/rishiskhare/3brown1blue) by Rishi Khare, MIT licence; the notice is in the files.
