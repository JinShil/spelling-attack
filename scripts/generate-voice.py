"""Render the mission cues as mono MP3 files with local Piper and FFmpeg."""

import argparse
import io
import json
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import wave

import onnxruntime
from piper_tts import PiperVoice, SynthesisConfig


ROOT = Path(__file__).resolve().parents[1]
SPEAKER = "p2531"  # LibriTTS reader Greg Weeks


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("model", type=Path, help="Path to en_US-libritts-high.onnx, beside its .onnx.json config")
    parser.add_argument("--ffmpeg", default="ffmpeg", help="FFmpeg executable with libmp3lame")
    args = parser.parse_args()
    manifest = subprocess.check_output(
        ["node", "--experimental-strip-types", "--input-type=module", "-e",
         "import { WORDS, cueFor } from './src/game.ts'; "
         "console.log(JSON.stringify(WORDS.map((word, id) => [word, cueFor(id)])));"],
        cwd=ROOT, text=True,
    )
    onnxruntime.set_seed(478)
    voice = PiperVoice.load(args.model)
    settings = SynthesisConfig(
        speaker_id=voice.config.speaker_id_map[SPEAKER],
        length_scale=1.16,
        noise_scale=0.35,
        noise_w_scale=0.2,
        volume=0.84,
        sentence_silence=0.18,
    )
    output = ROOT / "public" / "voice"
    output.mkdir(exist_ok=True)
    with TemporaryDirectory(dir=output.parent) as staging:
        clips = []
        for word, cue in json.loads(manifest):
            text = cue[0].upper() + cue[1:]
            if not text.endswith((".", "!", "?")):
                text += "."
            master = io.BytesIO()
            with wave.open(master, "wb") as clip:
                voice.synthesize_wav(text, clip, settings)
            path = Path(staging) / f"{word}.mp3"
            subprocess.run(
                [args.ffmpeg, "-hide_banner", "-loglevel", "error", "-f", "wav", "-i", "pipe:0",
                 "-ac", "1", "-c:a", "libmp3lame", "-b:a", "64k", str(path)],
                input=master.getvalue(), check=True,
            )
            clips.append(path)
        for clip in clips:
            clip.replace(output / clip.name)
            print(f"{clip.name}  {(output / clip.name).stat().st_size} bytes")


if __name__ == "__main__":
    main()
