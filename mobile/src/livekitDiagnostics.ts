/**
 * Safe LiveKit connection diagnostics.
 *
 * The recurring "invalid token" failure is impossible to debug from
 * the truncated chip alone: the token could have been minted by a
 * LOCAL backend (EXPO_PUBLIC_API_URL unset -> localhost:8000
 * fallback) while server_url points at LiveKit Cloud, or vice
 * versa. These helpers surface exactly the facts that distinguish
 * those cases — API host, LiveKit host, token issuer shape,
 * identity/room suffixes, expiry — and NEVER the token, API key,
 * or secret. The issuer prefix is only the first 3 chars (LiveKit
 * Cloud keys all start "API"; a local dev key shows as "dev"),
 * plus its length.
 */

export type LiveKitDiagnostics = {
  apiHost: string;
  apiIsLocalFallback: boolean;
  serverHost: string;
  serverHostType: "cloud" | "localhost" | "other" | "invalid";
  issuerPrefix: string;
  issuerLength: number;
  identitySuffix: string;
  roomSuffix: string;
  role: string;
  canPublish: boolean | null;
  canSubscribe: boolean | null;
  canPublishData: boolean | null;
  publishSources: string;
  identityHasColon: boolean;
  expiresInSeconds: number | null;
  summary: string;
};

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "invalid-url";
  }
}

function classifyHost(host: string): LiveKitDiagnostics["serverHostType"] {
  const hostname = host.split(":")[0].toLowerCase();
  if (!hostname || hostname === "invalid-url") return "invalid";
  if (
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname.startsWith("192.168.") ||
    hostname.startsWith("10.")
  ) {
    return "localhost";
  }
  if (hostname.endsWith(".livekit.cloud")) return "cloud";
  return "other";
}

/** Base64url decode without relying on atob (Hermes availability
 * varies); JWT payloads are small. */
function base64UrlDecode(segment: string): string {
  const alphabet =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const normalized = segment.replace(/-/g, "+").replace(/_/g, "/");
  let output = "";
  let buffer = 0;
  let bits = 0;
  for (const char of normalized) {
    if (char === "=") break;
    const value = alphabet.indexOf(char);
    if (value < 0) continue;
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      output += String.fromCharCode((buffer >> bits) & 0xff);
    }
  }
  // Payload may contain UTF-8 (display names); decode bytes as UTF-8.
  try {
    return decodeURIComponent(
      output
        .split("")
        .map((c) => `%${c.charCodeAt(0).toString(16).padStart(2, "0")}`)
        .join(""),
    );
  } catch {
    return output;
  }
}

type JwtClaims = {
  iss?: string;
  sub?: string;
  exp?: number;
  video?: {
    room?: string;
    roomJoin?: boolean;
    canPublish?: boolean;
    canSubscribe?: boolean;
    canPublishData?: boolean;
    canPublishSources?: string[];
    hidden?: boolean;
    recorder?: boolean;
  };
};

export function decodeTokenClaims(token: string): JwtClaims | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    return JSON.parse(base64UrlDecode(parts[1])) as JwtClaims;
  } catch {
    return null;
  }
}

