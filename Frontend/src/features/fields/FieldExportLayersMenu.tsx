import { FlaskConical, Layers, Map, MapPinned, PenLine, SquareDashed } from "lucide-react";
import type { ReactNode } from "react";
import { download, type FieldT, type Prescription, type ZoneMapT } from "@/lib/api";
import { useToast } from "@/design-system/components";
import { errorMessage, useApi } from "@/lib/hooks";

function exportFieldBoundaries(fields: FieldT[]) {
  const fc = {
    type: "FeatureCollection" as const,
    features: fields.map((f) => ({
      type: "Feature" as const,
      geometry: f.geometry,
      properties: { id: f.id, name: f.name, area_ha: f.area_ha },
    })),
  };
  const blob = new Blob([JSON.stringify(fc)], { type: "application/geo+json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fields.length === 1 ? `${fields[0].name}-boundaries.geojson` : `fields-boundaries-${fields.length}.geojson`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 500);
}

function MenuRow({
  icon,
  label,
  count,
  disabled,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  count?: number;
  disabled?: boolean;
  onClick?: () => void;
}) {
  return (
    <button type="button" role="menuitem" className={disabled ? "disabled" : undefined} disabled={disabled} onClick={onClick}>
      <span className="ws-export-row-main">
        {icon}
        <span>{label}</span>
      </span>
      {count != null && count > 0 && <span className="ws-export-count">{count}</span>}
    </button>
  );
}

export function FieldExportLayersMenu({ fields, onDone }: { fields: FieldT[]; onDone?: () => void }) {
  const toast = useToast();
  const single = fields.length === 1 ? fields[0] : null;
  const zms = useApi<ZoneMapT[]>(single ? `/fields/${single.id}/zone-maps` : null, [single?.id]);
  const rx = useApi<Prescription[]>(single ? `/fields/${single.id}/prescriptions` : null, [single?.id]);

  const productivity = (zms.data ?? []).filter((z) => z.source === "productivity");
  const sampling = (zms.data ?? []).filter((z) => z.source === "sampling");
  const lastRx = rx.data?.length
    ? [...rx.data].sort((a, b) => b.created_at.localeCompare(a.created_at))[0]
    : null;
  const lastSample = sampling.length
    ? [...sampling].sort((a, b) => b.created_at.localeCompare(a.created_at))[0]
    : null;
  const multi = fields.length > 1;

  const run = async (fn: () => void | Promise<void>) => {
    try {
      await fn();
      onDone?.();
    } catch (e) {
      toast(errorMessage(e), true);
    }
  };

  return (
    <div className="ws-export-layers-menu" role="menu" aria-label="Export field layers">
      <MenuRow
        icon={<SquareDashed size={16} />}
        label="Field boundaries"
        count={fields.length}
        onClick={() => run(() => { exportFieldBoundaries(fields); toast("Field boundaries exported"); })}
      />
      <MenuRow
        icon={<Layers size={16} />}
        label="Productivity maps"
        count={multi ? undefined : productivity.length}
        disabled={multi || !productivity.length}
        onClick={() => run(async () => {
          const zm = productivity[0];
          if (!zm.image_url) { toast("No raster image for this zone map", true); return; }
          await download(zm.image_url.replace(/^\/api\/v1/, ""), `${zm.name}.png`);
          toast("Productivity map exported");
        })}
      />
      <MenuRow
        icon={<MapPinned size={16} />}
        label="Productivity zones"
        count={multi ? undefined : productivity.length}
        disabled={multi || !productivity.length}
        onClick={() => run(async () => {
          const zm = productivity[0];
          await download(`/zone-maps/${zm.id}/export?format=geojson`, `${zm.name}-zones.geojson`);
          toast("Productivity zones exported");
        })}
      />
      <hr className="ws-export-divider" />
      <MenuRow
        icon={<PenLine size={16} />}
        label="Last Prescription maps"
        disabled={multi || !lastRx}
        onClick={() => run(async () => {
          await download(`/prescriptions/${lastRx!.id}/export?format=geojson`, `${lastRx!.name}.geojson`);
          toast("Prescription map exported");
        })}
      />
      <MenuRow
        icon={<FlaskConical size={16} />}
        label="Last Soil Sampling maps"
        disabled={multi || !lastSample}
        onClick={() => run(async () => {
          await download(`/zone-maps/${lastSample!.id}/export?format=geojson`, `${lastSample!.name}.geojson`);
          toast("Soil sampling map exported");
        })}
      />
      {multi && (
        <p className="ws-export-hint">Layer exports below boundaries need a single selected field.</p>
      )}
      {!single && fields.length === 0 && (
        <p className="ws-export-hint"><Map size={14} /> Select a field to export layers.</p>
      )}
    </div>
  );
}
