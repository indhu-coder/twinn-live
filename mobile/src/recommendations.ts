/**
 * Recommendation helpers (v1.0.9): address type-ahead + category
 * recommendations. Free, no API key.
 *
 * Addresses: instant local India dataset (city/state/PIN areas) so
 * suggestions work offline and with zero quota. If the local list
 * has few matches, an optional OpenStreetMap Nominatim lookup
 * (free, no key) fills in street-level results; any failure is
 * silent and the local results still show. Manual entry always
 * remains available — a suggestion only fills fields, never locks.
 *
 * Categories: keyword rules over listing title/description map to
 * the canonical PRODUCT_CATEGORIES (so Home/Categories filtering
 * keeps working), plus alias type-ahead ("shoe" -> Sneakers).
 */

import { normalizeCategoryName, PRODUCT_CATEGORIES } from "./shows";

/* ---------------- Address recommendations ---------------- */

export type AddressSuggestion = {
  id: string;
  /** Main line shown in the dropdown. */
  label: string;
  /** Secondary line (state · PIN · source). */
  detail: string;
  line1?: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  source: "india" | "osm";
};

type LocalPlace = {
  area?: string;
  city: string;
  state: string;
  pin?: string;
};

/** Major India places, Tamil Nadu first (home market). PIN is the
 * area PIN where one is well known; city-only rows leave PIN blank
 * rather than guessing. */
