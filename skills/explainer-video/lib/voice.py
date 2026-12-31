"""Narration without the cloud: a line of text (or your own recording of it) becomes a wav and the time of every word.

clip = get("The square of the period grows as the cube of the distance.", voice="af_heart")
clip.wav, clip.duration, clip.words -> [["The", 0.06, 0.18], ...]      Clips are kept in <build>/voice and reused.
"""
from __future__ import annotations
import hashlib, json, os, re, subprocess, warnings
from dataclasses import dataclass
from pathlib import Path
import numpy as np

RATE = 24000                                     # samples per second of all narration files
LEAD, TAIL = 0.06, 0.14                          # silence left before the first and after the last word [s]
MODELS = Path(os.environ["X_ENV"]) / "models"
MING = Path(os.environ.get("X_MING") or Path(os.environ["X_ENV"]) / "ming")          # the more natural voices: a folder with venv/ and models/ming, made by setup_ming.sh (a Mac only)
MING_VOICES = {"UK_Charlotte": "British, female, natural (best liked in a blind test)", "UK_George": "British, male, natural", "US_Emma": "American, female, natural", "US_James": "American, male, natural, fast"}
FINE = 48000                                     # samples per second of the Ming clips: they contain more than 24000 can hold
VOICES = {"af_heart": "American, female (best rated)", "af_bella": "American, female, livelier", "bf_emma": "British, female",
          "am_michael": "American, male", "am_fenrir": "American, male, lower", "am_puck": "American, male, lighter", "bm_george": "British, male", "bm_fable": "British, male, storyteller"}
BREATH = {",": 0.15, ";": 0.24, ":": 0.25, ".": 0.35, "?": 0.39, "!": 0.35}     # silence after punctuation [s]; the voice alone leaves 0.05 to 0.15
SEEDS = 7, 8, 9                                  # up to three takes of a paragraph
JOINT = {",": 0.2, ";": 0.3, ":": 0.35, ".": 0.55, "?": 0.55, "!": 0.55}          # silence where two parts that Ming spoke separately meet [s]
_model = None; _pipes = {}; _ears = None; _spell = None


@dataclass
class Clip:
    text: str; wav: str; duration: float; words: list; source: str; sentences: list = None


def norm(word: str) -> str:
    return re.sub(r"[^\w%]+", "", word.lower())


def respell(text: str, say_as: dict | None) -> str:
    """say_as={"Huygens": "high-gens"} changes only what is spoken.  "/hˈIɡənz/" (phonemes in slashes) is possible too.
    The Ming voices cannot read phonemes: "/hˈIɡənz/ high-gens" gives them a spelling of their own."""
    for word, spoken in (say_as or {}).items():
        if spoken.startswith("/"): new = f"[{word}]({spoken[:spoken.index('/', 1) + 1]})"
        else: new = spoken
        text = re.sub(rf"(?<![\w]){re.escape(word)}(?![\w])", lambda _: new, text)
    return text


def sentence_times(spoken: str, words: list) -> list:
    """[[start, end], ...] of the sentences of a paragraph, from the times of its words"""
    from style import split_sentences
    n = [len(x.split()) for x in split_sentences(spoken)]; k = len(words) / max(sum(n), 1); out, i = [], 0          # k = 1, unless a word was heard as two
    for m in n: a, b = min(round(i * k), len(words) - 1), min(max(round((i + m) * k) - 1, 0), len(words) - 1); out.append([words[a][1], words[b][2]]); i += m
    return out


def folder() -> Path:
    p = Path(os.environ.get("X_BUILD", "build")) / "voice"; p.mkdir(parents=True, exist_ok=True); return p


