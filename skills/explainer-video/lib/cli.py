"""The commands behind 'video': narration, preview, checks, final film. A video is a folder with scenes.py in it."""
from __future__ import annotations
import argparse, ast, json, os, re, shutil, subprocess, sys, time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

SKILL = Path(__file__).resolve().parent.parent


# ---- reading a project without running it
def project(folder) -> Path:
    p = Path(folder).expanduser().resolve(); p = p.parent if p.is_file() else p
    if not (p / "scenes.py").exists(): sys.exit(f"no scenes.py in {p}")
    os.environ["X_PROJECT"] = str(p); os.environ["X_BUILD"] = str(p / "build"); (p / "build").mkdir(exist_ok=True); (p / "out").mkdir(exist_ok=True); return p


def outline(p: Path):
    """settings, scenes in order, and the narration lines that are written out in scenes.py"""
    tree = ast.parse((p / "scenes.py").read_text(encoding="utf-8")); conf = dict(title="", voice="af_bella", speed=None, say_as={}, pause=0.35); scenes, lines, dynamic = [], [], 0
    for n in tree.body:
        if isinstance(n, ast.Expr) and isinstance(n.value, ast.Call) and getattr(n.value.func, "id", "") == "video": conf.update({k.arg: ast.literal_eval(k.value) for k in n.value.keywords})
        if isinstance(n, ast.ClassDef) and not n.name.startswith("_") and any(isinstance(f, ast.FunctionDef) and f.name == "construct" for f in n.body):      # a name that begins with _ is a base class, not a scene
            scenes.append(n.name); calls = [c for c in ast.walk(n) if isinstance(c, ast.Call) and getattr(c.func, "attr", "") == "say"]
            for c in sorted(calls, key=lambda c: c.lineno):
                if c.args and isinstance(c.args[0], ast.Constant):
                    kw = {k.arg: k.value.value for k in c.keywords if isinstance(k.value, ast.Constant)}; lines.append(dict(scene=n.name, text=c.args[0].value, id=kw.get("id"), pause=kw.get("pause")))
                else: dynamic += 1
    return conf, scenes, lines, dynamic


def clock(t): return f"{int(t // 60)}:{t % 60:04.1f}"


# ---- narration
def cmd_voice(a):
    import voice
    p = project(a.folder); conf, scenes, lines, dynamic = outline(p); clips = []
    if not lines: sys.exit("no self.say(\"...\") in scenes.py")
    voice.prepare([l["text"] for l in lines if not voice.recording(l["id"])], conf["voice"], conf["say_as"], conf["speed"])
    for l in lines: clips.append(voice.get(l["text"], id=l["id"], voice=conf["voice"], speed=conf["speed"], say_as=conf["say_as"]))
    diff = voice.differences(clips, conf["say_as"]) if not a.no_check else [[]] * len(clips); n = 0; total = 0.0
    for l, c, d in zip(lines, clips, diff):
        n += len(c.text.split()); total += c.duration + (conf["pause"] if l["pause"] is None else l["pause"]); print(f"{l['scene']:<16} {c.duration:5.1f} s  {c.text}")
        if c.source.startswith("rec"): print(f"{'':<25} {c.source}")
        for x, y in d: print(f"{'':<25} CHECK  meant '{x}', heard '{y}'")
    print(f"\n{len(clips)} lines, {n} words: speech with its pauses {total:.1f} s, {n / sum(c.duration for c in clips) * 60:.0f} words per minute. Animations that run on after a line come on top.")
    if not a.no_style: import style; print("\n" + "\n".join(style.lint([c.text for c in clips])) + "\n(advice from references/writing.md, not law)\n")
    print("Heard = what a speech recognizer understood. A name it cannot know is no fault; a wrong or missing word is: change the line or use say_as." if not a.no_check else "Not checked by listening.")
    if dynamic: print(f"{dynamic} line(s) are put together in the code and are spoken only when the scene is rendered.")


def cmd_voices(a):
    os.environ["X_BUILD"] = str(Path(a.out).resolve() / "cache"); import voice
    out = Path(a.out).resolve(); out.mkdir(parents=True, exist_ok=True)
    if not voice.have_ming(): print("More natural voices can be added, see references/voice.md")
    for v, what in {**voice.VOICES, **(voice.MING_VOICES if voice.have_ming() else {})}.items(): c = voice.get(a.text, voice=v, speed=a.speed); ff("-i", c.wav, "-af", "loudnorm=I=-18:TP=-1.5:LRA=11", "-ar", 48000, out / f"{v}.wav"); print(f"{v:<11} {c.duration:5.1f} s  {what}")
    shutil.rmtree(out / "cache"); print(f"\nListen: open {out}")


