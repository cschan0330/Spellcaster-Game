
import * as ort from "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.24.3/dist/ort.wasm.min.mjs";

const modelUrl = "https://huggingface.co/StemSplitio/htdemucs-6s-onnx/resolve/49df9b6989cf2150840ea65b0bef77a2e471b678/htdemucs_6s_fp16weights.onnx";
const sampleRate = 44100;
const segment = 343980;
const overlap = Math.floor(segment / 4);
const stride = segment - overlap;
const guitarRow = 4;
ort.env.wasm.numThreads = 1;

function encodeWav(left, right) {
  const bytes = new ArrayBuffer(44 + left.length * 4);
  const view = new DataView(bytes);
  const label = (at, value) => [...value].forEach((letter, i) => view.setUint8(at + i, letter.charCodeAt(0)));
  label(0, "RIFF");
  view.setUint32(4, bytes.byteLength - 8, true);
  label(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 2, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 16, true);
  label(36, "data");
  view.setUint32(40, bytes.byteLength - 44, true);
  for (let i = 0; i < left.length; i++) {
    view.setInt16(44 + i * 4, Math.round(Math.max(-1, Math.min(1, left[i])) * 32767), true);
    view.setInt16(46 + i * 4, Math.round(Math.max(-1, Math.min(1, right[i])) * 32767), true);
  }
  return bytes;
}

self.onmessage = async ({ data: { left, right } }) => {
  let session;
  try {
    self.postMessage({ progress: "Loading the Demucs model…" });
    session = await ort.InferenceSession.create(modelUrl, {
      executionProviders: ["wasm"], graphOptimizationLevel: "disabled", enableCpuMemArena: false, enableMemPattern: false,
      extra: { session: { disable_prepacking: "1" } },
    });
    const frames = left.length;
    const chunks = 1 + Math.ceil(Math.max(0, frames - segment) / stride);
    const input = new Float32Array(segment * 2);
    const guitarLeft = new Float32Array(frames);
    const guitarRight = new Float32Array(frames);
    const weight = new Float32Array(frames);
    for (let chunk = 0; chunk < chunks; chunk++) {
      self.postMessage({ progress: "Isolating guitar · " + (chunk + 1) + "/" + chunks });
      const start = chunk * stride;
      const count = Math.min(segment, frames - start);
      input.fill(0);
      input.set(left.subarray(start, start + count));
      input.set(right.subarray(start, start + count), segment);
      const mix = new ort.Tensor("float32", input, [1, 2, segment]);
      const { stems } = await session.run({ mix }, ["stems"]);
      try {
        const separated = stems.data;
        const offset = guitarRow * 2 * segment;
        for (let i = 0; i < count; i++) {
          const fadeIn = chunk > 0 ? (i + 1) / overlap : 1;
          const fadeOut = chunk < chunks - 1 ? (segment - i) / overlap : 1;
          const gain = Math.min(1, fadeIn, fadeOut);
          guitarLeft[start + i] += separated[offset + i] * gain;
          guitarRight[start + i] += separated[offset + segment + i] * gain;
          weight[start + i] += gain;
        }
      } finally {
        mix.dispose();
        stems.dispose();
      }
    }
    for (let i = 0; i < frames; i++) {
      guitarLeft[i] /= weight[i];
      guitarRight[i] /= weight[i];
    }
    const wav = encodeWav(guitarLeft, guitarRight);
    self.postMessage({ wav }, [wav]);
  } catch (error) {
    self.postMessage({ error: "Demucs could not isolate this recording. " + error.message });
  } finally {
    await session?.release();
  }
};
