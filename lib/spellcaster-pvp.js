import { focusAt, resolveHits, rules } from "./spellcaster-game.js";

export const pvpHP = 5;
export const canRematchPvp = room => room?.phase === "over" &&
  room.players.length === 2 && !room.forfeited && !room.rematchClosed;

function attacking(room, attacker) {
  return { ...room, attacker, phase: "attack", turn: room.turn + 1,
    incoming: null, bitmap: null, hit: null };
}

export function settlePvp(room) {
  return room.phase === "result" ? attacking(room, 1 - room.attacker) : room;
}

function resolve(room, counter) {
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
  const next = attacking(room, defender);
  return { ...next, hp, guardStreaks: streaks, phase: ended ? "over" : "attack",
    winner: ended ? room.attacker : null,
    hit: { target: defender, rune: room.incoming, counter, damage, shieldBroken } };
}

export function joinPvp(room, player) {
  return attacking({ ...room, players: [...room.players, player] }, 0);
}

export function castPvp(room, player, { turn, rune, bitmap }) {
  const current = settlePvp(room);
  if (turn !== current.turn) return current;
  if (current.phase === "attack" && player === current.attacker) {
    return { ...current, phase: "defend", turn: current.turn + 1, incoming: rune, bitmap, hit: null };
  }
  if (current.phase === "defend" && player !== current.attacker) return resolve(current, rune);
  return current;
}

export function rematchPvp(room, player, turn, now) {
  if (!canRematchPvp(room) || turn !== room.turn || room.rematchReady?.[player]) return room;
  const rematchReady = [...(room.rematchReady ?? [false, false])];
  rematchReady[player] = true;
  if (!rematchReady.every(Boolean)) return { ...room, rematchReady };
  const openingAttacker = 1 - (room.openingAttacker ?? 0);
  return attacking({
    ...room, openingAttacker, hp: [pvpHP, pvpHP], guardStreaks: [0, 0],
    winner: null, rematchReady: [false, false], expires: now + 3600000,
  }, openingAttacker);
}

export function leavePvp(room, player) {
  if (room.phase === "over") return canRematchPvp(room) ? { ...room, rematchClosed: true } : room;
  return { ...room, phase: "over", turn: room.turn + 1,
    winner: room.players.length === 2 ? 1 - player : null, hit: null, forfeited: true };
}
