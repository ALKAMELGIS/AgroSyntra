import { Sprout } from "lucide-react";
import { Button, Empty, Spinner } from "@/design-system/components";
import type { FieldT, Prescription, ZoneMapT } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { RxEditor, type RxKind } from "./RxEditor";

/** OneSoil-style VRA workspace for one prescription (new or existing): editor panel; the map shows rate | source. */
export function RxTool({ field, rxId, zoneMapId, kind, onExit, onEditZones }: {
  field: FieldT; rxId?: string; zoneMapId?: string; kind?: RxKind; onExit: () => void; onEditZones: () => void;
}) {
  const zms = useApi<ZoneMapT[]>(`/fields/${field.id}/zone-maps`, [field.id]);
  const rx = useApi<Prescription>(rxId ? `/prescriptions/${rxId}` : null, [rxId]);
  if (!zms.data || (rxId && !rx.data && rx.loading)) return <Spinner />;
  const maps = (zms.data ?? []).filter((z) => z.zones.length);
  if (!maps.length) return <Empty icon={<Sprout size={26} />} title="Build zones first" text="A prescription assigns a rate to each management zone." action={<Button variant="primary" onClick={onEditZones}>Build zones</Button>} />;
  return (
    <RxEditor key={rxId ?? "new"} field={field} zoneMaps={maps} existing={rx.data ?? null} initialZoneMapId={zoneMapId} initialKind={kind}
      onClose={onExit} onSaved={() => undefined} onEditZones={onEditZones} onZoneMapsChanged={() => void zms.reload()} />
  );
}
