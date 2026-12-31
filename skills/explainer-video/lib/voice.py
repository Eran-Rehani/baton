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
VOICES = {"af_heart": "American, female (best rated)", "af_bella": "American, female, livelier", "bf_emma": "British, female",
          "am_michael": "American, male", "am_fenrir": "American, male, lower", "am_puck": "American, male, lighter", "bm_george": "British, male", "bm_fable": "British, male, storyteller"}
BREATH = {",": 0.15, ";": 0.24, ":": 0.25, ".": 0.35, "?": 0.39, "!": 0.35}     # silence after punctuation [s]; the voice alone leaves 0.05 to 0.15
_model = None; _pipes = {}; _ears = None


@dataclass
class Clip:
    text: str; wav: str; duration: float; words: list; source: str; sentences: list = None


def norm(word: str) -> str:
    return re.sub(r"[^\w%]+", "", word.lower())


def respell(text: str, say_as: dict | None) -> str:
    """say_as={"Huygens": "high-gens"} changes only what is spoken.  "/hˈIɡənz/" (phonemes in slashes) is possible too."""
    for word, spoken in (say_as or {}).items():
        new = f"[{word}]({spoken})" if spoken.startswith("/") else spoken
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


def breathe(sound: np.ndarray, words: list):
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


def recording(id: str | None) -> Path | None:
    """your own voice: recorded/<id>.wav, .m4a, .mp3 ... in the project folder"""
    if not id: return None
    f = sorted(Path(os.environ.get("X_PROJECT", ".")).glob(f"recorded/{id}.*")); return f[0] if f else None


def get(text: str, id: str | None = None, voice: str = "af_heart", speed: float = 1.0, say_as: dict | None = None) -> Clip:
    import soundfile as sf
    text = " ".join(text.split()); own = recording(id); spoken = respell(text, say_as)
    if own is None and voice not in VOICES: raise ValueError(f"unknown voice {voice!r}; there are: {', '.join(VOICES)}")
    key = hashlib.sha256((own.read_bytes() + text.encode()) if own else f"{spoken}|{voice}|{speed}|{LEAD}|{TAIL}|{sorted(BREATH.items())}".encode()).hexdigest()[:16]
    wav, info = folder() / f"{key}.wav", folder() / f"{key}.json"
    if not (wav.exists() and info.exists()):
        if own: sound = read(own); words = _match(text, listen(sound, hint=text), len(sound) / RATE); src = f"recording {own.name}"
        else: sound, words = breathe(*_speak(spoken, voice, speed)); src = f"Kokoro {voice}"
        if not words: raise RuntimeError(f"no speech found for: {text}")
        i0 = max(0, int((words[0][1] - LEAD) * RATE)); i1 = min(len(sound), int((words[-1][2] + TAIL) * RATE)); sound = sound[i0:i1]
        n = min(len(sound) // 4, int(0.02 * RATE)); sound[:n] *= np.linspace(0, 1, n); sound[-n:] *= np.linspace(1, 0, n)          # no clicks
        words = [[w, round(a - i0 / RATE, 3), round(b - i0 / RATE, 3)] for w, a, b in words]
        tmp = wav.with_suffix(f".{os.getpid()}.wav"); sf.write(tmp, sound, RATE, subtype="PCM_16"); tmp.replace(wav)
        info.write_text(json.dumps(dict(text=text, duration=len(sound) / RATE, words=words, source=src)))
    d = json.loads(info.read_text()); d["words"] = [[re.sub(r"\[([^\]]+)\]\(/[^)]*/\)", r"\1", w), a, b] for w, a, b in d["words"]]      # the written word, not its sounds
    return Clip(text, str(wav.resolve()), d["duration"], d["words"], d["source"], sentence_times(text if own else spoken, d["words"]))


def _plain(text: str) -> list:
    """words for comparing what was written with what was heard: no punctuation, numbers in words"""
    from num2words import num2words
    t = text.lower().replace("%", " percent ").replace("-", " ").replace("’", "'"); t = re.sub(r"(?<=\d),(?=\d{3})", "", t); t = re.sub(r"(?<!\d)\.(?=\d)", "0.", t); t = re.sub(r"(\w)our(s|ed|ing|al|)\b", r"\1or\2", t); out = []       # neighbours = neighbors
    for w in re.findall(r"\d+(?:\.\d+)?|[a-z']+", t):
        if w[0].isdigit(): out += num2words(float(w) if "." in w else int(w)).replace("-", " ").replace(",", "").split()
        else: out.append(w.replace("'", ""))
    return [w for w in out if w != "and"]


def _compare(clips: list, heard: str, plain: dict) -> list:
    import difflib
    b = _plain(re.sub(r"\s+(?=[.,]\d|%)", "", heard)); a, line = [], []                                   # "0" ".02" is one number
    for i, c in enumerate(clips): w = _plain(respell(c.text, plain)); a += w; line += [i] * len(w)
    out = [[] for _ in clips]
    for op, i, j, k, m in difflib.SequenceMatcher(None, a, b, autojunk=False).get_opcodes():
        if op != "equal" and "".join(a[i:j]) != "".join(b[k:m]): out[line[min(i, len(line) - 1)]].append((" ".join(a[i:j]) or "(nothing)", " ".join(b[k:m]) or "(nothing)"))
    return out


def differences(clips: list, say_as: dict | None = None) -> list:
    """for each clip the places where the recognizer heard something else than was meant: [[(meant, heard), ...], ...]
    All clips are heard in one pass (the recognizer always works on windows of 30 s, so one by one takes many times longer).
    At the edge of a window it sometimes hears a word twice, so a clip with a finding is heard once more on its own, and that counts."""
    import soundfile as sf
    plain = {k: v for k, v in (say_as or {}).items() if not v.startswith("/")}; sound = [sf.read(c.wav, dtype="float32")[0] for c in clips]
    gap = np.zeros(int(0.7 * RATE), np.float32); say = lambda x: " ".join(w[0] for w in listen(x)); out = _compare(clips, say(np.concatenate([gap] + [y for x in sound for y in (x, gap)])), plain)
    for i, d in enumerate(out):
        if d and len(clips) > 1: out[i] = _compare([clips[i]], say(np.concatenate([gap, sound[i], gap])), plain)[0]
    return out