# ---- picture
def named(scene, only):
    """is it one of the scenes that --only names? S1 means S1_Ring and S1b_More, but not S10_End"""
    return any(re.match(rf"{re.escape(x.strip())}(?!\d)", scene) for x in only.split(",") if x.strip())


def texdir(p, scene): d = p / "build" / "tex" / scene; d.mkdir(parents=True, exist_ok=True); return d


def render(p: Path, scene: str, height: int, fps: int, crf: int):
    media = p / "build" / "media" / f"{height}p" / scene; width = 2 * round(height * 16 / 9 / 2); t = time.time()
    for old in media.glob("videos/**/*.mp4"): old.unlink()
    r = subprocess.run([sys.executable, "-m", "manim", "render", "-r", f"{width},{height}", "--fps", str(fps), "--disable_caching", "--media_dir", str(media), "--progress_bar", "none", "-v", "WARNING", "--format", "mp4", "scenes.py", scene],
                       cwd=p, env=dict(os.environ, X_CRF=str(crf), X_TEX=str(texdir(p, scene)), COLUMNS="160", NO_COLOR="1"), capture_output=True, text=True)
    films = [f for f in media.glob(f"videos/**/{scene}.mp4") if "partial" not in str(f)]
    (p / "build" / f"{scene}.log").write_text(r.stdout + r.stderr)
    if r.returncode or not films: return scene, None, time.time() - t, _reason(r.stdout + r.stderr) + _latex(texdir(p, scene), t)
    return scene, films[0], time.time() - t, ""


def _reason(log):
    """the last lines of an error, without the frames around them"""
    l = [re.sub(r"[│╭╮╰╯─]", " ", x).replace("❱", ">").rstrip() for x in log.splitlines()]; l = [x for x in l if x.strip()]
    own = [i for i, x in enumerate(l) if "scenes.py" in x]; cut = l[own[-1]:own[-1] + 8] if own else []; return "\n".join(cut + ["   ..."] + l[-6:])


def _latex(media, since):
    """what LaTeX itself complained about: Manim often hides it behind an error of its own"""
    out = []
    for f in sorted(media.glob("*.log"), key=lambda f: f.stat().st_mtime):
        if f.stat().st_mtime < since: continue
        l = f.read_text(errors="replace").splitlines(); i = next((i for i, x in enumerate(l) if x.startswith("!")), None)
        if i is None: continue
        src = f.with_suffix(".tex"); body = src.read_text().split(r"\begin{document}")[-1].split(r"\end{document}")[0] if src.exists() else ""
        body = " ".join(re.sub(r"\\special\{dvisvgm:raw <(/g|g id='[^']*')>\}", "", body).split()); out.append(f"   LaTeX: {l[i][2:]}  {next((x for x in l[i:] if x.startswith('l.')), '')}\n          in: {body[:160]}")
    return "\n" + "\n".join(out[-3:]) if out else ""


def ff(*a): r = subprocess.run(["ffmpeg", "-v", "error", "-y", *map(str, a)], capture_output=True, text=True); return r.stderr.strip() if r.returncode == 0 else sys.exit(f"ffmpeg failed: {r.stderr[-800:]}")


def captions(metas):
    """[(start, end, text)] with at most two rows of 42 characters, cut at the times of the words"""
    out = []; t0 = 0.0
    for m in metas:
        for l in m["lines"]:
            w = l["text"].split(); T = l["words"]; k = len(T) / len(w); a = 0
            while a < len(w):
                b = a; best = None
                while b < len(w) and len(" ".join(w[a:b + 1])) <= 80:
                    b += 1
                    if w[b - 1][-1] in ".?!" and b - a > 3: best = b; break                  # a new sentence is a new caption
                    if w[b - 1][-1] in ",;:" and b - a > 3: best = b
                b = best if best and (b < len(w) or w[best - 1][-1] in ".?!") else b
                s = T[min(int(a * k), len(T) - 1)][1]; e = T[min(max(int(b * k) - 1, 0), len(T) - 1)][2]; out.append([t0 + l["start"] + s, t0 + l["start"] + e + 0.25, " ".join(w[a:b])]); a = b
        t0 += m["duration"]
    for x, y in zip(out, out[1:]): x[1] = min(x[1], y[0] - 0.02)
    return out


