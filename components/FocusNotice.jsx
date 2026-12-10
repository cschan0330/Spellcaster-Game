export default function FocusNotice({ focus, guards }) {
  if (!focus) return null;

  return <div key={focus.guards} className="focus-combo" style={{ color: focus.color }} role="status">
    <span>Focused!</span>
    <span>{guards} guards</span>
  </div>;
}
