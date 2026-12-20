/**
 * The agent ↔ map link, keyed by Location ID. An answer names the locations it is about; the map highlights them, and a
 * location chip zooms to its feature. The map page listens (FieldsWorkspace); anywhere else, the chip opens the field.
 */
export type AgentLocation = { location_id: string; field_id: string; name: string; bbox: [number, number, number, number] };

const FOCUS = "ags:map-focus";
const HIGHLIGHT = "ags:map-highlight";

/** Zoom the map to a location. Returns false when no map is listening (the caller then opens the field). */
export function focusLocation(loc: AgentLocation): boolean {
  const ev = new CustomEvent(FOCUS, { detail: loc, cancelable: true });
  window.dispatchEvent(ev);
  return ev.defaultPrevented;
}

/** Highlight these locations on the map (an empty list clears it). */
export function highlightLocations(locs: AgentLocation[]) {
  window.dispatchEvent(new CustomEvent(HIGHLIGHT, { detail: locs }));
}

export function onMapFocus(fn: (loc: AgentLocation) => void) {
  const h = (e: Event) => { e.preventDefault(); fn((e as CustomEvent<AgentLocation>).detail); };
  window.addEventListener(FOCUS, h);
  return () => window.removeEventListener(FOCUS, h);
}

export function onMapHighlight(fn: (locs: AgentLocation[]) => void) {
  const h = (e: Event) => fn((e as CustomEvent<AgentLocation[]>).detail ?? []);
  window.addEventListener(HIGHLIGHT, h);
  return () => window.removeEventListener(HIGHLIGHT, h);
}


/** An answer about an index shows it on the map: the live layer of that index (and only some of its classes when
 *  `classes` names them), zoomed to the field. */
export type AgentLayer = { index: string; field_id?: string | null; bbox?: [number, number, number, number] | null; classes?: string[] | null };
const LAYER = "ags:map-layer";
export function showMapLayer(l: AgentLayer): boolean {
  const ev = new CustomEvent(LAYER, { detail: l, cancelable: true });
  window.dispatchEvent(ev);
  return ev.defaultPrevented;
}
export function onMapLayer(fn: (l: AgentLayer) => void) {
  const h = (e: Event) => { e.preventDefault(); fn((e as CustomEvent<AgentLayer>).detail); };
  window.addEventListener(LAYER, h);
  return () => window.removeEventListener(LAYER, h);
}
