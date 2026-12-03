"""Original 20 s score for the SaveEZ promo, synthesised from scratch (no samples, no licences).

120 BPM (one beat = 0.5 s). Chord changes land on the video's scene cuts:
  0.0 Dmaj9 (logo)  3.5 Bm9 (pick a token)  7.5 Gmaj9 (dot grid)  11.5 Em9 (vault)
  14.5 Asus4 -> A (there is more)  17.5 Dmaj9 (end card)
Plucks mark on-screen events (headline, ticker chips, SPY pick, each dot, each feature row).
Writes music.wav (48 kHz, 16-bit stereo) and music.f32 (raw float32 interleaved stereo).
"""
import numpy as np, wave, sys

SR = 48000
DUR = 20.0
N = int(SR * DUR)
rng = np.random.default_rng(7)
L = np.zeros(N); R = np.zeros(N)

def midi(m): return 440.0 * 2 ** ((m - 69) / 12)
def tt(n): return np.arange(n) / SR

def add(sig, start, pan=0.0, gain=1.0):
    i = int(start * SR)
    if i >= N: return
    sig = sig[: N - i] * gain
    l = np.cos((pan + 1) * np.pi / 4); r = np.sin((pan + 1) * np.pi / 4)
    L[i:i + len(sig)] += sig * l * 1.4142
    R[i:i + len(sig)] += sig * r * 1.4142

def env_adsr(n, a, d, s, rel, total):
    t = tt(n); e = np.ones(n) * s
    e[t < a] = t[t < a] / a
    m = (t >= a) & (t < a + d); e[m] = 1 - (1 - s) * (t[m] - a) / d
    e[t > total - rel] *= np.clip((total - t[t > total - rel]) / rel, 0, 1)
    return e

def soft_saw(f, n, bright=2200.0, detune=0.0):
    t = tt(n); out = np.zeros(n)
    ph = rng.uniform(0, 2 * np.pi)
    k = 1
    while f * k < 9000:
        out += np.sin(2 * np.pi * f * (1 + detune) * k * t + ph * k) / k * np.exp(-f * k / bright)
        k += 1
    return out

def pad(notes, start, length, gain=0.06):
    n = int((length + 1.2) * SR)
    e = env_adsr(n, 0.7, 0.8, 0.85, 1.2, length + 1.2)
    for j, m in enumerate(notes):
        f = midi(m)
        v = soft_saw(f, n, 1600, -0.0025) + soft_saw(f, n, 1600, 0.0025)
        # slow tremolo-free swell, a hint of motion
        v *= 1 + 0.06 * np.sin(2 * np.pi * 0.23 * tt(n) + j)
        add(v * e, start, pan=(-0.5 + j / max(1, len(notes) - 1)) * 0.8, gain=gain / len(notes) * 2.2)

def pluck(m, start, gain=0.16, pan=0.0, decay=0.42):
    n = int(2.0 * SR); t = tt(n); f = midi(m)
    mod = 1.1 * np.exp(-t / 0.09) * np.sin(2 * np.pi * 2 * f * t)
    v = np.sin(2 * np.pi * f * t + mod) * np.exp(-t / decay) + 0.25 * np.sin(2 * np.pi * 2 * f * t) * np.exp(-t / (decay * 0.5))
    v *= np.clip(t / 0.003, 0, 1)
    add(v, start, pan, gain)

def bell(m, start, gain=0.12, pan=0.0):
    n = int(3.5 * SR); t = tt(n); f = midi(m)
    mod = 2.2 * np.exp(-t / 0.6) * np.sin(2 * np.pi * 3.5 * f * t)
    v = np.sin(2 * np.pi * f * t + mod) * np.exp(-t / 1.4) * np.clip(t / 0.004, 0, 1)
    add(v, start, pan, gain)

def kick(start, gain=0.5):
    n = int(0.45 * SR); t = tt(n)
    f = 46 + 70 * np.exp(-t / 0.035)
    v = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t / 0.16) * np.clip(t / 0.002, 0, 1)
    add(v, start, 0, gain)

def shaker(start, gain=0.05, pan=0.0):
    n = int(0.09 * SR); t = tt(n)
    w = rng.standard_normal(n); w = np.diff(np.concatenate([[0], w]))  # tilt towards highs
    v = w * np.exp(-t / 0.022) * np.clip(t / 0.004, 0, 1)
    add(v, start, pan, gain)

def sub(m, start, length, gain=0.16):
    n = int((length + 0.1) * SR); t = tt(n)
    v = np.sin(2 * np.pi * midi(m) * t) * env_adsr(n, 0.02, 0.2, 0.8, 0.15, length + 0.1)
    add(v, start, 0, gain)

def swell(start, length, gain=0.05):
    n = int(length * SR); t = tt(n)
    w = rng.standard_normal(n)
    # smooth with a moving average for a soft air sound, rising in level
    k = 24; w = np.convolve(w, np.ones(k) / k, mode="same")
    v = w * (t / length) ** 2
    add(v, start, 0, gain * 3)

