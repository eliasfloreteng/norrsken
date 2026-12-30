import { expect, test } from "bun:test";
import { kpNeeded, scorePlace, type Place } from "./score.ts";
import { geomagneticLatitude } from "./sky.ts";
import type { CloudHour, KpPoint, Ovation } from "./sources.ts";

const stockholm: Place = { key: "s", id: 1, name: "Stockholm", lat: 59.33, lon: 18.07, kind: "saved" };
// 22:00 local in midwinter: fully dark.
const night = Date.parse("2026-01-19T21:00:00Z");

const kpFlat = (kp: number): KpPoint[] => [{ start: night - 12 * 3_600_000, kp, kind: "estimated" }, ...Array.from({ length: 8 }, (_, i) => ({ start: night - 9 * 3_600_000 + i * 3 * 3_600_000, kp, kind: "predicted" as const }))];
const sky = (cover: number): CloudHour[] => Array.from({ length: 48 }, (_, i) => ({ t: night - 12 * 3_600_000 + i * 3_600_000, total: cover, low: cover, mid: cover, high: cover }));

function ovalAt(edgeLat: number, prob: number): Ovation {
  const grid = new Uint8Array(360 * 181);
  for (let lon = 0; lon < 360; lon++) for (let lat = edgeLat; lat <= 75; lat++) grid[lon * 181 + lat + 90] = prob;
  return { observedAt: "", forecastAt: "", grid };
}

test("Stockholm needs about Kp 5 for a naked-eye display", () => {
  expect(kpNeeded(geomagneticLatitude(59.33, 18.07))).toBeCloseTo(5, 0);
});

test("a G3 storm on a clear dark night alerts in Stockholm", () => {
  const f = scorePlace(stockholm, { ovation: ovalAt(58, 40), kp: kpFlat(7), clouds: sky(5) }, night);
  expect(f.now.score).toBeGreaterThan(0.8);
  expect(f.tonight.peak).toBeGreaterThan(0.8);
});

test("the same storm under overcast skies does not", () => {
  const f = scorePlace(stockholm, { ovation: ovalAt(58, 40), kp: kpFlat(7), clouds: sky(95) }, night);
  expect(f.now.score).toBe(0);
});

test("a quiet clear night does not", () => {
  const f = scorePlace(stockholm, { ovation: ovalAt(66, 10), kp: kpFlat(2), clouds: sky(0) }, night);
  expect(f.now.score).toBeLessThan(0.15);
});

test("daylight scores zero however strong the storm", () => {
  const noon = Date.parse("2026-01-19T11:00:00Z");
  const f = scorePlace(stockholm, { ovation: ovalAt(55, 80), kp: kpFlat(9), clouds: sky(0) }, noon);
  expect(f.now.score).toBe(0);
  expect(f.tonight.hours.length).toBeGreaterThan(8);
});
