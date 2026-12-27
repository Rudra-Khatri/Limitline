"""Build the GT3 pack with Python 3, numpy and FFmpeg (libvorbis)."""
import hashlib
import json
import re
import subprocess
import tempfile
import urllib.request
from pathlib import Path

import numpy as np

OUTPUT = Path(__file__).resolve().parents[1] / "public/audio/gt3"
RATE = 48000
LENGTH = round(3.12 * RATE)  # integer four-stroke cycles at all five reference speeds
FADE = round(.24 * RATE)
TIME = np.arange(LENGTH + FADE) / RATE
TAU = 2 * np.pi
SITE = "https://opengameart.org"
PAGE = SITE + "/content/racing-car-engine-sound-loops"
# Audited direct files only. Measured dominant frequencies, not claimed source RPM.
BANDS = {
    "engine_idle": (1200, "loop_0.wav", 43, "69d74b106509037ce547429e4c3f9ae906b0fffe88d0bb8b3b5a8b0cfc239048"),
    "engine_low": (3000, "loop_2_0.wav", 60, "e26bef6f1804670aba02b6b9a8c5485cf05a6a1e902a5a50c098230ace49967f"),
    "engine_mid": (5500, "loop_3_0.wav", 70, "015aee5cd2dec394b28ff0994360c780cfbe29c3cddfb16dba8df81b4a68eea2"),
    "engine_high": (8000, "loop_5_0.wav", 80, "e0c65476764931770e46308dec744a196d8ecf996f8c7675f125805d28609b34"),
}
# Search for direct alternatives too. New assets require a reviewed match before use.
SEARCHES = ("car+engine", "overrun+engine", "gearbox+whine", "tire+skid", "kerb+rumble", "gear+shift")


def fetch(url):
    with urllib.request.urlopen(url, timeout=8) as response:
        if response.url != url:
            raise ValueError("Unexpected redirect")
        data = response.read(1_000_001)
        if len(data) > 1_000_000:
            raise ValueError("Source exceeds 1 MB")
        return data


def search():
    for query in SEARCHES:
        try:
            html = fetch(SITE + "/art-search-advanced?keys=" + query).decode()
            hits = re.findall('href="/content/([^"]+)"', html)
            print(query, [hit for hit in hits if hit != "faq"][:4])
        except (OSError, ValueError) as error:
            print(query, error)
    try:
        page = fetch(PAGE).decode()
        licenses = re.findall("class='license-name'>([^<]+)", page)
        if licenses == ["CC0"] and "creativecommons.org/publicdomain/zero/1.0/" in page:
            return set(re.findall('href="(https://opengameart.org/sites/default/files/[^"/]+[.]wav)"', page))
    except (OSError, ValueError) as error:
        print(error)
    return set()


def ffmpeg(data, *args):
    return subprocess.run(["ffmpeg", "-v", "error", "-nostdin", *args],
                          input=data, stdout=subprocess.PIPE, check=True).stdout


def unit(x):
    x = x - x.mean()
    return x / max(1e-8, np.sqrt(np.mean(x*x)))