# ---- Harmony (one chord per scene) ----
D9 = [50, 57, 62, 64, 66, 69]       # D A D E F# A
Bm9 = [47, 54, 57, 61, 62, 66]      # B F# A C# D F#
G9 = [43, 50, 54, 57, 59, 62]       # G D F# A B D  (Gmaj9 colour)
Em9 = [40, 47, 50, 54, 55, 59]      # E B D F# G B
Asus = [45, 52, 57, 59, 62, 64]     # A E A B D E
A = [45, 52, 57, 61, 64]            # A E A C# E
scenes = [(0.0, 3.5, D9), (3.5, 4.0, Bm9), (7.5, 4.0, G9), (11.5, 3.0, Em9), (14.5, 1.5, Asus), (16.0, 1.5, A), (17.5, 2.5, D9)]
for s, ln, ch in scenes:
    pad(ch, s, ln, gain=0.095 if s < 17.5 else 0.1)

# ---- Bass (sub) on the groove sections ----
roots = {3.5: 35, 7.5: 31, 11.5: 28, 14.5: 33, 16.0: 33}
for s, ln, ch in scenes[1:6]:
    r = roots[s]; b = s
    while b < s + ln - 0.01:
        sub(r + 12, b, 0.42, gain=0.1)
        b += 1.0
sub(38, 17.5, 2.3, gain=0.12)

# ---- Groove: soft kick on beats 1 and 3, shaker on eighths (scenes 2 to 5) ----
b = 3.5
while b < 17.49:
    beat = round((b - 3.5) / 0.5)
    if beat % 2 == 0: kick(b, gain=0.2)
    shaker(b, 0.018, -0.3); shaker(b + 0.25, 0.026, 0.3)
    b += 0.5
# lift into the vault and the end card
swell(11.0, 0.5, 0.045); swell(17.0, 0.5, 0.05)

# ---- Event plucks, tied to what appears on screen ----
bell(74, 0.0, 0.10, -0.1); bell(81, 0.0, 0.05, 0.25)          # logo on screen from frame 0
pluck(78, 0.5, 0.11, 0.2); pluck(81, 0.75, 0.08, -0.2)        # headline rises
for i, m in enumerate([66, 69, 71, 73, 74]):                   # five ticker chips, sixteenths
    pluck(m, 4.0 + i * 0.125, 0.09, -0.4 + i * 0.2, 0.3)
pluck(78, 5.0, 0.14, 0.1); pluck(85, 5.0, 0.05, 0.1)           # SPY picked
pluck(71, 5.5, 0.08, -0.2); pluck(74, 6.0, 0.09, 0.2)          # amount, plan pill
dot_notes = [62, 66, 69, 71, 74, 78, 79, 81, 83, 86, 90, 91]   # G major-ish climb, one per dot
for i, m in enumerate(dot_notes):                              # dots fill at 8.25 + i*0.25
    pluck(m - 12 if i < 3 else m - 12, 8.25 + i * 0.25, 0.085 + 0.004 * i, -0.35 + 0.06 * i, 0.32)
pluck(71, 11.5, 0.12, 0.0, 0.6); pluck(64, 11.5, 0.1, 0.0, 0.8)  # vault appears
pluck(76, 12.0, 0.08, -0.2); pluck(79, 12.5, 0.08, 0.2)
for i, m in enumerate([76, 81, 83]):                           # three feature rows
    pluck(m, 15.0 + i * 0.5, 0.1, (-0.3, 0.0, 0.3)[i])
bell(74, 17.5, 0.11, -0.1); bell(78, 17.5, 0.05, 0.2); bell(81, 18.0, 0.06, 0.15)  # end card
pluck(86, 18.5, 0.05, 0.3, 0.9)

# ---- Reverb: decorrelated noise impulse responses, 2.2 s ----
def reverb(x, seed):
    g = np.random.default_rng(seed)
    n = int(2.2 * SR); t = tt(n)
    ir = g.standard_normal(n) * np.exp(-t / 0.55)
    ir = np.convolve(ir, np.ones(6) / 6, mode="same")  # darker tail
    ir[: int(0.012 * SR)] = 0
    ir /= np.sqrt(np.sum(ir ** 2))
    m = 1 << int(np.ceil(np.log2(len(x) + n)))
    y = np.fft.irfft(np.fft.rfft(x, m) * np.fft.rfft(ir, m), m)[: len(x)]
    return y

wetL, wetR = reverb(L, 11), reverb(R, 12)
outL = L + 0.32 * wetL; outR = R + 0.32 * wetR

# ---- Master: gentle glue, fades, peak at -1 dBFS ----
mix = np.stack([outL, outR], 1)
mix = np.tanh(mix * 1.6) / 1.6
t = tt(N)
fade = np.clip(t / 0.02, 0, 1) * np.clip((DUR - t) / 1.4, 0, 1) ** 1.5
mix *= fade[:, None]
peak = np.max(np.abs(mix)); mix *= (10 ** (-1 / 20)) / peak
rms = np.sqrt(np.mean(mix ** 2))
print(f"peak -1.0 dBFS, rms {20*np.log10(rms):.1f} dBFS")

mix.astype("<f4").tofile("music.f32")
pcm = (np.clip(mix, -1, 1) * 32767).astype("<i2")
with wave.open("music.wav", "wb") as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes(pcm.tobytes())
print("wrote music.wav", len(pcm) / SR, "s")
