// Sun position and geomagnetic latitude, both closed-form so nothing here needs an API.

const rad = Math.PI / 180;
const deg = 180 / Math.PI;

/** Sun altitude in degrees (NOAA's low-precision algorithm, good to ~0.1°, plenty for twilight). */
export function sunAltitude(date: Date, lat: number, lon: number): number {
  const jd = date.getTime() / 86_400_000 + 2440587.5;
  const n = jd - 2451545.0;
  const L = (280.46 + 0.9856474 * n) % 360;
  const g = ((357.528 + 0.9856003 * n) % 360) * rad;
  const lambda = (L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * rad;
  const epsilon = (23.439 - 0.0000004 * n) * rad;
  const ra = Math.atan2(Math.cos(epsilon) * Math.sin(lambda), Math.cos(lambda));
  const dec = Math.asin(Math.sin(epsilon) * Math.sin(lambda));
  const gmst = (18.697374558 + 24.06570982441908 * n) % 24;
  const lst = (gmst * 15 + lon) * rad;
  const ha = lst - ra;
  const phi = lat * rad;
  return Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(ha)) * deg;
}

// Geographic position of the IGRF-14 dipole (geomagnetic) north pole for 2025.
const POLE_LAT = 80.85;
const POLE_LON = -72.68;

/** Dipole geomagnetic latitude. Crude, but the aurora oval follows it far better than geographic latitude. */
export function geomagneticLatitude(lat: number, lon: number): number {
  const a = lat * rad;
  const p = POLE_LAT * rad;
  return Math.asin(Math.sin(a) * Math.sin(p) + Math.cos(a) * Math.cos(p) * Math.cos((lon - POLE_LON) * rad)) * deg;
}

/** Great-circle distance in km. */
export function distanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = (lat2 - lat1) * rad;
  const dLon = (lon2 - lon1) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/**
 * Which night an instant belongs to, as the local-solar date of the evening.
 * Shifting by longitude and then 12 h makes 18:00 and 03:00 the next morning the same night.
 */
export function nightKey(date: Date, lon: number): string {
  const localSolar = date.getTime() + (lon / 15) * 3_600_000 - 12 * 3_600_000;
  return new Date(localSolar).toISOString().slice(0, 10);
}
