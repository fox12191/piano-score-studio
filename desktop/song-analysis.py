"""Local song analysis. The input is stereo, 44.1 kHz float32 PCM from the desktop decoder."""

# Spleeter STFT/mask inference is adapted from Brendan Fitzpatrick's
# madewith-bestpractice/spleeter-4stems-onnx (Apache-2.0), modified for tiled
# inference and mono analysis. Its NOTICE and the Deezer model attribution
# are included with the model files.

import json
import sys
from pathlib import Path

import librosa
import numpy as np
import onnxruntime as ort
from scipy import fft, ndimage, optimize, signal
from swift_f0 import SwiftF0


RATE = 44100
ANALYSIS_RATE = RATE // 2
HOP = 512
STEMS = ("vocals", "drums", "bass", "other")
CHORDS = {
    "major": (0, 4, 7),
    "minor": (0, 3, 7),
    "dominant": (0, 4, 7, 10),
    "major-seventh": (0, 4, 7, 11),
    "minor-seventh": (0, 3, 7, 10),
    "diminished": (0, 3, 6),
    "suspended-fourth": (0, 5, 7),
}
MAJOR_FIFTHS = (0, -5, 2, -3, 4, -1, 6, 1, -4, 3, -2, 5)
SCALES = ((0, 2, 4, 5, 7, 9, 11), (0, 2, 3, 5, 7, 8, 10))
KEY_PROFILES = (
    (6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88),
    (6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17),
)


def report(**data):
    print(json.dumps(data, ensure_ascii=False, allow_nan=False), flush=True)


def separate(wave, models):
    # Spleeter 4stems ONNX uses a periodic Hann, 4096/1024 STFT and 512-frame tiles.
    n_fft, hop, tile, bins = 4096, 1024, 512, 1024
    pad = n_fft - hop
    frames = (pad + len(wave) + hop - 1) // hop
    length = (frames - 1) * hop + n_fft
    padded = np.zeros((2, length), dtype=np.float32)
    padded[:, pad:pad + len(wave)] = wave.T
    window = signal.windows.hann(n_fft, sym=False).astype(np.float32)
    window_energy = window ** 2
    weight = np.zeros(length, dtype=np.float32)
    output = np.zeros((len(STEMS), length), dtype=np.float32)
    options = ort.SessionOptions()
    options.intra_op_num_threads = 4
    options.inter_op_num_threads = 1
    options.add_session_config_entry("session.intra_op.allow_spinning", "0")
    sessions = [
        ort.InferenceSession(str(models / f"{stem}.onnx"), sess_options=options, providers=["CPUExecutionProvider"])
        for stem in STEMS
    ]
    for start in range(0, frames, tile):
        count = min(tile, frames - start)
        offset = start * hop
        block = padded[:, offset:offset + (count - 1) * hop + n_fft]
        samples = np.lib.stride_tricks.sliding_window_view(block, n_fft, axis=-1)[:, ::hop]
        spectrum = fft.rfft(samples * window, axis=-1, workers=2)
        magnitudes = np.zeros((2, 1, tile, bins), dtype=np.float32)
        magnitudes[:, 0, :count] = np.abs(spectrum[:, :, :bins])
        power = [model.run(["y"], {"x": magnitudes})[0][:, 0, :count] ** 2 for model in sessions]
        total = sum(power) + 1e-10
        for index, estimate in enumerate(power):
            mask = (estimate + 1e-10 / len(STEMS)) / total
            # Above the model's band, use the mean mask. The four masks sum to one.
            masked = spectrum.copy()
            masked[:, :, :bins] *= mask
            masked[:, :, bins:] *= mask.mean(axis=-1, keepdims=True)
            recovered = fft.irfft(masked.mean(axis=0), n=n_fft, axis=-1, workers=2) * window
            for i, frame in enumerate(recovered):
                at = offset + i * hop
                output[index, at:at + n_fft] += frame
        for i in range(count):
            at = offset + i * hop
            weight[at:at + n_fft] += window_energy
        report(stage="separate", progress=0.06 + 0.52 * (start + count) / frames)
    region = slice(pad, pad + len(wave))
    return output[:, region] / np.maximum(weight[region], 1e-8)


def runs(values):
    edges = np.r_[0, np.flatnonzero(values[1:] != values[:-1]) + 1, len(values)]
    return zip(edges[:-1], edges[1:])


