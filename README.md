# Solo Loop Trainer

Solo Loop Trainer is a browser service for guitarists learning a riff or solo by ear. Load a recording, repeat a short phrase at a slower speed, and switch between the original mix and the isolated guitar. The site also has a listen-and-repeat mode with a speed ladder.

**[Open the live Vercel site](https://solo-loop-trainer-vercel.vercel.app/solo-loop-trainer)** · [Assignment PRD](docs/solo-loop-trainer-prd.pdf) · [AI development report and illustrated demo](docs/solo-loop-trainer-report.pdf)

## What the site does

| Section | What you can do |
| --- | --- |
| Recording | Use **Load music** to open an audio file from your device. |
| Music library | Search Wikimedia Commons, Internet Archive, and Freesound in one place. Results show the creator, provider, and license. **Download & load** opens the recording in the player. |
| Practice dock | Use the waveform, exact A/B fields, playback speed, practice mode, guitar mix, and saved phrases. |

The practice speed ranges from 50% to 150% in five-percentage-point steps. A/B markers use seconds from the original recording, so the same phrase stays selected when speed changes.

## Run locally

Install Node.js 20.9 or later and npm. Clone the Loop Trainer branch and start Next.js.

```sh
git clone --branch codex/solo-loop-trainer --single-branch https://github.com/cschan0330/Spellcaster-Game.git solo-loop-trainer
cd solo-loop-trainer
npm ci
npm run dev
```

Open [http://localhost:3000/solo-loop-trainer](http://localhost:3000/solo-loop-trainer). This checkout runs the same browser-based isolation path as the hosted site. The three default catalogs work without API keys. An internet connection is needed for catalog results and the first model load.

Use these commands to run the production build locally.

```sh
npm run build
npm start
```

## Practice workflow

Use the header to move through the three parts of the site. **Load music** opens the file picker, **Search** puts the cursor in the search field, and **Practice** focuses the audio dock.

1. **Search.** Type a song title or instrument in **Search music** and select **Search**. Try guitar for the report’s walkthrough.
2. **Load.** Choose **Download & load** on a result, or select **Load music** for a file you already have. The waveform shows the loaded recording, with A and B initially at the ends.
3. **Select the phrase.** Drag the A/B handles or type exact times in the fields. Choose **Speed**. For the walkthrough, use A = **1.00 s**, B = **3.00 s**, and **75%** speed.
4. **Isolate guitar.** Select **Isolate track**. The first run fetches an approximately 136 MB Demucs ONNX model. The browser worker prepares the guitar stem and selects **Guitar only** when it is ready.
5. **Play.** In **Loop** mode, press **Play** to repeat the selected phrase. Choose **Original** to hear the full mix at the same settings.
6. **Practice.** Choose **Listen → Play** and press **Play**. Listen to one pass, play during the silent pass, then select **Clean** or **Try again**. Three consecutive clean takes raise the speed by five percentage points, up to 150%.

In **Options**, name and save a phrase to keep its A/B times, speed, and highest cleared speed in browser storage. Reopen its source recording when prompted. Loop mode also offers a speed ramp with a target and a repeat count. On desktop, use Space to toggle playback and A or B to place a marker at the playhead.

## How the service works

- **Player.** Next.js Pages Router and React render the page. Browser audio APIs decode the recording and build the waveform. The player uses the original recording’s time as the reference for loops and mix switching.
- **Search.** The Next.js music route queries the catalogs and combines available results. It validates the selected recording’s metadata and license before loading. If a provider is temporarily unavailable, results from the other providers can still appear. Freesound search uses the anonymous Openverse API. Jamendo is optional and can be enabled with a server-side `JAMENDO_CLIENT_ID` in `.env.local`.
- **Isolation.** The worker runs the six-stem Demucs model through ONNX Runtime Web and returns the guitar stem to the player. The recording stays in the browser during separation. Use a current browser with sufficient memory. The worker accepts tracks up to five minutes. First-run model fetch and inference time depend on the connection and device.
- **Storage.** Saved phrase settings stay in browser storage. The site needs no account or database.

## Source layout

| Path | Purpose |
| --- | --- |
| `pages/solo-loop-trainer.jsx` | Public trainer page |
| `pages/api/solo-loop/music.js` and `lib/solo-loop-catalogs.js` | Catalog search, license checking, and track loading |
| `components/SoloLoopTrainer.jsx` and `components/SoloLoopTimeline.jsx` | Playback, waveform, A/B controls, and practice state |
| `components/SoloLoopIsolation.jsx` and `public/solo-loop-trainer/demucs-worker.mjs` | Browser-side guitar separation and progress |
| `styles/solo-loop-trainer.css` | Responsive layout and phase styling |
| `docs/` | Assignment PDF and editable PRD source |

## Verification

In the live Chrome demo, a 23.50-second Freesound clip loaded from search. The original and the generated guitar stem played in the 1.00–3.00 s loop at 75% speed. Listen → Play advanced through the silent turn to the take rating. The AI development report shows all six steps with annotated screenshots.

[Editable PRD source](docs/solo-loop-trainer.prd) · [Demucs ONNX model card](https://huggingface.co/StemSplitio/htdemucs-6s-onnx)