def _speak(text: str, voice: str, speed: float):
    """Kokoro-82M (Apache 2.0), on the CPU, from files on this disk"""
    global _model
    warnings.filterwarnings("ignore")
    from kokoro import KModel, KPipeline
    base = MODELS / "kokoro"; lang = voice[0]
    if _model is None: _model = KModel(repo_id="hexgrad/Kokoro-82M", config=str(base / "config.json"), model=str(base / "kokoro-v1_0.pth")).eval()
    if lang not in _pipes: _pipes[lang] = KPipeline(lang_code=lang, repo_id="hexgrad/Kokoro-82M", model=_model)
    sound, words, t0 = [], [], 0.0
    for part in _pipes[lang](text, voice=str(base / "voices" / f"{voice}.pt"), speed=speed):
        a = part.audio.numpy(); new = True
        for k in part.tokens or []:              # tokens -> words as they are written, punctuation stays with its word
            if k.start_ts is None or k.end_ts is None:
                if words and not new: words[-1][0] += k.text
                new = new or bool(k.whitespace); continue
            if new or not words: words.append([k.text, t0 + k.start_ts, t0 + k.end_ts])
            else:
                words[-1][0] += k.text
                if norm(k.text): words[-1][2] = t0 + k.end_ts
            new = bool(k.whitespace)
        sound.append(a); t0 += len(a) / RATE
    return np.concatenate(sound).astype(np.float32), words


