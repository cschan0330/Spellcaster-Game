import { elements, rules } from "../lib/spellcaster-game";

const label = element => element[0].toUpperCase() + element.slice(1);

export function Rune({ element, named = false }) {
  return <span className={`rune ${element}`} role={named ? undefined : "img"} aria-label={named ? undefined : label(element)}>
    <span className="element-pixel" aria-hidden="true" />
    {named && <span>{label(element)}</span>}
  </span>;
}

export default function CounterGuide({ incoming }) {
  return <section className="counter-guide panel" aria-label="Counter spell list">
    <ul>{elements.map((element) => (
      <li key={element} className={element === incoming ? "incoming-counter" : undefined}>
        <Rune element={element} named /><span aria-label="countered by">&rarr;</span><Rune element={rules.counterOf[element]} named />
      </li>
    ))}</ul>
  </section>;
}
