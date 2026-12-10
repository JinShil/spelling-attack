"""Render the mission cues as 24 kHz mono WAV with Qwen3-TTS."""

import argparse
import json
import math
import os
from pathlib import Path
import struct
import subprocess
from tempfile import TemporaryDirectory
import wave

import numpy as np
from parselmouth import Sound
from parselmouth.praat import call


ROOT = Path(__file__).resolve().parents[1]
PITCH_CENTER_HZ = 162.0
TAKE_SEEDS = {
    "bed": 378, "bird": 378, "cat": 378, "cup": 378,
    "duck": 2019, "hat": 16, "lamp": 812, "map": 16,
}
# Each cutoff preserves the original pronunciation and ends in the silence
# before the next sentence.
FIRST_WORD_TAKES = {
    "nest": ("Nest. A bird builds a nest.", 1.00),
    "pen": ("Pen. Write with a pen.", 0.90),
    "sun": ("Sun. The sun lights the sky.", 1.15),
}


def match_volume(path, end_seconds=None):
    with wave.open(str(path), "rb") as recording:
        params = recording.getparams()
        if (params.nchannels, params.sampwidth, params.framerate) != (1, 2, 24000):
            raise ValueError(f"{path.name} must be 24 kHz mono PCM16")
        samples = [sample for (sample,) in struct.iter_unpack("<h", recording.readframes(params.nframes))]
    peak = max(map(abs, samples), default=0)
    if peak == 0:
        raise ValueError(f"{path.name} contains no audio")
    rms = math.sqrt(sum(sample * sample for sample in samples) / len(samples))
    # Use one gain per recording to even out playback volume and leave peak headroom.
    gain = min(3100 / rms, 27800 / peak)
    if end_seconds is not None:
        samples = samples[:round(end_seconds * params.framerate)]
    leveled = struct.pack(f"<{len(samples)}h", *(round(sample * gain) for sample in samples))
    with wave.open(str(path), "wb") as recording:
        recording.setparams(params)
        recording.writeframes(leveled)


def match_intonation(path: Path) -> None:
    source = Sound(str(path))
    manipulation = call(source, "To Manipulation", 0.01, 70, 420)
    original = call(manipulation, "Extract pitch tier")
    count = call(original, "Get number of points")
    if count < 2:
        raise ValueError(f"Could not measure the voice pitch in {path.name}")

    start = call(original, "Get time from index", 1)
    end = call(original, "Get time from index", count)
    target = call("Create PitchTier", path.stem, source.xmin, source.xmax)
    for index in range(1, count + 1):
        time = call(original, "Get time from index", index)
        pitch = call(original, "Get value at index", index)
        progress = (time - start) / (end - start)
        # A steady opening and a small fall, with some of the original pitch movement.
        goal = 1.3 - 3.0 * progress**1.3
        original_offset = 12 * math.log2(pitch / PITCH_CENTER_HZ)
        shift = max(-9.5, min(9.5, 0.87 * (goal - original_offset)))
        call(target, "Add point", time, pitch * 2 ** (shift / 12))

    call([target, manipulation], "Replace pitch tier")
    adjusted = call(manipulation, "Get resynthesis (overlap-add)")
    adjusted.values[:] *= min(
        np.linalg.norm(source.values) / np.linalg.norm(adjusted.values),
        0.85 / np.abs(adjusted.values).max(),
    )
    adjusted.save(str(path), "WAV")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("model", type=Path, help="Path to the Qwen3-TTS 0.6B CustomVoice Q8_0 GGUF for speech.cpp")
    parser.add_argument("--speech", default="speech", help="Path to the speech.cpp executable")
    args = parser.parse_args()
    if not args.model.is_file():
        parser.error(f"Model file does not exist: {args.model}")
    manifest = subprocess.check_output(
        ["node", "--experimental-strip-types", "--input-type=module", "-e",
         "import { WORDS } from './src/game.ts'; console.log(JSON.stringify(WORDS));"],
        cwd=ROOT, text=True,
    )
    output = ROOT / "public" / "voice"
    output.mkdir(exist_ok=True)
    threads = str(min(8, os.cpu_count() or 1))
    with TemporaryDirectory(dir=ROOT) as staging:
        staging = Path(staging)
        clips = []
        for word in json.loads(manifest):
            text, end_seconds = FIRST_WORD_TAKES.get(word, (word.capitalize() + ".", None))
            path = staging / f"{word}.wav"
            subprocess.run(
                [args.speech, "tts", str(args.model), "--device", "cpu", "--threads", threads,
                 "--voice", "aiden", "--language", "en", "--seed", str(TAKE_SEEDS.get(word, 478)),
                 "--temperature", "0.65", "-o", str(path), text],
                check=True,
            )
            match_volume(path, end_seconds)
            match_intonation(path)
            clips.append(path)
        for clip in clips:
            clip.replace(output / clip.name)
            print(f"{clip.name}  {(output / clip.name).stat().st_size} bytes")


if __name__ == "__main__":
    main()
