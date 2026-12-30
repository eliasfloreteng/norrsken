import { createSign } from "node:crypto";
import { readFileSync } from "node:fs";
import { connect, constants, type ClientHttp2Session } from "node:http2";
import { config } from "./config.ts";

/**
 * Minimal APNs provider.
 *
 * Token-based auth (a .p8 signing key) rather than certificates, so the same key
 * serves every topic in the team and never expires. Apple wants the provider JWT
 * refreshed at most once every 20 minutes and at least once an hour, so it is
 * cached and rebuilt on a 50-minute clock.
 *
 * Connections are HTTP/2 and long-lived — one session per environment, since a
 * build installed from Xcode registers against the sandbox gateway while a
 * TestFlight/App Store build registers against production, and a token is only
 * valid on the gateway it came from.
 */

export type PushEnvironment = "production" | "sandbox";

export type PushType = "alert" | "background" | "liveactivity";

export type PushRequest = {
  deviceToken: string;
  environment: PushEnvironment;
  /** Defaults to the configured bundle id; Live Activities append a suffix. */
  topic?: string;
  pushType: PushType;
  /** 10 = deliver immediately, 5 = may be batched to save power. */
  priority?: 5 | 10;
  /** Coalescing key: a newer push replaces an undelivered one with the same id. */
  collapseId?: string;
  /** Unix seconds after which APNs stops trying. 0 = one attempt only. */
  expiration?: number;
  payload: unknown;
};

export type PushResult = {
  ok: boolean;
  status: number;
  /** APNs failure reason, e.g. BadDeviceToken, Unregistered, ExpiredToken. */
  reason: string | null;
  /** Set on 410: the token became invalid at this instant. */
  unregisteredAt: string | null;
};

export class ApnsDisabledError extends Error {
  constructor() {
    super("APNs is not configured (set APNS_KEY_PATH, APNS_KEY_ID, APNS_TEAM_ID)");
    this.name = "ApnsDisabledError";
  }
}

export function apnsEnabled(): boolean {
  return Boolean(config.apnsKeyPath && config.apnsKeyId && config.apnsTeamId);
}

const hosts: Record<PushEnvironment, string> = {
  production: "https://api.push.apple.com:443",
  sandbox: "https://api.sandbox.push.apple.com:443",
};

function base64url(input: Buffer | string): string {
  return Buffer.from(input).toString("base64url");
}

let privateKey: string | null = null;

function signingKey(): string {
  if (privateKey === null) {
    privateKey = readFileSync(config.apnsKeyPath, "utf8");
    if (!privateKey.includes("BEGIN PRIVATE KEY")) {
      throw new Error(`${config.apnsKeyPath} is not a PEM private key`);
    }
  }
  return privateKey;
}

let cachedToken: { value: string; createdAt: number } | null = null;

/**
 * ES256-signed provider token. Apple rejects DER-encoded ECDSA signatures, so
 * ask Node for the raw r||s form JOSE expects.
 */
function providerToken(): string {
  const now = Date.now();
  if (cachedToken && now - cachedToken.createdAt < 50 * 60_000) return cachedToken.value;

  const header = base64url(JSON.stringify({ alg: "ES256", kid: config.apnsKeyId }));
  const claims = base64url(JSON.stringify({ iss: config.apnsTeamId, iat: Math.floor(now / 1000) }));
  const signingInput = `${header}.${claims}`;

  const signer = createSign("SHA256");
  signer.update(signingInput);
  const signature = signer.sign({ key: signingKey(), dsaEncoding: "ieee-p1363" });

  cachedToken = { value: `${signingInput}.${base64url(signature)}`, createdAt: now };
  
  return cachedToken.value;
}

const sessions = new Map<PushEnvironment, ClientHttp2Session>();

function session(environment: PushEnvironment): ClientHttp2Session {
  const existing = sessions.get(environment);
  if (existing && !existing.closed && !existing.destroyed) return existing;

  const created = connect(hosts[environment]);
  // APNs sends GOAWAY periodically; drop the session so the next push redials.
  const forget = () => {
    if (sessions.get(environment) === created) sessions.delete(environment);
  };
  created.on("close", forget);
  created.on("goaway", forget);
  created.on("error", (error) => {
    console.warn("APNs session error", { environment, error: error.message });
    forget();
  });
  created.setTimeout(config.apnsIdleTimeoutSeconds * 1000, () => {
    created.close();
  });

  sessions.set(environment, created);
  return created;
}

function topicFor(request: PushRequest): string {
  if (request.topic) return request.topic;
  const bundleId = config.apnsBundleId;
  // Live Activity pushes are addressed to a distinct topic on the same bundle.
  return request.pushType === "liveactivity" ? `${bundleId}.push-type.liveactivity` : bundleId;
}

/** POST one notification. Never throws for an APNs-level rejection — inspect `ok`. */
export function send(request: PushRequest): Promise<PushResult> {
  if (!apnsEnabled()) return Promise.reject(new ApnsDisabledError());

  const body = Buffer.from(JSON.stringify(request.payload));
  const headers: Record<string, string | number> = {
    [constants.HTTP2_HEADER_METHOD]: "POST",
    [constants.HTTP2_HEADER_PATH]: `/3/device/${request.deviceToken}`,
    [constants.HTTP2_HEADER_SCHEME]: "https",
    authorization: `bearer ${providerToken()}`,
    "apns-topic": topicFor(request),
    "apns-push-type": request.pushType,
    "apns-priority": request.priority ?? 10,
    "content-length": body.length,
  };
  if (request.collapseId) headers["apns-collapse-id"] = request.collapseId.slice(0, 64);
  if (request.expiration !== undefined) headers["apns-expiration"] = request.expiration;

  return new Promise<PushResult>((resolve) => {
    let settled = false;
    const finish = (result: PushResult) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    let stream: ReturnType<ClientHttp2Session["request"]>;
    try {
      stream = session(request.environment).request(headers);
    } catch (error) {
      finish({ ok: false, status: 0, reason: (error as Error).message, unregisteredAt: null });
      return;
    }

    stream.setTimeout(config.apnsRequestTimeoutSeconds * 1000, () => {
      stream.close(constants.NGHTTP2_CANCEL);
      finish({ ok: false, status: 0, reason: "timeout", unregisteredAt: null });
    });

    let status = 0;
    const chunks: Buffer[] = [];

    stream.on("response", (responseHeaders) => {
      status = Number(responseHeaders[constants.HTTP2_HEADER_STATUS]) || 0;
    });
    stream.on("data", (chunk: Buffer) => chunks.push(chunk));
    stream.on("error", (error) => {
      finish({ ok: false, status, reason: error.message, unregisteredAt: null });
    });
    stream.on("end", () => {
      if (status === 200) {
        finish({ ok: true, status, reason: null, unregisteredAt: null });
        return;
      }
      let reason: string | null = null;
      let timestamp: number | null = null;
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
          reason?: string;
          timestamp?: number;
        };
        reason = parsed.reason ?? null;
        timestamp = parsed.timestamp ?? null;
      } catch {
        reason = Buffer.concat(chunks).toString("utf8").slice(0, 200) || null;
      }
      // 403 usually means the provider token is stale or signed for the wrong
      // team; drop the cache so the next attempt mints a fresh one.
      if (status === 403) cachedToken = null;
      finish({
        ok: false,
        status,
        reason,
        unregisteredAt: status === 410 ? new Date(timestamp ?? Date.now()).toISOString() : null,
      });
    });

    stream.end(body);
  });
}

export function closeSessions(): void {
  for (const [, open] of sessions) open.close();
  sessions.clear();
}
