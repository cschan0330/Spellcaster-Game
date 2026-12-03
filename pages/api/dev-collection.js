import { put } from "@vercel/blob";
import { timingSafeEqual } from "node:crypto";
import { elements } from "../../lib/spellcaster-game";

export const config = { api: { bodyParser: { sizeLimit: "3mb" } } };

const validId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const input = { shape: [1, 1, 28, 28], dtype: "float32", range: [0, 1], classOrder: elements };
const isRune = value => elements.includes(value);
const finite = value => typeof value === "number" && Number.isFinite(value);

function validate(record, session) {
  if (!record || record.session !== session || !finite(record.at) || !Number.isInteger(record.turn)) return null;
  const { type, at, turn, phase, modelVersion } = record;
  if (typeof phase !== "string" || typeof modelVersion !== "string" || modelVersion.length > 64) return null;
  const base = { type, session, at, turn, phase, modelVersion };
  if (type === "play") {
    const { slot, enemy, player, playerHP, enemyHP, incoming, spell, counter, hits, paused, collectionComplete } = record;
    if (!isRune(enemy) || !isRune(player) || !finite(playerHP) || !finite(enemyHP) ||
        !Array.isArray(incoming) || incoming.length > 5 || !incoming.every(isRune) ||
        !Array.isArray(hits) || hits.length > 5 || !hits.every(finite)) return null;
    return { ...base, slot: Number.isInteger(slot) ? slot : null, enemy, player, playerHP, enemyHP, incoming, spell: isRune(spell) ? spell : null,
      counter: isRune(counter) ? counter : null, hits, paused: paused === true, collectionComplete: collectionComplete === true };
  }
  if (type !== "drawing") return null;
  const { intended, points, pixels, prediction, outcome, recognitionMs, strokeMs } = record;
  if (!isRune(intended) || !Array.isArray(points) || points.length > 16000 ||
      !points.every(point => point && finite(point.x) && finite(point.y)) ||
      (pixels !== null && (!Array.isArray(pixels) || pixels.length !== 784 ||
        !pixels.every(value => finite(value) && value >= 0 && value <= 1))) ||
      !["accepted", "low-confidence", "too-short", "inference-error"].includes(outcome)) return null;
  if (prediction !== null && (!prediction || !isRune(prediction.rune) || !finite(prediction.score) ||
      !Array.isArray(prediction.logits) || prediction.logits.length !== 5 || !prediction.logits.every(finite))) return null;
  return { ...base, intended, labelSource: "game-prompt", points: points.map(({ x, y }) => ({ x, y })),
    pixels, prediction: prediction && { rune: prediction.rune, score: prediction.score, logits: prediction.logits },
    outcome, misclassified: prediction ? prediction.rune !== intended : null,
    input: ["mouse", "touch", "pen"].includes(record.input) ? record.input : "unknown",
    incoming: isRune(record.incoming) ? record.incoming : null,
    recognitionMs: finite(recognitionMs) ? recognitionMs : null, strokeMs: finite(strokeMs) ? strokeMs : null };
}

function matchesCode(value, secret) {
  if (typeof value !== "string") return false;
  const submitted = Buffer.from(value);
  const expected = Buffer.from(secret);
  return submitted.length === expected.length && timingSafeEqual(submitted, expected);
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const enabled = Boolean(process.env.BLOB_STORE_ID || process.env.BLOB_READ_WRITE_TOKEN);
  const secret = process.env.DEV_COLLECTION_CODE;
  if (req.method === "GET") return res.json({ enabled, requiresCode: Boolean(secret) });
  if (req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");
    return res.status(405).end();
  }
  if (!enabled) return res.status(503).json({ error: "Shared storage is not configured. Your data remains in this browser." });
  const { session, records, consent, code } = req.body ?? {};
  if (secret && !matchesCode(code, secret)) return res.status(403).json({ error: "The collection access code was incorrect." });
  if (consent !== true || typeof session !== "string" || !validId.test(session) ||
      !Array.isArray(records) || records.length === 0 || records.length > 5000) {
    return res.status(400).json({ error: "Invalid collection session." });
  }
  const filtered = records.map(record => validate(record, session));
  if (filtered.includes(null) || !filtered.some(record => record.type === "drawing")) {
    return res.status(400).json({ error: "The session needs a valid recorded drawing." });
  }
  try {
    await put(`spellcaster-dev/${session}.json`, JSON.stringify({
      schemaVersion: 2, modelInput: input, records: filtered,
    }), { access: "private", contentType: "application/json", allowOverwrite: true });
    return res.status(201).json({ saved: true });
  } catch {
    return res.status(502).json({ error: "Shared storage could not save this session. You can retry or export it locally." });
  }
}
