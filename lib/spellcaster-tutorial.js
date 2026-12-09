import { elements, focusAt, rules } from "./spellcaster-game";

// A practice run: no duel, no timer, and nothing is saved or shared.
// Steps: trace any stroke, draw each rune, see a scribble rejected, counter incoming spells,
// block three combos in a row to reach 6 guards, break the opponent's block, attack its weakness,
// then win a real duel.
export const tutorialEnemy = "lightning";
export const tutorialPlayer = "fire";
export const tutorialSteps = [
  { kind: "trace" },
  ...elements.map((rune) => ({ kind: "rune", rune })),
  { kind: "scribble" },
  { kind: "counter", incoming: ["fire"] },
  { kind: "counter", incoming: ["earth"] },
  { kind: "counter", incoming: ["wind", "water"] },
  { kind: "focus", incoming: ["water", "fire", "earth", "lightning", "wind", "water"], combo: 2 },
  { kind: "shield", enemy: tutorialEnemy },
  { kind: "weakness", enemy: tutorialEnemy },
  { kind: "duel", enemy: tutorialEnemy },
];

// Steps where the player draws on the tutorial panel (the final duel uses the real duel instead).
export function drawsInPanel(state) {
  const step = currentStep(state);
  return Boolean(step && !state.done && step.kind !== "duel");
}

// After this many misses on one step, the player may skip it.
export const skipAfterMisses = 3;

// The duel's cast rule, as in recognize() in pages/index.jsx: the recognizer's "none"
// is rejected, and any other rune is cast at a score of 0.60 or more.
export function castOutcome(prediction) {
  if (prediction.rune === "none") return "not-a-rune";
  return prediction.score >= 0.60 ? "accepted" : "low-confidence";
}

const label = (rune) => rune[0].toUpperCase() + rune.slice(1);
const guards = (count) => `${count} ${count === 1 ? "guard" : "guards"}`;

export function startTutorial() {
  return { step: 0, slot: 0, misses: 0, guards: 0, done: false, message: "", passed: false };
}

export function currentStep(state) {
  return tutorialSteps[state.step];
}

// The enemy spell the player is blocking now, or null outside the blocking steps.
export function incomingSpell(state) {
  const step = currentStep(state);
  return step && (step.kind === "counter" || step.kind === "focus") ? step.incoming[state.slot] : null;
}

// The spells of the current combo still to block, from the current one on.
export function remainingSpells(state) {
  const step = currentStep(state);
  if (!step || (step.kind !== "counter" && step.kind !== "focus")) return [];
  const end = step.combo ? (Math.floor(state.slot / step.combo) + 1) * step.combo : step.incoming.length;
  return step.incoming.slice(state.slot, end);
}

// The opponent casts a new combo when the slot starts one (always true for a single combo at slot 0).
export function startsCombo(state) {
  const step = currentStep(state);
  return Boolean(step?.combo) && state.slot % step.combo === 0;
}

// The rune the player should draw now, or null when any stroke will do.
export function expectedRune(state) {
  const step = currentStep(state);
  if (!step) return null;
  if (step.kind === "rune") return step.rune;
  if (step.kind === "counter" || step.kind === "focus") return rules.counterOf[step.incoming[state.slot]];
  if (step.kind === "weakness") return rules.counterOf[step.enemy];
  if (step.kind === "shield") return null;
  return null;
}

// Damage of the player's spell against the opponent: Focused damage, doubled on a weakness.
export function attackDamage(rune, enemy, guardStreak) {
  const base = focusAt(guardStreak)?.damage ?? rules.playerSpellDamage;
  return base * (rune === rules.counterOf[enemy] ? rules.weaknessMultiplier : 1);
}

// A new step always starts with an empty message: the result of the step before is shown
// in the scene, and the new step's own text explains what comes next.
function nextStep(state, extra = {}) {
  const step = state.step + 1;
  return { step, slot: 0, misses: 0, guards: state.guards, done: step >= tutorialSteps.length,
    message: "", passed: true, ...extra };
}

