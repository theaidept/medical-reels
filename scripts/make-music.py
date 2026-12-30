"""Makes the starter music: three simple original loops, so there is nothing to license.
Usage: make-music.py OUTPUT_FOLDER   (needs numpy and ffmpeg)"""
import subprocess
import sys

import numpy as np

SR = 48000
rng = np.random.default_rng(4)
hz = lambda n: 440 * 2 ** ((n - 69) / 12)


def tail(x, seconds, amount):
    """Reverb that wraps round, so the end runs into the start."""
    n = x.shape[-1]
    t = np.arange(int(seconds * SR * 3)) / SR
    out = []
    for ch in x:
        ir = np.zeros(n)
        ir[: len(t)] = rng.standard_normal(len(t)) * np.exp(-t * 6.9 / seconds)
        ir /= np.sqrt((ir**2).sum())
        f = np.fft.rfftfreq(n, 1 / SR)
        out.append(np.fft.irfft(np.fft.rfft(ch) * np.fft.rfft(ir) / (1 + (f / 3500) ** 2), n))
    return x + amount * np.array(out)


def add(mix, at, note, pan):
    i = (int(at * SR) + np.arange(len(note))) % mix.shape[1]
    np.add.at(mix[0], i, note * (1 - pan) ** 0.5)
    np.add.at(mix[1], i, note * pan**0.5)


def pad(n, length):
    t = np.arange(int((length + 1.5) * SR)) / SR
    env = np.minimum(1, t / 1.5) * np.minimum(1, (length + 1.5 - t) / 1.5)
    return env * sum(np.sin(2 * np.pi * hz(n) * k * d * t) / k**2.2 for k in (1, 2, 3) for d in (0.998, 1.002)) / 3


def pluck(n, decay=5.0):
    t = np.arange(int(1.4 * SR)) / SR
    return np.minimum(1, t / 0.004) * np.exp(-decay * t) * (np.sin(2 * np.pi * hz(n) * t) + 0.35 * np.sin(4 * np.pi * hz(n) * t) * np.exp(-6 * t))


def kick():
    t = np.arange(int(0.35 * SR)) / SR
    return np.exp(-14 * t) * np.sin(2 * np.pi * (48 * t + 60 * (1 - np.exp(-28 * t)) / 28))


def track(chords, beat, bars, pattern, padding, drums, decay):
    length = beat * 4
    mix = np.zeros((2, int(bars * length * SR)))
    for b in range(bars):
        c = chords[b % len(chords)]
        for i, n in enumerate(c):
            add(mix, b * length, padding * pad(n, length), 0.3 + 0.4 * i / (len(c) - 1))
        add(mix, b * length, padding * 1.2 * pad(c[0] - 12, length), 0.5)
        for k, p in enumerate(pattern):
            if p is not None:
                add(mix, b * length + k * beat / 2, 0.22 * pluck(c[p % len(c)] + 12 * (1 + p // len(c)), decay), 0.35 + 0.3 * (k % 2))
        if drums:
            for k in range(4):
                add(mix, (b * 4 + k) * beat, drums * kick(), 0.5)
    mix = tail(mix, 2.2, 0.5)
    return mix / np.abs(mix).max() * 0.8


tracks = {
    "track-calm": track([(57, 60, 64, 67), (53, 57, 60, 64), (48, 55, 60, 64), (55, 59, 62, 66)], 60 / 66, 16, [0, None, 2, None, 3, None, 5, None], 0.3, 0, 4),
    "track-bright": track([(48, 55, 60, 64), (55, 59, 62, 67), (57, 60, 64, 69), (53, 57, 60, 65)], 60 / 108, 28, [0, 2, 3, 2, 4, 2, 3, 5], 0.16, 0.45, 7),
    "track-focus": track([(50, 57, 60, 65), (48, 55, 60, 64), (46, 53, 58, 62), (48, 55, 58, 64)], 60 / 90, 24, [0, None, 1, 2, None, 1, 3, None], 0.24, 0.3, 8),
}
for name, x in tracks.items():
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "f32le", "-ar", str(SR), "-ac", "2", "-i", "-", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", f"{sys.argv[1]}/{name}.m4a"], input=x.T.astype(np.float32).tobytes(), check=True)
