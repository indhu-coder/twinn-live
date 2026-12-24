/**
 * Listing auto-fill suggestions (v1.0.13).
 *
 * Honest scope: this is NOT AI vision. Free local heuristics only —
 * photo filename keywords (e.g. "nike-red-shoes.jpg"), dominant
 * colour sampled in the browser, category recommendation rules,
 * condition/listing type, and editable templates. Every suggestion
 * is fully editable and low-confidence suggestions say so.
 *
 * Optional future hook: if a backend vision provider is configured
 * later, set EXPO_PUBLIC_LISTING_VISION=on and implement
 * POST /api/shows/listing-suggest {image_url} ->
 * {title, description, category}. No key ever ships in the app;
 * any failure silently falls back to the local suggestion.
 */
import { apiRequest } from "./api";
import { recommendCategories } from "./recommendations";

export type PhotoMeta = {
  fileName?: string;
  width?: number;
  height?: number;
  /** Dominant colour name sampled locally (web), e.g. "Red". */
  colorName?: string;
};

export type ListingSuggestion = {
  title: string;
  description: string;
  category: string;
  confidence: "high" | "medium" | "low";
  /** Plain-words basis, shown to the seller. */
  basis: string;
  source: "local" | "vision";
};

const STOP = new Set([
  "img", "image", "photo", "pic", "picture", "dsc", "pxl", "screenshot",
  "whatsapp", "download", "file", "copy", "final", "new", "jpg", "jpeg",
  "png", "webp", "heic", "the", "a", "an", "of", "for", "my", "item",
]);

/** "nike_air-zoom_red-shoes-20261224.jpg" -> "Nike Air Zoom Red Shoes" */
export function titleFromFileName(fileName = ""): string {
  const base = fileName.split(/[\\/]/).pop() ?? "";
  const words = base
    .replace(/\.[a-z0-9]+$/i, "")
    .split(/[^a-zA-Z]+/)
    .map((w) => w.trim())
    .filter((w) => w.length > 1 && !STOP.has(w.toLowerCase()))
    .filter((w) => !/^\d+$/.test(w));
  // Drop trailing camera counters like "IMG 1234" leftovers.
  const cleaned = words.filter((w) => !/^(wa|dcim|mvimg)$/i.test(w));
  if (!cleaned.length) return "";
  return cleaned
    .slice(0, 7)
    .map((w) => (["usb","led","tv","xl","xxl"].includes(w.toLowerCase()) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1).toLowerCase()))
    .join(" ");
}

const CATEGORY_NOUN: Record<string, string> = {
  Sneakers: "Sneakers",
  Watches: "Watch",
  Fashion: "Fashion Pick",
  Electronics: "Gadget",
  "Home & Living": "Home Essential",
  Collectibles: "Collectible",
};

const CONDITION_TEXT: Record<string, string> = {
  new: "Brand new",
  like_new: "Like new",
  good: "Good condition",
  fair: "Fair condition",
  used: "Pre-loved",
};

