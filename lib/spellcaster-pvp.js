import { focusAt, resolveHits, rules } from "./spellcaster-game.js";

export const pvpHP = 5;
export const pvpWindow = 8000;
const revealTime = 950;

function attacking(room, attacker, now) {
  return { ...room, attacker, phase: "attack", turn: room.turn + 1, opensAt: now,
    deadline: now + pvpWindow, incoming: null, bitmap: null, hit: null };
}

export function settlePvp(room, now) {
  if (!room.deadline || now < room.deadline) return room;
  if (room.phase === "defend") return resolve(room, null, now);
  if (room.phase === "result") return attacking(room, 1 - room.attacker, now);
  if (room.phase === "attack") return attacking(room, 1 - room.attacker, now);
  return room;
}

function resolve(room, counter, now) {
  const defender = 1 - room.attacker;
  const streaks = [...(room.guardStreaks ?? [0, 0])];
  const focus = focusAt(streaks[room.attacker]);
  const shieldBroken = Boolean(focus?.breaksShield && counter === rules.counterOf[room.incoming]);
  const [damage] = resolveHits([room.incoming], shieldBroken ? [] : [counter],
    room.players[defender].element, focus?.damage ?? rules.playerSpellDamage);
  streaks[defender] = damage ? 0 : Math.min(streaks[defender] + 1, rules.focusTiers.at(-1).guards);
  const hp = [...room.hp];
  hp[defender] = Math.max(0, hp[defender] - damage);
  const ended = hp[defender] === 0;
  return { ...room, hp, guardStreaks: streaks, phase: ended ? "over" : "result", turn: room.turn + 1,
    winner: ended ? room.attacker : null, deadline: ended ? null : now + 950,
    hit: { target: defender, rune: room.incoming, counter, damage, shieldBroken } };
}

export function joinPvp(room, player, now) {
  return attacking({ ...room, players: [...room.players, player] }, 0, now);
}

export function castPvp(room, player, { turn, rune, bitmap }, now) {
  const current = settlePvp(room, now);
  if (turn !== current.turn || now < current.opensAt) return current;
  if (current.phase === "attack" && player === current.attacker) {
    return { ...current, phase: "defend", turn: current.turn + 1, incoming: rune, bitmap, hit: null,
      opensAt: now + revealTime, deadline: now + revealTime + pvpWindow };
  }
  if (current.phase === "defend" && player !== current.attacker) return resolve(current, rune, now);
  return current;
}

export function leavePvp(room, player) {
  if (room.phase === "over") return room;
  return { ...room, phase: "over", turn: room.turn + 1, deadline: null,
    winner: room.players.length === 2 ? 1 - player : null, hit: null, forfeited: true };
}
