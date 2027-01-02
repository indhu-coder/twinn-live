import { Platform } from "react-native";

import { getApiBaseUrl } from "./api";

/** AI Avatar Host (v1.0.23 visible speaking).
 * The seller photo's mouth is animated in the client, synced to
 * the device text-to-speech voice (not a clone of the seller's
 * voice, not provider lip-sync — see AVATAR_PROVIDER hook). */

export type AvatarId = "maya" | "arjun" | "zoya";

export type AvatarCharacterDef = {
  id: AvatarId;
  name: string;
  tagline: string;
  skin: string;
  skinShade: string;
  hair: string;
  outfit: string;
  accent: string;
  lip: string;
  hairStyle: "long" | "short" | "bun";
  beard?: boolean;
};

/** Ready-made ShopOn AI host characters (drawn in code, no photo). */
export const AVATAR_CHARACTERS: AvatarCharacterDef[] = [
  {
    id: "maya", name: "Maya", tagline: "Warm host · pink blazer",
    skin: "#c68863", skinShade: "#a96f4f", hair: "#241612",
    outfit: "#e91e63", accent: "#ffd400", lip: "#b23a48", hairStyle: "long",
  },
  {
    id: "arjun", name: "Arjun", tagline: "Energetic host · black & yellow",
    skin: "#a96a42", skinShade: "#8a5533", hair: "#17110d",
    outfit: "#191922", accent: "#ffd400", lip: "#8c4a3c", hairStyle: "short",
    beard: true,
  },
  {
    id: "zoya", name: "Zoya", tagline: "Bright host · yellow top",
    skin: "#e0ac82", skinShade: "#c48d64", hair: "#3a2113",
    outfit: "#ffd400", accent: "#e91e63", lip: "#c04a5a", hairStyle: "bun",
  },
];

export function avatarCharacter(id: string | null | undefined): AvatarCharacterDef {
  return AVATAR_CHARACTERS.find((c) => c.id === id) ?? AVATAR_CHARACTERS[0];
}

/** Seller-created avatar config (from their photo's colours).
 * Broadcast to buyers so everyone renders the same avatar.
 * The photo itself is never shown on stage. */
export type AvatarConfig = {
  skin: string;
  skin_shade: string;
  hair: string;
  outfit: string;
  accent: string;
  lip: string;
  hair_style: "long" | "short" | "bun";
  beard?: boolean;
};

export function configFromCharacter(c: AvatarCharacterDef): AvatarConfig {
  return {
    skin: c.skin, skin_shade: c.skinShade, hair: c.hair,
    outfit: c.outfit, accent: c.accent, lip: c.lip,
    hair_style: c.hairStyle, beard: Boolean(c.beard),
  };
}

export function characterWithConfig(
  id: string | null | undefined,
  config: AvatarConfig | null | undefined,
): AvatarCharacterDef {
  const base = avatarCharacter(id);
  if (!config) return base;
  return {
    ...base,
    skin: config.skin || base.skin,
    skinShade: config.skin_shade || base.skinShade,
    hair: config.hair || base.hair,
    outfit: config.outfit || base.outfit,
    accent: config.accent || base.accent,
    lip: config.lip || base.lip,
    hairStyle: config.hair_style || base.hairStyle,
    beard: Boolean(config.beard),
  };
}

export const SKIN_TONES = ["#f1c9a5", "#e0ac82", "#c68863", "#a96a42", "#7c4a2d"];
export const HAIR_COLORS = ["#17110d", "#241612", "#3a2113", "#5b3a1e", "#8a8d91"];
export const OUTFIT_COLORS = ["#e91e63", "#ffd400", "#191922", "#0e7c66", "#2456c8", "#7b2d8b"];

