/** The fields ticked in the field list: the scope every tool works on (map, dates, legend, weather, Advisor). */
import { useSyncExternalStore } from "react";

let ids: string[] = [];
const subs = new Set<() => void>();
export function setFieldScope(next: string[]) {
  if (next.length === ids.length && next.every((x, i) => x === ids[i])) return;
  ids = next;
  subs.forEach((f) => f());
}
export function useFieldScope(): string[] {
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => ids);
}