def wrap(x, fade):
    # Overlap tail with head, then rotate the splice into the loop interior.
    weight = .5 - .5 * np.cos(np.linspace(0, np.pi, fade))
    joint = x[-fade:] * (1 - weight) + x[:fade] * weight
    return np.roll(np.concatenate((joint, x[fade:-fade])), len(x) // 3)


def texture(url, digest, rpm, hz):
    data = fetch(url)
    if hashlib.sha256(data).hexdigest() != digest:
        raise ValueError("Unreviewed WAV revision")
    raw = ffmpeg(data, "-f", "wav", "-i", "-", "-ac", "1", "-ar", str(RATE), "-f", "f32le", "-")
    x = wrap(np.frombuffer(raw, "<f4"), RATE // 20)
    # Align the bass to a crank order without extreme time stretching.
    order = round(hz * 120 / rpm)
    index = TIME * RATE * (order * rpm / 120) / hz
    return unit(np.interp(index, np.arange(len(x)), x, period=len(x)))


def band(x, center, width):
    frequencies = np.fft.rfftfreq(len(x), 1 / RATE)
    response = 1 / (1 + ((frequencies - center) / width) ** 2)
    return unit(np.fft.irfft(np.fft.rfft(x) * response, n=len(x)))


def engine(rpm, rng, overrun=False):
    # Cross-plane V8, firing order 1-8-4-3-6-5-7-2. Stagger the two headers.
    pulses = np.zeros_like(TIME)
    spacing = RATE * 15 / rpm
    jitter = .045 if rpm == 1200 else .011
    for i in range(int(len(TIME) / spacing)):
        cylinder = (1, 8, 4, 3, 6, 5, 7, 2)[i % 8]
        bank = cylinder % 2
        sample = round((i + .15 + .21 * bank + jitter * rng.normal()) * spacing)
        strength = (1 - .35 * bank) * rng.uniform(.83, 1.17)
        if overrun and rng.random() < .32:
            strength *= .14
        pulses[sample] += strength
    pressure = np.convolve(pulses, np.exp(-np.arange(180) / 28), mode="full")[:len(TIME)]
    intake = band(pressure, 920 + .1 * rpm, 480)
    body = band(pressure, 165 + .03 * rpm, 155)
    hiss = band(rng.normal(size=len(TIME)), 1900, 1400)
    rasp = (.08 if overrun else .16 + rpm / 30000) * intake
    return unit(np.tanh(.78 * body + rasp + .11 * hiss * np.abs(body)) + .3 * band(pressure, 105, 75))


def mechanical(name, rng):
    t = TIME
    noise = rng.normal(size=len(t))
    if name == "trans_whine":
        phase = TAU * 1050 * t + .16 * np.sin(TAU * 43 * t)
        return np.sin(phase) + .24 * np.sin(2 * phase) + .1 * np.sin(3 * phase) + .06 * band(noise, 990, 180)
    if name == "tyre_scrub":
        flutter = band(noise, 12, 7)
        phase = TAU * np.cumsum(1340 + 57 * flutter) / RATE
        return band(noise, 670, 510) + .52 * band(noise, 1720, 185) + .54 * np.sin(phase)
    if name == "kerb_rumble":
        cycle = (t * 50) % 1
        strike = np.exp(-5 * cycle) * (1 - np.exp(-60 * cycle))
        return np.tanh((.36 + strike) * (band(noise, 85, 50) + .36 * band(noise, 315, 110)) + 1.2 * strike)
    # Dog engagement, gearbox ring and a delayed exhaust report with a short reflection tail.
    pop = np.maximum(0, t - .037)
    thump = np.sin(TAU * (72 * t + 2 * (1 - np.exp(-65 * t)))) * np.exp(-32 * t)
    ring = (.3 * noise + .23 * np.sin(TAU * 1170 * t)) * np.exp(-84 * t)
    bark = (np.sin(TAU * 104 * pop) + .5 * noise) * np.exp(-27 * pop) * (pop > 0)
    tail = .08 * band(noise, 240, 150) * np.exp(-5 * t)
    return ((thump + ring + .7 * bark + tail) * np.minimum(1, t * 1800))[:2 * RATE]


def main():
    links = search()
    manifest = {}
    OUTPUT.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=OUTPUT.parent) as temp:
        folder = Path(temp)
        for i, name in enumerate((*BANDS, "engine_off", "trans_whine", "tyre_scrub", "kerb_rumble", "shift_clunk")):
            rng = np.random.default_rng(317 + i)
            credit = {"sourceUrl": None, "license": "procedural-dsp-original"}
            if name in BANDS:
                rpm, file, hz, digest = BANDS[name]
                signal = engine(rpm, rng)
                url = SITE + "/sites/default/files/" + file
                if url in links:
                    try:
                        signal += .52 * texture(url, digest, rpm, hz)
                        credit = {"sourceUrl": url, "license": "CC0-1.0", "licensePage": PAGE,
                                  "processing": "Retuned and mixed with original V8 synthesis"}
                    except (OSError, ValueError, subprocess.CalledProcessError) as error:
                        print(name, error)
            elif name == "engine_off":
                signal = engine(5500, rng, overrun=True)
            else:
                signal = mechanical(name, rng)
            if name != "shift_clunk":
                signal = wrap(signal, FADE)
            signal = unit(signal)
            if name != "shift_clunk":
                # Put a quiet zero crossing at the Vorbis packet boundary. Ease
                # the final millisecond to zero to suppress codec edge ringing.
                crossing = np.argmin(np.abs(signal) + np.abs(np.roll(signal, 1)))
                signal = np.roll(signal, -crossing)
                ramp = np.sin(np.linspace(0, np.pi / 2, RATE // 1000)) ** 2
                signal[:len(ramp)] *= ramp
                signal[-len(ramp):] *= ramp[::-1]
            signal *= min(.155, .78 / np.max(np.abs(signal)))
            path = folder / (name + ".ogg")
            ffmpeg(signal.astype("<f4").tobytes(), "-f", "f32le", "-ar", str(RATE), "-ac", "1",
                   "-i", "-", "-c:a", "libvorbis", "-b:a", "128k", str(path))
            manifest[path.name] = {**credit, "sizeBytes": path.stat().st_size}
        metadata = json.dumps(manifest, indent=2) + "\n"
        (folder / "LICENSES.json").write_text(metadata)
        size = sum(path.stat().st_size for path in folder.iterdir())
        if size >= 3_000_000:
            raise ValueError("Pack exceeds 3 MB")
        for path in folder.iterdir():
            path.replace(OUTPUT / path.name)
        print(metadata, size, "bytes")


if __name__ == "__main__":
    main()
