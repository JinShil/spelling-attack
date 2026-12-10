"""Render the mission vocabulary to lossless WAVs during word list authoring."""

import argparse
import base64
from io import BytesIO
import json
import math
import os
from pathlib import Path
import re
import struct
import subprocess
from tempfile import TemporaryDirectory
from urllib.error import HTTPError
from urllib.request import Request, urlopen
import wave


ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "public" / "voice"
SAMPLE_RATE = 24000
MODEL = "gpt-audio-1.5"
VOICE = "cedar"
PROMPT = (
    "Read the input word aloud exactly once as a spelling cue for children. "
    "Use a clear American English accent, an unhurried pace, and the matter-of-fact delivery "
    "of a teacher reading a spelling list. "
    "Articulate the opening and closing consonants and use natural speech inflection. "
    "Speak only the input word."
)


def render_word(word: str, api_key: str) -> bytes:
    request = Request(
        "https://api.openai.com/v1/chat/completions",
        json.dumps({
            "model": MODEL,
            "modalities": ["text", "audio"],
            "audio": {"voice": VOICE, "format": "wav"},
            "messages": [{"role": "system", "content": PROMPT}, {"role": "user", "content": word}],
            "max_completion_tokens": 200,
            "store": False,
        }).encode(),
        headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
    )

    for _ in range(3):
        try:
            with urlopen(request, timeout=60) as response:
                choice = json.load(response)["choices"][0]
        except HTTPError as error:
            raise RuntimeError(f"OpenAI returned HTTP {error.code} while rendering {word!r}") from None
        audio = choice["message"].get("audio") or {}
        spoken = (audio.get("transcript") or "").strip().rstrip(".!?").casefold()
        if choice["finish_reason"] == "stop" and spoken == word and audio.get("data"):
            return base64.b64decode(audio["data"], validate=True)

    raise ValueError(f"No complete one-word recording of {word!r} was returned")


def save_recording(data: bytes, path: Path) -> None:
    with wave.open(BytesIO(data), "rb") as recording:
        if (recording.getnchannels(), recording.getsampwidth(), recording.getframerate()) != (1, 2, SAMPLE_RATE):
            raise ValueError(f"{path.name} requires 24 kHz mono PCM16")
        # The API can use a streaming size in its header. Count the bytes actually received.
        frames = recording.readframes(6 * SAMPLE_RATE + 1)
    frame_count = len(frames) // 2
    if len(frames) % 2 or not SAMPLE_RATE // 10 <= frame_count <= 6 * SAMPLE_RATE:
        raise ValueError(f"{path.name} has an invalid recording length")

    samples = [sample for (sample,) in struct.iter_unpack("<h", frames)]
    peak = max(map(abs, samples))
    if peak == 0:
        raise ValueError(f"{path.name} contains no audio")
    rms = math.sqrt(sum(sample * sample for sample in samples) / len(samples))
    # Apply one gain to the whole take to match game playback levels and leave peak headroom.
    gain = min(3100 / rms, 27800 / peak)
    leveled = struct.pack(f"<{len(samples)}h", *(round(sample * gain) for sample in samples))
    with wave.open(str(path), "wb") as recording:
        recording.setparams((1, 2, SAMPLE_RATE, 0, "NONE", "not compressed"))
        recording.writeframes(leveled)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("words", nargs="*", help="Regenerate these words from the mission vocabulary")
    parser.add_argument("--replace", action="store_true", help="Regenerate the entire mission vocabulary")
    args = parser.parse_args()

    manifest = json.loads(subprocess.check_output(
        ["node", "--experimental-strip-types", "--input-type=module", "-e",
         "import { WORDS } from './src/game.ts'; console.log(JSON.stringify(WORDS));"],
        cwd=ROOT, text=True,
    ))
    if any(re.fullmatch("[a-z]+", word) is None for word in manifest):
        parser.error("Mission words must use lowercase English letters")
    unknown = set(args.words) - set(manifest)
    if unknown:
        parser.error(f"Unknown mission words: {', '.join(sorted(unknown))}")

    if args.words and args.replace:
        parser.error("Pass individual words or use --replace")
    if args.words:
        words = list(dict.fromkeys(args.words))
    else:
        words = [word for word in manifest if args.replace or not (OUTPUT / f"{word}.wav").exists()]
    if not words:
        print("All mission words already have recordings.")
        return

    api_key = os.environ.get("OPENAI_API_KEY")
    if not api_key:
        parser.error("Set OPENAI_API_KEY to render recordings")

    with TemporaryDirectory(dir=ROOT) as staging:
        clips = []
        for word in words:
            clip = Path(staging) / f"{word}.wav"
            save_recording(render_word(word, api_key), clip)
            clips.append(clip)
            print(f"Rendered {word}", flush=True)
        for clip in clips:
            clip.replace(OUTPUT / clip.name)


if __name__ == "__main__":
    main()
