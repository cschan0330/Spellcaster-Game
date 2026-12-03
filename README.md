# Spellcaster

**[Play Spellcaster on Vercel](https://spellcastergame.vercel.app/)**

Spellcaster is a first-person wizard duel game powered by a custom-trained rune classifier. Draw one stroke to cast Fire, Water, Earth, Wind, or Lightning. The prediction determines which attack or counter the game resolves.

## Project progress

**Current course stage: Task 1 — Plan and prototype.** The next assignments are Task 2 and Task 3, in that order.

| Course stage | Status |
| --- | --- |
| Task 1 · Plan and prototype | The submission archive passed its integrity check and contains the two-page proposal, PRD, model spec, and GitHub and Vercel links. The archived PRD and model spec match the local copies byte for byte. |
| Task 2 · Train and evaluate | Next. Use the existing notebook, checkpoint, and preliminary evaluation as starting evidence for the assignment. |
| Task 3 · Integrate | After Task 2. Use the existing browser ONNX integration as a starting point and verify it against the Task 3 requirements. |
| Task 4 · Deploy and test | Later. The public Vercel URL serves the Task 1 prototype. |

## AI model

The rune recognizer is a **126,717-parameter PyTorch CNN** trained for five-class image classification. Its convolution layers learn local stroke features such as corners and curves, while pooling reduces the spatial resolution before classification.

| Stage | Configuration |
| --- | --- |
| Input | `drawing`, float32 `[1, 1, 28, 28]`, scaled to `[0, 1]` |
| Convolution blocks | 24, 48, and 64 output channels. Each block has two 3 × 3 convolutions with padding 1, batch normalization, and ReLU, followed by 2 × 2 max pooling. |
| Classification head | 2 × 2 average pooling with stride 1, flatten to 256 features, dense layer with 96 units, ReLU, dropout 0.20, then a 5-unit linear layer |
| Output | `logits`, float32 `[1, 5]`, in Fire, Water, Earth, Wind, Lightning order |
| Browser runtime | [ONNX model](public/model/runes.onnx), opset 17, 508,896 bytes. ONNX Runtime Web uses single-threaded WASM. |

### Dataset and training

The base dataset contains 25,000 balanced grayscale rune images. Fire comes from flame outlines extracted from distinct Quick, Draw! campfire sketches. Earth and Lightning use Quick, Draw! triangle and lightning bitmaps. Water and Wind use procedurally generated droplet and S-curve rasters. Quick, Draw! samples are credited to Google, Inc. and contributors under CC BY 4.0.

| Setting | Value |
| --- | --- |
| Splits | 20,000 base training, 2,500 validation, 2,500 test. Training adds 1,920 perturbed HUD traces for a total of 21,920. |
| Loss and optimizer | Cross-entropy, AdamW, weight decay 0.01 |
| Learning-rate schedule | OneCycle, peak learning rate 0.002, warmup fraction 0.15 |
| Training budget | Batch sizes 128 and 256 compared, up to 24 epochs, early-stopping patience 6, seed 20261123 |
| Selected checkpoint | Batch size 128, epoch 13, 99.52% validation accuracy |
| Held-out results | 99.24% accuracy (2,481/2,500), macro F1 0.9924, Fire recall 500/500 |

Checkpoint selection used validation accuracy with validation loss as the tie-breaker. The test results measure held-out dataset rasters. Recognition accuracy on independent live-player drawings remains unmeasured.

### Inference in the game

The [browser recognizer](lib/spellcaster-recognizer.js) centers the stroke on a 112 × 112 canvas, fits its longest dimension to 76 pixels, and draws it with an 8-pixel round line. It averages each 4 × 4 block to produce the 28 × 28 model input. The browser warms the model before enabling timed play. Predictions with a top softmax score of at least 0.60 trigger a cast. Lower scores prompt the player to retry.

The [combat logic](lib/spellcaster-game.js) resolves the predicted rune against the active spell, and the [Three.js duel scene](components/DuelScene.jsx) renders the hit, block, and wand effects. See the [model specification](MODEL_SPEC.md) for more on the AI pipeline and the [PRD](PRD.md) for game rules and acceptance criteria.

## Reuse Dev mode drawings

Open **Developer mode** and choose **Export saved data**. The JSON retains raw stroke points, the exact flattened 28 × 28 model inputs, prompted labels, predicted runes, confidence, logits, timing, and linked duel events. Misclassifications and low-confidence attempts are included.

Convert the export into a NumPy dataset with `python scripts/convert-dev-data.py "path/to/spellcaster-dev-data.json"`. The resulting NPZ has float32 `inputs` shaped `[N, 1, 28, 28]` in `[0, 1]`, plus integer `labels` in Fire, Water, Earth, Wind, Lightning order. Use those inputs directly without dividing by 255. `record_indices` link back to the full JSON, including raw strokes and combat history. Attempts with no raster remain in the JSON.

Review the prompted labels before using them for training. Keep drawings from the same player together when separating training and evaluation data.

### Collect opt-in sessions on Vercel

Connect a **private Vercel Blob** store to the Spellcaster project. Vercel's OIDC connection supplies `BLOB_STORE_ID` and lets the SDK authenticate automatically. Existing connections with a server-side `BLOB_READ_WRITE_TOKEN` also work. Set `DEV_COLLECTION_CODE` in Vercel if you want to limit who can share to invited playtesters. The Dev mode popup requires players to agree to share before they can start a session. Shared sessions upload on completion or **Exit collection** from the pause menu.

From your laptop, sign in to Vercel, open the project's **Storage** tab, and download session JSON files from `spellcaster-dev/` in the private store. The same converter works on these files.

## Run locally

Choose **PvP** on the title screen to create or join a private room. Each wizard starts at 5 HP, and one knockout ends the match. There is no drawing timer. A recognized release advances the duel immediately. Ordinary hits deal 1 HP and weakness hits deal 2 HP before Focused bonuses. Players build their own Focused streak by blocking, and taking damage clears their streak. The defender sees the opponent's drawing with no spell label or counter guide. Room state uses private Vercel Blob in production or process-local storage under `npm run dev`. PvP is for friendly matches and uses browser model predictions.

```powershell
npm.cmd ci
npm.cmd run dev
```

Open the local URL printed by Next.js. Choose **How to play** to see the rune shapes and counter rules. Use the mouse to look, then press and hold to draw with the crosshair. On touch, draw with one finger. Release to cast.

- **F** toggles fullscreen or expanded view.
- **R** recenters the view.
- **Esc** pauses and releases the mouse. Use the pause menu to adjust mouse sensitivity.
