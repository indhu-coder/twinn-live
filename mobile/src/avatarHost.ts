/** Real photoreal AI Avatar Host via Anam (v1.0.24).
 *
 * No animated/cartoon avatar. The seller's own photo becomes a
 * photoreal Anam avatar (or a stock Anam avatar hosts). The Anam
 * API key lives only in the backend (Railway); the browser gets a
 * short-lived session token from POST /api/shows/avatar/anam-session
 * and streams with @anam-ai/js-sdk (web). Script / chat-answer text
 * is grounded by ShopOn (Gemini/template, listing facts only) and
 * synced to every viewer over the show websocket; each viewer
 * session speaks it with Anam's voice (client brain).
 *
 * Anam Free limits: 30 min/month, 3-minute sessions, 1 session at
 * a time, watermark, non-commercial. Phone (APK) shows captions;
 * the real avatar video plays on web.
 */

export type AvatarPresent = {
  script: string;
  voiceLang: string;
  itemId: string | null;
  sellerName: string;
  startedAt: number;
  avatarName?: string;
  avatarImageUrl?: string;
  maxSessionSeconds?: number;
};

export type AvatarAnswer = {
  askerName: string;
  question: string;
  answer: string;
  voiceLang: string;
  startedAt: number;
  replay?: boolean;
};

export type AnamSavedConfig = {
  anam_avatar_id: string;
  anam_voice_id: string;
  anam_persona_id: string;
  avatar_name: string;
  avatar_image_url: string;
};

export type AnamProviderStatus = {
  provider: string;
  connected: boolean;
  setup_pending: boolean;
  model: string;
  max_session_seconds: number;
  max_concurrent_sessions: number;
  limits: string;
  setup: string | null;
};

export const AVATAR_VOICES = [
  { lang: "en-IN", label: "English" },
  { lang: "hi-IN", label: "Hindi" },
  { lang: "ta-IN", label: "Tamil" },
  { lang: "ml-IN", label: "Malayalam" },
  { lang: "te-IN", label: "Telugu" },
] as const;

export function estimatedSpeechMs(text: string): number {
  return Math.max(900, (text.trim().length / 13.5) * 1000);
}

const ABUSE = ["fuck", "shit", "bitch", "bastard", "asshole", "porn", "nude", "fraud", "scam"];
const SPAM = /(https?:\/\/|www\.|whatsapp|telegram|t\.me|bit\.ly|free money|earn money|dm me|call me)/i;

/** Client-side mirror of backend question eligibility (backend
 * re-checks; this only keeps the seller queue clean). */
export function isAnswerableQuestion(text: string): boolean {
  const cleaned = text.trim();
  if (cleaned.length < 4 || cleaned.length > 240) return false;
  if (SPAM.test(cleaned)) return false;
  const lowered = cleaned.toLowerCase();
  if (ABUSE.some((word) => lowered.includes(word))) return false;
  if (/(.)\1{7,}/.test(cleaned)) return false;
  return true;
}
