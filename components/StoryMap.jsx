import { arenaEnvironments } from "../lib/spellcaster-environments";
import { STAGES } from "../lib/spellcaster-stages";

// Center points in percent of the 16:9 overworld artwork.
const positions = [
  [7, 79], [15, 84], [25, 79], [33, 76], [42, 80],
  [52, 71], [61, 76], [73, 67], [82, 55], [72, 49],
  [60, 44], [51, 40], [58, 27], [71, 25], [82, 20],
];
const portraitPositions = [
  [61, 6], [40, 10], [28, 14], [56, 17], [63, 21],
  [31, 25], [46, 32], [65, 37], [20, 45], [53, 51],
  [27, 62], [60, 69], [16, 77], [46, 86], [66, 90],
];
export default function StoryMap({ selected, unlocked, cleared, onSelect }) {
  return <div className="adv-map" aria-label="Story stage map">
    <picture>
      <source media="(max-width: 700px) and (pointer: coarse)" srcSet="/assets/story/campaign-map-mobile.webp" />
      <img src="/assets/story/campaign-map.webp" alt="" className="adv-map-art" />
    </picture>
    <svg className="adv-map-route" aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none">
      {positions.slice(1).map(([x, y], index) => <line key={index}
        x1={positions[index][0]} y1={positions[index][1]} x2={x} y2={y}
        data-open={index + 1 < unlocked} vectorEffect="non-scaling-stroke" />)}
    </svg>
    <ol className="adv-map-stages">
      {STAGES.map((stage, index) => {
        const locked = index >= unlocked;
        const complete = index < cleared;
        const [x, y] = positions[index];
        const [portraitX, portraitY] = portraitPositions[index];
        return <li key={stage.id} style={{
          "--wide-x": `${x}%`, "--wide-y": `${y}%`,
          "--portrait-x": `${portraitX}%`, "--portrait-y": `${portraitY}%`,
        }}>
          <button type="button" className="adv-map-node" disabled={locked}
            aria-pressed={selected === index} data-cleared={complete}
            aria-label={`Stage ${stage.index}, ${stage.name}, ${arenaEnvironments[stage.environment].label}${locked ? ", locked" : complete ? ", cleared" : ""}`}
            onClick={() => onSelect(index)}>
            {stage.index}
          </button>
        </li>;
      })}
    </ol>
  </div>;
}
