import json
import os
import sys

import mlx.core as mx
import numpy as np
import soundfile
from mlx_audio.tts.utils import load_model

job = json.load(sys.stdin)
TRIES = 6
SOUNDS_PER_SECOND = 12.5

model = load_model(job["model"])


def speak(line, seed):
  mx.random.seed(seed)
  most = 2.5 + len(line["text"]) / 4.5
  parts = model.generate_custom_voice(text=line["text"], speaker=line["voice"], language="English", instruct=line["style"], max_tokens=int(most * SOUNDS_PER_SECOND) + 1)
  sound = np.concatenate([np.array(part.audio) for part in parts])
  seconds = len(sound) / model.sample_rate
  return sound if len(line["text"]) / 35 < seconds < most and np.abs(sound).max() > 0.01 else None


for line in job["lines"]:
  sound = next((sound for turn in range(TRIES) if (sound := speak(line, line["seed"] + turn * 1000)) is not None), None)
  if sound is None:
    sys.exit(f'No good take for "{line["text"]}". Try another take, a longer sentence or another tone')
  soundfile.write(line["out"] + ".part", sound, model.sample_rate, subtype="PCM_16", format="WAV")
  os.replace(line["out"] + ".part", line["out"])
