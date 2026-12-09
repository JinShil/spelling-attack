# Orbital Intercept

Orbital Intercept is a browser-based 3D spelling arcade game. Launch the Kestrel, listen to the bracketed ship, and type its word. Each correct letter fires a laser. The last letter destroys the target automatically.

[Play Spelling Attack on GitHub Pages](https://jinshil.github.io/spelling-attack/)

## Playing

- One mission shuffles the same 20 simple English words into four waves of five. Cadet, Pilot and Ace change the approach time.
- Several ships fly in together. One ship transmits at a time, and its approach clock starts when the spoken cue finishes. Space or the Replay button repeats the cue.
- Correct letters stay locked in. A wrong letter breaks the clean streak. Clean streaks increase the score bonus up to five times.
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

The mission uses the fixed `WORDS` array in `src/game.ts`. The application runs entirely in the browser. It prefers an English on-device speech synthesis voice and loads the bundled Flite voice if the browser has none. Ships and asteroids are local triangle meshes, rendered through WebGL or a depth-sorted Canvas renderer when WebGL is unavailable.

The voice runtime and its licenses are in `public/voice/`. The Barlow font license is in `public/fonts/` and the artwork credits are in `public/art/CREDITS.txt`.
