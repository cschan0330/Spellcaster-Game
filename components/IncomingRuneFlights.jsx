import { enemyCastDelay, enemyCastDuration, rules } from "../lib/spellcaster-game";

export const runeVariants = 16;
export const runeStrip = element => `/assets/enemy-runes/${element}.png`;

export function chooseRuneVariants(sequence, previous) {
  return sequence.map(element => {
    const last = previous.get(element);
    let variant = Math.floor(Math.random() * (runeVariants - Number(last !== undefined)));
    if (last !== undefined && variant >= last) variant++;
    previous.set(element, variant);
    return { element, variant };
  });
}

export function previewCastingSlot(game, clock) {
  if (game?.phase !== "preview") return -1;
  const duration = (game.level.previewSeconds ?? rules.previewSeconds) +
    enemyCastDelay(game.incoming.length - 1) - enemyCastDelay(0);
  const elapsed = duration - (game.paused ? game.remaining : game.deadline - clock) / 1000;
  return game.incoming.findIndex((_, index) => {
    const start = enemyCastDelay(index) - .18;
    return elapsed >= start && elapsed < start + enemyCastDuration;
  });
}

export default function IncomingRuneFlights({ runes, singleCaster = false }) {
  return <div className="enemy-spells" aria-hidden="true" style={{ "--cast-duration": `${enemyCastDuration}s` }}>
    {runes.map(({ element, variant }, index) => {
      const caster = singleCaster ? 0 : index;
      return <span key={index} className={`enemy-spell ${element}`} style={{
        "--cast-delay": `${enemyCastDelay(index)}s`,
        "--rune-origin-x": `var(--caster-${caster}-x, var(--enemy-x, 50%))`,
        "--rune-origin-y": `var(--caster-${caster}-y, var(--enemy-y, 52%))`,
      }}>
        <span className="enemy-spell-glyph" style={{
          backgroundImage: `url(${runeStrip(element)})`,
          backgroundSize: `${runeVariants * 100}% 100%`,
          backgroundPositionX: `${variant * 100 / (runeVariants - 1)}%`,
        }} />
      </span>;
    })}
  </div>;
}
