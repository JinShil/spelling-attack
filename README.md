# Orbital Intercept

Orbital Intercept is a browser-based 3D spelling arcade game. Launch the Kestrel, listen to the bracketed ship, and type its word. Each correct letter fires a laser. The last letter destroys the target automatically.

[Play Spelling Attack on GitHub Pages](https://jinshil.github.io/spelling-attack/)

## Playing

- One mission shuffles the same 20 simple English words into four waves of five. Cadet, Pilot and Ace change the approach time.
- Several ships fly in together. One ship transmits at a time, and its approach clock starts when the spoken cue finishes. Space or the Replay button repeats the cue.
- Each ship shows one blank space per letter. Correct letters fill the target’s spaces and the matching spaces in the typing panel. A wrong letter breaks the clean streak and keeps the letters already filled. Clean streaks increase the score bonus up to five times.
- A ship that reaches the interceptor costs one of three shields. The word returns in the same wave. Spell all 20 to clear the sector.
- Esc or the pause button suspends the mission. The game also pauses when the tab is hidden. Flight progress, audio settings and the personal best are saved in the current browser when storage is available.
- The end-of-flight screen offers untimed practice for words missed during that flight.

## Development

Use Node.js 22.12 or newer and npm.

```sh
npm ci
npm run dev
```

Open the URL printed by Vite. The development and published sites use the `/spelling-attack/` base path.

```sh
npm test
npm run build
npx playwright install chromium webkit
npm run test:browser
```

The GitHub Actions workflow builds, tests and deploys `dist/` when changes land on `main`. GitHub Pages uses the GitHub Actions publishing source.

## Implementation

The mission uses the fixed `WORDS` array in `src/game.ts`. GitHub Pages serves one 64 kbps mono MP3 per word from `public/voice/`. A single audio player handles every transmission and replay. The target begins its countdown when the recording ends. Ships and asteroids are local triangle meshes, rendered through WebGL or a depth-sorted Canvas renderer when WebGL is unavailable.

The Barlow font license is in `public/fonts/` and the artwork credits are in `public/art/CREDITS.txt`.

### Regenerating the voice recordings

The clips use Piper’s American English LibriTTS voice, speaker `p2531`, at a deliberate reading pace. The cue text comes from `cueFor` in `src/game.ts`, including the sentence that distinguishes “sun” from “son.” [Voice credits](public/voice/CREDITS.txt)

To regenerate the clips, download `en_US-libritts-high.onnx` and its matching `.onnx.json` to the same folder. Put FFmpeg with `libmp3lame` on your path, or pass its executable with `--ffmpeg`. Run the following from the project root in a Python 3.12 environment. [Piper model downloads](https://huggingface.co/rhasspy/piper-voices/tree/v1.0.0/en/en_US/libritts/high)

```sh
python -m pip install piper-tts==1.9.0
python scripts/generate-voice.py path/to/en_US-libritts-high.onnx
```

Commit the generated MP3s with the vocabulary change and remove clips for retired words. The website build uses those files directly.
