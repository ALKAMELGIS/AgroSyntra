/** The map's click → the BIM layer, without loading three.js until the Models tool opens (BimMap registers itself). */
type Pick = (pt: { x: number; y: number }, ev: MouseEvent) => boolean;
let impl: Pick = () => false;
export const registerBimPick = (f: Pick) => { impl = f; };
export const bimPick: Pick = (pt, ev) => impl(pt, ev);
