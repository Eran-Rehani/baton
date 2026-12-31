# When something fails

Start with `video doctor` (tests every part) and `video test` (tests axes, curves and word times by numbers). The full output of a failed scene is in `build/<Scene>.log` of the video folder.

| What you see | Cause and remedy |
|---|---|
| `LaTeX Error: File 'x.sty' not found` | A package that a small TeX installation does not have. Write it without the package. Installing it changes the system: ask the user. |
| `latex error converting to dvi` | The line with `!` in the named `.log` tells the fault, mostly an unescaped `%` or a missing brace. |
| `cue '...' is not in the line` | `n.until()` needs a word as it is written in the line. |
| `two lines at the same time` | a `self.say` inside another one |
| A formula has strange or missing signs | an accent or symbol without a glyph in Latin Modern; try another command |
| Rendering is slow | `always_redraw` with formulas or many objects; curves with a large `n` |
| The film is right but the player shows no captions | They are a separate track: switch them on in the player, or use `--captions`. |

## What is unusual about this installation

- Everything is in one folder, `$X_ENV` (`video doctor` prints it): Python, packages, `dvisvgm`, the models and all caches. `scripts/video` sets the paths. Do not `source` `env.sh` in your own shell, and do not call `manim` directly: it would not find the voice, the formulas or the checks.
- Only LaTeX, `ffmpeg`, the Cairo library and a compiler come from the system; on Ubuntu `dvisvgm` and Pango, too. `scripts/needs.sh` lists what is missing. After a large update of them `pycairo` may have to be built again: delete the folder `venv` in there and run `setup.sh`.
- `requirements.lock` holds exact versions. The voice package leaves out `spacy-curated-transformers`, which breaks with new versions of torch (`exclude.txt`). To renew the lock: `uv pip compile --universal --python-version 3.12 --excludes exclude.txt requirements.in -o requirements.lock`, then `setup.sh`, `video doctor`, `video test`.
- The more natural voices are apart from all this, in `$X_MING` with a Python of their own (`setup_ming.sh`, `requirements-ming.lock`, `models-ming.txt`), because their packages need other versions. `lib/ming.py` runs there, everything else here.
- The formulas use a document class of their own (`article` instead of `standalone`), because `preview.sty` is missing here.
- Manim's cache is switched off: the times of the narration are counted in written frames.
- If the folder is moved, run `setup.sh` again after deleting its `venv` (its programs contain full paths).
