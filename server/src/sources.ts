// Every upstream fetch lives here: NOAA SWPC has moved its JSON products before.

const UA = "norrsken/0.1 (+https://github.com/eliasfloreteng/norrsken)";

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: { "user-agent": UA }, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`${res.status} from ${url}`);
  return (await res.json()) as T;
}

export type Ovation = {
  observedAt: string;
  forecastAt: string;
  /** probability (0–100) indexed [lon 0..359][lat -90..90] */
  grid: Uint8Array;
};

export async function fetchOvation(): Promise<Ovation> {
  const raw = await getJson<{ "Observation Time": string; "Forecast Time": string; coordinates: [number, number, number][] }>(
    "https://services.swpc.noaa.gov/json/ovation_aurora_latest.json",
  );
  const grid = new Uint8Array(360 * 181);
  for (const [lon, lat, p] of raw.coordinates) grid[lon * 181 + (lat + 90)] = p;
  return { observedAt: raw["Observation Time"], forecastAt: raw["Forecast Time"], grid };
}

export function ovationAt(o: Ovation, lon: number, lat: number): number {
  const lo = ((Math.round(lon) % 360) + 360) % 360;
  const la = Math.max(-90, Math.min(90, Math.round(lat)));
  return o.grid[lo * 181 + (la + 90)] ?? 0;
}

export type KpPoint = { start: number; kp: number; kind: "observed" | "estimated" | "predicted" };

/** 3-hourly Kp, a week back plus three days ahead. */
export async function fetchKp(): Promise<KpPoint[]> {
  const raw = await getJson<{ time_tag: string; kp: number; observed: string }[]>(
    "https://services.swpc.noaa.gov/products/noaa-planetary-k-index-forecast.json",
  );
  return raw.map((r) => ({
    start: Date.parse(r.time_tag + "Z"),
    kp: r.kp,
    kind: r.observed as KpPoint["kind"],
  }));
}

export function kpAt(series: KpPoint[], t: number): number | null {
  for (const p of series) if (t >= p.start && t < p.start + 3 * 3_600_000) return p.kp;
  return null;
}

export type CloudHour = { t: number; total: number; low: number; mid: number; high: number };

/** Hourly cloud layers for several places in one Open-Meteo call (it accepts comma-separated coordinates). */
export async function fetchClouds(places: { lat: number; lon: number }[]): Promise<CloudHour[][]> {
  if (places.length === 0) return [];
  const url = new URL("https://api.open-meteo.com/v1/forecast");
  url.searchParams.set("latitude", places.map((p) => p.lat.toFixed(3)).join(","));
  url.searchParams.set("longitude", places.map((p) => p.lon.toFixed(3)).join(","));
  url.searchParams.set("hourly", "cloud_cover,cloud_cover_low,cloud_cover_mid,cloud_cover_high");
  url.searchParams.set("forecast_days", "3");
  url.searchParams.set("past_hours", "2");
  url.searchParams.set("timezone", "UTC");
  type One = { hourly: { time: string[]; cloud_cover: number[]; cloud_cover_low: number[]; cloud_cover_mid: number[]; cloud_cover_high: number[] } };
  const raw = await getJson<One | One[]>(url.toString());
  const list = Array.isArray(raw) ? raw : [raw];
  return list.map(({ hourly: h }) =>
    h.time.map((time, i) => ({
      t: Date.parse(time + ":00Z"),
      total: h.cloud_cover[i] ?? 100,
      low: h.cloud_cover_low[i] ?? 100,
      mid: h.cloud_cover_mid[i] ?? 100,
      high: h.cloud_cover_high[i] ?? 100,
    })),
  );
}