def vocal_notes(vocals, backing):
    detector = SwiftF0(fmin=65, fmax=1100)
    result = detector.detect_from_array(vocals, RATE)
    times = result.timestamps
    pitches = result.pitch_hz
    confidence = result.confidence
    vocal_rms = ndimage.uniform_filter1d(vocals ** 2, size=2048)
    mix_rms = ndimage.uniform_filter1d(backing ** 2, size=2048)
    positions = np.clip(np.rint(times * RATE).astype(int), 0, len(vocals) - 1)
    vocal_level = np.sqrt(np.maximum(0, vocal_rms[positions]))
    backing_level = np.sqrt(np.maximum(0, mix_rms[positions]))
    peak = np.quantile(vocal_level, .95)
    valid = (confidence >= .55) & (pitches > 0) & (vocal_level >= max(.0016, .09 * peak))
    valid &= (vocal_level >= .13 * backing_level) | (confidence > .84)
    if not np.any(valid):
        return []
    midi = 69 + 12 * np.log2(np.maximum(pitches, 1) / 440)
    stable = np.abs(np.diff(midi, prepend=midi[0])) < .3
    trusted = valid & stable & (vocal_level >= .32 * peak) & (confidence >= .65)
    if np.count_nonzero(trusted) > 20:
        order = np.argsort(midi[trusted])
        cumulative = np.cumsum((vocal_level[trusted] * confidence[trusted])[order] ** 2)
        register = midi[trusted][order[np.searchsorted(cumulative, cumulative[-1] / 2)]]
        valid &= (midi >= register - 13) & (midi <= register + 15)
    if not np.any(valid):
        return []
    steady = midi[valid & stable]
    tune = np.median(steady - np.rint(steady)) if len(steady) else 0
    midi = np.interp(times, times[valid], midi[valid] - tune)
    midi = ndimage.median_filter(midi, size=5, mode="nearest")
    chosen = np.where(valid, np.rint(midi).astype(int), -1)
    # Bridge very short consonants, octave jumps and vibrato crossings between stable pitches.
    for first, last in list(runs(chosen)):
        if first > 0 and last < len(chosen) and last - first <= 4 and chosen[first - 1] == chosen[last]:
            chosen[first:last] = chosen[first - 1]
        elif first > 0 and last < len(chosen) and last - first <= 7 and chosen[first] >= 0:
            before, after = chosen[first - 1], chosen[last]
            if before >= 0 and abs(chosen[first] - before) == 12 and after >= 0 and abs(before - after) <= 7:
                chosen[first:last] = before
    step = float(np.median(np.diff(times))) if len(times) > 1 else .016
    length = len(vocals) / RATE
    notes = []
    for first, last in runs(chosen):
        pitch = int(chosen[first])
        if pitch < 36 or pitch > 93 or (last - first) * step < .065:
            continue
        strength = float(np.median(confidence[first:last]))
        start = max(0, float(times[first]) - step / 2)
        end = min(length, float(times[last - 1]) + step / 2)
        if notes and notes[-1]["pitch"] == pitch and start - notes[-1]["end"] < .076:
            notes[-1]["end"] = end
        else:
            notes.append({"pitch": pitch, "start": start, "end": end, "confidence": strength})
    # Short, quiet fragments in isolation are often leaked instruments.
    phrases = []
    for note in notes:
        if not phrases or note["start"] - phrases[-1][-1]["end"] > .9:
            phrases.append([])
        phrases[-1].append(note)
    output = []
    for phrase in phrases:
        sung = sum(note["end"] - note["start"] for note in phrase)
        levels = [vocal_level[np.argmin(np.abs(times - (note["start"] + note["end"]) / 2))] for note in phrase]
        audible = np.median(levels) >= .22 * peak
        if audible and (sung >= .64 or (np.median(levels) >= .64 * peak and np.mean([note["confidence"] for note in phrase]) >= .70)):
            output.extend(phrase)
    return output


def rhythm(percussion, bass, other, duration, requested):
    rhythm_signal = percussion + .42 * bass + .14 * other
    onsets = librosa.onset.onset_strength(y=rhythm_signal, sr=ANALYSIS_RATE, hop_length=HOP, n_fft=2048)
    tempo, frames = librosa.beat.beat_track(onset_envelope=onsets, sr=ANALYSIS_RATE, hop_length=HOP,
                                          start_bpm=94, trim=False, bpm=requested or None)
    bpm = float(np.ravel(tempo)[0])
    if not requested and bpm >= 147:
        bpm /= 2
        _, frames = librosa.beat.beat_track(onset_envelope=onsets, sr=ANALYSIS_RATE, hop_length=HOP,
                                            trim=False, bpm=bpm)
    period = 60 / np.clip(bpm or 84, 40, 240)
    detected = librosa.frames_to_time(frames, sr=ANALYSIS_RATE, hop_length=HOP)
    if requested:
        period = 60 / requested
    elif len(detected) >= 4:
        intervals = np.diff(detected)
        matching = intervals[(intervals > .72 * period) & (intervals < 1.28 * period)]
        if len(matching) >= 3:
            period = float(np.mean(matching))
    first = float(detected[0]) if len(detected) else 0
    if requested and len(detected):
        angles = np.exp(2j * np.pi * detected / period)
        if abs(angles.mean()) > .25:
            first = float(np.angle(angles.mean()) * period / (2 * np.pi))
    start = first - np.ceil(first / period) * period
    grid = np.arange(start, duration + 1.5 * period, period)
    return int(np.clip(round(60 / period), 40, 240)), grid, onsets


