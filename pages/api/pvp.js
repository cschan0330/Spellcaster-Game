import { createHash, randomBytes } from "node:crypto";
import { BlobPreconditionFailedError, get, put } from "@vercel/blob";
import { elements, randomElement } from "../../lib/spellcaster-game";
import { castPvp, joinPvp, leavePvp, pvpHP, rematchPvp, settlePvp } from "../../lib/spellcaster-pvp";

export const config = { api: { bodyParser: { sizeLimit: "8kb" } } };
const rooms = new Map();
const queueFile = "spellcaster-pvp/quick-match/queue.json";
const queueLifetime = 25_000;
const assignmentLifetime = 120_000;
let localQueue;
const hash = token => createHash("sha256").update(token).digest("hex");
const pathname = code => `spellcaster-pvp/${code}.json`;
const shared = () => Boolean(process.env.BLOB_STORE_ID || process.env.BLOB_READ_WRITE_TOKEN);
const visible = ({ players, expires, incoming, ...room }) => ({ ...room, players: players.map(({ element }) => ({ element })) });
const validCode = /^[A-F0-9]{10}$/;
const validToken = /^[a-f0-9]{48}$/;
const playerFor = token => ({ element: randomElement(), key: hash(token) });

function newRoom(player, now) {
  return { code: randomBytes(5).toString("hex").toUpperCase(), players: [player],
    hp: [pvpHP, pvpHP], guardStreaks: [0, 0], phase: "waiting", turn: 0, revision: 0,
    attacker: 0, winner: null, expires: now + 3600000 };
}

async function load(code) {
  if (!shared()) return rooms.get(code);
  const result = await get(pathname(code), {
    access: "private", useCache: false, headers: { "Accept-Encoding": "identity" },
  });
  return result && { room: await new Response(result.stream).json(), etag: result.blob.etag };
}

async function save(room, etag) {
  if (!shared()) {
    if (rooms.get(room.code)?.etag !== etag) return false;
    rooms.set(room.code, { room, etag: room.revision });
    return true;
  }
  try {
    await put(pathname(room.code), JSON.stringify(room), {
      access: "private", contentType: "application/json", ttlDays: 1,
      ...(etag === undefined ? {} : { ifMatch: etag }),
    });
    return true;
  } catch (error) {
    if (error instanceof BlobPreconditionFailedError) return false;
    throw error;
  }
}

async function loadQueue() {
  if (!shared()) return localQueue;
  const blob = await get(queueFile, {
    access: "private", useCache: false, headers: { "Accept-Encoding": "identity" },
  });
  return blob && { queue: await new Response(blob.stream).json(), etag: blob.blob.etag };
}

async function saveQueue(queue, etag) {
  if (!shared()) {
    if (localQueue?.etag !== etag) return false;
    localQueue = { queue, etag: (etag ?? 0) + 1 };
    return true;
  }
  try {
    await put(queueFile, JSON.stringify(queue), {
      access: "private", contentType: "application/json",
      ...(etag === undefined ? {} : { ifMatch: etag }),
    });
    return true;
  } catch (error) {
    if (error instanceof BlobPreconditionFailedError || (etag === undefined && await loadQueue())) return false;
    throw error;
  }
}

async function matched(room, key, now) {
  let entry = await load(room.code);
  if (!entry) {
    try {
      if (await save(room)) entry = { room };
    } catch (error) {
      entry = await load(room.code);
      if (!entry) throw error;
    }
    entry ??= await load(room.code);
  }
  const seat = entry?.room.players.findIndex(player => player.key === key) ?? -1;
  if (seat < 0) throw new Error("Quick Match room is unavailable.");
  return { room: visible(entry.room), seat, now };
}

