import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { config } from "./config.ts";
import type { PushEnvironment } from "./apns.ts";

mkdirSync(dirname(config.databasePath), { recursive: true });
const db = new Database(config.databasePath, { create: true });
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS places (id INTEGER PRIMARY KEY, name TEXT NOT NULL, lat REAL NOT NULL, lon REAL NOT NULL, created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS location (id INTEGER PRIMARY KEY CHECK (id = 1), name TEXT, lat REAL NOT NULL, lon REAL NOT NULL, updated_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS devices (token TEXT PRIMARY KEY, environment TEXT NOT NULL, updated_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS sent (place_key TEXT NOT NULL, night TEXT NOT NULL, kind TEXT NOT NULL, score REAL NOT NULL, sent_at TEXT NOT NULL, PRIMARY KEY (place_key, night, kind));
  CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`);

export type SavedPlace = { id: number; name: string; lat: number; lon: number };
export type CurrentLocation = { name: string | null; lat: number; lon: number; updatedAt: string };

const now = () => new Date().toISOString();

export const store = {
  places: () => db.query<SavedPlace, []>("SELECT id, name, lat, lon FROM places ORDER BY id").all(),
  addPlace(name: string, lat: number, lon: number): SavedPlace {
    return db
      .query<SavedPlace, [string, number, number, string]>("INSERT INTO places (name, lat, lon, created_at) VALUES (?, ?, ?, ?) RETURNING id, name, lat, lon")
      .get(name, lat, lon, now())!;
  },
  deletePlace: (id: number) => db.run("DELETE FROM places WHERE id = ?", [id]).changes > 0,

  location: () =>
    db.query<CurrentLocation, []>("SELECT name, lat, lon, updated_at AS updatedAt FROM location WHERE id = 1").get() ?? null,
  setLocation: (lat: number, lon: number, name: string | null) =>
    db.run("INSERT INTO location (id, name, lat, lon, updated_at) VALUES (1, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name, lat = excluded.lat, lon = excluded.lon, updated_at = excluded.updated_at", [name, lat, lon, now()]),

  devices: () => db.query<{ token: string; environment: PushEnvironment }, []>("SELECT token, environment FROM devices").all(),
  upsertDevice: (token: string, environment: PushEnvironment) =>
    db.run("INSERT INTO devices (token, environment, updated_at) VALUES (?, ?, ?) ON CONFLICT(token) DO UPDATE SET environment = excluded.environment, updated_at = excluded.updated_at", [token, environment, now()]),
  deleteDevice: (token: string) => db.run("DELETE FROM devices WHERE token = ?", [token]),

  wasSent: (placeKey: string, night: string, kind: string) =>
    db.query("SELECT 1 FROM sent WHERE place_key = ? AND night = ? AND kind = ?").get(placeKey, night, kind) !== null,
  sentScore: (placeKey: string, night: string, kind: string) =>
    db.query<{ score: number }, [string, string, string]>("SELECT score FROM sent WHERE place_key = ? AND night = ? AND kind = ?").get(placeKey, night, kind)?.score ?? null,
  markSent: (placeKey: string, night: string, kind: string, score: number) =>
    db.run("INSERT OR REPLACE INTO sent (place_key, night, kind, score, sent_at) VALUES (?, ?, ?, ?, ?)", [placeKey, night, kind, score, now()]),
  history: () => db.query("SELECT place_key AS placeKey, night, kind, score, sent_at AS sentAt FROM sent ORDER BY sent_at DESC LIMIT 50").all(),

  seedOnce(spec: string) {
    if (!spec || db.query("SELECT value FROM meta WHERE key = 'seeded'").get()) return;
    for (const part of spec.split(";").map((s) => s.trim()).filter(Boolean)) {
      const m = part.match(/^(.+):\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)$/);
      if (m) this.addPlace(m[1]!.trim(), Number(m[2]), Number(m[3]));
    }
    db.run("INSERT INTO meta (key, value) VALUES ('seeded', ?)", [now()]);
  },
};
