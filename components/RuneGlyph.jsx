import { RUNE_COLORS, runePolyline } from '../lib/rune-visuals';

// A recognizable elemental silhouette, not a text substitute or a second classifier.
export default function RuneGlyph({element='fire',size=64,className='',title='',decorative=true}) {
  return <svg className={`rune-glyph ${className}`} viewBox="0 0 100 100" width={size} height={size}
    fill="none" role={decorative?'presentation':'img'} aria-hidden={decorative?'true':undefined}
    aria-label={decorative?undefined:(title||`${element} rune`)} style={{'--rune-color':RUNE_COLORS[element]||RUNE_COLORS.fire}}>
    <circle cx="50" cy="50" r="46" stroke="currentColor" strokeWidth=".7" strokeDasharray="2 7" opacity=".7" />
    <circle cx="50" cy="50" r="39" stroke="currentColor" strokeWidth=".9" opacity=".48" />
    <polyline points={runePolyline(element)} stroke="currentColor" strokeWidth="5.4"
      strokeLinejoin="round" strokeLinecap="round" />
    <circle cx="50" cy="50" r="3" fill="currentColor" opacity=".35" />
  </svg>;
}
