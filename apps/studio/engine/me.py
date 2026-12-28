import json
import os
import re
import subprocess
import sys
import tempfile
import unicodedata
from functools import cache

import numpy as np
import soundfile
from mlx_audio.tts.utils import load_model
from mlx_audio.utils import load_audio

RATES = {"bn": 18.0, "en": 13.0}
PACES = {"excited": 1.2, "angry": 1.15, "happy": 1.05, "calm": 0.85, "sad": 0.85, "disappointed": 0.85, "whisper": 0.85}
TONE_SHARE = 0.5
CLEAR = {"bn": 0.2, "en": 0.05}
HEARING_S = 90
SAME = str.maketrans({"ী": "ি", "ূ": "ু", "ণ": "ন", "ষ": "স", "শ": "স", "য": "জ", "ৎ": "ত", "ঙ": "ং", "ঁ": None, "়": None})


def letters(text):
  text = "".join(chr(ord(mark) + 0x80) if "\u0900" <= mark <= "\u097f" else mark for mark in unicodedata.normalize("NFD", text.lower()))
  return re.sub(r"[^\w\u0980-\u09ff]", "", text.translate(SAME))


def wrong_share(wanted, heard):
  wanted, heard = letters(wanted), letters(heard)
  row = list(range(len(heard) + 1))
  for i, mark in enumerate(wanted, 1):
    corner, row[0] = row[0], i
    for j, other in enumerate(heard, 1):
      corner, row[j] = row[j], min(row[j] + 1, row[j - 1] + 1, corner + (mark != other))
  return row[-1] / max(1, len(wanted))


def heard_in(file):
  if not os.path.exists(file):
    return ""
  with open(file, "rb") as text:
    return text.read().replace(b"\n", b"").decode("utf-8", "ignore")


def hear(sounds, language, ear):
  if not ear or not sounds:
    return [None] * len(sounds)
  with tempfile.TemporaryDirectory() as folder:
    files = [os.path.join(folder, f"{i}.wav") for i in range(len(sounds))]
    for file, sound in zip(files, sounds):
      size = int(len(sound) * 16000 / rate)
      soundfile.write(file, np.interp(np.arange(size) * rate / 16000, np.arange(len(sound)), sound), 16000, subtype="PCM_16")
    done = subprocess.run([ear["bin"], "-m", ear["model"], "-l", language, "-np", "-otxt", *(part for file in files for part in ("-f", file))], capture_output=True, timeout=HEARING_S)
    if done.returncode:
      return [None] * len(sounds)
    return [heard_in(f"{file}.txt") for file in files]


@cache
def voice_of(files):
  sounds = [np.asarray(load_audio(file, sample_rate=rate), np.float32).ravel() for file in files]
  return np.asarray(model.extract_speaker_embedding(np.concatenate(sounds)), np.float32).ravel()


def likeness(one, other):
  return float(one @ other / np.linalg.norm(one) / np.linalg.norm(other))


def blend(tone, home):
  mixed = TONE_SHARE * tone / np.linalg.norm(tone) + (1 - TONE_SHARE) * home / np.linalg.norm(home)
  return mixed / np.linalg.norm(mixed) * np.linalg.norm(home)


def speak(line, seed):
  voice = blend(voice_of(tuple(line["refs"])), voice_of(tuple(line["home"])))
  pace = RATES[line["language"]] * PACES.get(line["style"], 1.0)
  most = 3 + len(line["text"]) / 3.5
  made = next(model.generate(line["text"], lang_code=line["language"], speaker_embedding=voice, seed=seed, max_tokens=int(most * 15), text_normalization=line["language"] == "en", condition_values={"speaking_rate": pace}))
  sound = np.asarray(made.audio, np.float32)
  seconds = len(sound) / rate
  return sound if len(line["text"]) / 35 < seconds < most and np.abs(sound).max() > 0.01 else None


def save(file, sound):
  soundfile.write(file + ".part", sound, rate, subtype="PCM_16", format="WAV")
  os.replace(file + ".part", file)


if __name__ == "__main__":
  job = json.load(sys.stdin)
  model = load_model(job["model"])
  rate = model.sample_rate
  waiting = job["lines"]
  best = {}
  for turn in range(job["tries"]):
    for language in RATES:
      ear = job["ears"].get(language)
      takes = [(line, sound) for line in waiting if line["language"] == language and (sound := speak(line, line["seed"] + turn * 1000)) is not None]
      for (line, sound), heard in zip(takes, hear([sound for _, sound in takes], language, ear)):
        wrong = 0.0 if heard is None else wrong_share(line["text"], heard)
        like = likeness(np.asarray(model.extract_speaker_embedding(sound), np.float32).ravel(), voice_of(tuple(line["home"])))
        score = (max(wrong, CLEAR[language]), -like)
        if line["out"] not in best or score < best[line["out"]][0]:
          best[line["out"]] = (score, sound)
        if (heard is not None and wrong <= CLEAR[language]) or turn + 1 == job["tries"]:
          save(line["out"], best[line["out"]][1])
    waiting = [line for line in waiting if not os.path.exists(line["out"])]
  for line in waiting:
    if line["out"] not in best:
      sys.exit(f'No good take for "{line["text"]}". Try another take, a longer sentence or another tone')
    save(line["out"], best[line["out"]][1])
