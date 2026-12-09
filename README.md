# Lantern Keep

Defend a lantern-lit castle by listening to each attacker and spelling its word. Clearing a wave earns a village landmark. Clearing every word lifts the siege. [Play on GitHub Pages](https://jinshil.github.io/spelling-attack/)

## Playing

Choose **Start siege** for the 15-word starter list, or open **Word lists** to paste words or import a UTF-8 TXT or TSV file. Use one word per line. An optional second column, separated by a tab, supplies a spoken example sentence. This sample includes two clues.

```text
knight	The knight raised her shield.
night	The sky is dark at night.
observatory
```

Press **Enter** or tap **Cast** to submit. **Hear again** repeats a cue while holding the clock. **Escape** or the pause button pauses play. On returning to the same browser, **Continue siege** restores the pending word with a fresh typing window. The results screen offers untimed practice for missed words.

Word lists, progress, scores, and village placements stay in browser storage. The game uses a local English device voice when available and loads its packaged Flite voice on demand. Audio, artwork, and fonts are served from the same site.

## Development

Use Node.js 22.14 or newer and npm.

```sh
npm ci
npm run dev
```

Open the local URL printed by Vite. The following commands check the production build and run the playthroughs.

```sh
npm test
npm run build
npx playwright install chromium webkit
npm run test:browser
```

The GitHub Actions workflow tests pushes and pull requests. Successful builds on `main` deploy `dist` under `/spelling-attack/` with GitHub Pages set to **GitHub Actions**.

The bundled speech engine, voice, and runtime carry their upstream notices. [Voice credits](public/voice/NOTICE.txt) · [Artwork credits](public/art/CREDITS.txt) · [Font licenses](public/fonts/)
