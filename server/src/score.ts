import { distanceKm, geomagneticLatitude, nightKey, sunAltitude } from "./sky.ts";
import { kpAt, ovationAt, type CloudHour, type KpPoint, type Ovation } from "./sources.ts";

export type Place = { key: string; id: number | null; name: string; lat: number; lon: number; kind: "saved" | "current" };

export type HourScore = {
  t: string;
  /** 0–1: chance to see it with the naked eye, the product of the three below. */
  score: number;
  aurora: number;
  clear: number;
  dark: number;
  kp: number | null;
  cloud: number | null;
  sunAlt: number;
};

export type PlaceForecast = {
  place: Place;
  geomagLat: number;
  /** Kp at which a naked-eye display becomes about even odds here. */
  kpNeeded: number;
  now: HourScore & { ovation: number; source: "nowcast" | "kp" };
  night: string;
  tonight: { peak: number; peakAt: string | null; darkFrom: string | null; darkTo: string | null; kpMax: number | null; hours: HourScore[] };
};

export type Inputs = { ovation: Ovation | null; kp: KpPoint[]; clouds: CloudHour[] | null };

const HOUR = 3_600_000;
const clamp = (x: number) => Math.max(0, Math.min(1, x));

/**
 * Equatorward edge of the oval sits near 66–67° geomagnetic at Kp 0 and moves ~2° per Kp step;
 * a naked-eye display low in the north needs it within a couple of degrees. Calibrated so
 * Stockholm needs ~Kp 5, Luleå ~2.5 and Kiruna ~1, which matches what people there report.
 */
export function kpNeeded(geomagLat: number): number {
  return Math.max(0, (68 - geomagLat) / 2);
}

export function auroraFromKp(kp: number, need: number): number {
  // Logistic around the needed Kp; 0.5 Kp per e-fold keeps one Kp step from being a cliff.
  return 1 / (1 + Math.exp(-(kp - need) / 0.5));
}

/**
 * OVATION gives the chance of aurora *overhead* per 1° cell. From the ground you see the
 * oval well up to ~250 km away and low on the horizon out to ~1000 km, so take the best
 * distance-weighted cell. 30 % overhead within reach is treated as a sure naked-eye sighting.
 */
export function auroraFromOvation(o: Ovation, lat: number, lon: number): { value: number; raw: number } {
  let best = 0;
  let raw = 0;
  const north = lat >= 0 ? 1 : -1;
  for (let dLat = -2; dLat <= 12; dLat++) {
    const cLat = Math.round(lat) + dLat * north;
    if (Math.abs(cLat) > 90) continue;
    const span = Math.min(180, Math.ceil(12 / Math.max(0.1, Math.cos((cLat * Math.PI) / 180))));
    for (let dLon = -span; dLon <= span; dLon++) {
      const cLon = Math.round(lon) + dLon;
      const p = ovationAt(o, cLon, cLat);
      if (p === 0) continue;
      const d = distanceKm(lat, lon, cLat, cLon);
      const w = d <= 250 ? 1 : d >= 1000 ? 0 : 1 - (d - 250) / 750;
      if (p * w > best) {
        best = p * w;
        raw = p;
      }
    }
  }
  return { value: clamp(best / 30), raw };
}

/** Thin high cloud only dims it; low and mid cloud hide it. Clear below ~20 % effective, hopeless above ~85 %. */
export function clearFactor(c: CloudHour | undefined): { clear: number; cloud: number | null } {
  if (!c) return { clear: 0.5, cloud: null };
  const eff = 100 * (1 - (1 - c.low / 100) * (1 - c.mid / 100) * (1 - (0.5 * c.high) / 100));
  return { clear: clamp((85 - eff) / 65), cloud: Math.round(eff) };
}

/** Full darkness below −12° (nautical twilight); nothing to see above −4°. */
export function darkFactor(sunAlt: number): number {
  return clamp((-4 - sunAlt) / 8);
}

function hourScore(place: Place, t: number, aurora: number, kp: number | null, clouds: CloudHour[] | null): HourScore {
  const sunAlt = sunAltitude(new Date(t), place.lat, place.lon);
  const dark = darkFactor(sunAlt);
  const hourStart = Math.floor(t / HOUR) * HOUR;
  const { clear, cloud } = clearFactor(clouds?.find((c) => c.t === hourStart));
  return {
    t: new Date(t).toISOString(),
    score: round(aurora * clear * dark),
    aurora: round(aurora),
    clear: round(clear),
    dark: round(dark),
    kp,
    cloud,
    sunAlt: Math.round(sunAlt * 10) / 10,
  };
}

const round = (x: number) => Math.round(x * 100) / 100;

export function scorePlace(place: Place, inputs: Inputs, nowMs = Date.now()): PlaceForecast {
  const geomagLat = geomagneticLatitude(place.lat, place.lon);
  const need = kpNeeded(Math.abs(geomagLat));

  const kpNow = kpAt(inputs.kp, nowMs);
  const fromKp = kpNow === null ? 0 : auroraFromKp(kpNow, need);
  const ov = inputs.ovation ? auroraFromOvation(inputs.ovation, place.lat, place.lon) : null;
  // The nowcast sees the oval as it is; Kp is a planet-wide 3-hour average, so it only backs it up.
  const useNowcast = ov !== null && ov.value >= fromKp * 0.8;
  const auroraNow = ov === null ? fromKp : Math.max(ov.value, fromKp * 0.8);
  const now = { ...hourScore(place, nowMs, auroraNow, kpNow, inputs.clouds), ovation: ov?.raw ?? 0, source: useNowcast ? "nowcast" : "kp" } as PlaceForecast["now"];

  // "Tonight" is the night we're in, or the next one if it's daytime: the next 24 h of hours that share its night key.
  let night = nightKey(new Date(nowMs), place.lon);
  if (darkFactor(sunAltitude(new Date(nowMs), place.lat, place.lon)) === 0) {
    for (let t = nowMs; t < nowMs + 24 * HOUR; t += HOUR) {
      if (darkFactor(sunAltitude(new Date(t), place.lat, place.lon)) > 0) {
        night = nightKey(new Date(t), place.lon);
        break;
      }
    }
  }

  const hours: HourScore[] = [];
  const start = Math.floor(nowMs / HOUR) * HOUR;
  for (let t = start; t < start + 30 * HOUR; t += HOUR) {
    if (nightKey(new Date(t), place.lon) !== night) continue;
    const kp = kpAt(inputs.kp, t);
    // Within the nowcast's ~1 h horizon the current value stands; beyond it, only Kp is known.
    const aurora = t < nowMs + HOUR ? auroraNow : kp === null ? 0 : auroraFromKp(kp, need);
    const h = hourScore(place, t, aurora, kp, inputs.clouds);
    if (h.dark > 0) hours.push(h);
  }

  const peak = hours.reduce<HourScore | null>((a, h) => (a === null || h.score > a.score ? h : a), null);
  const kps = hours.map((h) => h.kp).filter((k): k is number => k !== null);
  return {
    place,
    geomagLat: Math.round(geomagLat * 10) / 10,
    kpNeeded: Math.round(need * 10) / 10,
    now,
    night,
    tonight: {
      peak: peak?.score ?? 0,
      peakAt: peak?.t ?? null,
      darkFrom: hours[0]?.t ?? null,
      darkTo: hours.at(-1)?.t ?? null,
      kpMax: kps.length ? Math.max(...kps) : null,
      hours,
    },
  };
}