def breathe(sound: np.ndarray, words: list, RATE=RATE, BREATH=BREATH):
    """longer pauses at the punctuation, none inside the words: silence is put into the quietest moment between two words, the times of the words move with it"""
    out, new, last, late, f, w = [], [list(x) for x in words], 0, 0.0, int(0.006 * RATE), int(0.012 * RATE)
    for n in range(len(words) - 1):
        goal = BREATH.get(words[n][0].rstrip("\"'”’)")[-1:]); gap = words[n + 1][1] - words[n][2]
        if goal and goal > gap:
            i, j = max(int((words[n][2] - 0.05) * RATE), last + f), int((words[n + 1][1] + 0.05) * RATE); at = range(i, max(j - w, i + 1), w // 2)
            k = min(at, key=lambda k: float((sound[k:k + w] ** 2).mean())) + w // 2; part = sound[last:k].copy(); part[-f:] *= np.linspace(1, 0, f)
            if last: part[:f] *= np.linspace(0, 1, f)
            out += [part, np.zeros(int((goal - gap) * RATE), np.float32)]; last = k; late += int((goal - gap) * RATE) / RATE
        new[n + 1][1] += late; new[n + 1][2] += late
    part = sound[last:].copy()
    if last: part[:f] *= np.linspace(0, 1, f)
    return np.concatenate(out + [part]), new


def ears():
    global _ears
    if _ears is None:
        from faster_whisper import WhisperModel
        _ears = WhisperModel(str(MODELS / "whisper-small.en"), device="cpu", compute_type="int8", cpu_threads=4, local_files_only=True)
    return _ears


def listen(sound: np.ndarray, hint: str | None = None) -> list:
    """what a speech recognizer (Whisper small.en) hears: [[word, start, end], ...]"""
    from scipy.signal import resample_poly
    seg, _ = ears().transcribe(resample_poly(sound, 2, 3).astype(np.float32), language="en", word_timestamps=True, beam_size=5, initial_prompt=hint, condition_on_previous_text=False)
    return [[w.word.strip(), float(w.start), float(w.end)] for s in seg for w in s.words]


def read(path) -> np.ndarray:
    """any sound file as mono float32 at RATE"""
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", str(path), "-ac", "1", "-ar", str(RATE), "-f", "f32le", "-"], capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.float32).copy()


def _match(text: str, heard: list, total: float) -> list:
    """give the written words the times of the heard ones; words that were not recognized are spread between their neighbours"""
    import difflib
    w = text.split(); a = [norm(x) for x in w]; b = [norm(x[0]) for x in heard]; t = [None] * len(w)
    for i, j, n in difflib.SequenceMatcher(None, a, b, autojunk=False).get_matching_blocks():
        for k in range(n): t[i + k] = heard[j + k][1:]
    known = [-1] + [i for i, x in enumerate(t) if x] + [len(w)]
    for p, q in zip(known[:-1], known[1:]):
        lo = t[p][1] if p >= 0 else (heard[0][1] if heard else 0.0); hi = t[q][0] if q < len(w) else (heard[-1][2] if heard else total); n = q - p - 1
        for k in range(n): t[p + 1 + k] = [lo + (hi - lo) * k / n, lo + (hi - lo) * (k + 1) / n]
    return [[x, *y] for x, y in zip(w, t)]


def _rush(words: list) -> int:
    """most words that begin within the same 2 s: 5 to 12 in speech"""
    t = [w[1] for w in words]; return max((sum(x <= y < x + 2 for y in t) for x in t), default=0)


def _timed(text: str, sound: np.ndarray, plain: list | None = None) -> list:
    """the written words with their times.  With the text as a hint the recognizer knows the names, but now and then it then loses the times of half a minute (one word lasts for 24 s, seventy others begin at the same moment); then it listens without."""
    first = _match(text, listen(sound, hint=text), len(sound) / RATE)
    if _rush(first) <= 16: return first
    return min(first, _match(text, plain or listen(sound), len(sound) / RATE), key=_rush)


# ---- the Ming voices
def in_words(text: str) -> str:
    """Ming does not read figures: 2.8 -> two point eight, in 1992 -> in nineteen ninety-two, 2465 -> two thousand four hundred and sixty-five"""
    from num2words import num2words
    text = re.sub(r"(?<=\d),(?=\d{3}\b)", "", text).replace("%", " percent"); text = re.sub(r"(?i)\b(in|since|from|until)( )((?:19|20)\d\d)\b(?!\.\d)", lambda m: m[1] + m[2] + num2words(int(m[3]), to="year"), text)
    return re.sub(r"\d+(?:\.\d+)?", lambda m: num2words(float(m[0]) if "." in m[0] else int(m[0])).replace(",", ""), text)


def _for_ming(text: str, say_as: dict | None) -> str:
    own = {}
    for word, spoken in (say_as or {}).items():
        if spoken.startswith("/"): spoken = spoken[spoken.index("/", 1) + 1:].strip()
        if spoken: own[word] = spoken
    return in_words(respell(text, own))


def have_ming() -> bool:
    return (MING / "venv/bin/python").exists() and (MING / "models/ming/model.safetensors").exists()


def _ming(jobs: list):
    """[{text, voice, seed, out}]: one program for all of them, and never two at a time (it takes 3 GB of memory)"""
    import fcntl, sys
    jobs = [j for j in jobs if not Path(j["out"]).exists()]
    if not jobs: return
    if not have_ming(): raise RuntimeError(f"the Ming voices are not set up in {MING}. references/voice.md says how. These always work: {', '.join(VOICES)}")
    env = {k: v for k, v in os.environ.items() if not k.startswith("PYTHON")} | {"X_MING": str(MING), "PYTHONDONTWRITEBYTECODE": "1"}
    with open(Path(os.environ["X_ENV"]) / "tmp" / "ming.lock", "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX); r = subprocess.run([str(MING / "venv/bin/python"), str(Path(__file__).with_name("ming.py"))], input=json.dumps(jobs), env=env, capture_output=True, text=True)
    if "No Metal device" in r.stderr: raise RuntimeError("the Ming voices need the graphics chip, and this sandbox does not give it. Run this same command outside of the sandbox (ask for it). What has been spoken is kept, so later commands work inside again")
    if r.returncode: raise RuntimeError("Ming: " + r.stderr[-800:])


def _job(text: str, voice: str, seed: int) -> dict:
    return dict(text=text, voice=voice, seed=seed, out=str(folder() / f"ming_{hashlib.sha256(f'{text}|{voice}|{seed}'.encode()).hexdigest()[:16]}.npz"))


def prepare(texts: list, voice: str, say_as: dict | None = None, speed: float | None = None):
    """speaks all lines of a film in one go, and then in one go again those with a wrong word, which is faster than one by one; get() then finds them.  Only for the Ming voices."""
    if voice not in MING_VOICES: return
    left = [t for t in dict.fromkeys(" ".join(t.split()) for t in texts) if not _place(_for_ming(t, say_as), voice, speed or 1.0)[1].exists()]
    for seed in SEEDS:
        _ming([_job(_for_ming(t, say_as), voice, seed) for t in left]); left = [t for t in left if _faults(t, voice, seed, say_as)[0]]


def silences(sound: np.ndarray, rate: int, least=0.1) -> list:
    """[[start, end], ...] of the moments without speech"""
    n = int(0.01 * rate); e = np.sqrt((sound[:len(sound) // n * n].reshape(-1, n) ** 2).mean(1)); q = np.r_[False, e < 0.02 * np.percentile(e, 95) + 1e-4, False]; d = np.flatnonzero(np.diff(q.astype(int)))
    return [[a * 0.01, b * 0.01] for a, b in zip(d[::2], d[1::2]) if (b - a) * 0.01 >= least - 1e-9]


def snap(words: list, quiet: list) -> list:
    """the recognizer now and then lets a word begin or end inside the pause next to it: such times move to the edge of the pause"""
    out = [list(w) for w in words]
    for w in out:
        for a, b in quiet:
            if a - 0.03 <= w[1] < b < w[2]: w[1] = b
            elif w[1] < a < w[2] <= b + 0.03: w[2] = a
            elif b - a > 0.13 and w[1] < a and b < w[2]: w[1:] = [b, w[2]] if w[2] - b >= a - w[1] else [w[1], a]         # a whole pause inside a word: the word is its longer side
    for v, w in zip(out[:-1], out[1:]): w[1] = max(w[1], v[1]); v[2] = min(v[2], max(w[1], v[1]))
    return out


def _join(file: str) -> np.ndarray:
    """the parts of one paragraph, with a pause between them that fits the punctuation"""
    from scipy.signal import resample_poly
    d = np.load(file); rate = int(d["rate"]); texts = [str(t) for t in d["texts"]]; out = []
    for i, t in enumerate(texts):
        x = d[f"p{i}"].astype(np.float32); g = np.gcd(FINE, rate); x = resample_poly(x, FINE // g, rate // g).astype(np.float32); q = silences(x, FINE, 0.05); a = q[0][1] if q and q[0][0] < 0.02 else 0.0; b = q[-1][0] if q and q[-1][1] > len(x) / FINE - 0.03 else len(x) / FINE
        x = x[max(int((a - 0.04) * FINE), 0):int((b + 0.08) * FINE)].copy(); n = int(0.02 * FINE); x[:n] *= np.linspace(0, 1, n); x[-n:] *= np.linspace(1, 0, n); out.append(x)
        if i < len(texts) - 1: out.append(np.zeros(int(max(JOINT.get(t.rstrip("\"'”’)")[-1:], 0.14) - 0.12, 0) * FINE), np.float32))
    return np.concatenate(out)


def _faults(text: str, voice: str, seed: int, say_as: dict | None):
    """(wrong ordinary words, every difference, words as heard) of one take.  What was heard is kept beside the take, listening costs time."""
    from types import SimpleNamespace
    from scipy.signal import resample_poly
    out = _job(_for_ming(text, say_as), voice, seed)["out"]; f = Path(out).with_suffix(".heard.json")
    if not f.exists(): f.write_text(json.dumps(listen(resample_poly(_join(out), RATE, FINE).astype(np.float32))))
    heard = json.loads(f.read_text()); written = respell(text, {k: v for k, v in (say_as or {}).items() if not v.startswith("/")})
    names = {norm(p) for k in (say_as or {}) for p in k.split()} | {norm(m) for m in re.findall(r"(?<=[\w,;:] )[A-Z][\w'’]+", written)}
    every = _compare([SimpleNamespace(text=written)], " ".join(w[0] for w in heard), {})[0]
    ghost = {norm(w) for w, a, b in heard if b - a < 0.2}                    # at the end of a word the recognizer now and then hears a very short one that is not there: "behind. mind."
    return [(a, b) for a, b in every if (all(norm(w) not in ghost for w in b.split()) if a == "(nothing)" else not any(norm(w) in names for w in a.split()))], every, heard


def _speak_ming(text: str, voice: str, say_as: dict | None):
    """(sound at FINE, words with their times).  The recognizer listens to every take; if an ordinary word came out wrong, Ming speaks the paragraph again."""
    from scipy.signal import resample_poly
    best = None
    for seed in SEEDS:
        j = _job(_for_ming(text, say_as), voice, seed); _ming([j]); wrong, every, heard = _faults(text, voice, seed, say_as)
        bad = sum(0.5 if b == "(nothing)" and len(a) < 4 else 1 for a, b in wrong)                              # a small word that was swallowed is better than a garbled one
        if best is None or bad < best[0]: best = (bad, every, heard, j["out"])
        if not wrong: break
    x = _join(best[3]); low = resample_poly(x, RATE, FINE).astype(np.float32); written = respell(text, {k: v for k, v in (say_as or {}).items() if not v.startswith("/")})
    words = snap(_timed(written, low, best[2]) if best[1] else _match(written, best[2], len(low) / RATE), silences(low, RATE))          # names: once more, with the text as a hint
    x, words = breathe(x, words, FINE, {k: v for k, v in BREATH.items() if k != ","})
    return x, words


def recording(id: str | None) -> Path | None:
    """your own voice: recorded/<id>.wav, .m4a, .mp3 ... in the project folder"""
    if not id: return None
    f = sorted(Path(os.environ.get("X_PROJECT", ".")).glob(f"recorded/{id}.*")); return f[0] if f else None


def _place(spoken: str, voice: str, speed: float, own: bytes | None = None):
    """where a clip is kept: its sound, and the times of its words"""
    ming = voice in MING_VOICES
    key = hashlib.sha256(own if own else (f"{spoken}|{voice}|{speed}|{LEAD}|{TAIL}|{sorted(BREATH.items())}" + (f"|{sorted(JOINT.items())}|1" if ming else "")).encode()).hexdigest()[:16]
    return folder() / f"{key}.wav", folder() / f"{key}.json"


def get(text: str, id: str | None = None, voice: str = "af_heart", speed: float | None = None, say_as: dict | None = None) -> Clip:
    """speed: None is the usual one of the voice, 0.9 for Kokoro and 1 for Ming"""
    import soundfile as sf
    ming = voice in MING_VOICES; speed = speed or (1.0 if ming else 0.9)
    text = " ".join(text.split()); own = recording(id); spoken = respell(text, say_as)
    if own is None and not ming and voice not in VOICES: raise ValueError(f"unknown voice {voice!r}; there are: {', '.join([*VOICES, *MING_VOICES])}")
    if ming: spoken = _for_ming(text, say_as)
    wav, info = _place(spoken, voice, speed, own.read_bytes() + text.encode() if own else None)
    if not (wav.exists() and info.exists()):
        RATE_ = RATE
        if own: sound = read(own); words = _timed(text, sound); src = f"recording {own.name}"
        elif ming:
            sound, words = _speak_ming(text, voice, say_as); RATE_ = FINE; src = f"Ming 3.0 {voice}"
            if speed != 1: sound = np.frombuffer(subprocess.run(["ffmpeg", "-v", "error", "-f", "f32le", "-ar", str(FINE), "-i", "-", "-af", f"atempo={speed}", "-f", "f32le", "-"], input=sound.tobytes(), capture_output=True, check=True).stdout, np.float32).copy(); words = [[w, a / speed, b / speed] for w, a, b in words]
            q = silences(sound, FINE, 0.03); words[0][1] = q[0][1] if q and q[0][0] < 0.02 else 0.0; words[-1][2] = q[-1][0] if q and q[-1][1] > len(sound) / FINE - 0.03 else len(sound) / FINE      # the edges by the sound itself, so that nothing is cut off
        else: sound, words = breathe(*_speak(spoken, voice, speed)); src = f"Kokoro {voice}"
        if not words: raise RuntimeError(f"no speech found for: {text}")
        i0 = max(0, int((words[0][1] - LEAD) * RATE_)); i1 = min(len(sound), int((words[-1][2] + TAIL) * RATE_)); sound = sound[i0:i1]
        n = min(len(sound) // 4, int(0.02 * RATE_)); sound[:n] *= np.linspace(0, 1, n); sound[-n:] *= np.linspace(1, 0, n)          # no clicks
        words = [[w, round(a - i0 / RATE_, 3), round(b - i0 / RATE_, 3)] for w, a, b in words]
        tmp = wav.with_suffix(f".{os.getpid()}.wav"); sf.write(tmp, sound, RATE_, subtype="PCM_16"); tmp.replace(wav)
        info.write_text(json.dumps(dict(text=text, duration=len(sound) / RATE_, words=words, source=src)))
    d = json.loads(info.read_text()); d["words"] = [[re.sub(r"\[([^\]]+)\]\(/[^)]*/\)", r"\1", w), a, b] for w, a, b in d["words"]]      # the written word, not its sounds
    return Clip(text, str(wav.resolve()), d["duration"], d["words"], d["source"], sentence_times(text if own or ming else spoken, d["words"]))


def _plain(text: str) -> list:
    """words for comparing what was written with what was heard: no punctuation, numbers in words"""
    from num2words import num2words
    t = text.lower().replace("%", " percent ").replace("-", " ").replace("’", "'"); t = re.sub(r"(?<=\d),(?=\d{3})", "", t); t = re.sub(r"(?<!\d)\.(?=\d)", "0.", t); t = re.sub(r"(\w)our(s|ed|ing|al|)\b", r"\1or\2", t); t = re.sub(r"\b(centi|kilo|milli)?metre", r"\1meter", t); t = re.sub(r"\b([ck])m\b", lambda m: {"c": "centimeters", "k": "kilometers"}[m[1]], t); out = []       # neighbours = neighbors
    for w in re.findall(r"\d+(?:\.\d+)?|[a-z']+", t):
        if w[0].isdigit(): out += num2words(float(w) if "." in w else int(w)).replace("-", " ").replace(",", "").split()
        else: out.append(w.replace("'", ""))
    return [w for w in out if w != "and"]


def _sound(words: str) -> str:
    """how it is said, without stress and without the r that a British voice leaves out: brake = break, processors = processes"""
    global _spell
    if _spell is None: from misaki import en; _spell = en.G2P(trf=False, british=False)
    return re.sub(r"[ˈˌ ɹ❓]", "", _spell(words)[0] or "").replace("ᵻ", "ə").replace("ɐ", "ə").replace("T", "t")


def _compare(clips: list, heard: str, plain: dict) -> list:
    import difflib
    b = _plain(re.sub(r"\s+(?=[.,]\d|%)", "", heard)); a, line = [], []                                   # "0" ".02" is one number
    for i, c in enumerate(clips): w = _plain(respell(c.text, plain)); a += w; line += [i] * len(w)
    out = [[] for _ in clips]
    for op, i, j, k, m in difflib.SequenceMatcher(None, a, b, autojunk=False).get_opcodes():
        if op != "equal" and "".join(a[i:j]) != "".join(b[k:m]) and not (i < j and k < m and _sound(" ".join(a[i:j])) == _sound(" ".join(b[k:m])) != ""): out[line[min(i, len(line) - 1)]].append((" ".join(a[i:j]) or "(nothing)", " ".join(b[k:m]) or "(nothing)"))
    return out


def differences(clips: list, say_as: dict | None = None) -> list:
    """for each clip the places where the recognizer heard something else than was meant: [[(meant, heard), ...], ...]
    All clips are heard in one pass (the recognizer always works on windows of 30 s, so one by one takes many times longer).
    At the edge of a window it sometimes hears a word twice, so a clip with a finding is heard once more on its own, and that counts."""
    import soundfile as sf
    plain = {k: v for k, v in (say_as or {}).items() if not v.startswith("/")}; sound = [read(c.wav) if c.source.startswith("Ming") else sf.read(c.wav, dtype="float32")[0] for c in clips]
    gap = np.zeros(int(0.7 * RATE), np.float32); say = lambda x: " ".join(w[0] for w in listen(x)); out = _compare(clips, say(np.concatenate([gap] + [y for x in sound for y in (x, gap)])), plain)
    for i, d in enumerate(out):
        if d and len(clips) > 1: out[i] = _compare([clips[i]], say(np.concatenate([gap, sound[i], gap])), plain)[0]
    return out
