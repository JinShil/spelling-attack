# Orbital Intercept

Orbital Intercept is a first-person 3D spelling arcade game. Launch the Kestrel and listen as the incoming ships take turns speaking. Start spelling the word you hear to lock on, or press Enter to lock onto the nearest ship and hear its word. The cockpit turns to keep that ship in the center of the gunsight. Each correct letter fires a laser, and the last letter destroys the target.

[Play Spelling Attack on GitHub Pages](https://jinshil.github.io/spelling-attack/)

## Playing

- Each mission shuffles the same 20 simple English words. The first ship starts far out, and more ships enter one at a time on a randomized 3–5 second timer.
- Ships take turns announcing their words while you’re unlocked. Typing the first letter of a word the ship is saying or just finished saying locks on and fires the first shot. If both words start with the same letter, the current speaker gets the lock. Enter locks onto the nearest ship and plays its word. Tab or Space skips to the next ship while you’re unlocked.
- Locking on pauses automatic announcements. While locked on, Space immediately restarts your target’s word and keeps the letters you’ve typed. Enter does the same while your target is closest. If another ship is closer, Enter releases the lock and clears the partial spelling. The Replay button repeats your target’s word after the current transmission.
- Finish spelling the selected word to destroy the ship. The closest remaining ship gets the next turn to speak. Correct letters fill the ship’s spaces and the matching spaces in the typing panel. A wrong letter breaks the clean streak and keeps the letters already filled. Clean streaks increase the score bonus up to five times.
- A ship that reaches the interceptor costs one of three shields. Its word goes to the end of the queue for another pass. Spell all 20 to clear the sector.
- Esc or the pause button suspends the mission. The game also pauses when the tab is hidden. Flight progress, audio settings and the personal best are saved in the current browser when storage is available.
- The end-of-flight screen offers untimed practice for words missed during that flight.

## Development

In Visual Studio Code, open the repository root and install the recommended C# Dev Kit extension. **Run Spelling Attack in default browser** opens the game in your normal browser profile as soon as the development server is ready.

For C# breakpoints, select **Debug Spelling Attack** and press **F5**. The `chrome` setting selects VS Code’s Chromium debugger. The launcher looks up your system’s default HTTP browser each time and opens it with a separate debugging profile. This works with Chromium-based defaults such as Brave. To try a breakpoint, set one inside `Flight.NewMission` in `src/SpellingAttack.Core/Flight.cs` and launch a new mission.

Orbital Intercept runs entirely in the browser as a standalone Blazor WebAssembly app. From the repository root, start the development server with the .NET 10 SDK.

```sh
dotnet run --project src/SpellingAttack
```

Open the local URL printed by the server. To build a static site for hosting, run the following command and serve the contents of `artifacts/site/wwwroot/`. Asset URLs resolve relative to the game's directory, including the GitHub Pages path `/spelling-attack/`.

```sh
dotnet publish src/SpellingAttack -c Release -o artifacts/site
```

Run the full test suite locally before committing and pushing. Install the Playwright browsers on first setup and after a Playwright upgrade.

```sh
dotnet build -c Release
pwsh tests/SpellingAttack.BrowserTests/bin/Release/net10.0/playwright.ps1 install chromium webkit
dotnet test -c Release --no-build
```

Run just the flight-rule, checkpoint and recording tests with `dotnet test tests/SpellingAttack.Tests`.

The browser tests publish the Release app, serve it under `/spelling-attack/`, and exercise desktop Chromium, an Android layout and an iPhone WebKit layout. Pushes to `main` trigger the GitHub Pages workflow, which publishes the Blazor app and deploys the resulting static files.

## Implementation

The C# flight rules, vocabulary and checkpoint reader live in `src/SpellingAttack.Core/`. The reader accepts existing browser saves, including older checkpoints that tracked only the lead ship. The Blazor flight view computes the ships’ world positions, cockpit heading, gun mounts and HUD projections from the same scene. A lock turns the camera over 300 ms. Reduced motion aligns the view immediately.

The game serves one 24 kHz mono PCM WAV per word. A single audio player handles announcements and replays. Ships keep approaching during both.

Three.js renders four locally bundled Pioneer spacecraft, the orbiting scenery and the lasers in WebGL2. The Canvas renderer uses the same camera and simplified geometry during loading or graphics context loss. Ship models, textures and the renderer are included in the ordinary .NET publish output.

To rebuild the optional art and renderer bundles, use `python scripts/graphics/prepare-fleet.py --blender "<path to Blender 4.0>"` with Pillow installed, then `npm ci --prefix scripts/graphics` and `npm run build --prefix scripts/graphics`. The model converter caches the pinned source assets under `artifacts/pioneer/`.

The static assets include the Barlow license and artwork credits. [Font license](src/SpellingAttack/wwwroot/fonts/Barlow-OFL.txt) · [Artwork credits](src/SpellingAttack/wwwroot/art/CREDITS.txt)

### Recording a word list

The game and recording tool share `src/SpellingAttack.Core/words.txt`. Checkpoints use each word's zero-based position, so keep existing word IDs stable. After editing the vocabulary, run the generator from the project root with `OPENAI_API_KEY` set in your shell. It creates a single 24 kHz mono PCM WAV for each new word using GPT-Audio-1.5’s Cedar voice. [Voice credits](src/SpellingAttack/wwwroot/voice/CREDITS.txt)

```sh
dotnet scripts/generate-voice.cs
```

Use `dotnet scripts/generate-voice.cs -- nest pen` to record those words again, or `dotnet scripts/generate-voice.cs -- --replace` to record the full list again. Review the recordings, remove WAVs for retired words, and commit the clips in `src/SpellingAttack/wwwroot/voice/` with the vocabulary change. When replacing existing clips, increment the URL revision in `FlightRadio.cs`.

The website build publishes the committed WAVs. The API key is used by the authoring command.