const INDIA_PLACES: LocalPlace[] = [
  // Tamil Nadu
  { area: "RS Puram", city: "Coimbatore", state: "Tamil Nadu", pin: "641002" },
  { area: "Peelamedu", city: "Coimbatore", state: "Tamil Nadu", pin: "641004" },
  { area: "Saravanampatti", city: "Coimbatore", state: "Tamil Nadu", pin: "641035" },
  { area: "Gandhipuram", city: "Coimbatore", state: "Tamil Nadu", pin: "641012" },
  { area: "Kalapatti", city: "Coimbatore", state: "Tamil Nadu", pin: "641048" },
  { area: "Saibaba Colony", city: "Coimbatore", state: "Tamil Nadu", pin: "641011" },
  { area: "Race Course", city: "Coimbatore", state: "Tamil Nadu", pin: "641018" },
  { city: "Coimbatore", state: "Tamil Nadu" },
  { area: "Anna Nagar", city: "Chennai", state: "Tamil Nadu", pin: "600040" },
  { area: "T Nagar", city: "Chennai", state: "Tamil Nadu", pin: "600017" },
  { area: "Velachery", city: "Chennai", state: "Tamil Nadu", pin: "600042" },
  { area: "Adyar", city: "Chennai", state: "Tamil Nadu", pin: "600020" },
  { area: "Tambaram", city: "Chennai", state: "Tamil Nadu", pin: "600045" },
  { area: "Porur", city: "Chennai", state: "Tamil Nadu", pin: "600116" },
  { area: "OMR Perungudi", city: "Chennai", state: "Tamil Nadu", pin: "600096" },
  { city: "Chennai", state: "Tamil Nadu" },
  { city: "Madurai", state: "Tamil Nadu", pin: "625001" },
  { city: "Tiruchirappalli", state: "Tamil Nadu", pin: "620001" },
  { city: "Salem", state: "Tamil Nadu", pin: "636001" },
  { city: "Tirunelveli", state: "Tamil Nadu", pin: "627001" },
  { city: "Erode", state: "Tamil Nadu", pin: "638001" },
  { city: "Vellore", state: "Tamil Nadu", pin: "632001" },
  { city: "Thanjavur", state: "Tamil Nadu", pin: "613001" },
  { city: "Tiruppur", state: "Tamil Nadu", pin: "641601" },
  { city: "Pondicherry", state: "Puducherry", pin: "605001" },
  // Karnataka / Kerala / AP / Telangana
  { area: "Koramangala", city: "Bengaluru", state: "Karnataka", pin: "560095" },
  { area: "Indiranagar", city: "Bengaluru", state: "Karnataka", pin: "560038" },
  { area: "Whitefield", city: "Bengaluru", state: "Karnataka", pin: "560066" },
  { area: "HSR Layout", city: "Bengaluru", state: "Karnataka", pin: "560102" },
  { area: "Electronic City", city: "Bengaluru", state: "Karnataka", pin: "560100" },
  { area: "Hebbal", city: "Bengaluru", state: "Karnataka", pin: "560024" },
  { city: "Bengaluru", state: "Karnataka" },
  { city: "Mysuru", state: "Karnataka", pin: "570001" },
  { city: "Mangaluru", state: "Karnataka", pin: "575001" },
  { area: "Kakkanad", city: "Kochi", state: "Kerala", pin: "682030" },
  { city: "Kochi", state: "Kerala", pin: "682011" },
  { city: "Thiruvananthapuram", state: "Kerala", pin: "695001" },
  { city: "Kozhikode", state: "Kerala", pin: "673001" },
  { area: "Hitech City", city: "Hyderabad", state: "Telangana", pin: "500081" },
  { area: "Banjara Hills", city: "Hyderabad", state: "Telangana", pin: "500034" },
  { area: "Kondapur", city: "Hyderabad", state: "Telangana", pin: "500084" },
  { city: "Hyderabad", state: "Telangana" },
  { city: "Visakhapatnam", state: "Andhra Pradesh", pin: "530001" },
  { city: "Vijayawada", state: "Andhra Pradesh", pin: "520001" },
  { city: "Guntur", state: "Andhra Pradesh", pin: "522002" },
  // Maharashtra / Gujarat / Goa
  { area: "Andheri West", city: "Mumbai", state: "Maharashtra", pin: "400053" },
  { area: "Bandra West", city: "Mumbai", state: "Maharashtra", pin: "400050" },
  { area: "Powai", city: "Mumbai", state: "Maharashtra", pin: "400076" },
  { area: "Thane West", city: "Thane", state: "Maharashtra", pin: "400601" },
  { city: "Mumbai", state: "Maharashtra" },
  { area: "Hinjewadi", city: "Pune", state: "Maharashtra", pin: "411057" },
  { area: "Koregaon Park", city: "Pune", state: "Maharashtra", pin: "411001" },
  { area: "Baner", city: "Pune", state: "Maharashtra", pin: "411045" },
  { city: "Pune", state: "Maharashtra" },
  { city: "Nagpur", state: "Maharashtra", pin: "440001" },
  { city: "Nashik", state: "Maharashtra", pin: "422001" },
  { city: "Ahmedabad", state: "Gujarat", pin: "380001" },
  { city: "Surat", state: "Gujarat", pin: "395003" },
  { city: "Vadodara", state: "Gujarat", pin: "390001" },
  { city: "Rajkot", state: "Gujarat", pin: "360001" },
  { city: "Panaji", state: "Goa", pin: "403001" },
  // Delhi / North
  { area: "Connaught Place", city: "New Delhi", state: "Delhi", pin: "110001" },
  { area: "Karol Bagh", city: "New Delhi", state: "Delhi", pin: "110005" },
  { area: "Lajpat Nagar", city: "New Delhi", state: "Delhi", pin: "110024" },
  { area: "Rohini", city: "New Delhi", state: "Delhi", pin: "110085" },
  { area: "Dwarka", city: "New Delhi", state: "Delhi", pin: "110075" },
  { city: "New Delhi", state: "Delhi" },
  { city: "Noida", state: "Uttar Pradesh", pin: "201301" },
  { city: "Greater Noida", state: "Uttar Pradesh", pin: "201310" },
  { city: "Ghaziabad", state: "Uttar Pradesh", pin: "201001" },
  { city: "Lucknow", state: "Uttar Pradesh", pin: "226001" },
  { city: "Kanpur", state: "Uttar Pradesh", pin: "208001" },
  { city: "Agra", state: "Uttar Pradesh", pin: "282001" },
  { city: "Varanasi", state: "Uttar Pradesh", pin: "221001" },
  { city: "Gurugram", state: "Haryana", pin: "122001" },
  { city: "Faridabad", state: "Haryana", pin: "121001" },
  { city: "Chandigarh", state: "Chandigarh", pin: "160001" },
  { city: "Ludhiana", state: "Punjab", pin: "141001" },
  { city: "Amritsar", state: "Punjab", pin: "143001" },
  { city: "Jaipur", state: "Rajasthan", pin: "302001" },
  { city: "Udaipur", state: "Rajasthan", pin: "313001" },
  { city: "Jodhpur", state: "Rajasthan", pin: "342001" },
  { city: "Dehradun", state: "Uttarakhand", pin: "248001" },
  // East / Central
  { area: "Salt Lake", city: "Kolkata", state: "West Bengal", pin: "700091" },
  { area: "Park Street", city: "Kolkata", state: "West Bengal", pin: "700016" },
  { city: "Kolkata", state: "West Bengal" },
  { city: "Bhubaneswar", state: "Odisha", pin: "751001" },
  { city: "Patna", state: "Bihar", pin: "800001" },
  { city: "Ranchi", state: "Jharkhand", pin: "834001" },
  { city: "Guwahati", state: "Assam", pin: "781001" },
  { city: "Indore", state: "Madhya Pradesh", pin: "452001" },
  { city: "Bhopal", state: "Madhya Pradesh", pin: "462001" },
  { city: "Raipur", state: "Chhattisgarh", pin: "492001" },
];

const normalize = (value: string) =>
  value.toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();

