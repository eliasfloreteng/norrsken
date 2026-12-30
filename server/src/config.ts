const env = process.env;

export const config = {
  port: Number(env.PORT ?? 3000),
  databasePath: env.DATABASE_PATH ?? "./data/norrsken.db",
  /** Comma-separated bearer tokens; one per client so any can be revoked alone. */
  authTokens: (env.AUTH_TOKENS ?? "").split(",").map((t) => t.trim()).filter(Boolean),
  /** `Name:lat,lon;Name:lat,lon`, applied once to an empty database. Lives in .env so the public repo holds no home address. */
  seedPlaces: env.SEED_PLACES ?? "",
  pollSeconds: Number(env.POLL_SECONDS ?? 300),
  /** Naked-eye chance (0–1) at which a place alerts. */
  nowThreshold: Number(env.NOW_THRESHOLD ?? 0.5),
  tonightThreshold: Number(env.TONIGHT_THRESHOLD ?? 0.5),
  apnsKeyPath: env.APNS_KEY_PATH ?? "",
  apnsKeyId: env.APNS_KEY_ID ?? "",
  apnsTeamId: env.APNS_TEAM_ID ?? "",
  apnsBundleId: env.APNS_TOPIC ?? "se.floreteng.Norrsken",
  apnsIdleTimeoutSeconds: 600,
  apnsRequestTimeoutSeconds: 15,
};