def beat_vectors(audio, grid, tuning, low, high, octaves, bass=False):
    # Solve for fundamentals before folding octaves. Otherwise upper partials of
    # one strong bass note look like extra notes in the chord.
    bins_per_octave = 36
    bottom = 24
    count = bins_per_octave * octaves
    spectra = np.abs(librosa.cqt(y=audio, sr=ANALYSIS_RATE, hop_length=HOP,
                                fmin=librosa.midi_to_hz(bottom), n_bins=count,
                                bins_per_octave=bins_per_octave, tuning=3 * tuning))
    candidates = np.arange(low, high + 1)
    bins = np.arange(count)[:, None]
    center = 3 * (candidates - bottom)
    templates = np.zeros((count, len(candidates)))
    for harmonic, weight in enumerate((1.0, .46, .26, .16, .11, .08), start=1):
        partial = center + bins_per_octave * np.log2(harmonic)
        templates += weight * np.exp(-.5 * ((bins - partial) / 1.25) ** 2)
    templates /= np.linalg.norm(templates, axis=0)
    times = librosa.frames_to_time(np.arange(spectra.shape[1]), sr=ANALYSIS_RATE, hop_length=HOP)
    vectors = []
    for start, end in zip(grid[:-1], grid[1:]):
        lo, hi = np.searchsorted(times, (start + .10 * (end - start), end - .11 * (end - start)))
        if hi <= lo:
            vectors.append(np.zeros(12))
            continue
        band = spectra[:, lo:hi].mean(axis=1)
        band = np.maximum(0, band - .028 * band.max())
        weights, _ = optimize.nnls(templates, band)
        if bass:
            weights *= np.exp(-.026 * (candidates - low))
        vectors.append(np.bincount(candidates % 12, weights=weights ** 1.24, minlength=12))
    values = np.asarray(vectors)
    strength = values.sum(axis=1)
    return values / np.maximum(strength[:, None], 1e-9), strength


def chord_path(treble, bass, strength, key=None):
    choices = [(root, kind) for root in range(12) for kind in CHORDS]
    roots = np.asarray([root for root, _ in choices] + [-1])
    threshold = max(1e-6, .028 * np.quantile(strength, .85))
    scores = []
    for root, kind in choices:
        intervals = CHORDS[kind]
        tones = (root + np.asarray(intervals)) % 12
        coverage = treble[:, tones].sum(axis=1)
        third = treble[:, tones[1]]
        bass_fit = bass[:, root] + .42 * bass[:, tones[1]] + .42 * bass[:, tones[2]]
        score = coverage + .22 * np.sqrt(third) + .32 * bass_fit + .11 * treble[:, root]
        if len(tones) == 4:
            score -= .13 + .6 * np.maximum(0, .10 - treble[:, tones[3]])
        if kind == "diminished":
            score -= .06
        if kind == "suspended-fourth":
            score -= .10
        if key is not None:
            tonic, minor = key
            scale = {(tonic + pitch) % 12 for pitch in SCALES[minor]}
            # Allow the raised leading tone in minor and leave room for
            # secondary dominants when the acoustic evidence is strong.
            if minor and (root - tonic) % 12 == 7:
                scale.add((tonic + 11) % 12)
            score -= .13 * sum(tone not in scale for tone in tones)
        scores.append(np.where(strength >= threshold, score, -.4))
    scores.append(np.where(strength >= threshold, .54, 1.5))
    emissions = np.stack(scores, axis=1)
    transition = np.where(roots[:, None] == roots[None, :], -.12, -.22)
    np.fill_diagonal(transition, 0)
    previous = emissions[0]
    links = []
    for emission in emissions[1:]:
        paths = previous[:, None] + transition
        links.append(np.argmax(paths, axis=0))
        previous = emission + paths.max(axis=0)
    state = int(np.argmax(previous))
    path = [state]
    for link in reversed(links):
        state = int(link[state])
        path.append(state)
    return list(reversed(path)), choices


