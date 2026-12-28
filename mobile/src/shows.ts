import { getApiBaseUrl } from "./api";
import type { ShowItem } from "./components/ItemGallery";

/** One card in the home live feed (GET /api/shows). */
export type ShowSummary = {
  show_id: string;
  title: string;
  description?: string | null;
  status: string;
  currency: string;
  seller_id: string;
  seller_name: string;
  seller_avatar_url?: string | null;
  item_count: number;
  item_titles?: string[];
  categories?: string[];
  has_buy_now?: boolean;
  has_giveaway?: boolean;
  /** True only while an item auction is actually running. */
  is_live?: boolean;
  /** Real presence count while live; null/undefined = unknown. */
  viewer_count?: number | null;
  cover_image_url?: string | null;
  cover_item_title?: string | null;
  cover_item_status?: string | null;
  products?: {
    item_id: string;
    title: string;
    image_url?: string | null;
    starting_price: string;
    status: string;
    listing_type?: string | null;
    category?: string | null;
  }[];
  starting_price?: string | null;
  live_item?: {
    item_id: string;
    title: string;
    image_url?: string | null;
    starting_price: string;
    status: string;
    listing_type?: string | null;
  } | null;
  starts_at?: string | null;
  created_at?: string | null;
};

/**
 * Feed categories. Sample categories below are starting suggestions;
s * sellers add their own (Books, Toys...) which flow through the
 * same filtering. These filter
 * the fetched shows locally: Seller Studio stores the chosen category
 * in the show description ("Category: Sneakers"), and older/seeded
 * shows are matched by keywords in the title/items. "For You" and
 * "Trending" are views over the same list, not separate data.
 */
export const CATEGORIES = [
  "For You",
  "Trending",
  "Live Now",
  "Collectibles",
  "Sneakers",
  "Watches",
  "Fashion",
  "Electronics",
  "Home & Living",
  "Books",
] as const;

export type Category = (typeof CATEGORIES)[number];

const CATEGORY_KEYWORDS: Record<string, string[]> = {
  Collectibles: [
    "collectible",
    "card",
    "trading",
    "vintage",
    "comic",
    "coin",
    "stamp",
    "figure",
    "toy",
  ],
  Sneakers: ["sneaker", "shoe", "runner", "jordan", "nike", "adidas"],
  Watches: ["watch", "rolex", "chronograph"],
  Fashion: ["fashion", "bag", "dress", "jacket", "handbag", "saree", "kurta"],
  Electronics: ["phone", "laptop", "camera", "headphone", "earbud", "gadget"],
  "Home & Living": ["home", "kitchen", "lamp", "furniture", "decor"],
  Books: ["book", "novel", "author", "paperback", "hardcover", "comic book"],
};

/** A show is live only while an item auction is running. Older
 * backends without is_live fall back to status + live_item. */
export function isShowLive(show: ShowSummary): boolean {
  if (typeof show.is_live === "boolean") return show.is_live;
  return show.status === "live" && Boolean(show.live_item);
}

export function showCategory(show: ShowSummary): string {
  const description = show.description ?? "";
  const tagged = description.match(/category:\s*([^\n]+)/i)?.[1]?.trim();
  if (tagged) return normalizeCategoryName(tagged);
  const haystack = [
    show.title,
    description,
    show.cover_item_title ?? "",
    show.live_item?.title ?? "",
    ...(show.item_titles ?? []),
  ]
    .join(" ")
    .toLowerCase();
  for (const [category, keywords] of Object.entries(CATEGORY_KEYWORDS)) {
    if (keywords.some((keyword) => haystack.includes(keyword))) {
      return category;
    }
  }
  return "Collectibles";
}

/** Every category a show's items belong to (demo show is both
 * Collectibles and Sneakers once the Nike item is in the queue). */
