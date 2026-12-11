# Orbital Intercept

Orbital Intercept is a browser-based 3D spelling arcade game. Launch the Kestrel and listen as the incoming ships take turns speaking. Press Enter to lock onto the highlighted ship or type its first letter. Each correct letter fires a laser, and the last letter destroys the target.

[Play Spelling Attack on GitHub Pages](https://jinshil.github.io/spelling-attack/)

## Playing

- One mission shuffles the same 20 simple English words into four waves of five. Cadet, Pilot and Ace change the approach time.
- The ships announce their words one at a time as soon as the mission starts. Each ship has a different first letter, and its slots start blank. A gold highlight shows who is speaking. Tab plays the next ship’s word. Space also cycles ships when you’re unlocked. Enter locks onto the highlighted ship.
- Locking on pauses automatic announcements. While locked on, Space immediately restarts your target’s word and keeps the letters you’ve typed. Enter releases the lock and clears the partial spelling. The Replay button repeats your target’s word after the current transmission.
- Finish spelling the selected word to destroy the ship. The closest remaining ship gets the next turn to speak. Correct letters fill the ship’s spaces and the matching spaces in the typing panel. A wrong letter breaks the clean streak and keeps the letters already filled. Clean streaks increase the score bonus up to five times.
- A ship that reaches the interceptor costs one of three shields. The word returns in the same wave. Spell all 20 to clear the sector.
- Esc or the pause button suspends the mission. The game also pauses when the tab is hidden. Flight progress, audio settings and the personal best are saved in the current browser when storage is available.
- The end-of-flight screen offers untimed practice for words missed during that flight.

## Development

To debug in Visual Studio Code, open the repository root, install the recommended C# Dev Kit extension, and press **F5** with **Debug Spelling Attack** selected. To try a C# breakpoint, set one inside `Flight.NewMission` in `src/SpellingAttack.Core/Flight.cs`, then click **Launch mission** in the browser.

Orbital Intercept runs entirely in the browser as a standalone Blazor WebAssembly app. From the repository root, start the development server with the .NET 10 SDK.

```sh
dotnet run --project src/SpellingAttack
```

Open the local URL printed by the server. To build a static site for hosting, run the following command and serve the contents of `artifacts/site/wwwroot/`. Asset URLs resolve relative to the game's directory, including the GitHub Pages path `/spelling-attack/`.

```sh
dotnet publish src/SpellingAttack -c Release -o artifacts/site
```

Run the flight-rule, checkpoint and recording tests with `dotnet test tests/SpellingAttack.Tests`. For the full suite, build the solution and install the Playwright browsers once, then run the tests.

```sh
dotnet build -c Release
pwsh tests/SpellingAttack.BrowserTests/bin/Release/net10.0/playwright.ps1 install chromium webkit
dotnet test -c Release --no-build
```

The browser tests publish the Release app, serve it under `/spelling-attack/`, and exercise desktop Chromium, an Android layout and an iPhone WebKit layout. GitHub Actions deploys that tested static output when changes land on `main`.

## Implementation

The C# flight rules, vocabulary and checkpoint reader live in `src/SpellingAttack.Core/`. The reader accepts existing browser saves, including older checkpoints that tracked only the lead ship. The Blazor UI, radio scheduling, procedural meshes, camera, lighting and effects live in `src/SpellingAttack/`.

The game serves one 24 kHz mono PCM WAV per word. A single audio player handles announcements and replays. Ships keep approaching during announcements. A requested replay pauses the approach until the recording ends. WebGL draws the ships and asteroids. If its context is unavailable, C# projects, shades and depth-sorts the same triangles for Canvas. The two JavaScript modules in `wwwroot/` connect C# to browser drawing, audio, storage and input APIs.

The static assets include the Barlow license and artwork credits. [Font license](src/SpellingAttack/wwwroot/fonts/Barlow-OFL.txt) · [Artwork credits](src/SpellingAttack/wwwroot/art/CREDITS.txt)

### Recording a word list

The game and recording tool share `src/SpellingAttack.Core/words.txt`. Checkpoints use each word's zero-based position, so keep existing word IDs stable. After editing the vocabulary, run the generator from the project root with `OPENAI_API_KEY` set in your shell. It creates a single 24 kHz mono PCM WAV for each new word using GPT-Audio-1.5’s Cedar voice. [Voice credits](src/SpellingAttack/wwwroot/voice/CREDITS.txt)

```sh
dotnet scripts/generate-voice.cs
```

Use `dotnet scripts/generate-voice.cs -- nest pen` to record those words again, or `dotnet scripts/generate-voice.cs -- --replace` to record the full list again. Review the recordings, remove WAVs for retired words, and commit the clips in `src/SpellingAttack/wwwroot/voice/` with the vocabulary change. When replacing existing clips, increment the URL revision in `FlightRadio.cs`.

The website build publishes the committed WAVs. The API key is used by the authoring command.
