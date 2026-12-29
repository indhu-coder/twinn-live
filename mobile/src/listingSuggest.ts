/**
 * Listing auto-fill suggestions (v1.0.14): real LLM vision.
 *
 * The cover photo is sent to the backend
 * (POST /api/shows/listing-suggest), which asks Gemini to identify
 * the product — a book is identified as a book, cover title/author
 * read when legible, category proposed (new categories allowed).
 * The Gemini key lives only in the backend (Railway); no key ever
 * ships in the app. If AI is unavailable or unsure, fields stay
 * blank with an honest message — no fake template lines, ever.
 * Every suggestion is fully editable.
 */
import { apiRequest } from "./api";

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
  /** vision = AI read the photo; page = facts from the product
   * page (AI unavailable); filename = image file name only. */
  source: "vision" | "page" | "filename";
};

export type VisionResult = {
  suggestion: ListingSuggestion | null;
  /** Honest message when there is no suggestion. */
  message: string;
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


/**
 * Ask the backend vision model to identify the cover photo.
 * imageUrl is the uploaded cover path (/uploads/listings/...) from
 * the capture flow. Never throws: unavailable AI returns a message.
 */
export async function fetchVisionSuggestion(
  accessToken: string,
  imageUrl: string,
): Promise<VisionResult> {
  if (!imageUrl) {
    return { suggestion: null, message: "Add a product photo first." };
  }
  try {
    const r = await apiRequest<{
      available?: boolean;
      title?: string;
      description?: string;
      category?: string;
      confidence?: string;
      basis?: string;
      message?: string;
    }>("/api/shows/listing-suggest", accessToken, {
      method: "POST",
      body: JSON.stringify({ image_url: imageUrl }),
    });
    if (!r?.available || !r.title) {
      return {
        suggestion: null,
        message:
          r?.message ??
          "AI could not identify this photo. Type the title and description.",
      };
    }
    const confidence =
      r.confidence === "high" || r.confidence === "low"
        ? r.confidence
        : "medium";
    return {
      suggestion: {
        title: r.title,
        description: r.description ?? "",
        category: r.category ?? "",
        confidence,
        basis: r.basis ?? "identified from your photo",
        source: "vision",
      },
      message: "",
    };
  } catch {
    return {
      suggestion: null,
      message:
        "AI suggestion is unavailable right now. Type the title and description.",
    };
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

export type UrlImportResult = {
  suggestion: ListingSuggestion | null;
  /** Direct product image URL extracted by the backend, if any. */
  imageUrl: string;
  /** Price shown on the source page (seller edits; never auto-set). */
  suggestedPrice: string;
  currency: string;
  pageTitle: string;
  message: string;
};

/**
 * Import from a product page URL (or direct image URL): backend
 * safely fetches the page, extracts the main image, and Gemini
 * identifies it. Never throws; failures return an honest message.
 */
export async function importFromProductUrl(
  accessToken: string,
  url: string,
): Promise<UrlImportResult> {
  const empty: UrlImportResult = {
    suggestion: null, imageUrl: "", suggestedPrice: "",
    currency: "", pageTitle: "", message: "",
  };
  try {
    const r = await apiRequest<{
      available?: boolean;
      title?: string;
      description?: string;
      category?: string;
      confidence?: string;
      basis?: string;
      source?: string;
      message?: string;
      image_url?: string;
      suggested_price?: string;
      currency?: string;
      page_title?: string;
    }>("/api/shows/listing-import-url", accessToken, {
      method: "POST",
      body: JSON.stringify({ url }),
    });
    const result: UrlImportResult = {
      ...empty,
      imageUrl: r?.image_url ?? "",
      suggestedPrice: r?.suggested_price ?? "",
      currency: r?.currency ?? "",
      pageTitle: r?.page_title ?? "",
      message: r?.message ?? "",
    };
    if (!r?.available || !r.title) {
      result.message =
        result.message ||
        "Could not import that link. Add the photo and details manually.";
      return result;
    }
    const source =
      r.source === "page" || r.source === "filename"
        ? r.source
        : "vision";
    result.suggestion = {
      title: r.title,
      description: r.description ?? "",
      category: r.category ?? "",
      confidence:
        r.confidence === "high" || r.confidence === "low"
          ? r.confidence
          : "medium",
      basis:
        r.basis ??
        (source === "page"
          ? "Details from product page — edit before listing"
          : source === "filename"
            ? "Title from the image file name — edit before listing"
            : "identified from the product page image"),
      source,
    };
    return result;
  } catch {
    return {
      ...empty,
      message:
        "Import is unavailable right now. Add the photo and details manually.",
    };
  }
}
