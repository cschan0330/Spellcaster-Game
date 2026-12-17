# Solo Loop Trainer

Solo Loop Trainer helps guitarists practice a phrase from a recording. Search for open audio, load a local file, set an A/B loop, and slow it down while preserving pitch.

[Open the live Vercel site](https://solo-loop-trainer-vercel.vercel.app/solo-loop-trainer)

## Run locally

Use Node.js 20.9 or later and npm. From a terminal:

```sh
git clone --branch codex/solo-loop-trainer --single-branch https://github.com/cschan0330/my-page.git solo-loop-trainer
cd solo-loop-trainer
npm ci
npm run dev
```

Open [http://localhost:3000/solo-loop-trainer](http://localhost:3000/solo-loop-trainer). Internet access is needed for the music catalogs and for the isolation model on first use. Search works without API keys.

## Practice and isolate the guitar

1. Enter a title or instrument in **Search music** and select **Search**. Pick **Download & load** to open a result in the player, or use **Load music** for a local audio file.
2. Drag the A and B markers or enter exact times. Set **Speed** and select **Play** to check the loop.
3. Select **Isolate track**. The browser fetches the approximately 136 MB Demucs model on first use and separates the recording in a worker. The audio stays in the browser during separation. Use a current browser with sufficient memory and a recording up to five minutes.
4. When separation finishes, **Guitar only** is selected automatically. Press **Play** to hear the same loop at the same speed. Switch to **Original** whenever needed.

## Project documents

- [Product requirements (.prd)](docs/solo-loop-trainer.prd)
- [AI development report and annotated walkthrough (PDF)](docs/solo-loop-trainer-report.pdf)
