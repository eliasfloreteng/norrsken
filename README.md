# Norrsken

Push notifications when there's a real chance to see the northern lights with the
naked eye where you are, or at places you've saved.

A small Bun service polls public, keyless data every five minutes and scores each
place as **aurora × clear sky × darkness**:

- **Aurora**: NOAA SWPC's OVATION nowcast (chance of aurora overhead, 1° grid, ~1 h
  ahead), weighted by distance so an oval 500 km north still counts, backed by the
  3-day Kp forecast for the hours further out. A place's geomagnetic latitude sets
  the Kp it needs (Stockholm ≈ 5, Luleå ≈ 2.5, Kiruna ≈ 1).
- **Clear sky**: Open-Meteo hourly low/mid/high cloud; thin high cloud counts half.
- **Darkness**: sun altitude, full at −12° and nothing above −4°.

At 50 % it sends one "now" push per place per night, and one "tonight" heads-up when
the forecast for later that night crosses 50 %. Several places alerting at once share
one push.

Big events get a heads-up up to three days ahead: when NOAA's Kp forecast predicts Kp ≥ 6
(G2, `STORM_KP`) during dark hours at places far enough north to see it at that Kp, one
"Norrskensstorm natten mot fredag" push goes out per night, whatever the clouds, with the
cloud forecast once Open-Meteo reaches that far. If the forecast is raised by a whole Kp
step it sends one more. The app shows the same storms as banners above the places.

| Path | What |
| --- | --- |
| `server/` | The scoring service and API (Bun, no dependencies, SQLite). |
| `ios/` | SwiftUI app: tonight's chance per place, add/remove places, sends the phone's location (significant-change, needs "Always"). |

## Server

```bash
cd server && bun install
bun run tonight                     # tonight's verdict for a few Swedish places, live data
bun run tonight "Hemma:59.33,18.07" # or your own
bun test && bun run typecheck
AUTH_TOKENS=dev SEED_PLACES="Hemma:59.33,18.07" bun run dev
```

Deployed with `docker compose up -d --build` (see `.env.example`). Every `/v1` route
needs `Authorization: Bearer <one of AUTH_TOKENS>`:

| Route | |
| --- | --- |
| `GET /v1/forecast[?fresh=1]` | Latest scores for every place, with tonight's hours. |
| `GET/POST /v1/places`, `DELETE /v1/places/:id` | Saved places (`{name, lat, lon}`). |
| `PUT /v1/location` | The phone's position (`{lat, lon, name?}`); within 30 km of a saved place it merges into it. |
| `POST /v1/devices` | APNs device token (`{token, environment}`). |
| `POST /v1/test-push` | Sends the current top place as a test notification. |
| `GET /v1/history` | Pushes sent. |

## iOS app

```bash
cp ios/Secrets.example.xcconfig ios/Secrets.xcconfig   # paste one of AUTH_TOKENS
cd ios && xcodegen && open Norrsken.xcodeproj
```

The thresholds are guesses tuned from a few known nights; expect to adjust
`NOW_THRESHOLD`, the Kp calibration in `server/src/score.ts` and the OVATION
weighting from real sightings.
