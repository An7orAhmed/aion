import json
import sys
import wave

import numpy as np
import sherpa_onnx

MODEL, *FILES = sys.argv[1:]
extractor = sherpa_onnx.SpeakerEmbeddingExtractor(sherpa_onnx.SpeakerEmbeddingExtractorConfig(model=MODEL, num_threads=2))


def voice_of(file):
  with wave.open(file) as sound:
    rate = sound.getframerate()
    samples = np.frombuffer(sound.readframes(sound.getnframes()), np.int16).astype(np.float32) / 32768
  stream = extractor.create_stream()
  stream.accept_waveform(rate, samples)
  stream.input_finished()
  voice = np.array(extractor.compute(stream))
  return (voice / np.linalg.norm(voice)).round(6).tolist()


print(json.dumps([voice_of(file) for file in FILES]))
