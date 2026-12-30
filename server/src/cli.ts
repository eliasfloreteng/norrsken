// `bun run tonight [name:lat,lon …]` prints tonight's verdict per place from live data.
import { scorePlace, type Place } from "./score.ts";
import { fetchClouds, fetchKp, fetchOvation } from "./sources.ts";

const args = process.argv.slice(2);
const places: Place[] = (args.length ? args : ["Stockholm:59.33,18.07", "Luleå:65.58,22.15", "Kiruna:67.85,20.22", "Abisko:68.35,18.83"]).map((a, i) => {
  const [name, coords] = a.split(":");
  const [lat, lon] = coords!.split(",").map(Number);
  return { key: `cli${i}`, id: null, name: name!, lat: lat!, lon: lon!, kind: "saved" };
});
const [ovation, kp, clouds] = await Promise.all([fetchOvation(), fetchKp(), fetchClouds(places)]);
const pct = (x: number) => `${Math.round(x * 100)}%`.padStart(4);
for (const [i, p] of places.entries()) {
  const f = scorePlace(p, { ovation, kp, clouds: clouds[i] ?? null });
  console.log(`\n${p.name}  geomag ${f.geomagLat}°  needs Kp ${f.kpNeeded}  night ${f.night}`);
  console.log(`  now ${pct(f.now.score)}  aurora ${pct(f.now.aurora)} (${f.now.source}, ovation ${f.now.ovation})  clear ${pct(f.now.clear)}  dark ${pct(f.now.dark)}  Kp ${f.now.kp}`);
  console.log(`  tonight peak ${pct(f.tonight.peak)} at ${f.tonight.peakAt}  Kp max ${f.tonight.kpMax}`);
  console.log("  " + f.tonight.hours.map((h) => `${h.t.slice(11, 13)}h ${pct(h.score)}/${h.cloud ?? "?"}c`).join("  "));
}
