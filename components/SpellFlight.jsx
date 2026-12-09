import { playerCastDuration } from '../lib/spellcaster-game';
import RuneGlyph from './RuneGlyph';

// Separate silhouettes / particles are defined for each element in spellcaster.css.
// The actual classified rune is still decided only by ONNX.
export default function SpellFlight({element,drawing,id}) {
  if(!element)return null;
  return <div className="cast-flight" key={id} style={{'--cast-duration':`${playerCastDuration}s`}} aria-hidden="true">
    <span className={`spell-shot ${element}`}>
      <span className="spell-shot-sigil" />
      <span className="spell-shot-shape"><RuneGlyph element={element} size="100%"/></span>
      {drawing&&<img src={drawing} alt=""/>}
      <span className="spell-shot-core" />
      <span className="spell-shot-trail" />
    </span>
  </div>;
}
