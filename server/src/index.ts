import { timingSafeEqual } from "node:crypto";
import { config } from "./config.ts";
import { compose, latest, pushAll, refresh } from "./engine.ts";
import { store } from "./store.ts";

store.seedOnce(config.seedPlaces);
if (config.authTokens.length === 0) console.warn("AUTH_TOKENS is empty: every /v1 request will be refused");

function authorized(req: Request): boolean {
  const header = req.headers.get("authorization") ?? "";
  const given = Buffer.from(header.replace(/^Bearer\s+/i, ""));
  return config.authTokens.some((t) => {
    const want = Buffer.from(t);
    return want.length === given.length && timingSafeEqual(want, given);
  });
}

const json = (data: unknown, status = 200) => Response.json(data, { status });
const bad = (message: string) => json({ error: message }, 400);

function coords(body: any): { lat: number; lon: number } | null {
  const lat = Number(body?.lat);
  const lon = Number(body?.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { lat, lon };
}

type Handler = (req: Request, params: Record<string, string>) => Response | Promise<Response>;
const guard = (h: Handler): Handler => (req, params) => (authorized(req) ? h(req, params) : json({ error: "unauthorized" }, 401));

const routes: Record<string, Partial<Record<string, Handler>>> = {
  "/health": { GET: () => json({ ok: true, updatedAt: latest().updatedAt }) },
  "/v1/forecast": {
    GET: guard(async (req) => {
      // ?fresh=1 when the app has just changed something and can't wait for the next poll.
      if (new URL(req.url).searchParams.has("fresh") || Date.now() - Date.parse(latest().updatedAt) > config.pollSeconds * 2000) await refresh();
      return json(latest());
    }),
  },
  "/v1/places": {
    GET: guard(() => json(store.places())),
    POST: guard(async (req) => {
      const body = await req.json().catch(() => null);
      const c = coords(body);
      const name = String(body?.name ?? "").trim().slice(0, 60);
      if (!c || !name) return bad("name, lat and lon are required");
      const place = store.addPlace(name, c.lat, c.lon);
      await refresh();
      return json(place, 201);
    }),
  },
  "/v1/places/:id": {
    DELETE: guard(async (_req, { id }) => {
      if (!store.deletePlace(Number(id))) return json({ error: "not found" }, 404);
      await refresh();
      return new Response(null, { status: 204 });
    }),
  },
  "/v1/location": {
    PUT: guard(async (req) => {
      const body = await req.json().catch(() => null);
      const c = coords(body);
      if (!c) return bad("lat and lon are required");
      store.setLocation(c.lat, c.lon, body?.name ? String(body.name).slice(0, 60) : null);
      refresh().catch(() => {});
      return new Response(null, { status: 204 });
    }),
  },
  "/v1/devices": {
    POST: guard(async (req) => {
      const body = await req.json().catch(() => null);
      const token = String(body?.token ?? "");
      const environment = body?.environment === "production" ? "production" : "sandbox";
      if (!/^[0-9a-f]{32,200}$/i.test(token)) return bad("token must be hex");
      store.upsertDevice(token, environment);
      return new Response(null, { status: 204 });
    }),
  },
  "/v1/history": { GET: guard(() => json(store.history())) },
  "/v1/test-push": {
    POST: guard(async () => {
      const snap = latest().places.length ? latest() : await refresh();
      const f = snap.places[0];
      if (!f) return bad("no places yet");
      const message = compose([{ kind: "now", forecast: f }]);
      const test = { ...message, title: `Test: ${message.title}` };
      const results = await pushAll(test);
      console.log("test push", results);
      return json({ message: test, results });
    }),
  },
};

function match(pathname: string): { handlers: Partial<Record<string, Handler>>; params: Record<string, string> } | null {
  for (const [pattern, handlers] of Object.entries(routes)) {
    const keys: string[] = [];
    const re = new RegExp("^" + pattern.replace(/:(\w+)/g, (_, k) => (keys.push(k), "([^/]+)")) + "$");
    const m = pathname.match(re);
    if (m) return { handlers, params: Object.fromEntries(keys.map((k, i) => [k, m[i + 1]!])) };
  }
  return null;
}

Bun.serve({
  port: config.port,
  hostname: "0.0.0.0",
  async fetch(req) {
    const m = match(new URL(req.url).pathname);
    if (!m) return json({ error: "not found" }, 404);
    const h = m.handlers[req.method];
    if (!h) return json({ error: "method not allowed" }, 405);
    try {
      return await h(req, m.params);
    } catch (e) {
      console.error(req.method, req.url, e);
      return json({ error: "internal error" }, 500);
    }
  },
});

console.log(`norrsken listening on :${config.port}`);
const tick = () => refresh().catch((e) => console.error("refresh failed", e));
tick();
setInterval(tick, config.pollSeconds * 1000);
