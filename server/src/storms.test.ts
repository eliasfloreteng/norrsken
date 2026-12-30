import { expect, test } from "bun:test";
import { composeStorm, whenText } from "./engine.ts";
import type { Place } from "./score.ts";
import type { KpPoint } from "./sources.ts";
import { stormsAhead } from "./storms.ts";

const H = 3_600_000;
const stockholm: Place = { key: "s", id: 1, name: "Hemma", lat: 59.34, lon: 18.1, kind: "saved" };
const malmo: Place = { key: "m", id: 2, name: "Malmö", lat: 55.6, lon: 13.0, kind: "saved" };
const opts = { minKp: 6, leadHours: 3 };
// Monday 12:00 UTC in midwinter.
const now = Date.parse("2027-01-18T12:00:00Z");

function series(blocks: Record<string, number>): KpPoint[] {
  return Array.from({ length: 24 }, (_, i) => {
    const start = Date.parse("2027-01-18T00:00:00Z") + i * 3 * H;
    const iso = new Date(start).toISOString().slice(0, 16);
    return { start, kp: blocks[iso] ?? 2, kind: start < now ? ("observed" as const) : ("predicted" as const) };
  });
}

test("a G3 storm tomorrow night alerts in Stockholm but not where it's too weak", () => {
  const storms = stormsAhead(series({ "2027-01-19T21:00": 7, "2027-01-20T00:00": 6.67 }), [stockholm, malmo], () => null, opts, now);
  expect(storms).toHaveLength(1);
  expect(storms[0]!.night).toBe("2027-01-19");
  expect(storms[0]!.g).toBe(3);
  expect(storms[0]!.places.map((p) => p.name)).toEqual(["Hemma", "Malmö"]);

  const weak = stormsAhead(series({ "2027-01-19T21:00": 6 }), [stockholm, malmo], () => null, opts, now);
  expect(weak[0]!.places.map((p) => p.name)).toEqual(["Hemma"]);
});

test("a storm in daylight or below the bar doesn't count", () => {
  expect(stormsAhead(series({ "2027-01-19T09:00": 8 }), [stockholm], () => null, opts, now)).toHaveLength(0);
  expect(stormsAhead(series({ "2027-01-19T21:00": 5.67 }), [stockholm], () => null, opts, now)).toHaveLength(0);
});

test("the message names the night, the G level and the places", () => {
  const [storm] = stormsAhead(series({ "2027-01-20T21:00": 7.33 }), [stockholm], () => null, opts, now);
  const m = composeStorm(storm!, false, now);
  expect(m.title).toBe("Norrskensstorm natten mot torsdag");
  expect(m.body).toContain("Kp 7,3 (G3)");
  expect(m.body).toContain("Hemma");
  expect(whenText("2027-01-18", now)).toBe("i natt");
  expect(whenText("2027-01-19", now)).toBe("natten mot onsdag");
});