function shade(hex: string, factor: number): string {
  const n = parseInt(hex.slice(1), 16);
  const ch = (v: number) => Math.max(0, Math.min(255, Math.round(v * factor)));
  const rgb = [ch((n >> 16) & 255), ch((n >> 8) & 255), ch(n & 255)];
  return `#${rgb.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

function nearest(hex: string, palette: string[]): string {
  const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [r, g, b] = rgb(hex);
  let best = palette[0];
  let bestDist = Infinity;
  for (const candidate of palette) {
    const [cr, cg, cb] = rgb(candidate);
    const dist = (r - cr) ** 2 + (g - cg) ** 2 + (b - cb) ** 2;
    if (dist < bestDist) { bestDist = dist; best = candidate; }
  }
  return best;
}

/**
 * Create an avatar config from an uploaded photo (browser canvas):
 * sample hair (top centre), skin (face centre) and outfit (bottom)
 * colours, map to the avatar palette. Stylized character from the
 * photo — not a photoreal clone. Returns null if analysis fails.
 */
export async function avatarConfigFromPhoto(file: File): Promise<AvatarConfig | null> {
  try {
    const url = URL.createObjectURL(file);
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = url;
    });
    const size = 96;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    const scale = Math.max(size / img.naturalWidth, size / img.naturalHeight);
    const dw = img.naturalWidth * scale;
    const dh = img.naturalHeight * scale;
    ctx.drawImage(img, (size - dw) / 2, (size - dh) * 0.15, dw, dh);
    URL.revokeObjectURL(url);
    const sample = (x0: number, y0: number, x1: number, y1: number): string => {
      const data = ctx.getImageData(
        Math.floor(x0 * size), Math.floor(y0 * size),
        Math.max(1, Math.floor((x1 - x0) * size)),
        Math.max(1, Math.floor((y1 - y0) * size)),
      ).data;
      let r = 0, g = 0, b = 0, count = 0;
      for (let i = 0; i < data.length; i += 16) {
        r += data[i]; g += data[i + 1]; b += data[i + 2]; count += 1;
      }
      const hex = (v: number) => Math.round(v / Math.max(1, count)).toString(16).padStart(2, "0");
      return `#${hex(r)}${hex(g)}${hex(b)}`;
    };
    const hairRaw = sample(0.35, 0.02, 0.65, 0.2);
    const skinRaw = sample(0.42, 0.34, 0.58, 0.52);
    const outfitRaw = sample(0.25, 0.82, 0.75, 0.98);
    const skin = nearest(skinRaw, SKIN_TONES);
    const outfit = nearest(outfitRaw, OUTFIT_COLORS);
    return {
      skin,
      skin_shade: shade(skin, 0.82),
      hair: nearest(hairRaw, HAIR_COLORS),
      outfit,
      accent: outfit === "#ffd400" ? "#e91e63" : "#ffd400",
      lip: "#b23a48",
      hair_style: "long",
      beard: false,
    };
  } catch {
    return null;
  }
}

export type Viseme = "closed" | "open" | "round" | "wide" | "teeth";

/** Mouth shape for the syllable being spoken at elapsedMs. */
export function visemeAt(text: string, elapsedMs: number): Viseme {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean || elapsedMs < 0) return "closed";
  const index = Math.floor((elapsedMs / 1000) * 13.5);
  if (index >= clean.length) return "closed";
  const ch = (clean[index] ?? "").toLowerCase();
  if (/[.!?,;:\s]/.test(ch)) return "closed";
  if (/[ou]/.test(ch)) return "round";
  if (/[ae]/.test(ch)) return "open";
  if (/[iy]/.test(ch)) return "wide";
  if (/[fvsz]/.test(ch)) return "teeth";
  if (/[bmp]/.test(ch)) return "closed";
  return mouthAmplitudeAt(text, elapsedMs) > 0.45 ? "open" : "teeth";
}

/**
 * Mouth-open amplitude 0..1 for `text` at `elapsedMs` into speech.
 * Syllable-rate envelope: vowels open the mouth, consonant clusters
 * and punctuation close it, with a natural 6-9 Hz flutter. Pure
 * function so the speaking motion is unit-checkable.
 */
export function mouthAmplitudeAt(text: string, elapsedMs: number): number {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean || elapsedMs < 0) return 0;
  const charsPerSecond = 13.5; // ~device TTS at rate 0.98
  const index = Math.floor((elapsedMs / 1000) * charsPerSecond);
  if (index >= clean.length) return 0;
  const windowText = clean.slice(Math.max(0, index - 1), index + 2).toLowerCase();
  if (/[.!?,;:]/.test(clean[index] ?? "")) return 0.04;
  const vowels = (windowText.match(/[aeiou]/g) ?? []).length;
  const base = vowels >= 2 ? 0.85 : vowels === 1 ? 0.62 : 0.3;
  const flutter =
    0.72 +
    0.28 * Math.sin(elapsedMs / 58) * Math.sin(elapsedMs / 137 + 1.3);
  const openVowel = /[ao]/.test(clean[index]?.toLowerCase() ?? "") ? 1.12 : 1;
  return Math.min(1, Math.max(0.05, base * flutter * openVowel));
}

export function estimatedSpeechMs(text: string): number {
  return Math.max(900, (text.trim().length / 13.5) * 1000);
}

export type AvatarPresent = {
  photoUrl: string | null;
  script: string;
  voiceLang: string;
  itemId: string | null;
  sellerName: string;
  startedAt: number;
  avatarId?: AvatarId;
  avatarName?: string;
  avatarConfig?: AvatarConfig | null;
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
    onstart: (() => void) | null;
    onend: (() => void) | null;
    onerror: (() => void) | null;
    onboundary: (() => void) | null;
  };
};

/** Speak with the device voice (web). Native has no expo-speech dep
 * in this prototype: captions + animation carry it, honestly. */
export type SpeechCallbacks = {
  onStart?: () => void;
  onEnd?: () => void;
  onBoundary?: () => void;
};

export function speakAvatarText(
  text: string,
  voiceLang: string,
  callbacks?: SpeechCallbacks,
): boolean {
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
    utterance.onstart = () => callbacks?.onStart?.();
    utterance.onend = () => callbacks?.onEnd?.();
    utterance.onerror = () => callbacks?.onEnd?.();
    utterance.onboundary = () => callbacks?.onBoundary?.();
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
