import { put } from "@vercel/blob";
import { elements, modelClasses } from "../../lib/spellcaster-game.js";

export const config = { api: { bodyParser: { sizeLimit: "3mb" } } };

const validId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const input = { shape: [1, 1, 28, 28], dtype: "float32", range: [0, 1], classOrder: modelClasses };
const isRune = value => elements.includes(value);
const isModelClass = value => modelClasses.includes(value);
const finite = value => typeof value === "number" && Number.isFinite(value);

function validate(record, session) {
  if (!record || record.session !== session || !finite(record.at) || !Number.isInteger(record.turn)) return null;
  const { type, at, turn, phase, modelVersion, rulesVersion } = record;
  if (typeof phase !== "string" || typeof modelVersion !== "string" || modelVersion.length > 64) return null;
  const base = { type, session, at, turn, phase, modelVersion,
    rulesVersion: typeof rulesVersion === "string" ? rulesVersion.slice(0, 64) : null };
  if (type === "play") {
    const { slot, enemy, player, playerHP, enemyHP, incoming, spell, counter, hits, paused, score, wins, highest } = record;
    if (!isRune(enemy) || !isRune(player) || !finite(playerHP) || !finite(enemyHP) ||
        !Array.isArray(incoming) || incoming.length > 5 || !incoming.every(isRune) ||
        !Array.isArray(hits) || hits.length > 5 || !hits.every(finite)) return null;
    return { ...base, slot: Number.isInteger(slot) ? slot : null, enemy, player, playerHP, enemyHP, incoming, spell: isRune(spell) ? spell : null,
      counter: isRune(counter) ? counter : null, hits, paused: paused === true, score: finite(score) ? score : null,
      wins: Number.isInteger(wins) ? wins : null, highest: Number.isInteger(highest) ? highest : null };
  }
  if (type !== "drawing") return null;
  const { points, pixels, prediction, outcome, recognitionMs, strokeMs } = record;
  if (!Array.isArray(points) || points.length > 16000 ||
      !points.every(point => point && finite(point.x) && finite(point.y)) ||
      (pixels !== null && (!Array.isArray(pixels) || pixels.length !== 784 ||
        !pixels.every(value => finite(value) && value >= 0 && value <= 1))) ||
      !["accepted", "low-confidence", "not-a-rune", "too-short", "inference-error"].includes(outcome)) return null;
  if (prediction !== null && (!prediction || !isModelClass(prediction.rune) || !finite(prediction.score) ||
      !Array.isArray(prediction.logits) || prediction.logits.length !== modelClasses.length || !prediction.logits.every(finite))) return null;
  return { ...base, intended: null, labelSource: null, points: points.map(({ x, y }) => ({ x, y })),
    pixels, prediction: prediction && { rune: prediction.rune, score: prediction.score, logits: prediction.logits },
    outcome, misclassified: null,
    input: ["mouse", "touch", "pen"].includes(record.input) ? record.input : "unknown",
    incoming: isRune(record.incoming) ? record.incoming : null,
    recognitionMs: finite(recognitionMs) ? recognitionMs : null, strokeMs: finite(strokeMs) ? strokeMs : null };
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const enabled = Boolean(process.env.BLOB_STORE_ID || process.env.BLOB_READ_WRITE_TOKEN);
  if (req.method === "GET") {
    return res.json(!enabled && process.env.NODE_ENV === "development" ? { enabled, localPlay: true } : { enabled });
  }
  if (req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");
    return res.status(405).end();
  }
  if (!enabled) return res.status(503).json({ error: "Shared storage is not configured. Your data remains in this browser." });
  const { session, records, consent, part = 1, parts = 1 } = req.body ?? {};
  if (consent !== true || typeof session !== "string" || !validId.test(session) ||
      !Array.isArray(records) || records.length === 0 || records.length > 5000 ||
      !Number.isSafeInteger(part) || !Number.isSafeInteger(parts) || part < 1 || part > parts) {
    return res.status(400).json({ error: "Invalid collection session." });
  }
  const filtered = records.map(record => validate(record, session));
  if (filtered.includes(null)) {
    return res.status(400).json({ error: "The session contains an invalid gameplay record." });
  }
  try {
    const path = parts === 1 ? `${session}.json` : `${session}/${part}.json`;
    await put(`spellcaster-gameplay/${path}`, JSON.stringify({
      schemaVersion: 2, mode: "normal", consent: true, session, part, parts, modelInput: input, records: filtered,
    }), { access: "private", contentType: "application/json", allowOverwrite: true });
    return res.status(201).json({ saved: true });
  } catch {
    return res.status(502).json({ error: "Shared storage could not save this session. You can retry or export it locally." });
  }
}
