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

The mission uses the fixed `WORDS` array in `src/game.ts`. GitHub Pages serves one 24 kHz mono PCM WAV per word from `public/voice/`. A single audio player loads cues as needed and handles every transmission and replay. The target begins its countdown when the recording ends. Ships and asteroids are local triangle meshes, rendered through WebGL or a depth-sorted Canvas renderer when WebGL is unavailable.

The Barlow font license is in `public/fonts/` and the artwork credits are in `public/art/CREDITS.txt`.

### Regenerating the voice recordings

Each clip contains a single word spoken in Qwen3-TTS’s American male Aiden voice. The generator uses Praat to give the cues a consistent, gently falling pitch. [Voice credits](public/voice/CREDITS.txt)

To regenerate them, download the Q8_0 GGUF and put `speech` on your path or pass its location with `--speech`. Run the following from the project root. [Voice model](https://huggingface.co/sakasegawa/Qwen3-TTS-12Hz-0.6B-CustomVoice-GGUF) · [speech.cpp release](https://github.com/nyosegawa/speech.cpp/releases/tag/v0.15.0)

```sh
python -m pip install praat-parselmouth==0.4.7
python scripts/generate-voice.py path/to/Qwen3-TTS-12Hz-0.6B-CustomVoice-Q8_0.gguf
```

Commit the generated WAVs with the vocabulary change and remove clips for retired words. The website build uses those files directly.
