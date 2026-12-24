import type { ShowItem } from "./components/ItemGallery";
import { itemCategory } from "./shows";

/**
 * ShopOn Assistant brain (v1.0.10): rule-based, local, free.
 * No API key, no network AI, no fake "AI" claims — keyword-matched
 * help answers written for this app, plus product recommendations
 * picked from the current demo catalog passed in by the caller.
 */

export type HelpAnswer = {
  text: string;
  /** Catalog items to show as tappable cards under the answer. */
  products?: ShowItem[];
};

export const HELP_CHIPS = [
  "How do I bid?",
  "Sell & go live",
  "Giveaways",
  "Shipping",
  "Recommend sneakers",
  "Products under ₹1,000",
  "Dark / light theme",
  "My account",
] as const;

const TOPICS: { keys: string[]; text: string }[] = [
  {
    keys: ["bid", "bidding", "auction", "custom bid", "win", "winner", "timer", "sold"],
    text:
      "To bid: tap any product tile on Home to open its live show, then tap the yellow Bid button (next minimum) or Custom to enter your own amount. Each auction runs a fixed 60-second timer — bids don't extend it, so bid before it hits zero. When time ends, the highest bidder wins and the item shows Sold with the frozen final price. Your bids and wins appear under Activity → Bids / Purchases. In this demo no payment verification blocks bidding.",
  },
  {
    keys: ["sell", "seller", "go live", "live show", "studio", "listing", "list product", "create show"],
    text:
      "Selling: sign in with a Seller account, open the Sell tab (Seller Studio), create a show, then add listings to the queue — Auction, Buy Now or Giveaway, with up to 8 photos each (tap a photo to make it the cover). Nothing goes live until you tap Go Live; that starts the first queued auction for buyers. Use ↑/↓ in Listings to reorder the queue, and Next item between auctions.",
  },
  {
    keys: ["camera", "video", "watch live", "not working", "black screen", "mic"],
    text:
      "Camera: sellers tap Allow camera in the live room and allow camera + microphone; buyers just tap Watch live — buyers are never asked for camera permission. Use Chrome/Safari over HTTPS (or the APK); in-app browsers like WhatsApp's can block camera. If the seller preview shows but buyers see the product photo, check the seller status says “Live to buyers”.",
  },
  {
    keys: ["giveaway", "free prize", "enter giveaway", "entries"],
    text:
      "Giveaways: when a seller runs one, the black Giveaway button in the live room shows the prize and entry count. Some giveaways are for everyone, some followers-only or buyers-only — the room tells you if you're eligible. Sellers set this up in Seller Studio → Giveaway with a timer; the winner is drawn automatically and announced in the room.",
  },
  {
    keys: ["ship", "shipping", "delivery", "address", "tracking", "label"],
    text:
      "Shipping: buyers add addresses under Account → Addresses (type area/city/PIN and tap a recommendation to auto-fill). Sellers set default profile, weight and cost in Seller Studio → Shipping; each listing can override it. After a sale, orders and shipping status appear in Activity and the seller's Orders page. Demo labels don't book a real carrier yet.",
  },
  {
    keys: ["theme", "dark", "light", "font", "appearance"],
    text:
      "Themes: Account → Preferences → Theme → Dark or Light. Dark is the black/yellow ShopOn look; Light is white/yellow. Your choice is saved on this device. The live room stays black in both themes so video and chat stay readable.",
  },
  {
    keys: ["account", "profile", "password", "login", "sign in", "sign up", "notification", "follow"],
    text:
      "Account: tap Account for your profile, addresses, payments & shipping, and notification settings (email/SMS when sellers you follow go live). Edit profile changes your photo, username and bio. Google/Facebook/Apple buttons are demo sign-in for this prototype — use email sign-up for your own Buyer or Seller account.",
  },
  {
    keys: ["pay", "payment", "price", "currency", "rupee", "dollar", "estimate", "upi", "card"],
    text:
      "Prices are in ₹ (INR) and auctions settle in INR. If you pick another currency on Home or Account, the smaller amount under the ₹ price is an approximate estimate only. Demo checkout doesn't charge a real card in this prototype.",
  },
  {
    keys: ["order", "purchase", "activity", "saved", "sales"],
    text:
      "Activity shows your Purchases, Bids, Saved items and (for sellers) Sales with settlement status. Tap ♡ on a product or show to save it on this device. Sold items also appear in the seller's Orders with shipping status.",
  },
  {
    keys: ["category", "categories", "browse", "search", "find"],
    text:
      "Browse by category from the Categories tab or the chips on Home — Sneakers, Watches, Fashion, Electronics, Collectibles and more. Search on Home matches product titles too. Ask me e.g. “recommend watches” and I'll pick from the current catalog.",
  },
  {
    keys: ["hello", "hi", "hey", "help", "namaste"],
    text:
      "Hello! I'm the ShopOn Assistant — instant, automated help for bidding, selling, giveaways, shipping and your account. I can also recommend products from the current catalog. Tap a suggestion below or type your question.",
  },
  {
    keys: ["human", "support", "contact", "real person", "ai", "chatgpt", "bot"],
    text:
      "I'm an automated help assistant built into ShopOn — not a human and not a general AI chatbot. I answer from ShopOn's help topics and the current product catalog. For anything I can't answer, try the topics below: bidding, selling, giveaways, shipping, account.",
  },
];