function placeToSuggestion(place: LocalPlace): AddressSuggestion {
  const label = place.area ? `${place.area}, ${place.city}` : place.city;
  return {
    id: `in-${normalize(label)}-${place.pin ?? ""}`,
    label,
    detail: [place.state, place.pin, "India"].filter(Boolean).join(" · "),
    line1: place.area,
    city: place.city,
    state: place.state,
    postalCode: place.pin ?? "",
    country: "India",
    source: "india",
  };
}

/** Instant local suggestions. Matches area/city/state words and
 * PIN prefixes (typing 641… surfaces Coimbatore/Tiruppur areas). */
export function localAddressSuggestions(
  query: string,
  limit = 6,
): AddressSuggestion[] {
  const q = normalize(query);
  if (q.length < 2) return [];
  const tokens = q.split(" ");
  const scored: { place: LocalPlace; score: number }[] = [];
  for (const place of INDIA_PLACES) {
    const haystack = normalize(
      `${place.area ?? ""} ${place.city} ${place.state} ${place.pin ?? ""}`,
    );
    let score = 0;
    for (const token of tokens) {
      if (place.pin && /^\d+$/.test(token) && place.pin.startsWith(token)) {
        score += 5;
      } else if (normalize(place.area ?? "").startsWith(token)) {
        score += 4;
      } else if (normalize(place.city).startsWith(token)) {
        score += 4;
      } else if (haystack.split(" ").some((word) => word.startsWith(token))) {
        score += 2;
      } else if (haystack.includes(token)) {
        score += 1;
      } else {
        score = -1;
        break;
      }
    }
    if (score > 0) scored.push({ place, score });
  }
  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ place }) => placeToSuggestion(place));
}

type NominatimResult = {
  place_id?: number;
  display_name?: string;
  address?: Record<string, string | undefined>;
};

/**
 * Optional street-level suggestions from OpenStreetMap Nominatim
 * (free, no key). Best-effort only: caller debounces, aborts stale
 * requests, and ignores failures — local suggestions remain.
 */
export async function fetchOsmAddressSuggestions(
  query: string,
  signal?: AbortSignal,
): Promise<AddressSuggestion[]> {
  const q = query.trim();
  if (q.length < 4) return [];
  const url =
    "https://nominatim.openstreetmap.org/search?format=jsonv2" +
    "&addressdetails=1&limit=5&countrycodes=in&accept-language=en&q=" +
    encodeURIComponent(q);
  const response = await fetch(url, {
    signal,
    headers: { Accept: "application/json" },
  });
  if (!response.ok) return [];
  const results = (await response.json()) as NominatimResult[];
  if (!Array.isArray(results)) return [];
  const suggestions: AddressSuggestion[] = [];
  for (const result of results) {
    const address = result.address ?? {};
    const city =
      address.city ?? address.town ?? address.village ?? address.county ?? "";
    const state = address.state ?? "";
    if (!city && !state) continue;
    const area =
      address.suburb ?? address.neighbourhood ?? address.road ?? "";
    const label = [area, city].filter(Boolean).join(", ") ||
      (result.display_name ?? "").split(",").slice(0, 2).join(",");
    suggestions.push({
      id: `osm-${result.place_id ?? label}`,
      label,
      detail: [state, address.postcode, address.country ?? "India"]
        .filter(Boolean)
        .join(" · "),
      line1: [address.house_number, address.road, area]
        .filter(Boolean)
        .join(", ") || undefined,
      city,
      state,
      postalCode: address.postcode ?? "",
      country: address.country ?? "India",
      source: "osm",
    });
  }
  return suggestions;
}

/* ---------------- Category recommendations ---------------- */

export type CategoryRecommendation = {
  category: string;
  /** Why it was suggested, e.g. matched keyword. */
  reason: string;
  score: number;
};

/** Keyword/alias rules per canonical category. Longer phrases are
 * matched first by score weight, so "running shoe" beats "shoe". */
