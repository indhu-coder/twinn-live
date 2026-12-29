/** Recorded YouTube product video links (seller channel videos). */

const ID_RE = /^[A-Za-z0-9_-]{11}$/;

/** Video ID from watch / youtu.be / shorts / live / embed links. */
export function parseYouTubeVideoId(value: string): string | null {
  const text = value.trim();
  if (!text) return null;
  if (ID_RE.test(text)) return text;
  let parsed: URL;
  try {
    parsed = new URL(text.includes("://") ? text : `https://${text}`);
  } catch {
    return null;
  }
  const host = parsed.hostname
    .toLowerCase()
    .replace(/^www\./, "")
    .replace(/^m\./, "");
  const parts = parsed.pathname.split("/").filter(Boolean);
  let candidate: string | null = null;
  if (host === "youtu.be" && parts.length) {
    candidate = parts[0];
  } else if (
    host === "youtube.com" ||
    host === "youtube-nocookie.com" ||
    host === "music.youtube.com"
  ) {
    if (parts[0] === "watch") candidate = parsed.searchParams.get("v");
    else if (["shorts", "live", "embed", "v"].includes(parts[0] ?? ""))
      candidate = parts[1] ?? null;
  }
  return candidate && ID_RE.test(candidate) ? candidate : null;
}

export function youtubeThumbnailUrl(videoId: string): string {
  return `https://img.youtube.com/vi/${videoId}/hqdefault.jpg`;
}

export function youtubeEmbedUrl(videoId: string): string {
  return `https://www.youtube-nocookie.com/embed/${videoId}?rel=0`;
}

export function youtubeWatchUrl(videoId: string): string {
  return `https://www.youtube.com/watch?v=${videoId}`;
}
