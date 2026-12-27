import json
import os
import sys
from contextlib import contextmanager
from itertools import count

import librosa
import numpy as np
import soundfile
import torch
from parler_tts import ParlerTTSForConditionalGeneration
from transformers import AutoTokenizer

BROKEN_TRIES = 4
CLOSE_ENOUGH = 2.0
PACE = (9.0, 14.5)
PITCH_RATE = 16000
BROKEN = 1000.0
TOGETHER = 6
SECONDS_TOGETHER = 22
STEPS_PER_CLEANUP = 10
RANDOM_FILLS = ["normal_", "uniform_", "erfinv_"]


@contextmanager
def without_random_fills():
  kept = {name: getattr(torch.Tensor, name) for name in RANDOM_FILLS}
  for name in RANDOM_FILLS:
    setattr(torch.Tensor, name, lambda tensor, *_, **__: tensor)
  try:
    yield
  finally:
    for name, fill in kept.items():
      setattr(torch.Tensor, name, fill)


def load(folder):
  with without_random_fills():
    model, report = ParlerTTSForConditionalGeneration.from_pretrained(folder, attn_implementation={"decoder": "sdpa", "text_encoder": "eager"}, output_loading_info=True)
  if report["missing_keys"]:
    sys.exit("The Bangla voice is not complete, get it again with voice.setup")
  return model.eval()


def give_memory_back(model):
  steps = count()

  def clean(*_):
    if next(steps) % STEPS_PER_CLEANUP == 0:
      torch.mps.empty_cache()

  model.decoder.register_forward_pre_hook(clean)


def longest(line):
  return 1.5 + len(line["text"]) / 7


def groups_of(lines):
  groups = []
  for line in lines:
    if groups and len(groups[-1]) < TOGETHER and longest(line) * (len(groups[-1]) + 1) <= SECONDS_TOGETHER:
      groups[-1].append(line)
    else:
      groups.append([line])
  return groups


def speak(lines, seed):
  torch.manual_seed(seed)
  style = styles([line["style"] for line in lines], return_tensors="pt", padding=True).to(device)
  text = words([line["text"] for line in lines], return_tensors="pt", padding=True).to(device)
  steps = int(max(map(longest, lines)) * frames) + 12
  with torch.inference_mode():
    made = model.generate(input_ids=style.input_ids, attention_mask=style.attention_mask, prompt_input_ids=text.input_ids, prompt_attention_mask=text.attention_mask, max_new_tokens=steps, return_dict_in_generate=True)
  sounds = made.sequences.cpu().float().numpy()
  return [sound[:length] for sound, length in zip(sounds.reshape(len(lines), -1), made.audios_length)]


def is_good(line, sound):
  seconds = sound.size / rate
  return len(line["text"]) / 35 < seconds < longest(line) and abs(sound).max() > 0.01


def pitch_of(sound):
  slow = librosa.resample(sound, orig_sr=rate, target_sr=PITCH_RATE)
  pitch, voiced, chance = librosa.pyin(slow, fmin=75, fmax=520, sr=PITCH_RATE, frame_length=1024, hop_length=256)
  heard = pitch[voiced & (chance > 0.3)]
  return float(np.median(heard)) if heard.size else None


def distance(line, sound):
  if not is_good(line, sound):
    return BROKEN
  pace = len(line["text"]) / (sound.size / rate)
  miss = max(PACE[0] - pace, pace - PACE[1], 0.0)
  if not line["pitch"]:
    return miss
  heard = pitch_of(sound)
  return miss + abs(12 * np.log2(heard / line["pitch"])) if heard else BROKEN


def try_of(line, turn):
  return f'{line["tried"]}{turn}.wav'


def save(file, sound):
  soundfile.write(file + ".part", sound, rate, subtype="PCM_16", format="WAV")
  os.replace(file + ".part", file)


def forget_tries(line):
  for turn in range(max(job["tries"], BROKEN_TRIES)):
    if os.path.exists(try_of(line, turn)):
      os.remove(try_of(line, turn))


if __name__ == "__main__":
  job = json.load(sys.stdin)
  device = "mps" if torch.backends.mps.is_available() else "cpu"
  model = load(job["model"]).to(device, torch.float16 if device == "mps" else torch.float32)
  if device == "mps":
    give_memory_back(model)
  frames = model.audio_encoder.config.frame_rate
  rate = model.config.sampling_rate
  words = AutoTokenizer.from_pretrained(job["model"], padding_side="left")
  styles = AutoTokenizer.from_pretrained(job["styles"])
  waiting = sorted(job["lines"], key=longest)
  best = {}
  for turn in range(max(job["tries"], BROKEN_TRIES)):
    fresh = [line for line in waiting if not os.path.exists(try_of(line, turn))]
    for group in groups_of(fresh):
      for line, sound in zip(group, speak(group, group[0]["seed"] + turn * 1000)):
        save(try_of(line, turn), sound)
    for line in waiting:
      sound, _ = soundfile.read(try_of(line, turn), dtype="float32")
      miss = distance(line, sound)
      if miss < best.get(line["out"], (BROKEN,))[0]:
        best[line["out"]] = (miss, sound)
      if line["out"] in best and (best[line["out"]][0] <= CLOSE_ENOUGH or turn + 1 >= job["tries"]):
        save(line["out"], best[line["out"]][1])
        forget_tries(line)
    waiting = [line for line in waiting if not os.path.exists(line["out"])]
    if not waiting:
      break
  if waiting:
    for line in waiting:
      forget_tries(line)
    sys.exit(f'No good take for "{waiting[0]["text"]}". Try another take, a longer sentence or another tone')