const CATEGORY_WORDS: Record<string, string[]> = {
  Sneakers: ["sneaker", "shoes", "shoe", "jordan", "nike", "adidas", "footwear"],
  Watches: ["watch", "watches", "chronograph"],
  Fashion: ["fashion", "handbag", "bag", "jacket", "tote", "dress"],
  Electronics: ["electronics", "headphone", "camera", "console", "gadget", "phone"],
  Collectibles: ["collectible", "card", "comic", "figure", "glove", "vintage"],
  "Home & Living": ["home", "living", "lamp", "furniture", "kitchen"],
};

function priceOf(item: ShowItem): number {
  return Number(item.final_price ?? item.sold_price ?? item.highest_bid ?? item.starting_price) || 0;
}

function isAvailable(item: ShowItem): boolean {
  return item.status !== "sold" && item.status !== "unsold" && !item.is_auction_ended;
}

function recommend(query: string, catalog: ShowItem[]): HelpAnswer | null {
  const q = query.toLowerCase();
  const wantsProduct =
    /recommend|suggest|show|buy|gift|product|under|below|cheap|budget|looking for|want/.test(q) ||
    Object.values(CATEGORY_WORDS).some((words) => words.some((w) => q.includes(w)));
  if (!wantsProduct || catalog.length === 0) return null;

  let items = catalog.filter(isAvailable);
  const notes: string[] = [];

  const category = Object.entries(CATEGORY_WORDS).find(([, words]) =>
    words.some((w) => q.includes(w)),
  )?.[0];
  if (category) {
    const inCategory = items.filter((item) => itemCategory(item) === category);
    if (inCategory.length > 0) {
      items = inCategory;
      notes.push(category);
    }
  }

  const budgetMatch = q.match(/(?:under|below|less than|max|within)\s*₹?\s*([\d,]+)/);
  if (budgetMatch) {
    const budget = Number(budgetMatch[1].replace(/,/g, ""));
    const within = items.filter((item) => priceOf(item) <= budget);
    if (within.length > 0) {
      items = within;
      notes.push(`under ₹${budget.toLocaleString("en-IN")}`);
    } else {
      return {
        text: `Nothing in the current catalog is under ₹${budget.toLocaleString("en-IN")} right now. Here are the lowest-priced options instead — tap one to open its live show and bid.`,
        products: [...items].sort((a, b) => priceOf(a) - priceOf(b)).slice(0, 3),
      };
    }
  }

  // Keyword overlap with titles/descriptions ranks first.
  const words = q.split(/[^a-z0-9]+/).filter((w) => w.length > 3);
  const scored = items
    .map((item) => {
      const hay = `${item.title} ${item.description ?? ""}`.toLowerCase();
      return { item, score: words.filter((w) => hay.includes(w)).length };
    })
    .sort((a, b) => b.score - a.score || priceOf(a.item) - priceOf(b.item));

  const picks = scored.slice(0, 3).map((entry) => entry.item);
  if (picks.length === 0) return null;
  return {
    text: `From the current catalog${notes.length ? ` (${notes.join(", ")})` : ""}, I'd look at these — tap a card to open its live show and bid:`,
    products: picks,
  };
}

/** Answer one message. Catalog may be empty while it loads. */
export function answerHelp(query: string, catalog: ShowItem[]): HelpAnswer {
  const q = query.toLowerCase().trim();
  if (!q) return { text: "Type a question, or tap one of the suggestions below." };

  const productAnswer = recommend(q, catalog);
  const topic = TOPICS.map((entry) => ({
    entry,
    score: entry.keys.filter((key) => q.includes(key)).length,
  }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)[0]?.entry;

  // Explicit product intent wins over a passing topic keyword.
  if (productAnswer && /recommend|suggest|under|below|cheap|budget|gift|buy/.test(q)) {
    return productAnswer;
  }
  if (topic) return { text: topic.text };
  if (productAnswer) return productAnswer;
  return {
    text:
      "I can help with bidding, selling & going live, giveaways, shipping, your account, themes — and I can recommend products from the current catalog (try “recommend sneakers” or “under ₹1,000”). Which one?",
  };
}
