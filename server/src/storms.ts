import { kpNeeded, clearFactor, darkFactor, type Place } from "./score.ts";
import { geomagneticLatitude, nightKey, sunAltitude } from "./sky.ts";
import type { CloudHour, KpPoint } from "./sources.ts";

const HOUR = 3_600_000;

export type StormPlace = { key: string; name: string; kpNeeded: number; cloud: number | null; clear: number | null };

/** A predicted geomagnetic storm on one night, with the places dark enough and far enough north to see it. */
export type Storm = {
  night: string;
  kpMax: number;
  /** NOAA G scale: Kp 5 = G1 … Kp 9 = G5. */
  g: number;
  from: string;
  to: string;
  places: StormPlace[];
};

export const gScale = (kp: number) => Math.max(0, Math.min(5, Math.floor(kp + 0.01) - 4));

/**
 * Predicted 3-hour Kp blocks at or above `minKp`, grouped into nights. A block counts for a place
 * when any hour of it is dark there and its Kp clears what that latitude needs, so a daytime
 * storm or one too weak for the south never alerts. Blocks starting within `leadHours` are left
 * to the nowcast alerts.
 */
export function stormsAhead(
  kp: KpPoint[],
  places: Place[],
  clouds: (p: Place) => CloudHour[] | null,
  opts: { minKp: number; leadHours: number },
  nowMs = Date.now(),
): Storm[] {
  const byNight = new Map<string, Storm>();
  for (const block of kp) {
    if (block.kind !== "predicted" || block.kp < opts.minKp || block.start < nowMs + opts.leadHours * HOUR) continue;
    for (const p of places) {
      const need = kpNeeded(Math.abs(geomagneticLatitude(p.lat, p.lon)));
      if (block.kp < need) continue;
      const darkHour = [0, 1, 2].map((i) => block.start + i * HOUR).find((t) => darkFactor(sunAltitude(new Date(t), p.lat, p.lon)) >= 0.5);
      if (darkHour === undefined) continue;

      const night = nightKey(new Date(darkHour), p.lon);
      const storm = byNight.get(night) ?? { night, kpMax: 0, g: 0, from: new Date(block.start).toISOString(), to: new Date(block.start + 3 * HOUR).toISOString(), places: [] };
      storm.kpMax = Math.max(storm.kpMax, block.kp);
      storm.g = gScale(storm.kpMax);
      if (block.start < Date.parse(storm.from)) storm.from = new Date(block.start).toISOString();
      if (block.start + 3 * HOUR > Date.parse(storm.to)) storm.to = new Date(block.start + 3 * HOUR).toISOString();

      // Cloud forecast at the darkest hour, when Open-Meteo reaches that far (3 days).
      const c = clouds(p)?.find((h) => h.t === darkHour);
      const cf = c ? clearFactor(c) : null;
      const existing = storm.places.find((sp) => sp.key === p.key);
      if (!existing) storm.places.push({ key: p.key, name: p.name, kpNeeded: Math.round(need * 10) / 10, cloud: cf?.cloud ?? null, clear: cf?.clear ?? null });
      else if (cf && (existing.clear === null || cf.clear > existing.clear)) Object.assign(existing, { cloud: cf.cloud, clear: cf.clear });
      byNight.set(night, storm);
    }
  }
  return [...byNight.values()].sort((a, b) => a.night.localeCompare(b.night));
}