const CATEGORY_RULES: Record<string, string[]> = {
  Sneakers: [
    "sneaker", "running shoe", "shoe", "shoes", "jordan", "nike",
    "adidas", "puma", "reebok", "new balance", "yeezy", "trainer",
    "footwear", "slides", "sandals",
  ],
  Watches: [
    "watch", "chronograph", "rolex", "seiko", "casio", "g-shock",
    "gshock", "omega", "titan watch", "smartwatch", "wristwatch",
  ],
  Fashion: [
    "handbag", "leather bag", "tote", "backpack", "wallet", "dress",
    "jacket", "saree", "kurta", "shirt", "t-shirt", "tshirt", "jeans",
    "hoodie", "sunglasses", "perfume", "makeup", "lipstick", "skincare",
    "jewellery", "jewelry", "necklace", "earring", "bangle",
  ],
  Electronics: [
    "headphone", "earbud", "earbuds", "camera", "console", "phone", "mobile",
    "iphone", "android", "laptop", "tablet", "ipad", "gadget",
    "speaker", "keyboard", "mouse", "monitor", "drone", "charger",
    "power bank", "smart tv", "television", "gaming", "playstation",
    "xbox", "nintendo",
  ],
  "Home & Living": [
    "kitchen", "lamp", "furniture", "decor", "sofa", "chair", "table",
    "bedsheet", "curtain", "cushion", "cookware", "mixer", "air fryer",
    "candle", "plant", "vase", "dining",
  ],
  Books: [
    "book", "novel", "author", "paperback", "hardcover", "textbook",
    "storybook", "comic book", "manga", "poetry",
  ],
  Toys: [
    "toy", "plush", "doll", "board game", "puzzle", "rc car",
  ],
  Jewellery: [
    "jewellery", "jewelry", "necklace", "earring", "bangle",
    "bracelet", "gold chain", "silver ring",
  ],
  Plants: [
    "plant", "sapling", "seedling", "succulent", "bonsai",
  ],
  Collectibles: [
    "collectible", "trading card", "pokemon", "pokémon", "comic",
    "coin", "stamp", "figure", "action figure", "toy", "vintage",
    "signed", "memorabilia", "antique", "rare", "limited edition",
    "hot wheels", "lego", "vinyl", "glove",
  ],
};

/**
 * Ranked category recommendations from listing title + description.
 * Title matches weigh more than description; existing categories
 * already used in the show get a small boost (consistency).
 */
export function recommendCategories(
  title: string,
  description = "",
  existingCategories: string[] = [],
  limit = 3,
): CategoryRecommendation[] {
  const titleText = ` ${normalize(title)} `;
  const descText = ` ${normalize(description)} `;
  if (titleText.trim().length < 3 && descText.trim().length < 3) return [];
  const existing = new Set(existingCategories.map((c) => c.toLowerCase()));
  const results: CategoryRecommendation[] = [];
  const candidates = [
    ...new Set([
      ...Object.keys(CATEGORY_RULES),
      ...existingCategories.map((c) => normalizeCategoryName(c)).filter(Boolean),
    ]),
  ];
  for (const category of candidates) {
    let score = 0;
    let bestKeyword = "";
    const keywords = CATEGORY_RULES[category] ?? [category.toLowerCase()];
    for (const keyword of keywords) {
      const needle = normalize(keyword);
      // Generic collectible words weigh less than a concrete
      // product noun: "Vintage Film Camera" is Electronics first.
      const generic = ["vintage", "rare", "signed", "antique"].includes(needle);
      const weight = generic ? 1 : needle.includes(" ") ? 3 : 2;
      if (titleText.includes(needle)) {
        score += weight * 2;
        if (keyword.length > bestKeyword.length) bestKeyword = keyword;
      } else if (descText.includes(needle)) {
        score += weight;
        if (keyword.length > bestKeyword.length) bestKeyword = keyword;
      }
    }
    if (score > 0) {
      if (existing.has(category.toLowerCase())) score += 1;
      results.push({
        category,
        reason: bestKeyword ? `matches “${bestKeyword}”` : "similar listings",
        score,
      });
    }
  }
  return results.sort((a, b) => b.score - a.score).slice(0, limit);
}

/**
 * Type-ahead over canonical categories + aliases. Typing "shoe",
 * "mobile" or "sofa" surfaces Sneakers / Electronics / Home & Living.
 * Empty query returns all canonical categories.
 */
export function searchCategories(
  query: string,
  existingCategories: string[] = [],
): CategoryRecommendation[] {
  const q = normalize(query);
  const all = [
    ...new Set([
      ...PRODUCT_CATEGORIES,
      ...Object.keys(CATEGORY_RULES),
      ...existingCategories.map((c) => normalizeCategoryName(c)).filter(Boolean),
    ]),
  ];
  if (!q) {
    return all.map((category) => ({
      category,
      reason: "",
      score: 0,
    }));
  }
  const results: CategoryRecommendation[] = [];
  for (const category of all) {
    const name = normalize(category);
    let score = 0;
    let reason = "";
    if (name.startsWith(q)) score = 10;
    else if (name.includes(q)) score = 6;
    for (const alias of CATEGORY_RULES[category] ?? []) {
      const needle = normalize(alias);
      if (needle.startsWith(q) && score < 8) {
        score = 8;
        reason = `“${alias}”`;
      } else if (needle.includes(q) && score < 4) {
        score = 4;
        reason = `“${alias}”`;
      }
    }
    if (score > 0) results.push({ category, reason, score });
  }
  return results.sort((a, b) => b.score - a.score);
}
