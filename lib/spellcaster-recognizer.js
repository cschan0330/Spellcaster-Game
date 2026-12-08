import { modelClasses } from "./spellcaster-game";

export const modelVersion = "runes-v4-gamestyle";

export async function loadRecognizer() {
  const ort = await import("onnxruntime-web/wasm");
  ort.env.wasm.numThreads = 1;
  const session = await ort.InferenceSession.create(`/model/runes.onnx?v=${modelVersion}`, {
    executionProviders: ["wasm"],
  });
  async function predict(pixels) {
    const drawing = new ort.Tensor("float32", pixels, [1, 1, 28, 28]);
    const { logits } = await session.run({ drawing });
    if (logits.data.length !== modelClasses.length) {
      throw new Error(`Expected ${modelClasses.length} model outputs, got ${logits.data.length}. Replace public/model/runes.onnx.`);
    }
    return decide(Array.from(logits.data));
  }
  await predict(new Float32Array(784));
  return predict;
}

// A drawing is rejected as "none" only when the model is quite sure it is not a rune.
export const noneCutoff = 0.80;

// Turn the six logits into the game's decision. Below noneCutoff, "none" is ignored and
// the best rune is scored against the five runes only, so a hesitant "none" cannot pull
// a well-drawn rune under the game's 0.60 cast cutoff.
export function decide(logits) {
  const peak = Math.max(...logits);
  const weights = logits.map(logit => Math.exp(logit - peak));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const probabilities = weights.map(weight => weight / total);
  const none = modelClasses.indexOf("none");
  const noneScore = probabilities[none];
  if (process.env.NODE_ENV === "development") {
    console.log("[rune]", modelClasses.map((name, i) => `${name} ${probabilities[i].toFixed(2)}`).join("  "));
  }
  if (noneScore >= noneCutoff) return { rune: "none", score: noneScore, noneScore, logits };
  const runes = probabilities.slice(0, none);
  const best = runes.indexOf(Math.max(...runes));
  return { rune: modelClasses[best], score: runes[best] / (1 - noneScore), noneScore, logits };
}

export function rasterize(points) {
  const xs = points.map(({ x }) => x);
  const ys = points.map(({ y }) => y);
  const minX = Math.min(...xs), minY = Math.min(...ys);
  const width = Math.max(...xs) - minX, height = Math.max(...ys) - minY;
  if (points.length < 2 || Math.max(width, height) < 18) return null;

  const image = document.createElement("canvas");
  image.width = image.height = 112;
  const draw = image.getContext("2d", { willReadFrequently: true });
  // Match the roughly 76-pixel span of the procedural training strokes.
  const scale = 76 / Math.max(width, height);
  draw.strokeStyle = "white";
  draw.lineWidth = 8;
  draw.lineCap = draw.lineJoin = "round";
  draw.beginPath();
  points.forEach(({ x, y }, index) => {
    const method = index ? "lineTo" : "moveTo";
    draw[method]((x - minX - width / 2) * scale + 56, (y - minY - height / 2) * scale + 56);
  });
  draw.stroke();

  const pixels = new Float32Array(784);
  const { data } = draw.getImageData(0, 0, 112, 112);
  for (let y = 0; y < 112; y++) {
    for (let x = 0; x < 112; x++) {
      pixels[(y >> 2) * 28 + (x >> 2)] += data[(y * 112 + x) * 4 + 3] / (16 * 255);
    }
  }
  return { pixels, drawing: image.toDataURL() };
}
