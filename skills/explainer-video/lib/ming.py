"""Speaks with Ming 3.0 TTS (MIT licence) on a Mac.  It runs in an environment of its own ($X_MING/venv), because its packages need other versions than the rest.
stdin: [{"text", "voice", "seed", "out"}, ...] as JSON  ->  one .npz per job: the sound of each fragment (Ming speaks about 24 words at a time) and its text"""
import json, os, sys
from pathlib import Path
import numpy as np
os.environ["HF_HUB_OFFLINE"] = "1"; os.environ["TRANSFORMERS_VERBOSITY"] = "error"
import mlx.core as mx
from mlx_audio.tts.utils import load
from mlx_audio.tts.models.bailingmm.bailingmm import MING3_MAX_FRAGMENT_LENGTH, _add_period, _split_fragments

model = load(Path(os.environ["X_MING"]) / "models" / "ming"); mx.set_cache_limit(int(5e8))
for j in json.load(sys.stdin):
    mx.random.seed(j["seed"]); texts = _split_fragments(_add_period(j["text"]), MING3_MAX_FRAGMENT_LENGTH)
    parts = [(np.array(r.audio, dtype=np.float32).reshape(-1), r.sample_rate) for r in model.generate(text=j["text"], voice=j["voice"], stream=True)]
    if len(parts) != len(texts): sys.exit(f"Ming spoke {len(parts)} parts instead of {len(texts)}: {j['text'][:60]}")
    tmp = Path(j["out"]).with_suffix(f".{os.getpid()}.npz"); np.savez(tmp, rate=parts[0][1], texts=np.array(texts), **{f"p{i}": p for i, (p, _) in enumerate(parts)}); tmp.replace(j["out"])