def chord_segments(path, choices, bass):
    chords = []
    for first, last in runs(np.asarray(path)):
        state = path[first]
        if state == len(choices):
            continue
        root, kind = choices[state]
        chord = {"from": int(first), "to": int(last), "root": root, "kind": kind}
        support = bass[first:last].mean(axis=0)
        bottom = int(np.argmax(support))
        if (last - first >= 2 and bottom != root and (bottom - root) % 12 in CHORDS[kind]
                and support[bottom] > .57 and support[root] < .15):
            chord["bass"] = bottom
        chords.append(chord)
    return chords


def find_key(treble, bass, chords):
    histogram = treble.mean(axis=0) + .28 * bass.mean(axis=0)
    if np.std(histogram) < 1e-5:
        return 0, 0
    best = (-np.inf, 0, 0)
    for mode, profile in enumerate(KEY_PROFILES):
        for root in range(12):
            score = np.corrcoef(histogram, np.roll(profile, root))[0, 1]
            scale = SCALES[mode]
            count = sum(chord["to"] - chord["from"] for chord in chords) or 1
            score += .16 * sum(chord["to"] - chord["from"] for chord in chords
                               if (chord["root"] - root) % 12 in scale) / count
            if chords and chords[-1]["root"] == root and chords[-1]["kind"].startswith("minor" if mode else "major"):
                score += .05
            cadences = sum(before["root"] == (root + 7) % 12 and before["kind"] in ("major", "dominant") and
                           current["root"] == root and current["kind"].startswith("minor" if mode else "major") and
                           before["to"] == current["from"] for before, current in zip(chords, chords[1:]))
            score += .19 * min(1, cadences / 4)
            best = max(best, (score, root, mode))
    _, root, mode = best
    return root, mode


def align_bars(grid, onsets, chords, meter):
    period = grid[1] - grid[0]
    accents = np.zeros(meter)
    counts = np.zeros(meter)
    for i, time in enumerate(grid[:-1]):
        frame = round(time * ANALYSIS_RATE / HOP)
        if frame < 0 or frame >= len(onsets):
            continue
        accents[i % meter] += np.max(onsets[max(0, frame - 2):frame + 3])
        counts[i % meter] += 1
    accents /= np.maximum(1, counts)
    accents /= max(1e-6, accents.max())
    for chord in chords:
        if chord["to"] - chord["from"] >= 2:
            accents[chord["from"] % meter] += .55
    shift = (-int(np.argmax(accents))) % meter
    for chord in chords:
        chord["from"] += shift
        chord["to"] += shift
    return np.r_[grid[0] - period * np.arange(shift, 0, -1), grid]


def analyse_stems(stems, requested, meter):
    vocals, drums, bass, other = stems
    duration = len(vocals) / RATE
    report(stage="melody", progress=.60)
    melody = vocal_notes(vocals, drums + bass + other)
    report(stage="rhythm", progress=.68)
    drums, bass, other = [signal.resample_poly(stem, 1, 2) for stem in (drums, bass, other)]
    bpm, grid, onsets = rhythm(drums, bass, other, duration, requested)
    report(stage="harmony", progress=.79)
    accompaniment = other + .13 * bass
    tuning = librosa.estimate_tuning(y=accompaniment, sr=ANALYSIS_RATE, n_fft=4096)
    top, energy = beat_vectors(accompaniment, grid, tuning, 36, 95, 7)
    bottom, _ = beat_vectors(bass, grid, tuning, 25, 60, 5, bass=True)
    path, choices = chord_path(top, bottom, energy)
    root, minor = find_key(top, bottom, chord_segments(path, choices, bottom))
    path, choices = chord_path(top, bottom, energy, key=(root, minor))
    chords = chord_segments(path, choices, bottom)
    fifths = MAJOR_FIFTHS[(root + 3 * minor) % 12]
    grid = align_bars(grid, onsets, chords, meter)
    return {
        "melody": melody, "chords": chords, "grid": grid.tolist(), "bpm": bpm,
        "fifths": fifths, "mode": "minor" if minor else "major", "meter": meter, "duration": duration,
    }


def analyse(wave, models, requested, meter):
    report(stage="separate", progress=.04)
    return analyse_stems(separate(wave, models), requested, meter)


if __name__ == "__main__":
    pcm, models, tempo, meter = sys.argv[1:]
    wave = np.fromfile(pcm, dtype="<f4").reshape(-1, 2)
    if not np.isfinite(wave).all() or np.max(np.abs(wave)) < .001:
        report(error="所选片段没有足够的音频信号，请调整起止时间。")
    else:
        report(result=analyse(wave, Path(models), int(tempo), int(meter)))
