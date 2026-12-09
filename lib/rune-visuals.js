// Original stylized visual language for the existing five classes. This file is
// presentation-only; never use these paths in place of ONNX inference.
export const RUNE_COLORS = Object.freeze({
  fire:'#ff9560',water:'#76daff',earth:'#b9e68d',wind:'#9ef5df',lightning:'#d7a5ff',
});
export const RUNE_PATHS = Object.freeze({
  fire:[[.05,-.47],[.28,-.14],[.31,.10],[.17,.34],[.07,.19],[-.01,.47],[-.25,.29],[-.33,.03],[-.22,-.22],[-.09,-.04],[.05,-.47]],
  water:[[0,-.48],[.26,-.16],[.35,.09],[.29,.31],[.11,.45],[-.13,.43],[-.29,.26],[-.34,.06],[-.21,-.19],[0,-.48]],
  earth:[[0,-.46],[.43,.38],[-.43,.38],[0,-.46]],
  wind:[[-.27,-.40],[-.05,-.48],[.20,-.37],[.31,-.15],[.20,.02],[-.06,.10],[-.29,.29],[-.20,.44],[.05,.48],[.28,.35]],
  lightning:[[-.12,-.49],[.23,-.49],[-.06,-.04],[.28,-.04],[-.26,.49],[-.10,.10],[-.33,.10],[-.12,-.49]],
});
export function runePolyline(element, size=100, padding=.26) {
  const points=RUNE_PATHS[element] || RUNE_PATHS.fire;
  return points.map(([x,y])=>`${(size/2+x*size*(1-padding)).toFixed(1)},${(size/2+y*size*(1-padding)).toFixed(1)}`).join(' ');
}
export const ENCHANTED_WEAPON_LABELS=Object.freeze({
  acid:'Corrupted splash',dagger:'Windbound daggers',spear:'Elemental spear',sword:'Rune-forged blade',
  staff:'Storm staff',claw:'Enchanted claws',axe:'Emberbound axe',greatsword:'Runic greatsword',
  breath:'Dragon breath',spell:'Arcane invocation',
});
