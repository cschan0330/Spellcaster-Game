import { rules } from "../lib/spellcaster-game";

export default function HealthBar({ hp, owner, maximum = rules.startingHP }) {
  return <span className="health-pixels" data-low={hp / maximum <= .3} role="meter"
    aria-label={`${owner} health`} aria-valuemin={0} aria-valuemax={maximum} aria-valuenow={hp}>
    {Array.from({ length: 10 }, (_, index) => {
      const portion = Math.max(0, Math.min(1, hp / maximum * 10 - index));
      return <span key={index} className="health-cell" style={{ "--fill": `${100 * portion}%` }} aria-hidden="true" />;
    })}
  </span>;
}
