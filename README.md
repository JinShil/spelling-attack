# Orbital Intercept

Orbital Intercept is a browser-based 3D spelling arcade game. Launch the Kestrel and listen as the incoming ships take turns speaking. Press Enter to lock onto the highlighted ship or type its first letter. Each correct letter fires a laser, and the last letter destroys the target.

[Play Spelling Attack on GitHub Pages](https://jinshil.github.io/spelling-attack/)

## Playing

- One mission shuffles the same 20 simple English words into four waves of five. Cadet, Pilot and Ace change the approach time.
- The ships announce their words one at a time as soon as the mission starts. Each ship has a different first letter, and its slots start blank. A gold highlight shows who is speaking. Tab plays the next ship’s word. Space also cycles ships when you’re unlocked. Enter locks onto the highlighted ship.
- While locked on, Space immediately restarts your target’s word and keeps the letters you’ve typed. Enter releases the lock and clears the partial spelling. The Replay button repeats your target’s word after the current transmission.
- Finish spelling the selected word to destroy the ship. The closest remaining ship gets the next turn to speak. Correct letters fill the ship’s spaces and the matching spaces in the typing panel. A wrong letter breaks the clean streak and keeps the letters already filled. Clean streaks increase the score bonus up to five times.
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

The mission uses the fixed `WORDS` array in `src/game.ts`. GitHub Pages serves one 24 kHz mono PCM WAV per word from `public/voice/`. A single audio player handles the initial announcement from each arriving ship and any replays. Ships keep approaching during their announcements. A requested replay pauses the approach until that recording ends. Ships and asteroids are local triangle meshes, rendered through WebGL or a depth-sorted Canvas renderer when WebGL is unavailable.

The Barlow font license is in `public/fonts/` and the artwork credits are in `public/art/CREDITS.txt`.

### Recording a word list

When you edit `WORDS` in `src/game.ts`, run the generator from the project root with the .NET 10 SDK or later and `OPENAI_API_KEY` set in your shell. It creates a single 24 kHz mono PCM WAV for each new word using GPT-Audio-1.5’s Cedar voice. [Voice credits](public/voice/CREDITS.txt)

```sh
dotnet scripts/generate-voice.cs
```

Use `dotnet scripts/generate-voice.cs -- nest pen` to record those words again, or `dotnet scripts/generate-voice.cs -- --replace` to record the full list again. Review the recordings, remove WAVs for retired words, and commit the clips in `public/voice/` with the vocabulary change. When replacing existing clips, increment the URL revision in `src/audio.ts`.

The website build publishes the committed WAVs. The API key is used by the authoring command.