export function liveKitDiagnostics(input: {
  apiBaseUrl: string;
  serverUrl: string;
  token: string;
  role?: string;
  room?: string;
}): LiveKitDiagnostics {
  const apiHost = hostOf(input.apiBaseUrl);
  const serverHost = hostOf(input.serverUrl);
  const claims = decodeTokenClaims(input.token);
  const issuer = claims?.iss ?? "";
  const identity = claims?.sub ?? "";
  const room = claims?.video?.room ?? input.room ?? "";
  const expiresInSeconds =
    typeof claims?.exp === "number"
      ? Math.round(claims.exp - Date.now() / 1000)
      : null;
  const diagnostics: LiveKitDiagnostics = {
    apiHost,
    apiIsLocalFallback:
      apiHost.startsWith("localhost") || apiHost.startsWith("127.0.0.1"),
    serverHost,
    serverHostType: classifyHost(serverHost),
    issuerPrefix: issuer.slice(0, 3),
    issuerLength: issuer.length,
    identitySuffix: identity.slice(-8),
    roomSuffix: room.slice(-8),
    role: input.role ?? "unknown",
    canPublish:
      typeof claims?.video?.canPublish === "boolean"
        ? claims.video.canPublish
        : null,
    canSubscribe:
      typeof claims?.video?.canSubscribe === "boolean"
        ? claims.video.canSubscribe
        : null,
    canPublishData:
      typeof claims?.video?.canPublishData === "boolean"
        ? claims.video.canPublishData
        : null,
    publishSources: claims?.video?.canPublishSources?.length
      ? claims.video.canPublishSources.join("+")
      : "none",
    identityHasColon: identity.includes(":"),
    expiresInSeconds,
    summary: "",
  };
  diagnostics.summary = [
    `api=${diagnostics.apiHost}`,
    `livekit=${diagnostics.serverHost} (${diagnostics.serverHostType})`,
    `iss=${diagnostics.issuerPrefix}… len=${diagnostics.issuerLength}`,
    `identity=…${diagnostics.identitySuffix}`,
    `room=…${diagnostics.roomSuffix}`,
    `role=${diagnostics.role}`,
    `canPublish=${diagnostics.canPublish ?? "?"}`,
    `canSubscribe=${diagnostics.canSubscribe ?? "?"}`,
    `canPublishData=${diagnostics.canPublishData ?? "?"}`,
    `sources=${diagnostics.publishSources}`,
    `idColon=${diagnostics.identityHasColon ? "yes" : "no"}`,
    `expIn=${diagnostics.expiresInSeconds ?? "?"}s`,
  ].join(" · ");
  return diagnostics;
}

/** Full, untruncated error text: name, message, and the extra
 * fields LiveKit errors carry (code/reason/status), so a screenshot
 * or copied report contains the whole failure. */
export function fullErrorText(reason: unknown): string {
  if (reason == null) return "Unknown error";
  if (typeof reason === "string") return reason;
  if (reason instanceof Error) {
    const extra = reason as Error & Record<string, unknown>;
    const parts = [`${reason.name}: ${reason.message}`];
    for (const key of ["code", "reason", "status", "statusCode"]) {
      const value = extra[key];
      if (value !== undefined && value !== null && value !== "") {
        parts.push(`${key}=${String(value)}`);
      }
    }
    return parts.join(" · ");
  }
  try {
    return JSON.stringify(reason);
  } catch {
    return String(reason);
  }
}

/** Intentional camera/mic off or stop can make a pending LiveKit
 * publication reject with this message. That is the user doing
 * exactly what they asked — never surface it as an error. */
export function isIntentionalMediaStop(reason: unknown): boolean {
  const text = reason instanceof Error ? reason.message : String(reason ?? "");
  return /cancelled publication by calling unpublish|cancelled publication|publication.*cancel/i.test(text);
}

/** User-facing live-video error: plain words only, never hosts,
 * token claims, identity/room suffixes or raw SDK text. Full detail
 * stays in console diagnostics for developers. */
export function friendlyLiveVideoError(reason: unknown): string {
  if (isIntentionalMediaStop(reason)) return "";
  const text = reason instanceof Error ? reason.message : String(reason ?? "");
  if (/permission|notallowed|denied/i.test(text)) return "Camera/microphone permission was denied. Allow access for ShopOn, then try again.";
  if (/timed out|timeout|network|disconnect|signal/i.test(text)) return "Live video connection timed out. Check your connection and tap Reconnect video.";
  if (/invalid token|unauthorized|401/i.test(text)) return "Live video session expired. Tap Reconnect video to refresh it.";
  return "Live video could not connect. Showing the product — bidding and chat still work.";
}