async function quickMatch(action, token) {
  const key = hash(token);
  for (let attempt = 0; attempt < 8; attempt++) {
    const now = Date.now();
    const entry = await loadQueue();
    const waiting = entry?.queue.waiting?.expires > now ? entry.queue.waiting : null;
    const assignments = (entry?.queue.assignments ?? []).filter(item => item.expires > now);
    const match = assignments.find(item => item.room.players.some(player => player.key === key));
    if (match) return matched(match.room, key, now);

    if (action === "quick-cancel") {
      if (waiting?.player.key !== key) return { cancelled: true };
      if (await saveQueue({ waiting: null, assignments }, entry?.etag)) return { cancelled: true };
      continue;
    }
    if (action === "quick-sync" && waiting?.player.key !== key) return { expired: true };
    if (waiting?.player.key === key) {
      if (waiting.expires - now > 15_000) return { waiting: true };
      if (await saveQueue({ waiting: { ...waiting, expires: now + queueLifetime }, assignments }, entry?.etag)) {
        return { waiting: true };
      }
      continue;
    }
    const player = playerFor(token);
    if (waiting) {
      const room = joinPvp(newRoom(waiting.player, now), player);
      assignments.push({ room, expires: now + assignmentLifetime });
      if (await saveQueue({ waiting: null, assignments }, entry?.etag)) return matched(room, key, now);
    } else if (await saveQueue({ waiting: { player, expires: now + queueLifetime }, assignments }, entry?.etag)) {
      return { waiting: true };
    }
  }
  return null;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).end();
  }
  if (!shared() && process.env.NODE_ENV !== "development") return res.status(503).json({ error: "PvP storage is unavailable." });
  // Development rooms are process-local. Remove expired rooms before accepting new work.
  for (const [code, entry] of rooms) if (entry.room.expires < Date.now()) rooms.delete(code);
  const { action, code, token, rune, turn, bitmap } = req.body ?? {};
  const now = Date.now();
  if (typeof token !== "string" || !validToken.test(token)) return res.status(400).json({ error: "Invalid player session." });
  try {
    if (["quick-join", "quick-sync", "quick-cancel"].includes(action)) {
      const result = await quickMatch(action, token);
      return result ? res.json(result) : res.status(409).json({ error: "Matchmaking is busy. Try again." });
    }
    if (action === "create") {
      const room = newRoom(playerFor(token), now);
      await save(room);
      return res.json({ room: visible(room), seat: 0, now });
    }
    if (typeof code !== "string" || !validCode.test(code)) return res.status(400).json({ error: "Enter a valid room code." });
    if (!["join", "sync", "cast", "leave", "rematch"].includes(action) ||
        (action === "rematch" && !Number.isInteger(turn)) ||
        (action === "cast" && (!elements.includes(rune) || !Number.isInteger(turn) ||
          typeof bitmap !== "string" || !/^[A-Za-z0-9+/]{1046}==$/.test(bitmap)))) {
      return res.status(400).json({ error: "Invalid duel action." });
    }
    const key = hash(token);
    for (let attempt = 0; attempt < 4; attempt++) {
      const entry = await load(code);
      if (!entry || entry.room.expires <= now) return res.status(404).json({ error: "Room not found or expired." });
      const { room } = entry;
      let seat = room.players.findIndex(player => player.key === key);
      let next = room;
      if (action === "join" && seat < 0) {
        if (room.phase !== "waiting") return res.status(409).json({ error: "This room is no longer open." });
        seat = 1;
        next = joinPvp(room, playerFor(token));
      } else if (seat < 0) {
        return res.status(403).json({ error: "You are not in this room." });
      } else if (action === "cast") {
        next = castPvp(room, seat, { rune, turn, bitmap });
      } else if (action === "rematch") {
        next = rematchPvp(room, seat, turn, now);
      } else if (action === "leave") {
        next = leavePvp(room, seat);
      } else {
        next = settlePvp(room);
      }
      if (next === room) return res.json({ room: visible(room), seat, now });
      next = { ...next, revision: room.revision + 1 };
      if (await save(next, entry.etag)) return res.json({ room: visible(next), seat, now });
    }
    return res.status(409).json({ error: "The turn changed. Try again." });
  } catch {
    return res.status(502).json({ error: "The duel server could not reach room storage." });
  }
}
