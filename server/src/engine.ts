import { apnsEnabled, send } from "./apns.ts";
import { config } from "./config.ts";
import { scorePlace, type Inputs, type Place, type PlaceForecast } from "./score.ts";
import { distanceKm, nightKey } from "./sky.ts";
import { stormsAhead, type Storm } from "./storms.ts";
import { fetchClouds, fetchKp, fetchOvation, type CloudHour, type KpPoint, type Ovation } from "./sources.ts";
import { store } from "./store.ts";

/** Current location closer than this to a saved place is that place, not a second row. */
const SAME_PLACE_KM = 30;
const CLOUD_TTL = 30 * 60_000;

export type Snapshot = {
  updatedAt: string;
  ovationAt: string | null;
  kpNow: number | null;
  places: PlaceForecast[];
  /** Big storms predicted over the next three nights, for the places that could see them. */
  storms: Storm[];
  errors: string[];
};

let ovation: Ovation | null = null;
let kp: KpPoint[] = [];
let clouds = new Map<string, { at: number; hours: CloudHour[] }>();
let snapshot: Snapshot = { updatedAt: new Date(0).toISOString(), ovationAt: null, kpNow: null, places: [], storms: [], errors: [] };

export const latest = () => snapshot;

export function activePlaces(): Place[] {
  const saved: Place[] = store.places().map((p) => ({ key: `p${p.id}`, id: p.id, name: p.name, lat: p.lat, lon: p.lon, kind: "saved" }));
  const loc = store.location();
  if (loc && !saved.some((p) => distanceKm(p.lat, p.lon, loc.lat, loc.lon) < SAME_PLACE_KM)) {
    saved.unshift({ key: "current", id: null, name: loc.name ?? "Här", lat: loc.lat, lon: loc.lon, kind: "current" });
  }
  return saved;
}

const cloudKey = (p: Place) => `${p.lat.toFixed(2)},${p.lon.toFixed(2)}`;

let running: Promise<Snapshot> | null = null;

/** Fetch what's stale, rescore every place, then decide on pushes. Concurrent calls share one run. */
export function refresh(): Promise<Snapshot> {
  running ??= (async () => {
    const errors: string[] = [];
    const places = activePlaces();
    const missing = places.filter((p) => {
      const c = clouds.get(cloudKey(p));
      return !c || Date.now() - c.at > CLOUD_TTL;
    });
    const [ov, k, cl] = await Promise.allSettled([fetchOvation(), fetchKp(), fetchClouds(missing)]);
    if (ov.status === "fulfilled") ovation = ov.value;
    else errors.push(`ovation: ${ov.reason}`);
    if (k.status === "fulfilled") kp = k.value;
    else errors.push(`kp: ${k.reason}`);
    if (cl.status === "fulfilled") missing.forEach((p, i) => clouds.set(cloudKey(p), { at: Date.now(), hours: cl.value[i] ?? [] }));
    else errors.push(`clouds: ${cl.reason}`);

    const forecasts = places.map((p) => {
      const inputs: Inputs = { ovation, kp, clouds: clouds.get(cloudKey(p))?.hours ?? null };
      return scorePlace(p, inputs);
    });
    snapshot = {
      updatedAt: new Date().toISOString(),
      ovationAt: ovation?.forecastAt ?? null,
      kpNow: forecasts[0]?.now.kp ?? null,
      places: forecasts,
      storms: stormsAhead(kp, places, (p) => clouds.get(cloudKey(p))?.hours ?? null, { minKp: config.stormKp, leadHours: config.stormLeadHours }),
      errors,
    };
    if (errors.length) console.warn("refresh errors", errors);
    await alert(forecasts).catch((e) => console.error("alert failed", e));
    await alertStorms(snapshot.storms).catch((e) => console.error("storm alert failed", e));
    return snapshot;
  })().finally(() => {
    running = null;
  });
  return running;
}

