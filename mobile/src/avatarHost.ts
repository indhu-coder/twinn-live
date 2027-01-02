import { Platform } from "react-native";

import { getApiBaseUrl } from "./api";

/** AI Avatar Host stage 1 (v1.0.21).
 * Honest limits: gentle photo animation (not lip-sync), device
 * text-to-speech voice (not a clone of the seller's voice). */

export type AvatarPresent = {
  photoUrl: string | null;
  script: string;
  voiceLang: string;
  itemId: string | null;
  sellerName: string;
  startedAt: number;
};

export type AvatarAnswer = {
  askerName: string;
  question: string;
  answer: string;
  voiceLang: string;
  startedAt: number;
  replay?: boolean;
};

export const AVATAR_VOICES = [
  { lang: "en-IN", label: "English" },
  { lang: "hi-IN", label: "Hindi" },
  { lang: "ta-IN", label: "Tamil" },
  { lang: "ml-IN", label: "Malayalam" },
  { lang: "te-IN", label: "Telugu" },
] as const;

export function resolveAvatarPhoto(photoUrl: string | null | undefined): string | null {
  if (!photoUrl) return null;
  if (photoUrl.startsWith("/uploads/")) return `${getApiBaseUrl()}${photoUrl}`;
  return photoUrl;
}

type SpeechWindow = {
  speechSynthesis?: {
    cancel: () => void;
    speak: (utterance: unknown) => void;
    getVoices?: () => { lang: string }[];
  };
  SpeechSynthesisUtterance?: new (text: string) => {
    lang: string;
    rate: number;
    voice?: unknown;
  };
};

/** Speak with the device voice (web). Native has no expo-speech dep
 * in this prototype: captions + animation carry it, honestly. */
export function speakAvatarText(text: string, voiceLang: string): boolean {
  if (Platform.OS !== "web") return false;
  const win = globalThis as SpeechWindow;
  if (!win.speechSynthesis || !win.SpeechSynthesisUtterance) return false;
  try {
    win.speechSynthesis.cancel();
    const utterance = new win.SpeechSynthesisUtterance(text);
    utterance.lang = voiceLang || "en-IN";
    utterance.rate = 0.98;
    const voices = win.speechSynthesis.getVoices?.() ?? [];
    const match =
      voices.find((v) => v.lang === utterance.lang) ??
      voices.find((v) => v.lang?.startsWith(utterance.lang.slice(0, 2)));
    if (match) utterance.voice = match;
    win.speechSynthesis.speak(utterance);
    return true;
  } catch {
    return false;
  }
}

export function stopAvatarSpeech(): void {
  if (Platform.OS !== "web") return;
  try {
    (globalThis as SpeechWindow).speechSynthesis?.cancel();
  } catch {
    /* noop */
  }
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