def rows(text, n=42):
    if len(text) <= n: return [text]
    w = text.split(); i = min(range(1, len(w)), key=lambda i: abs(len(" ".join(w[:i])) - len(" ".join(w[i:])))); return [" ".join(w[:i]), " ".join(w[i:])]


def srt(caps, path):
    f = lambda t: f"{int(t // 3600):02d}:{int(t // 60) % 60:02d}:{int(t) % 60:02d},{int(round(t % 1 * 1000)) % 1000:03d}"
    Path(path).write_text("".join(f"{i}\n{f(a)} --> {f(b)}\n" + "\n".join(rows(x)) + "\n\n" for i, (a, b, x) in enumerate(caps, 1)), encoding="utf-8")


def sound(p, metas, out):
    """all lines at their place in the film, at an even loudness (-16 LUFS, the usual value for spoken video)"""
    import numpy as np, soundfile as sf
    from scipy.signal import resample_poly
    rate = max([24000] + [sf.info(l["wav"]).samplerate for m in metas for l in m["lines"]]); total = sum(m["duration"] for m in metas); x = np.zeros(int(total * rate) + 1, np.float32); t0 = 0.0
    for m in metas:
        for l in m["lines"]: y, r = sf.read(l["wav"], dtype="float32"); y = y if r == rate else resample_poly(y, rate // r, 1); i = int((t0 + l["start"]) * rate); y = y[:len(x) - i]; x[i:i + len(y)] += y
        t0 += m["duration"]
    raw = Path(out).with_suffix(".wav"); sf.write(raw, x, rate); goal = "I=-16:TP=-1.5:LRA=11"
    r = subprocess.run(["ffmpeg", "-hide_banner", "-i", raw, "-af", f"loudnorm={goal}:print_format=json", "-f", "null", "-"], capture_output=True, text=True).stderr; v = json.loads(r[r.rindex("{"):r.rindex("}") + 1])
    ff("-i", raw, "-af", f"loudnorm={goal}:linear=true:measured_I={v['input_i']}:measured_TP={v['input_tp']}:measured_LRA={v['input_lra']}:measured_thresh={v['input_thresh']}:offset={v['target_offset']},aresample=48000,apad,atrim=0:{total:.4f}", "-ac", 2, "-c:a", "aac", "-b:a", "192k", out)      # cut to the length of the picture: loudnorm adds 0.1 s


def burn(p, film, caps, out, height, fps):
    """a version without sound that has the narration written into the picture"""
    from PIL import Image, ImageDraw, ImageFont
    d = p / "build" / "captions"; shutil.rmtree(d, ignore_errors=True); d.mkdir(parents=True); width = 2 * round(height * 16 / 9 / 2); s = height / 1080; font = None
    for name, style in (("/System/Library/Fonts/Avenir Next.ttc", "Medium"), ("/System/Library/Fonts/HelveticaNeue.ttc", "Medium"), ("/System/Library/Fonts/Helvetica.ttc", "Regular")):
        for i in range(14 if Path(name).exists() and font is None else 0):
            try: f = ImageFont.truetype(name, round(38 * s), index=i)
            except OSError: break
            if f.getname()[1] == style: font = f; break
    font = font or ImageFont.load_default(round(38 * s)); h = round(108 * s); inp, chain, last = [], [], "0:v"
    for i, (a, b, text) in enumerate(caps):
        im = Image.new("RGBA", (width, h), (0, 0, 0, 0)); g = ImageDraw.Draw(im); r = rows(text)
        for j, row in enumerate(r): g.text((width / 2, h - (len(r) - 1 - j) * 46 * s - 38 * s), row, font=font, fill=(242, 242, 242, 255), anchor="mm")
        im.save(d / f"{i:03d}.png"); inp += ["-i", d / f"{i:03d}.png"]; chain.append(f"[{last}][{i + 1}:v]overlay=0:H-h:enable='between(t,{a:.3f},{b:.3f})'[v{i}]"); last = f"v{i}"
    ff("-i", film, *inp, "-filter_complex", ";".join(chain), "-map", f"[{last}]", "-c:v", "libx264", "-crf", 18, "-pix_fmt", "yuv420p", "-r", fps, "-movflags", "+faststart", out)


def probe(f):
    j = json.loads(subprocess.run(["ffprobe", "-v", "error", "-show_streams", "-show_format", "-of", "json", str(f)], capture_output=True, text=True).stdout)
    return float(j["format"]["duration"]), {s["codec_type"]: s for s in j["streams"]}, int(j["format"]["size"])


def spoken(m, t, before=7, after=3):
    """the narration of scene m around its second t: (words already said, the word being said, words to come); "..." where earlier words are left out"""
    W = [(l["start"] + a, l["start"] + b, w) for l in m["lines"] for w, a, b in l["words"]]; past = [w for a, b, w in W if b <= t]
    return ["..."] * (len(past) > before) + past[-before:], [w for a, b, w in W if a <= t < b], [w for a, b, w in W if a > t][:after]


def standing(film, least=3.0, fps=15, w=854, h=480):
    """when nothing moves, measured on the film itself and not on what the scenes say they do:
    (one True for every sample that moves, [(start, end), ...] of the stretches of at least `least` seconds in which nothing does).
    The film is sampled `fps` times a second at w x h. A sample moves if more than 3 in 100 000 points differ clearly from the sample before;
    a single such sample with less than 5 in 10 000 is taken as noise of the compression."""
    import numpy as np
    r = subprocess.Popen(["ffmpeg", "-v", "error", "-threads", "3", *(["-hwaccel", "videotoolbox"] if sys.platform == "darwin" else []), "-i", str(film), "-vf", f"fps={fps},scale={w}:{h}:flags=fast_bilinear,format=gray", "-f", "rawvideo", "-"], stdout=subprocess.PIPE); n, prev = [], None
    while len(b := r.stdout.read(w * h)) == w * h:
        g = np.frombuffer(b, np.uint8).astype(np.int16); n.append(0.0 if prev is None else float((np.abs(g - prev) > 24).mean())); prev = g
    r.wait(); n = np.array(n); move = n > 3e-5
    if len(n) > 2: lone = move & ~np.roll(move, 1) & ~np.roll(move, -1) & (n < 5e-4); lone[[0, -1]] = False; move &= ~lone
    runs, a = [], None
    for i, x in enumerate([*move, True]):
        if not x and a is None: a = i
        if x and a is not None: runs += [(a / fps, i / fps)] if (i - a) / fps >= least else []; a = None
    return move, runs


def sheets(p, film, metas, folder, width=640, cols=3, most=9, every=True):
    """for every scene one picture with frames from the moments when an animation has just ended; below each frame the words spoken at that moment"""
    import av
    from PIL import Image, ImageDraw, ImageFont
    folder.mkdir(parents=True, exist_ok=True); [f.unlink() for f in folder.glob("*.png") if every and not f.name.startswith("at_")]; want, t0 = [], 0.0
    for m in metas:
        t = sorted({min(x, m["duration"] - 0.8 / m["fps"]) for x in m["marks"][:-1]} | {m["duration"] / 2}); keep = []       # the frame at a mark is the finished animation, the one before it is not
        for x in t:
            if not keep or x - keep[-1] >= 0.5: keep.append(x)
        while len(keep) > most: g = [keep[i + 1] - keep[i - 1] for i in range(1, len(keep) - 1)]; keep.pop(1 + g.index(min(g)))
        want += [(t0 + x, m["scene"]) for x in keep]; t0 += m["duration"]
    got, i = {}, 0
    with av.open(str(film)) as c:
        for f in c.decode(video=0):
            while i < len(want) and f.time >= want[i][0] - 1e-3: got[i] = f.to_image(); i += 1
            if i >= len(want): break
    font = ImageFont.load_default(18); small = ImageFont.load_default(16); out = []; T0 = {m["scene"]: sum(x["duration"] for x in metas[:j]) for j, m in enumerate(metas)}
    for m in metas:
        k = [i for i, (_, s) in enumerate(want) if s == m["scene"] and i in got]
        if not k: continue
        h = round(got[k[0]].height * width / got[k[0]].width); low = 26 if m["lines"] else 0; im = Image.new("RGB", (cols * width, -(-len(k) // cols) * (h + 26 + low)), (60, 66, 74)); g = ImageDraw.Draw(im)
        for n, i in enumerate(k):
            x, y = n % cols * width, n // cols * (h + 26 + low); g.text((x + 8, y + 3), f"{m['scene']}   {clock(want[i][0])}", font=font, fill=(255, 255, 255)); im.paste(got[i].resize((width, h)), (x, y + 26))
            if not low: continue
            a, b, c = spoken(m, want[i][0] - T0[m["scene"]]); b = b or ["|"]                                 # said: white, being said: yellow, to come: grey; | = the voice pauses here
            while len(a) > 1 and g.textlength(" ".join([*a, *b, *c]), font=small) > width - 16: a = ["..."] + a[2 if a[0] == "..." else 1:]
            for words, colour in ((a, (235, 235, 235)), (b, (255, 196, 61)), (c, (150, 158, 168))):
                if words: g.text((x + 8, y + 26 + h + 4), " ".join(words), font=small, fill=colour); x += g.textlength(" ".join(words) + " ", font=small)
        f = folder / f"{m['scene']}.png"; im.save(f); out.append(f)
    return out


def sources(p, metas, name):
    """which part of the film is data, theory or sketch, and from which files: written from what the scenes really did"""
    t0 = 0.0; r = [f"# Sources of {name}", "", "Written by the program from the tags and the files of every scene.", "", "| Time | Scene | Kind | Tag on screen |", "|---|---|---|---|"]; files = {}
    for m in metas:
        r += [f"| {clock(t0 + x['start'])}–{clock(t0 + x['end'])} | {m['scene']} | **{x['kind']}** | {x['what']} |" for x in m["tags"]] or [f"| {clock(t0)}–{clock(t0 + m['duration'])} | {m['scene']} | no tag | |"]
        for f, h in m["files"].items(): files.setdefault((f, h), []).append(m["scene"])
        t0 += m["duration"]
    for m in metas:
        for f, h in m.get("formulas", {}).items(): files.setdefault((f, h), []).append(m["scene"] + " (formula)")
    if files: r += ["", "| File | sha256 | Read in |", "|---|---|---|"] + [f"| `{f}` | `{h}` | {', '.join(s)} |" for (f, h), s in files.items()]
    v = sorted({l["source"] for m in metas for l in m["lines"]})
    if v: r += ["", "Voice: " + ", ".join(v) + ("  (computer voice, made on this machine)" if any(x.startswith(("Kokoro", "Ming")) for x in v) else "")]
    (p / "out" / "SOURCES.md").write_text("\n".join(r) + "\n", encoding="utf-8")


def cmd_film(a, final):
    p = project(a.folder); conf, scenes, lines, _ = outline(p); height, fps = (a.height, a.fps) if final else (480, 15); t = time.time()
    if a.only and not final: scenes = [s for s in scenes if named(s, a.only)] or sys.exit(f"--only: no such scene; there are {', '.join(scenes)}")
    if lines:                                              # all narration first, in one go: the scenes then only read the files
        import voice
        voice.prepare([l["text"] for l in lines if l["scene"] in scenes and not voice.recording(l["id"])], conf["voice"], conf["say_as"], conf["speed"])
        for l in lines:
            if l["scene"] in scenes: voice.get(l["text"], id=l["id"], voice=conf["voice"], speed=conf["speed"], say_as=conf["say_as"])
    def draw(s):                                           # final --only S2 draws this scene anew and takes the others from the last final film
        kept = [f for f in (p / "build" / "media" / f"{height}p" / s).glob(f"videos/**/{s}.mp4") if "partial" not in str(f)] if final and a.only and not named(s, a.only) else []
        return (s, kept[0], 0.0, "") if kept else render(p, s, height, fps, 17 if final else 23)
    with ThreadPoolExecutor(a.jobs) as ex: done = list(ex.map(draw, scenes))
    bad = [d for d in done if d[1] is None]
    for s, _, sec, why in bad: print(f"FAILED {s} ({sec:.0f} s), full text in {p / 'build' / (s + '.log')}\n{why}\n")
    if bad: sys.exit(1)
    metas = [json.loads((p / "build" / "meta" / f"{height}p" / f"{s}.json").read_text()) for s in scenes]
    for m, d in zip(metas, done): m["duration"] = round(probe(d[1])[0] * fps) / fps      # what is really in the file
    name = (re.sub(r"[^a-z0-9]+", "_", conf["title"].lower()).strip("_") or p.name) + ("" if final else "_preview" + ("_" + re.sub(r"[^A-Za-z0-9]+", "-", a.only).strip("-") if a.only and not final else "")); out = p / "out"; film = out / f"{name}_silent.mp4"
    lst = p / "build" / f"scenes_{name}.txt"; lst.write_text("".join(f"file '{d[1]}'\n" for d in done)); ff("-f", "concat", "-safe", 0, "-i", lst, "-c", "copy", "-movflags", "+faststart", film)
    made = [film]; caps = captions(metas); notes = []
    if caps:
        snd = p / "build" / f"voice_{name}.m4a"; sound(p, metas, snd); srt(caps, out / f"{name}.srt"); full = out / f"{name}.mp4"
        marks, t_ = [(0.0, "Opening")], 0.0                    # chapter marks, from self.chapter()
        for m in metas:
            if m.get("chapter"): marks = [x for x in marks if x[0] < t_] + [(t_, re.sub(r"([=;#\\\n])", r"\\\1", m["chapter"]))]
            t_ += m["duration"]
        (p / "build" / f"chapters_{name}.txt").write_text(";FFMETADATA1\n" + "".join(f"[CHAPTER]\nTIMEBASE=1/1000\nSTART={int(a * 1000)}\nEND={int(b * 1000)}\ntitle={x}\n" for (a, x), b in zip(marks, [z[0] for z in marks[1:]] + [t_]) if len(marks) > 1 or a or x != "Opening"))
        ff("-i", film, "-i", snd, "-i", out / f"{name}.srt", "-i", p / "build" / f"chapters_{name}.txt", "-map_metadata", 3, "-map_chapters", 3, "-map", "0:v", "-map", "1:a", "-map", "2:s", "-c:v", "copy", "-c:a", "copy", "-c:s", "mov_text", "-metadata:s:s:0", "language=eng", "-metadata", f"title={conf['title']}", "-movie_timescale", 240000, "-movflags", "+faststart", full); made.insert(0, full)       # without this scale the times of the chapters overflow in films of more than 90 s (movie_timescale)
        e = subprocess.run(["ffmpeg", "-hide_banner", "-vn", "-i", full, "-af", "ebur128=peak=true", "-f", "null", "-"], capture_output=True, text=True).stderr; I = re.findall(r"I:\s+(-?[\d.]+) LUFS", e)[-1]; P = re.findall(r"Peak:\s+(-?[\d.]+) dBFS", e)[-1]; notes.append(f"voice: loudness {I} LUFS (goal -16), peak {P} dB")
        if a.captions: made.append(out / f"{name}_captions.mp4"); burn(p, film, caps, made[-1], height, fps)
    sources(p, metas, name); pics = sheets(p, made[-1] if a.captions and caps else film, metas, out / "stills", every=not a.only)
    # ---- report
    total = sum(m["duration"] for m in metas); T0 = [sum(m["duration"] for m in metas[:i]) for i in range(len(metas))]; n = 0
    print(f"{'FINAL' if final else 'PREVIEW'}  {clock(total)}, {len(metas)} scenes, {height}p{fps}, made in {time.time() - t:.0f} s")
    move, runs = standing(film); step = total / max(len(move), 1); rest = lambda a, b: 1 - float(move[int(a / step):max(int(b / step), int(a / step) + 1)].mean()) if int(a / step) < len(move) else 0.0
    def over(a, b):                                        # the words that are spoken while the picture stands still
        w = [x for m, o in zip(metas, T0) for l in m["lines"] for x, s, e in l["words"] if o + l["start"] + s < b - 0.2 and o + l["start"] + e > a + 0.2]
        return f', while the voice says "{" ".join(w if len(w) < 13 else [*w[:7], "...", *w[-4:]])}"' if w else ", and nobody speaks"
    for m, o, d in zip(metas, T0, done):
        say = sum(l["duration"] for l in m["lines"]); r = rest(o, o + m["duration"]); print(f"\n{m['scene']}  {clock(o)}–{clock(o + m['duration'])}  ({m['duration']:.1f} s, voice {say:.1f} s, picture at rest {r:.0%}; drawn in {d[2]:.0f} s)")
        if r > 0.5 and m["duration"] > 4: print(f"   AT REST    the picture stands still for {r:.0%} of this scene: let it draw, move or grow as long as the words it belongs to, run_time=n.to(\"cue\"), not a quick fade and then a wait"); n += 1
        for a, b in runs:
            if o <= a < o + m["duration"]: print(f"   {'still':<10} {clock(a)}–{clock(b)}  nothing moves for {b - a:.1f} s{over(a, b)}")
        if not m["tags"]: print("   NO TAG     says nowhere whether it shows data, theory or a drawing"); n += 1
        if m["files"] and not any(x["kind"] == "data" for x in m["tags"]): print("   NO TAG     reads a file but has no 'data' tag"); n += 1
        for x in m["problems"]: n += 1; print(f"   {x['kind'].upper():<10} {clock(o + x['first'])}" + (f"–{clock(o + x['last'])}" if x["last"] - x["first"] > 0.1 else "") + f"  {x['text']}")
        for x in m["notes"]:
            if x["kind"] != "still": n += 1; print(f"   {x['kind']:<10} {clock(o + x['t'])}  {x['text']}")          # stills are measured on the film, above
    if caps:                                               # how much of the film is spoken, and where nobody speaks for long
        E = sorted((o + l["start"], o + l["start"] + l["duration"]) for m, o in zip(metas, T0) for l in m["lines"]); G = [(b[0] - a[1], a[1]) for a, b in zip([(0, 0)] + E, E + [(total, total)])]; g = max(G)
        notes.append(f"spoken {sum(b - a for a, b in E) / total:.0%} of the time, longest silence {g[0]:.1f} s at {clock(g[1])}")
    notes.append(f"picture at rest {rest(0, total):.0%} of the time")
    d, st, size = probe(made[0]); print(f"\n{n} point(s) to look at. " + "; ".join(notes)); 
    for k in ("video", "audio"):
        if k in st and abs(float(st[k].get("duration", d)) - total) > 0.08: print(f"WARNING: the {k} track is {float(st[k]['duration']):.2f} s long, the scenes add up to {total:.2f} s. This is a fault of the program, not of the scenes.")
    if caps and not {"video", "audio", "subtitle"} <= set(st): print(f"WARNING: a track is missing, there are only {sorted(st)}")
    print("\nThe program cannot see whether a picture is right or clear. Look at every sheet:"); [print("  ", f) for f in pics]; print("Films:"); [print("  ", f, f"({probe(f)[2] / 1e6:.1f} MB)") for f in made]; print("  ", out / "SOURCES.md")


def cmd_check(a):
    """does every scene run to its end? Only the last picture is drawn, so it takes seconds; layout problems are listed, too"""
    p = project(a.folder); conf, scenes, lines, _ = outline(p); scenes = [s for s in scenes if not a.only or named(s, a.only)]; t = time.time(); (p / "out" / "last").mkdir(parents=True, exist_ok=True)
    def one(s):
        media = p / "build" / "check" / s; r = subprocess.run([sys.executable, "-m", "manim", "render", "-s", "-r", "854,480", "--fps", "15", "--disable_caching", "--media_dir", str(media), "--progress_bar", "none", "-v", "WARNING", "scenes.py", s], cwd=p, env=dict(os.environ, X_BUILD=str(p / "build" / "checkmeta"), X_TEX=str(texdir(p, s)), COLUMNS="160", NO_COLOR="1"), capture_output=True, text=True)
        pic = sorted(media.glob("images/**/*.png"), key=lambda f: f.stat().st_mtime); (p / "build" / f"{s}.log").write_text(r.stdout + r.stderr)
        if r.returncode or not pic: return s, None, _reason(r.stdout + r.stderr) + _latex(texdir(p, s), t)
        shutil.copy(pic[-1], p / "out" / "last" / f"{s}.png"); return s, json.loads((p / "build" / "checkmeta" / "meta" / "480p" / f"{s}.json").read_text()), ""
    with ThreadPoolExecutor(a.jobs) as ex:
        for s, m, why in ex.map(one, scenes):
            if m is None: print(f"FAILED {s}\n{why}\n"); continue
            print(f"runs    {s}  {m['duration']:.1f} s"); [print(f"   {x['kind'].upper():<9} {x['first']:.1f}-{x['last']:.1f}  {x['text']}") for x in m["problems"]]; [print(f"   {x['kind']:<9} {x['t']:.1f}  {x['text']}") for x in m["notes"] if x["kind"] != "still"]
    print(f"{time.time() - t:.0f} s")


def cmd_frame(a):
    p = project(a.folder); films = sorted((p / "out").glob("*_captions.mp4" if a.captions else "*_silent.mp4"), key=lambda f: f.stat().st_mtime); t = sum(float(x) * 60 ** i for i, x in enumerate(reversed(a.time.split(":"))))
    if not films: sys.exit("no film yet")
    (p / "out" / "stills").mkdir(exist_ok=True); f = p / "out" / "stills" / f"at_{t:g}s.png"; ff("-ss", t, "-i", films[-1], "-frames:v", 1, f); print(f, f"(from {films[-1].name})")


def cmd_new(a):
    d = Path(a.folder).expanduser().resolve()
    src = SKILL / "assets" / ("recipes" if a.recipes else "example"); there = [n for n in ("scenes.py", "storyboard.md") if (d / n).exists()]
    if there: sys.exit(f"{d} already has {' and '.join(there)}")
    d.mkdir(parents=True, exist_ok=True); [shutil.copy(f, d) for f in src.iterdir() if f.is_file() and not (d / f.name).exists()]; print(f"{d}: {', '.join(sorted(f.name for f in d.iterdir()))}\nnext: video preview {d}")


def cmd_doctor(a):
    ok = True
    def test(what, f):
        nonlocal ok; t = time.time()
        try: r = f(); print(f"ok      {what}: {r}  ({time.time() - t:.1f} s)")
        except BaseException as e: ok = False; print(f"FAILED  {what}: {type(e).__name__}: {str(e)[:300]}")
    env = Path(os.environ["X_ENV"]); os.environ["X_BUILD"] = str(env / "tmp" / "doctor")
    def tex():
        import logging; logging.disable(logging.WARNING); from explainer import config, MathTex, Tex
        config.media_dir = str(env / "tmp" / "doctor"); m = MathTex(r"E(t)", r"=\sum_r W_r", r"\sin(\omega_r t)", font_size=48); return f"{len(m.family_members_with_points())} characters in {len(m)} parts"
    def h264():
        f = env / "tmp" / "doctor" / "t.mp4"; ff("-f", "lavfi", "-i", "testsrc=s=320x180:d=0.4", "-c:v", "libx264", "-pix_fmt", "yuv420p", f); return f"{probe(f)[0]:.1f} s test film"
    def speak():
        import voice; test.clip = voice.get("Three notes remain, and after eighty periods the sound comes back."); return f"{test.clip.duration:.1f} s of speech"
    def hear():
        import voice; d = voice.differences([test.clip])[0]; assert not d, f"misheard {d}"; return "every word understood"
    def natural():
        import voice; test.clip = voice.get("Three notes remain, and after eighty periods the sound comes back.", voice="UK_Charlotte"); return f"{test.clip.duration:.1f} s of speech"
    shutil.rmtree(env / "tmp" / "doctor", ignore_errors=True); (env / "tmp" / "doctor").mkdir(parents=True)
    if a.ming: test("more natural voices (Ming)", natural); test("listening back", hear); sys.exit(not ok)
    test("Manim", lambda: __import__("manim").__version__); test("formulas", tex); test("video", h264); test("voice", speak); test("listening back", hear)
    import voice; print(f"{'ok     ' if voice.have_ming() else 'not here'} more natural voices (Ming): " + (f"in {voice.MING}, tested by doctor --ming" if voice.have_ming() else "they are optional, see references/voice.md"))
    print(f"everything is in {env}" if ok else "\nRun the setup again; if that does not help, see references/troubleshooting.md"); sys.exit(not ok)


if __name__ == "__main__":
    q = argparse.ArgumentParser(prog="video", description=__doc__); s = q.add_subparsers(dest="cmd", required=True)
    c = s.add_parser("doctor", help="test every part of the installation"); c.add_argument("--ming", action="store_true", help="only the more natural voices")
    s.add_parser("test", help="test the toolkit itself: axes, curves, word times")
    c = s.add_parser("voices", help="one sample of every voice"); c.add_argument("out"); c.add_argument("--text", default="A bell that has been struck rings for a while. The ringing dies away, and then it comes back."); c.add_argument("--speed", type=float)
    c = s.add_parser("new", help="start a video from the small example"); c.add_argument("folder"); c.add_argument("--recipes", action="store_true", help="the building blocks instead of the example")
    c = s.add_parser("voice", help="speak all lines, show their lengths, listen back"); c.add_argument("folder"); c.add_argument("--no-check", action="store_true", help="do not listen back"); c.add_argument("--no-style", action="store_true", help="no advice on the writing")
    for n, h in (("preview", "small and fast, with all checks and stills"), ("final", "the finished film")):
        c = s.add_parser(n, help=h); c.add_argument("folder"); c.add_argument("--captions", action="store_true", help="also a version without sound that has the narration written in"); c.add_argument("--jobs", type=int, default=3)
        c.add_argument("--only", help="some scenes: S2 or S2,S4; with final: only these are drawn anew, the others are taken from the last final film")
        if n == "final": c.add_argument("--height", type=int, default=1080); c.add_argument("--fps", type=int, default=60)
    c = s.add_parser("frame", help="one full picture: video frame FOLDER 0:12.4"); c.add_argument("folder"); c.add_argument("time"); c.add_argument("--captions", action="store_true", help="from the version with written captions")
    c = s.add_parser("check", help="quick: does every scene run?"); c.add_argument("folder"); c.add_argument("--only"); c.add_argument("--jobs", type=int, default=3)
    a = q.parse_args(); dict(check=cmd_check, voice=cmd_voice, voices=cmd_voices, new=cmd_new, frame=cmd_frame, doctor=cmd_doctor, test=lambda a: sys.exit(subprocess.run([sys.executable, str(SKILL / 'tests' / 'test_numbers.py')]).returncode), preview=lambda a: cmd_film(a, False), final=lambda a: cmd_film(a, True))[a.cmd](a)
