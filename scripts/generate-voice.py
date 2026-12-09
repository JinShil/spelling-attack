"""Render the mission cues for GitHub Pages with a local Kokoro v1.0 model."""

import argparse
import json
from pathlib import Path
import subprocess
import wave

import numpy as np
from kokoro_onnx import Kokoro


ROOT = Path(__file__).resolve().parents[1]
VOICE = "am_michael"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("model", type=Path, help="Path to kokoro-v1.0.onnx")
    parser.add_argument("voices", type=Path, help="Path to voices-v1.0.bin")
    args = parser.parse_args()
    manifest = subprocess.check_output(
        ["node", "--experimental-strip-types", "--input-type=module", "-e",
         "import { WORDS, cueFor } from './src/game.ts'; "
         "console.log(JSON.stringify(WORDS.map((word, id) => [word, cueFor(id)])));"],
        cwd=ROOT, text=True,
    )
    model = Kokoro(str(args.model), str(args.voices))
    output = ROOT / "public" / "voice"
    output.mkdir(exist_ok=True)
    for word, cue in json.loads(manifest):
        text = cue[0].upper() + cue[1:].rstrip(".") + "."
        samples, rate = model.create(text, voice=VOICE, speed=0.9, lang="en-us")
        peak = np.max(np.abs(samples), initial=0)
        if not np.isfinite(peak) or peak < 0.005:
            raise ValueError(f"Empty or invalid recording for {word}")
        # Even out the recording levels and keep some headroom for the laser effects.
        samples = samples * (0.86 / peak)
        pcm = np.rint(samples * 32767).astype("<i2")
        path = output / f"{word}.wav"
        with wave.open(str(path), "wb") as clip:
            clip.setparams((1, 2, rate, 0, "NONE", "not compressed"))
            clip.writeframes(pcm.tobytes())
        print(f"{path.name}  {len(pcm) / rate:.2f}s", flush=True)


if __name__ == "__main__":
    main()