function miss(state, message, extra = {}) {
  return { ...state, misses: state.misses + 1, message, passed: false, ...extra };
}

// attempt: { outcome: "too-short" | "accepted" | "not-a-rune" | "low-confidence" | "inference-error", rune }
export function checkAttempt(state, attempt) {
  const step = currentStep(state);
  if (!step || state.done) return state;
  const { outcome, rune } = attempt;
  if (outcome === "too-short") return miss(state, "Draw a longer continuous stroke.");
  if (outcome === "inference-error") return miss(state, "Recognition failed. Try the stroke again.");
  const cast = outcome === "accepted";

  switch (step.kind) {
    case "trace":
      return nextStep(state);
    case "rune":
      if (cast && rune === step.rune) return nextStep(state);
      return miss(state, cast
        ? `That read as ${label(rune)}. Follow the ${label(step.rune)} shape.`
        : "Rune unclear. Follow the shape shown.");
    case "scribble":
      if (!cast) return nextStep(state);
      return miss(state, `That looked like ${label(rune)}. Scribble something messier.`);
    case "counter": {
      const incoming = step.incoming[state.slot];
      const counter = rules.counterOf[incoming];
      if (!cast) return miss(state, "Rune unclear. Try again.");
      if (rune !== counter) {
        return miss(state, `${label(rune)} does not block ${label(incoming)}. ${label(incoming)} is countered by ${label(counter)}.`);
      }
      if (state.slot + 1 < step.incoming.length) {
        return { ...state, slot: state.slot + 1, misses: 0, passed: false,
          message: `Blocked ${label(incoming)}! Now counter the next spell.` };
      }
      return nextStep(state);
    }
    case "focus": {
      // Blocks in this step build a streak from zero; a wrong rune is a hit and resets it.
      const incoming = step.incoming[state.slot];
      const counter = rules.counterOf[incoming];
      if (!cast) return miss(state, "Rune unclear. Try again.");
      if (rune !== counter) {
        return miss(state, `${label(rune)} does not block ${label(incoming)}, so you were hit. `
          + `Taking damage resets the streak to 0. Start again from the first spell.`, { slot: 0, guards: 0 });
      }
      const streak = state.guards + 1;
      const damage = focusAt(streak)?.damage ?? rules.playerSpellDamage;
      const gain = focusAt(streak) ? ` Your attacks now deal ${damage} damage.` : "";
      if (state.slot + 1 < step.incoming.length) {
        const next = (state.slot + 1) % step.combo === 0 ? " Here comes the next combo." : " Block the next one too.";
        return { ...state, slot: state.slot + 1, guards: streak, misses: 0, passed: false,
          message: `Blocked ${label(incoming)}! ${guards(streak)} in a row.${gain}${next}` };
      }
      return nextStep(state, { guards: streak });
    }
    case "shield": {
      // The opponent blocks with the rune that counters the attack; 6 or more guards shatter that block.
      if (!cast) return miss(state, "Rune unclear. Try again.");
      return nextStep(state);
    }
    case "weakness": {
      const weakness = rules.counterOf[step.enemy];
      if (!cast) return miss(state, "Rune unclear. Try again.");
      if (rune !== weakness) {
        return miss(state, `${label(rune)} hits for ${attackDamage(rune, step.enemy, state.guards)} damage. `
          + `A ${label(step.enemy)} wizard is weak to ${label(weakness)}: draw ${label(weakness)} for double damage.`);
      }
      return nextStep(state);
    }
    default:
      return state;
  }
}

export function skipStep(state) {
  if (state.done || state.misses < skipAfterMisses) return state;
  const step = currentStep(state);
  // Skipping the Focused step still lets the weakness step show a Focused attack.
  const extra = step.kind === "focus" ? { guards: step.incoming.length } : {};
  return { ...nextStep(state, extra), passed: false };
}
