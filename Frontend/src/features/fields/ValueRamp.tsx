import { INDEX_INFO, indexPosition, indexRampCss, type FieldIndex } from "./indices";

/** A field's value on its index scale: the class colours as a thin bar and a mark where the value falls (the field
 *  list's compact reading, as farm apps show it). Left to right is low to high in both languages. */
export function ValueRamp({ ix, v }: { ix: FieldIndex; v: number }) {
  const at = indexPosition(ix, v);
  return (
    <span className="vramp" dir="ltr" aria-hidden>
      <span className="vramp-bar" style={{ background: indexRampCss(ix) }} />
      <i style={{ left: `${(at * 100).toFixed(1)}%` }} />
    </span>
  );
}

/** The phone's map legend: the index scale standing at the map's edge, high at the top, with the farm's value marked
 *  (Classes) or Max / Min (Contrast, where each field is stretched over its own range). Tapping it opens the full legend. */
export function VerticalRamp({ ix, contrast, v, onOpen }: { ix: FieldIndex; contrast: boolean; v?: number | null; onOpen?: () => void }) {
  const [lo, hi] = contrast ? ["Max", "Min"] : [INDEX_INFO[ix].range[1], INDEX_INFO[ix].range[0]];
  const at = !contrast && v != null ? indexPosition(ix, v) : null;
  return (
    <button type="button" className="vramp-v" dir="ltr" onClick={onOpen} aria-label={`${INDEX_INFO[ix].label} scale`}>
      <span className="vramp-v-bar" style={{ background: indexRampCss(ix, contrast, "0deg") }} />
      <span className="vramp-v-ticks"><span className="num">{lo}</span><span className="num">{hi}</span></span>
      {at != null && <b className="vramp-v-at num" style={{ bottom: `${(at * 100).toFixed(1)}%` }}>{v!.toFixed(2)}</b>}
    </button>
  );
}
