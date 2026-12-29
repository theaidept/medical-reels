"""Prints a JSON list of timed words. Usage: transcribe.py WAV MODEL LANGUAGE HINTS

WAV must be 16 kHz mono 16-bit, which the worker makes. MODEL is a folder or a model name.
"""
import json
import sys
import wave

import numpy as np
from faster_whisper import WhisperModel

path, model, language, hints = sys.argv[1:5]
with wave.open(path) as f:
    if (f.getframerate(), f.getnchannels(), f.getsampwidth()) != (16000, 1, 2):
        sys.exit("The audio must be 16 kHz mono 16-bit")
    audio = np.frombuffer(f.readframes(f.getnframes()), np.int16).astype(np.float32) / 32768
segments, _ = WhisperModel(model, device="cpu", compute_type="int8").transcribe(
    audio, language=language, word_timestamps=True, vad_filter=True, beam_size=5,
    hotwords=hints or None, condition_on_previous_text=False)
words = []
for s in segments:
    # Skip text invented over music or noise.
    if s.no_speech_prob > 0.8 and s.avg_logprob < -1:
        continue
    words += [{"text": w.word.strip(), "start": round(w.start, 3), "end": round(w.end, 3)} for w in s.words or [] if w.word.strip()]
print(json.dumps(words))
