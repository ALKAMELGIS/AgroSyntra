import { BatteryMedium, CloudRain, Droplets, Thermometer, Wind } from "lucide-react";
import { num } from "@/lib/format";

export type Latest = { air_temp_c?: number; rh_pct?: number; rain_last_mm?: number; rain_24h_mm?: number; rain_7d_mm?: number; wind_ms?: number; solar_wm2?: number; leaf_wetness?: number; battery_mv?: number };
export type Station = {
  id: string; connection_id: string; provider: string; external_id: string; name: string; device: string; lat: number | null; lon: number | null; altitude_m: number | null;
  last_communication: string | null; online: boolean; hours_since: number | null; latest: Latest; field_id: string | null; field_name: string | null; field_link: "auto" | "manual";
};

export function Readings({ l }: { l: Latest }) {
  const items: [React.ReactNode, string, string][] = [];
  if (l.air_temp_c != null) items.push([<Thermometer size={13} key="t" />, `${num(l.air_temp_c, 1)}°`, "Air temperature"]);
  if (l.rh_pct != null) items.push([<Droplets size={13} key="h" />, `${num(l.rh_pct, 0)}%`, "Relative humidity"]);
  if (l.rain_24h_mm != null) items.push([<CloudRain size={13} key="r" />, `${num(l.rain_24h_mm, 1)} mm`, "Rain, last 24 h"]);
  if (l.wind_ms != null) items.push([<Wind size={13} key="w" />, `${num(l.wind_ms, 1)} m/s`, "Wind speed"]);
  if (l.battery_mv != null) items.push([<BatteryMedium size={13} key="b" />, `${num(l.battery_mv / 1000, 2)} V`, "Battery"]);
  if (!items.length) return null;
  return <span className="sn-read">{items.map(([i, v, t]) => <span key={t} title={t}>{i}<b className="num">{v}</b></span>)}</span>;
}