export function showCategories(show: ShowSummary): string[] {
  const tagged = (show.description ?? "")
    .match(/category:\s*([^\n]+)/i)?.[1]
    ?.trim();
  const haystack = [
    show.title,
    show.description ?? "",
    show.cover_item_title ?? "",
    show.live_item?.title ?? "",
    ...(show.item_titles ?? []),
  ]
    .join(" ")
    .toLowerCase();
  const matched = Object.entries(CATEGORY_KEYWORDS)
    .filter(([, keywords]) =>
      keywords.some((keyword) => haystack.includes(keyword)),
    )
    .map(([category]) => category);
  const backend = (show.categories ?? [])
    .map((category) => normalizeCategoryName(category))
    .filter(Boolean);
  const all = [
    ...backend,
    ...(tagged ? [normalizeCategoryName(tagged)] : []),
    ...matched,
  ].filter(Boolean);
  // Dedupe case-insensitively; seller custom categories (Toys,
  // Jewellery...) pass through exactly like sample ones.
  const seen = new Set<string>();
  const deduped = all.filter((category) => {
    const key = category.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return deduped.length > 0 ? deduped : ["Collectibles"];
}


/** Product categories in display order. Home/Categories only render
 * the ones that actually have matching products or shows, so empty
 * tabs (e.g. Home & Living with no products) are deleted from the UI
 * instead of leading to a blank screen. */
export const PRODUCT_CATEGORIES = [
  "Collectibles",
  "Sneakers",
  "Watches",
  "Fashion",
  "Electronics",
  "Home & Living",
  "Books",
] as const;

/** Canonical display form for any category name (sample or seller
 * custom): collapsed spaces, title case, sample spelling kept. */
export function normalizeCategoryName(value: string): string {
  const name = (value ?? "").replace(/\s+/g, " ").trim();
  if (!name) return "";
  const sample = PRODUCT_CATEGORIES.find(
    (category) => category.toLowerCase() === name.toLowerCase(),
  );
  if (sample) return sample;
  return name
    .split(" ")
    .map((word) =>
      word === "&" ? word : word.charAt(0).toUpperCase() + word.slice(1).toLowerCase(),
    )
    .join(" ");
}

/**
 * Category for one product, by title/description keywords. Order
 * matters: specific product types win over generic words, so a
 * "Vintage Film Camera" is Electronics (not Collectibles via
 * "vintage") and a "Signed Baseball Glove" stays Collectibles.
 */
export function itemCategory(
  item: Pick<ShowItem, "title" | "description" | "category">,
): string {
  // Seller/AI category wins as-is — custom categories are real
  // categories, not forced into the sample list.
  const explicit = normalizeCategoryName(item.category ?? "");
  if (explicit) return explicit;
  const haystack = `${item.title} ${item.description ?? ""}`.toLowerCase();
  const has = (...words: string[]) =>
    words.some((word) => haystack.includes(word));
  if (has("nike", "sneaker", "jordan", "adidas", "running shoe"))
    return "Sneakers";
  if (has("watch", "chronograph", "rolex")) return "Watches";
  if (has("handbag", "leather bag", "dress", "jacket", "saree", "kurta"))
    return "Fashion";
  if (
    has(
      "headphone",
      "earbud",
      "camera",
      "console",
      "phone",
      "laptop",
      "gadget",
    )
  )
    return "Electronics";
  if (has("kitchen", "lamp", "furniture", "decor")) return "Home & Living";
  if (has("book", "novel", "paperback", "hardcover")) return "Books";
  return "Collectibles";
}

export type CategorySummary = {
  category: string;
  productCount: number;
  showCount: number;
  liveCount: number;
  coverItem: ShowItem | null;
  coverImageUrl: string | null;
};

/**
 * Categories that have something behind them, derived from the actual
 * products and shows: "For You" always, "Live Now" only while a show
 * is live, then each product category with at least one matching
 * product or show. Empty categories are omitted entirely.
 */
export function availableCategories(
  shows: ShowSummary[],
  products: ShowItem[],
): string[] {
  const present = new Set<string>();
  for (const item of products) present.add(itemCategory(item));
  for (const show of shows)
    for (const category of showCategories(show)) present.add(category);
  const samplePresent = PRODUCT_CATEGORIES.filter((category) =>
    present.has(category),
  );
  const customPresent = [...present]
    .filter(
      (category) =>
        !(PRODUCT_CATEGORIES as readonly string[]).includes(category),
    )
    .sort((a, b) => a.localeCompare(b));
  return [
    "For You",
    ...(shows.length > 1 ? ["Trending"] : []),
    ...(shows.some((show) => isShowLive(show)) ? ["Live Now"] : []),
    ...samplePresent,
    ...customPresent,
  ];
}

/** Per-category product/show counts + cover product for tiles/chips. */
export function categorySummaries(
  shows: ShowSummary[],
  products: ShowItem[],
): CategorySummary[] {
  return availableCategories(shows, products).map((category) => {
    const matching =
      category === "For You" || category === "Trending"
        ? products
        : category === "Live Now"
          ? products.filter(
              (item) => item.status === "active" || item.status === "draft",
            )
          : products.filter((item) => itemCategory(item) === category);
    const showCount =
      category === "For You" || category === "Trending"
        ? shows.length
        : category === "Live Now"
          ? shows.filter((show) => isShowLive(show)).length
          : shows.filter((show) =>
              showCategories(show).includes(category),
            ).length;
    const coverItem =
      matching.find((item) => item.image_url) ?? matching[0] ?? null;
    const coverShow = shows.find(
      (show) =>
        show.cover_image_url &&
        (category === "For You" ||
          category === "Trending" ||
          (category === "Live Now"
            ? isShowLive(show)
            : showCategories(show).includes(category))),
    );
    const liveCount = shows.filter(
      (show) =>
        isShowLive(show) &&
        (category === "For You" ||
          category === "Trending" ||
          category === "Live Now" ||
          showCategories(show).includes(category)),
    ).length;
    return {
      category,
      productCount: matching.length,
      showCount,
      liveCount,
      coverItem,
      coverImageUrl: coverItem?.image_url ?? coverShow?.cover_image_url ?? null,
    };
  });
}

/**
 * Products for the selected chip + search. Category chips filter the
 * product grid (not just show cards); "Live Now" shows the live and
 * upcoming products of the live show, or the upcoming products when
 * nothing is live so the screen is never blank. Search matches
 * title, description and category.
 */
export function filterProducts(
  products: ShowItem[],
  category: string,
  search: string,
  options?: { showIsLive?: boolean },
): ShowItem[] {
  let result = products;
  if (category === "Live Now") {
    result = options?.showIsLive
      ? result.filter(
          (item) => item.status === "active" || item.status === "draft",
        )
      : result.filter((item) => item.status === "draft");
  } else if (category !== "For You" && category !== "Trending") {
    result = result.filter((item) => itemCategory(item) === category);
  }
  const query = search.trim().toLowerCase();
  if (query) {
    result = result.filter((item) =>
      [item.title, item.description ?? "", itemCategory(item)]
        .join(" ")
        .toLowerCase()
        .includes(query),
    );
  }
  return result;
}

export function filterShows(
  shows: ShowSummary[],
  category: string,
  search: string,
): ShowSummary[] {
  const query = search.trim().toLowerCase();
  let result = shows;
  if (category === "Live Now") {
    result = result.filter((show) => isShowLive(show));
  } else if (category === "Trending") {
    result = [...result].sort((a, b) => {
      const liveDelta = Number(isShowLive(b)) - Number(isShowLive(a));
      return liveDelta !== 0 ? liveDelta : b.item_count - a.item_count;
    });
  } else if (category !== "For You") {
    result = result.filter((show) => showCategories(show).includes(category));
  }
  if (category === "For You") {
    // Live first, then upcoming by start time, ended last.
    const rank = (show: ShowSummary) =>
      isShowLive(show) ? 0 : show.status === "ended" ? 2 : 1;
    result = [...result].sort((a, b) => {
      const delta = rank(a) - rank(b);
      if (delta !== 0) return delta;
      return (a.starts_at ?? "").localeCompare(b.starts_at ?? "");
    });
  }
  if (query) {
    result = result.filter((show) =>
      [
        show.title,
        show.seller_name,
        ...showCategories(show),
        show.cover_item_title ?? "",
        show.live_item?.title ?? "",
        ...(show.item_titles ?? []),
      ]
        .join(" ")
        .toLowerCase()
        .includes(query),
    );
  }
  return result;
}

export async function fetchShows(): Promise<ShowSummary[]> {
  const response = await fetch(`${getApiBaseUrl()}/api/shows`);
  if (!response.ok) throw new Error("Unable to load shows.");
  const result = (await response.json()) as { shows?: ShowSummary[] };
  return result.shows ?? [];
}

/** Resolve the seeded demo show id (walkthrough fallback). */
export async function fetchDemoShowId(): Promise<string> {
  const response = await fetch(`${getApiBaseUrl()}/api/shows/demo-show`);
  if (!response.ok) throw new Error("Unable to load the demo show.");
  const show = (await response.json()) as { show_id?: string };
  if (!show.show_id) throw new Error("Demo show response did not include an ID.");
  return show.show_id;
}

/** Seeded demo show with its full product list (home products grid). */
export type DemoShow = {
  show_id: string;
  title: string;
  seller_name?: string;
  seller_avatar_url?: string | null;
  status: string;
  currency: string;
  viewer_count?: number | null;
  giveaway_entries?: number | null;
  items: ShowItem[];
};

export async function fetchDemoShow(): Promise<DemoShow> {
  const response = await fetch(`${getApiBaseUrl()}/api/shows/demo-show`);
  if (!response.ok) {
    throw new Error(
      "Unable to load demo products. Is FastAPI running on port 8000?",
    );
  }
  const show = (await response.json()) as Partial<DemoShow>;
  if (!show.show_id) throw new Error("Demo show response did not include an ID.");
  return {
    show_id: show.show_id,
    title: show.title ?? "Demo show",
    seller_name: show.seller_name,
    seller_avatar_url: show.seller_avatar_url ?? null,
    status: show.status ?? "scheduled",
    currency: show.currency ?? "INR",
    viewer_count: show.viewer_count ?? null,
    giveaway_entries: show.giveaway_entries ?? null,
    items: show.items ?? [],
  };
}
