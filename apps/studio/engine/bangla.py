import json
import os
import sys
from contextlib import contextmanager
from itertools import count

import soundfile
import torch
from parler_tts import ParlerTTSForConditionalGeneration
from transformers import AutoTokenizer

TRIES = 4
TOGETHER = 6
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
  for turn in range(TRIES):
    failed = []
    for at in range(0, len(waiting), TOGETHER):
      group = waiting[at:at + TOGETHER]
      for line, sound in zip(group, speak(group, group[0]["seed"] + turn * 1000)):
        if is_good(line, sound):
          soundfile.write(line["out"] + ".part", sound, rate, subtype="PCM_16", format="WAV")
          os.replace(line["out"] + ".part", line["out"])
        else:
          failed.append(line)
    waiting = failed
    if not waiting:
      break
  if waiting:
    sys.exit(f'No good take for "{waiting[0]["text"]}". Try another take, a longer sentence or another tone')
