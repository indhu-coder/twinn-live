/** WebSocket base: explicit env wins; otherwise derive from the API
 * URL so hosted browser demos never silently dial localhost for
 * chat/bids while REST talks to Railway. */
export function getWsBaseUrl(): string {
  const explicit = process.env.EXPO_PUBLIC_WS_URL?.replace(/\/+$/, "");
  if (explicit) return explicit;
  return getApiBaseUrl().replace(/^https:/, "wss:").replace(/^http:/, "ws:");
}

export function getApiBaseUrl(): string {
  return (process.env.EXPO_PUBLIC_API_URL ?? "http://localhost:8000").replace(
    /\/+$/,
    "",
  );
}

/** Error carrying the HTTP status, so callers can special-case
 * e.g. a 404 from an endpoint an old backend does not have yet. */
export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

/** FastAPI 422 detail is an array of {loc, msg}; render it as a
 * plain specific message, never "[object Object]". */
export function plainApiError(detail: unknown): string {
  if (typeof detail === "string" && detail.trim()) return detail;
  if (Array.isArray(detail)) {
    const parts = detail
      .map((entry) => {
        if (!entry || typeof entry !== "object") return "";
        const { loc, msg } = entry as { loc?: unknown[]; msg?: string };
        const field = Array.isArray(loc)
          ? String(loc[loc.length - 1] ?? "").replace(/_/g, " ")
          : "";
        const message = (msg ?? "")
          .replace(/^Value error,\s*/i, "")
          .trim();
        if (!message) return "";
        return field && !message.toLowerCase().includes(field)
          ? `${field}: ${message}`
          : message;
      })
      .filter(Boolean);
    if (parts.length) return parts.join(" · ");
  }
  return "Request failed — please check the fields and try again.";
}

export async function apiRequest<T>(
  path: string,
  token: string,
  init: RequestInit = {},
): Promise<T> {
  const baseUrl = getApiBaseUrl();
  const response = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      ...init.headers,
    },
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as
      | { detail?: unknown }
      | null;
    throw new ApiError(plainApiError(body?.detail), response.status);
  }
  return (await response.json()) as T;
}
