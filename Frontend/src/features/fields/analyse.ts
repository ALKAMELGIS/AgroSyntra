import { api, imageUrl, type Observation } from "@/lib/api";
import { observationImage, observationMapReady } from "./indices";
import { upsertObservation } from "./useFieldIndexObservations";

/**
 * One index analysis per field · date · index, shared by every caller (timeline card, map layer, Status tab, prefetch):
 * a second request for the same date joins the one in flight instead of computing again. Results land in the shared
 * observation list at once, and their map image is fetched ahead so the date opens without waiting.
 */
type Fresh = Observation & { cached?: boolean };
const inflight = new Map<string, Promise<Fresh>>();

export function analyse(fieldId: string, sceneId: string, index: string): Promise<Fresh> {
  const key = `${fieldId}:${sceneId}:${index}`;
  let p = inflight.get(key);
  if (!p) {
    p = api<Fresh>(`/fields/${fieldId}/analysis`, { body: { scene_id: sceneId, index, stretch: "absolute" } })
      .then((o) => {
        upsertObservation(fieldId, o);
        warmImage(o);
        return o;
      })
      .finally(() => inflight.delete(key));
    inflight.set(key, p);
  }
  return p;
}

export function analysing(fieldId: string, sceneId: string, index: string): boolean {
  return inflight.has(`${fieldId}:${sceneId}:${index}`);
}

/** Fetch an observation's map image into the blob cache (no-op when already there). */
export function warmImage(o: Observation | null | undefined, contrast = true) {
  if (!observationMapReady(o)) return;
  void imageUrl(observationImage(o, contrast)).catch(() => undefined);
  if (contrast && o.contrast_url) void imageUrl(o.image_url).catch(() => undefined);
}

/* Background prefetch of the dates next to the one on screen: at most two at a time, newest request first, and a
   request that is no longer wanted (the user moved on) is dropped before it starts. */
const MAX_PARALLEL = 2;
let running = 0;
let queue: { fieldId: string; sceneId: string; index: string }[] = [];

export function prefetchAnalyses(fieldId: string, index: string, sceneIds: string[]) {
  const want = sceneIds.filter((s) => !analysing(fieldId, s, index)).map((sceneId) => ({ fieldId, sceneId, index }));
  queue = want; // replaces what was queued for the previous selection
  pump();
}

function pump() {
  while (running < MAX_PARALLEL && queue.length) {
    const job = queue.shift()!;
    running++;
    analyse(job.fieldId, job.sceneId, job.index).catch(() => undefined).finally(() => { running--; pump(); });
  }
}