export function suggestListing(input: {
  photos: PhotoMeta[];
  photoCount: number;
  condition?: string;
  listingType?: string;
  variant?: number;
}): ListingSuggestion {
  const variant = input.variant ?? 0;
  const fileTitle = input.photos.map((p) => titleFromFileName(p.fileName)).find(Boolean) ?? "";
  const color = input.photos.map((p) => p.colorName).find(Boolean) ?? "";
  const recs = recommendCategories(fileTitle, "", [], 1);
  const category = recs[0]?.category ?? "";
  const noun = CATEGORY_NOUN[category] ?? "Product";
  const conditionText = CONDITION_TEXT[input.condition ?? ""] ?? "";
  const typeText =
    input.listingType === "giveaway"
      ? "Giveaway prize"
      : input.listingType === "buy_now"
        ? "Buy Now"
        : "Live auction";

  let title = "";
  let confidence: ListingSuggestion["confidence"] = "low";
  const basisParts: string[] = [];
  if (fileTitle && category) {
    title = fileTitle;
    confidence = "high";
    basisParts.push(`photo name matches ${category}`);
  } else if (fileTitle) {
    title = fileTitle;
    confidence = "medium";
    basisParts.push("from your photo name");
  } else if (category) {
    title = [color, noun].filter(Boolean).join(" ");
    confidence = "medium";
    basisParts.push(`looks like ${category}`);
  } else {
    const fallbacks = [
      [color, "Quality Product"].filter(Boolean).join(" "),
      `${typeText} Pick`,
      "Featured Product",
    ];
    title = fallbacks[variant % fallbacks.length];
    basisParts.push("no clear product signal in the photo — please edit");
  }
  if (color && !title.toLowerCase().includes(color.toLowerCase()) && confidence !== "low") {
    title = `${color} ${title}`;
    basisParts.push(`${color.toLowerCase()} colour sampled from photo`);
  }
  if (variant > 0 && confidence !== "low") {
    const suffixes = ["", ` — ${typeText}`, conditionText ? ` · ${conditionText}` : ""];
    title = title + (suffixes[variant % suffixes.length] || "");
  }

  const descLines = [
    conditionText ? `${conditionText}.` : "Condition: [add condition].",
    input.photoCount > 1
      ? `${input.photoCount} photos shown — check every angle before bidding.`
      : "See photo for exact item and condition.",
    "Brand / size / model: [edit to add].",
    input.listingType === "giveaway"
      ? "Free giveaway prize — winner picked live."
      : input.listingType === "buy_now"
        ? "Fixed price, limited quantity — grab it during the live show."
        : "Live auction — highest bid when the 60s timer ends wins.",
  ];
  return {
    title: title.slice(0, 80),
    description: descLines.join(" "),
    category,
    confidence,
    basis: basisParts.join(" · "),
    source: "local",
  };
}

/** Optional backend vision hook (off unless explicitly enabled). */
export async function tryVisionSuggestion(
  accessToken: string,
  imageUrl: string,
): Promise<ListingSuggestion | null> {
  if (process.env.EXPO_PUBLIC_LISTING_VISION !== "on" || !imageUrl) return null;
  try {
    const r = await apiRequest<{ title?: string; description?: string; category?: string }>(
      "/api/shows/listing-suggest",
      accessToken,
      { method: "POST", body: JSON.stringify({ image_url: imageUrl }) },
    );
    if (!r?.title) return null;
    return {
      title: r.title,
      description: r.description ?? "",
      category: r.category ?? "",
      confidence: "medium",
      basis: "vision provider",
      source: "vision",
    };
  } catch {
    return null; // silent fallback to local suggestion
  }
}

/** Web only: sample dominant colour from a data URL via canvas. */
export function dominantColorName(dataUrl: string): Promise<string> {
  return new Promise((resolve) => {
    try {
      const img = new Image();
      img.onload = () => {
        try {
          const c = document.createElement("canvas");
          c.width = 24; c.height = 24;
          const ctx = c.getContext("2d");
          if (!ctx) return resolve("");
          ctx.drawImage(img, 0, 0, 24, 24);
          const data = ctx.getImageData(0, 0, 24, 24).data;
          const buckets = new Map<string, number>();
          for (let i = 0; i < data.length; i += 16) {
            const name = colorName(data[i], data[i + 1], data[i + 2]);
            if (name) buckets.set(name, (buckets.get(name) ?? 0) + 1);
          }
          const top = [...buckets.entries()].sort((a, b) => b[1] - a[1])[0];
          resolve(top && top[0] !== "White" && top[0] !== "Grey" ? top[0] : "");
        } catch { resolve(""); }
      };
      img.onerror = () => resolve("");
      img.src = dataUrl;
    } catch { resolve(""); }
  });
}

function colorName(r: number, g: number, b: number): string {
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  if (max < 45) return "Black";
  if (min > 215) return "White";
  if (max - min < 28) return max > 150 ? "Grey" : "Black";
  let h = 0;
  if (max === r) h = ((g - b) / (max - min)) % 6;
  else if (max === g) h = (b - r) / (max - min) + 2;
  else h = (r - g) / (max - min) + 4;
  h *= 60; if (h < 0) h += 360;
  if (h < 15 || h >= 345) return "Red";
  if (h < 45) return "Orange";
  if (h < 70) return "Yellow";
  if (h < 160) return "Green";
  if (h < 200) return "Teal";
  if (h < 260) return "Blue";
  if (h < 320) return "Purple";
  return "Pink";
}