const pct = (x: number) => `${Math.round(x * 100)} %`;
const clock = (iso: string) => new Date(iso).toLocaleTimeString("sv-SE", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Stockholm" });
const kpText = (k: number | null) => (k === null ? "" : `Kp ${k.toFixed(1).replace(".", ",")}`);

export type Alert = { kind: "now" | "tonight"; forecast: PlaceForecast };

/** At most one "now" and one "tonight" per place and night; a "now" makes a later "tonight" moot. */
export function decide(forecasts: PlaceForecast[], nowMs = Date.now()): Alert[] {
  const out: Alert[] = [];
  for (const f of forecasts) {
    const key = f.place.key;
    if (f.now.score >= config.nowThreshold && !store.wasSent(key, f.night, "now")) {
      out.push({ kind: "now", forecast: f });
    } else if (
      f.tonight.peak >= config.tonightThreshold &&
      f.tonight.peakAt !== null &&
      Date.parse(f.tonight.peakAt) > nowMs + 3_600_000 &&
      !store.wasSent(key, f.night, "tonight") &&
      !store.wasSent(key, f.night, "now")
    ) {
      out.push({ kind: "tonight", forecast: f });
    }
  }
  return out;
}

export function compose(alerts: Alert[]): { title: string; body: string } {
  const nowOnes = alerts.filter((a) => a.kind === "now");
  const group = nowOnes.length ? nowOnes : alerts;
  const kind = group[0]!.kind;
  const best = group.reduce((a, b) => ((kind === "now" ? b.forecast.now.score : b.forecast.tonight.peak) > (kind === "now" ? a.forecast.now.score : a.forecast.tonight.peak) ? b : a));
  const f = best.forecast;
  const names = group.map((a) => a.forecast.place.name);
  const where = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} och ${names.at(-1)}`;
  if (kind === "now") {
    const cloud = f.now.cloud === null ? "" : `, ${f.now.cloud} % moln`;
    return {
      title: `Norrsken nu · ${where}`,
      body: `${pct(f.now.score)} chans att se det med blotta ögat. ${kpText(f.now.kp)}${cloud}. Titta norrut.`,
    };
  }
  const peakHour = f.tonight.hours.find((h) => h.t === f.tonight.peakAt);
  return {
    title: `Norrsken i kväll · ${where}`,
    body: `${pct(f.tonight.peak)} chans runt ${clock(f.tonight.peakAt!)}. ${kpText(peakHour?.kp ?? null)} väntas${peakHour?.cloud != null ? `, ${peakHour.cloud} % moln` : ""}.`,
  };
}

export async function pushAll(message: { title: string; body: string }, collapseId?: string) {
  if (!apnsEnabled()) {
    console.warn("APNs not configured, would have sent:", message);
    return [];
  }
  const results = [];
  for (const d of store.devices()) {
    const r = await send({
      deviceToken: d.token,
      environment: d.environment,
      pushType: "alert",
      priority: 10,
      collapseId,
      payload: { aps: { alert: message, sound: "default", "interruption-level": "time-sensitive" } },
    });
    if (r.status === 410 || r.reason === "BadDeviceToken") store.deleteDevice(d.token);
    results.push({ token: d.token.slice(0, 8), ...r });
  }
  return results;
}

async function alert(forecasts: PlaceForecast[]) {
  const alerts = decide(forecasts);
  if (!alerts.length) return;
  const message = compose(alerts);
  const results = await pushAll(message, `norrsken-${alerts[0]!.kind}`);
  console.log("pushed", message.title, results);
  const nowOnes = alerts.some((a) => a.kind === "now");
  for (const a of alerts) {
    // Only the kind that went out is marked; a "tonight" bumped by a "now" can still never fire later (decide checks "now").
    if (nowOnes && a.kind !== "now") continue;
    store.markSent(a.forecast.place.key, a.forecast.night, a.kind, a.kind === "now" ? a.forecast.now.score : a.forecast.tonight.peak);
  }
}

/** The weekday the night ends on, so a storm night reads "natten mot fredag". */
const morningAfter = (night: string) => new Date(Date.parse(night + "T12:00:00Z") + 86_400_000).toLocaleDateString("sv-SE", { weekday: "long", timeZone: "UTC" });

/** "i natt" for the night we're in or about to start, else "natten mot <weekday>", counted in Stockholm's nights. */
export function whenText(night: string, nowMs = Date.now()): string {
  return night <= nightKey(new Date(nowMs), 18) ? "i natt" : `natten mot ${morningAfter(night)}`;
}

export function composeStorm(s: Storm, upgraded: boolean, nowMs = Date.now()): { title: string; body: string } {
  const kp = s.kpMax.toFixed(1).replace(".", ",").replace(",0", "");
  const names = s.places.map((p) => p.name);
  const where = names.length <= 1 ? names[0] ?? "" : `${names.slice(0, -1).join(", ")} och ${names.at(-1)}`;
  const withCloud = s.places.filter((p) => p.cloud !== null);
  const clouds = withCloud.length
    ? `Molnprognos: ${withCloud.map((p) => `${p.name} ${p.cloud} %`).join(", ")}.`
    : "Molnprognosen når inte så långt än.";
  return {
    title: `${upgraded ? "Starkare: " : ""}Norrskensstorm ${whenText(s.night, nowMs)}`,
    body: `Kp ${kp} (G${s.g}) väntas ${clock(s.from)}–${clock(s.to)}. Kan synas från ${where}. ${clouds}`,
  };
}

/** One heads-up per storm night, and one more if the forecast is raised by a whole Kp step. */
async function alertStorms(storms: Storm[]) {
  for (const s of storms) {
    if (s.places.length === 0) continue;
    const sent = store.sentScore("storm", s.night, "ahead");
    if (sent !== null && s.kpMax < sent + 1) continue;
    const message = composeStorm(s, sent !== null);
    const results = await pushAll(message, `norrsken-storm-${s.night}`);
    console.log("pushed", message.title, results);
    store.markSent("storm", s.night, "ahead", s.kpMax);
  }
}
