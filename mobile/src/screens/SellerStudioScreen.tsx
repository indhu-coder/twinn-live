import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useFocusEffect, useRouter } from "expo-router";

import { ApiError, apiRequest, getApiBaseUrl } from "../api";
import {
  conditionLabel,
  formatPrice,
  listingTypeLabel,
  listingTypeOf,
  shippingLabel,
} from "../components/ItemGallery";
import type { ListingType, ShowItem } from "../components/ItemGallery";
import { ItemImage } from "../components/ItemImage";
import { ListingPhotoCapture } from "../components/ListingPhotoCapture";
import { CategoryPicker } from "../components/Recommendations";
import { fetchVisionSuggestion, importFromProductUrl, titleFromFileName, type ListingSuggestion, type PhotoMeta } from "../listingSuggest";
import { ButtonLoader } from "../components/ShopOnLoader";
import { ListingRowsSkeleton, ListRowsSkeleton } from "../components/Skeleton";
import { useAuth } from "../auth";
import { BottomTabBar } from "../components/BottomTabBar";
import { WatchProductVideo } from "../components/WatchProductVideo";
import { parseYouTubeVideoId } from "../youtube";
import { card, colors, input, radii, spacing, typography, themedStyles } from "../theme";

type Props = {
  showId?: string;
};

type StudioTab = "setup" | "listings" | "giveaway" | "shipping" | "live";
type ListingFilter = "all" | ListingType | "sold";
type PaidBy = "" | "buyer" | "seller" | "free";

type ListingDraft = {
  listing_type: ListingType;
  title: string;
  description: string;
  image_url: string;
  image_urls: string[];
  youtube_url: string;
  starting_price: string;
  min_increment: string;
  quantity: string;
  condition: string;
  category: string;
  weight_grams: string;
  shipping_cost: string;
  shipping_profile_name: string;
  shipping_paid_by: PaidBy;
  giveaway_followers_only: boolean;
  giveaway_duration_seconds: string;
  giveaway_eligibility: string;
};

type ShippingSettings = {
  shipping_profile_name: string;
  shipping_weight_grams: number;
  shipping_cost_cents: number;
  shipping_cost: string;
  shipping_paid_by: string;
  dispatch_days: number;
  carrier: string | null;
};

/** Items whose auction ended with a winner but settlement has not
 * created the order yet (or failed). They are SOLD already; settlement
 * runs in the background and must never block the next item. Several
 * can be pending at once in a multi-item show. */
export function settlementPendingItems(items: ShowItem[]): ShowItem[] {
  return items.filter(
    (item) =>
      item.settlement_status === "pending" ||
      item.settlement_status === "failed",
  );
}

export function settlementPendingItem(items: ShowItem[]): ShowItem | undefined {
  return settlementPendingItems(items)[0];
}

export function trulyLiveItem(items: ShowItem[]): ShowItem | undefined {
  return items.find(
    (item) =>
      item.status === "active" &&
      !item.is_auction_ended &&
      item.settlement_status !== "pending" &&
      item.settlement_status !== "failed",
  );
}

const CONDITIONS = ["", "new", "like_new", "very_good", "good", "fair", "poor"];
const LISTING_TYPES: { key: ListingType; label: string }[] = [
  { key: "auction", label: "Auction" },
  { key: "buy_now", label: "Buy Now" },
  { key: "giveaway", label: "Giveaway" },
];

const emptyDraft = (listing_type: ListingType = "auction"): ListingDraft => ({
  listing_type,
  title: "",
  description: "",
  image_url: "",
  image_urls: [],
  youtube_url: "",
  starting_price: "",
  min_increment: "1.00",
  quantity: "1",
  condition: "",
  category: "",
  weight_grams: "",
  shipping_cost: "",
  shipping_profile_name: "",
  shipping_paid_by: "",
  giveaway_followers_only: false,
  giveaway_duration_seconds: "60",
  giveaway_eligibility: "everyone",
});

function draftFromItem(item: ShowItem): ListingDraft {
  return {
    listing_type: listingTypeOf(item),
    title: item.title,
    description: item.description ?? "",
    image_url: item.image_url ?? "",
    image_urls: item.image_urls?.length ? item.image_urls : item.image_url ? [item.image_url] : [],
    youtube_url: item.youtube_url ?? "",
    starting_price: item.starting_price ?? "",
    min_increment: item.min_increment ?? "1.00",
    quantity: String(item.quantity ?? 1),
    condition: item.condition ?? "",
    category: item.category ?? "",
    weight_grams:
      item.weight_grams != null ? String(item.weight_grams) : "",
    shipping_cost:
      item.shipping_cost ??
      (item.shipping_cost_cents != null
        ? String(item.shipping_cost_cents / 100)
        : ""),
    shipping_profile_name: item.shipping_profile_name ?? "",
    shipping_paid_by: (item.shipping_paid_by as PaidBy) ?? "",
    giveaway_followers_only: Boolean(item.giveaway_followers_only),
    giveaway_duration_seconds: String(item.giveaway_duration_seconds ?? 60),
    giveaway_eligibility: item.giveaway_eligibility ?? (item.giveaway_followers_only ? "followers" : "everyone"),
  };
}

/** Price as sellers type it: ₹13,995 / Rs. 499 / 13,995 all parse. */
export function parseMoney(value: string): number {
  const cleaned = value
    .trim()
    .replace(/₹/g, "")
    .replace(/,/g, "")
    .replace(/\s+/g, "")
    .replace(/^rs\.?/i, "");
  return cleaned ? Number(cleaned) : NaN;
}

/** Why Save is disabled, in plain words; "" when ready to save. */
export function listingMissingReason(draft: ListingDraft): string {
  if (!draft.title.trim()) return "Add a listing title to save.";
  if (draft.title.trim().length > 200)
    return "Title is too long — shorten it to 200 characters to save.";
  if (draft.listing_type !== "giveaway") {
    const price = parseMoney(draft.starting_price);
    if (!Number.isFinite(price) || price <= 0)
      return draft.listing_type === "buy_now"
        ? "Add a Buy Now price above ₹0 to save."
        : "Add a starting price above ₹0 to save.";
  }
  if (draft.youtube_url.trim() && !parseYouTubeVideoId(draft.youtube_url))
    return "YouTube link is not valid — fix it or clear the field to save.";
  return "";
}

/** Validate one editor draft into the backend listing payload
 * (AuctionItemInput / ListingUpdateRequest share these fields).
 * Blank shipping fields are omitted: on create the backend inherits
 * the seller's shipping settings, on edit they stay unchanged. */
function draftToPayload(draft: ListingDraft, label: string) {
  if (!draft.title.trim()) throw new Error(`Enter a title for ${label}`);
  if (draft.title.trim().length > 200)
    throw new Error(`Title for ${label} is too long — shorten it to 200 characters`);
  for (const url of draft.image_urls) {
    const trimmed = url.trim();
    if (
      trimmed &&
      !trimmed.startsWith("https://") &&
      !trimmed.startsWith("http://") &&
      !trimmed.startsWith("/uploads/listings/")
    ) {
      throw new Error(`Photo for ${label} is not saved yet — re-upload it, then save`);
    }
  }
  const imageUrl = draft.image_url.trim();
  if (
    imageUrl &&
    !imageUrl.startsWith("https://") &&
    !imageUrl.startsWith("http://") &&
    !imageUrl.startsWith("/uploads/listings/")
  ) {
    throw new Error(`Image URL for ${label} must start with http:// or https://, or use Take photo`);
  }
  const youtubeUrl = draft.youtube_url.trim();
  if (youtubeUrl && !parseYouTubeVideoId(youtubeUrl)) {
    throw new Error(
      `YouTube video link for ${label} is not valid — paste a youtube.com/watch, youtu.be, shorts or live link, or clear the field`,
    );
  }
  const price = parseMoney(draft.starting_price);
  if (draft.listing_type !== "giveaway" && (!Number.isFinite(price) || price <= 0)) {
    throw new Error(
      draft.listing_type === "buy_now"
        ? `Enter a Buy Now price above 0 for ${label}`
        : `Enter a starting price above 0 for ${label}`,
    );
  }
  const minIncrement = parseMoney(draft.min_increment || "1");
  if (!Number.isFinite(minIncrement) || minIncrement <= 0) {
    throw new Error(`Enter a valid minimum increment for ${label}`);
  }
  const quantity = Number(draft.quantity || "1");
  if (!Number.isInteger(quantity) || quantity < 1) {
    throw new Error(`Quantity for ${label} must be a whole number of 1 or more`);
  }
  const weightGrams = draft.weight_grams.trim()
    ? Number(draft.weight_grams)
    : null;
  if (weightGrams != null && (!Number.isInteger(weightGrams) || weightGrams < 0)) {
    throw new Error(`Weight for ${label} must be whole grams (0 or more)`);
  }
  let shippingCostCents: number | undefined;
  if (draft.shipping_cost.trim()) {
    const cost = parseMoney(draft.shipping_cost);
    if (!Number.isFinite(cost) || cost < 0) {
      throw new Error(`Enter a valid shipping cost for ${label}`);
    }
    shippingCostCents = Math.round(cost * 100);
  }
  const giveawayDuration = Number(draft.giveaway_duration_seconds || "60");
  if (draft.listing_type === "giveaway" && (!Number.isInteger(giveawayDuration) || giveawayDuration < 10 || giveawayDuration > 600)) {
    throw new Error(`Giveaway timer for ${label} must be 10–600 seconds`);
  }
  if (draft.shipping_paid_by === "free" && shippingCostCents) {
    throw new Error(`Shipping cost must be 0 when shipping is free (${label})`);
  }
  return {
    title: draft.title.trim(),
    description: draft.description.trim() || null,
    image_url: (draft.image_url || draft.image_urls[0] || imageUrl) || null,
    image_urls: draft.image_urls.length ? draft.image_urls : imageUrl ? [imageUrl] : [],
    youtube_url: youtubeUrl || null,
    starting_price:
      draft.listing_type === "giveaway" ? "0" : String(price),
    min_increment: String(minIncrement),
    listing_type: draft.listing_type,
    quantity,
    condition: draft.condition || null,
    category: draft.category.trim() || null,
    ...(weightGrams != null ? { weight_grams: weightGrams } : {}),
    ...(shippingCostCents != null
      ? { shipping_cost_cents: shippingCostCents }
      : {}),
    ...(draft.shipping_profile_name.trim()
      ? { shipping_profile_name: draft.shipping_profile_name.trim() }
      : {}),
    ...(draft.shipping_paid_by
      ? { shipping_paid_by: draft.shipping_paid_by }
      : {}),
    giveaway_followers_only:
      draft.listing_type === "giveaway" && draft.giveaway_eligibility === "followers",
    giveaway_duration_seconds: giveawayDuration,
    giveaway_eligibility: draft.listing_type === "giveaway" ? draft.giveaway_eligibility : "everyone",
  };
}

export function SellerStudioScreen({ showId }: Props) {
  const router = useRouter();
  const { accessToken, user } = useAuth();
  const authToken = accessToken ?? "";
  const [tab, setTab] = useState<StudioTab>(showId ? "live" : "setup");
  const [managedShowId, setManagedShowId] = useState(showId ?? "");
  const [showTitle, setShowTitle] = useState("");
  const [showCategory, setShowCategory] = useState<string>("Collectibles");
  const [showDescription, setShowDescription] = useState("");
  const [scheduleDate, setScheduleDate] = useState("");
  const [scheduleTime, setScheduleTime] = useState("");
  const [drafts, setDrafts] = useState<ListingDraft[]>([emptyDraft()]);
  const [activeItem, setActiveItem] = useState("");
  const [activeItemId, setActiveItemId] = useState<string | null>(null);
  const [showStatus, setShowStatus] = useState("");
  const [managedTitle, setManagedTitle] = useState("");
  const [managedDescription, setManagedDescription] = useState("");
  const [managedStartsAt, setManagedStartsAt] = useState<string | null>(null);
  const [viewerCount, setViewerCount] = useState<number | null>(null);
  const previousActiveRef = useRef<{ item_id: string; title: string } | null>(
    null,
  );
  const announcedResultRef = useRef("");
  const [showItems, setShowItems] = useState<ShowItem[]>([]);
  // False until this show's listings load once: skeleton, not empty text.
  const [itemsLoaded, setItemsLoaded] = useState(false);
  const [sellerCategories, setSellerCategories] = useState<string[]>([]);
  useEffect(() => {
    if (!accessToken) return;
    let cancelled = false;
    apiRequest<{ custom_categories?: string[] }>(
      "/api/seller/categories", accessToken,
    )
      .then((r) => {
        if (!cancelled) setSellerCategories(r.custom_categories ?? []);
      })
      .catch(() => { /* older backend: sample categories only */ });
    return () => { cancelled = true; };
  }, [accessToken]);
  const createSellerCategory = useCallback(
    async (name: string): Promise<string> => {
      const r = await apiRequest<{
        name: string;
        custom_categories?: string[];
      }>("/api/seller/categories", authToken, {
        method: "POST",
        body: JSON.stringify({ name }),
      });
      setSellerCategories(r.custom_categories ?? []);
      return r.name;
    },
    [authToken],
  );
  const existingCategories = [
    ...new Set(
      [
        ...sellerCategories,
        ...showItems.map((item) => item.category ?? ""),
        ...drafts.map((draft) => draft.category),
      ].filter(Boolean),
    ),
  ];
  const [showCurrency, setShowCurrency] = useState("INR");
  const [listingFilter, setListingFilter] = useState<ListingFilter>("all");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<ListingDraft>(emptyDraft());
  const [adding, setAdding] = useState(false);
  const [addDraft, setAddDraft] = useState<ListingDraft>(emptyDraft());
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [adhocGiveawayTitle, setAdhocGiveawayTitle] = useState("Show giveaway");
  const [giveawayCountdown, setGiveawayCountdown] = useState<{itemId:string;seconds:number}|null>(null);
  const [demoToolsOpen, setDemoToolsOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  // Feedback shown inside the sticky Save bar, next to the button —
  // the top-of-page message is off-screen while editing a listing.
  const [saveFeedback, setSaveFeedback] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [resetConfirm, setResetConfirm] = useState(false);
  const [followerCount, setFollowerCount] = useState<number | null>(null);
  // Seller shipping settings (GET/PATCH /api/seller/shipping-settings).
  const [shipProfile, setShipProfile] = useState("");
  const [shipWeight, setShipWeight] = useState("");
  const [shipCost, setShipCost] = useState("");
  const [shipPaidBy, setShipPaidBy] = useState<PaidBy>("buyer");
  const [shipDispatch, setShipDispatch] = useState("");
  const [shipCarrier, setShipCarrier] = useState("");
  const [shipLoaded, setShipLoaded] = useState(false);
  const [shipError, setShipError] = useState("");

  useEffect(() => {
    if (!accessToken || !user?.id) return;
    let cancelled = false;
    apiRequest<{ follower_count: number }>(
      `/api/sellers/${user.id}/follow`, accessToken,
    )
      .then((state) => { if (!cancelled) setFollowerCount(state.follower_count); })
      .catch(() => { /* old backend: banner hides count */ });
    return () => { cancelled = true; };
  }, [accessToken, user?.id]);

  const applyShippingSettings = (settings: ShippingSettings) => {
    setShipProfile(settings.shipping_profile_name ?? "");
    setShipWeight(String(settings.shipping_weight_grams ?? 0));
    setShipCost(settings.shipping_cost ?? String((settings.shipping_cost_cents ?? 0) / 100));
    setShipPaidBy((settings.shipping_paid_by as PaidBy) || "buyer");
    setShipDispatch(String(settings.dispatch_days ?? 0));
    setShipCarrier(settings.carrier ?? "");
    setShipLoaded(true);
    setShipError("");
  };

  useEffect(() => {
    if (!accessToken) return;
    let cancelled = false;
    apiRequest<ShippingSettings>("/api/seller/shipping-settings", accessToken)
      .then((settings) => { if (!cancelled) applyShippingSettings(settings); })
      .catch((reason) => {
        if (!cancelled) {
          setShipError(
            reason instanceof Error
              ? reason.message
              : "Shipping settings unavailable (seller account required).",
          );
        }
      });
    return () => { cancelled = true; };
  }, [accessToken]);

  useEffect(() => {
    setManagedShowId(showId ?? "");
    if (showId) setTab("live");
  }, [showId]);

  const endedResultMessage = (
    item: ShowItem,
    fetched: ShowItem[],
    currency: string,
  ) => {
    const hasDraft = fetched.some(
      (entry) =>
        entry.status === "draft" && listingTypeOf(entry) === "auction",
    );
    const nextStep = hasDraft
      ? " Select the next draft auction in Listings / Go Live to start another auction."
      : " Tap End show in Go Live to finish.";
    if (
      item.status === "sold" ||
      item.settlement_status === "pending" ||
      item.settlement_status === "failed"
    ) {
      const price = item.final_price ?? item.sold_price ?? item.highest_bid;
      const soldTo = item.winner_name
        ? `sold to ${item.winner_name}`
        : "sold";
      const settlementNote =
        item.settlement_status === "failed"
          ? " Settlement failed in the background — tap Retry settlement in Go Live; you can still start the next item."
          : item.settlement_status === "pending"
            ? " Settlement is running in the background — the order will appear automatically."
            : "";
      return (
        `Auction ended — ${item.title} ${soldTo}` +
        (price ? ` for ${formatPrice(price, currency)}` : "") +
        `.${settlementNote}${nextStep}`
      );
    }
    return `Auction ended — ${item.title} received no bids and is unsold.${nextStep}`;
  };

  const refreshShowItems = async (id: string) => {
    if (!id) return null;
    const response = await fetch(`${getApiBaseUrl()}/api/shows/${id}`);
    if (!response.ok) throw new Error("Unable to load this show's items.");
    const show = (await response.json()) as {
      title?: string;
      description?: string | null;
      status?: string;
      currency?: string;
      starts_at?: string | null;
      viewer_count?: number | null;
      giveaway_entries?: number | null;
      items?: ShowItem[];
    };
    const fetched = [...(show.items ?? [])].sort(
      (a, b) =>
        (a.sort_order ?? a.queue_position ?? 0) -
        (b.sort_order ?? b.queue_position ?? 0),
    );
    const currency = show.currency ?? showCurrency;
    setShowItems(fetched);
    setItemsLoaded(true);
    if (show.currency) setShowCurrency(show.currency);
    setShowStatus(show.status ?? "");
    if (show.title) setManagedTitle(show.title);
    setManagedDescription(show.description ?? "");
    setManagedStartsAt(show.starts_at ?? null);
    setViewerCount(show.giveaway_entries ?? show.viewer_count ?? null);
    const live = trulyLiveItem(fetched);
    setActiveItem(live ? live.title : "");
    setActiveItemId(live ? live.item_id : null);
    if (live) {
      previousActiveRef.current = { item_id: live.item_id, title: live.title };
    } else {
      const previous = previousActiveRef.current;
      previousActiveRef.current = null;
      const terminal = fetched.filter(
        (item) =>
          listingTypeOf(item) === "auction" &&
          (item.status === "sold" ||
            item.status === "unsold" ||
            item.settlement_status === "pending" ||
            item.settlement_status === "failed"),
      );
      const justEnded = previous
        ? terminal.find((item) => item.item_id === previous.item_id)
        : undefined;
      const latestTerminal =
        justEnded ??
        [...terminal].sort(
          (a, b) => (b.queue_position ?? 0) - (a.queue_position ?? 0),
        )[0];
      if (latestTerminal) {
        const key = [
          id,
          latestTerminal.item_id,
          latestTerminal.status,
          latestTerminal.settlement_status ?? "",
          latestTerminal.final_price ?? latestTerminal.highest_bid ?? "",
          latestTerminal.winner_name ?? "",
        ].join(":");
        if (announcedResultRef.current !== key) {
          announcedResultRef.current = key;
          setMessage(endedResultMessage(latestTerminal, fetched, currency));
        }
      }
    }
    return { items: fetched, status: show.status ?? "" };
  };

  useEffect(() => {
    if (!managedShowId) {
      setShowItems([]);
      setItemsLoaded(false);
      return;
    }
    setItemsLoaded(false);
    void refreshShowItems(managedShowId).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [managedShowId]);

  // Poll while a show is managed so timer expiry / settlement / Buy
  // Now quantity changes land without a manual refresh.
  useEffect(() => {
    if (!managedShowId) return;
    const timer = setInterval(() => {
      void refreshShowItems(managedShowId).catch(() => undefined);
    }, 2500);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [managedShowId]);

  useFocusEffect(
    useCallback(() => {
      if (managedShowId) {
        void refreshShowItems(managedShowId).catch(() => undefined);
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [managedShowId]),
  );

  const submit = async (action: () => Promise<void>, nearSave = false) => {
    setBusy(true);
    setError("");
    setMessage("");
    if (nearSave) setSaveFeedback(null);
    try {
      if (!authToken) throw new Error("Log in to continue.");
      await action();
    } catch (reason) {
      const text = reason instanceof Error ? reason.message : "Request failed";
      setError(text);
      if (nearSave) setSaveFeedback({ kind: "error", text });
    } finally {
      setBusy(false);
    }
  };

  const schedule = () =>
    submit(async () => {
      let startsAt: string | undefined;
      if (scheduleDate.trim() || scheduleTime.trim()) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(scheduleDate.trim())) {
          throw new Error("Schedule date must be YYYY-MM-DD (e.g. 2026-12-20)");
        }
        const time = scheduleTime.trim() || "19:00";
        if (!/^\d{2}:\d{2}$/.test(time)) {
          throw new Error("Schedule time must be HH:MM in 24-hour time (e.g. 19:30)");
        }
        const parsed = new Date(`${scheduleDate.trim()}T${time}:00`);
        if (Number.isNaN(parsed.getTime())) {
          throw new Error("That schedule date/time is not valid");
        }
        // Backend requires a timezone; toISOString carries UTC offset.
        startsAt = parsed.toISOString();
      }
      const preparedItems = drafts.map((draft, index) =>
        draftToPayload(draft, `listing ${index + 1}`),
      );
      const description = [
        `Category: ${showCategory}`,
        showDescription.trim(),
      ]
        .filter(Boolean)
        .join("\n");
      // No show title typed? Save anyway with a clear default —
      // a missing show title must never block saving listings.
      const effectiveShowTitle =
        showTitle.trim() ||
        (preparedItems[0]?.title
          ? `${preparedItems[0].title} — live`.slice(0, 200)
          : "My ShopOn live show");
      const result = await apiRequest<{ show_id: string; title: string }>(
        "/api/shows",
        authToken,
        {
          method: "POST",
          body: JSON.stringify({
            title: effectiveShowTitle,
            description,
            currency: "INR",
            ...(startsAt ? { starts_at: startsAt } : {}),
            items: preparedItems,
          }),
        },
      );
      previousActiveRef.current = null;
      announcedResultRef.current = "";
      setResetConfirm(false);
      setManagedShowId(result.show_id);
      setManagedTitle(result.title);
      await refreshShowItems(result.show_id).catch(() => undefined);
      setListingFilter("all");
      setTab("listings");
      const savedText = `Saved ✓ ${preparedItems.length} listing${preparedItems.length === 1 ? "" : "s"} in "${result.title}". They are in the queue below — tap Go Live when ready.`;
      setMessage(savedText);
      setSaveFeedback({ kind: "success", text: savedText });
    }, true);

  const useDemoShow = () =>
    submit(async () => {
      const response = await fetch(`${getApiBaseUrl()}/api/shows/demo-show`);
      if (!response.ok) {
        throw new Error("Unable to load the seeded demo show. Run the demo seed first.");
      }
      const show = (await response.json()) as {
        show_id?: string;
        title?: string;
        currency?: string;
        items?: ShowItem[];
      };
      if (!show.show_id) throw new Error("Demo show response did not include an ID.");
      previousActiveRef.current = null;
      announcedResultRef.current = "";
      setResetConfirm(false);
      setManagedShowId(show.show_id);
      setShowItems(show.items ?? []);
      if (show.currency) setShowCurrency(show.currency);
      const refreshed = await refreshShowItems(show.show_id).catch(() => null);
      const refreshedItems = refreshed?.items ?? show.items ?? [];
      const liveItem = trulyLiveItem(refreshedItems);
      const hasTerminal = refreshedItems.some(
        (item) =>
          item.status === "sold" ||
          item.status === "unsold" ||
          item.settlement_status === "pending" ||
          item.settlement_status === "failed",
      );
      setTab("live");
      if (liveItem) {
        setMessage(`Now live: ${liveItem.title}. Buyers can join and bid now.`);
      } else if (!hasTerminal) {
        setMessage(
          `Using seeded demo show "${show.title ?? "Friday Collectibles Drop"}". Get the Buyer ready, then tap Go Live — the first queued product goes live.`,
        );
      }
    });

  // Go Live is the ONLY trigger: tapping it starts the first queued
  // auction (queue order from Listings ↑/↓) so buyers immediately see
  // a live product. No pin/select step. Between items the same tap
  // starts the next queued auction.
  const goLive = () =>
    submit(async () => {
      const result = await apiRequest<{ title: string; item_id: string }>(
        `/api/shows/${managedShowId}/start-next`,
        authToken,
        { method: "POST", body: JSON.stringify({}) },
      );
      setActiveItem(result.title);
      setActiveItemId(result.item_id);
      setShowStatus("live");
      previousActiveRef.current = {
        item_id: result.item_id,
        title: result.title,
      };
      await refreshShowItems(managedShowId).catch(() => undefined);
      setMessage(`Now live: ${result.title}. Buyers can join and bid now.`);
      router.push({ pathname: "/live/[showId]", params: { showId: managedShowId } });
    });

  const addListing = () =>
    submit(async () => {
      const payload = draftToPayload(addDraft, "the new listing");
      const created = await apiRequest<ShowItem>(
        `/api/shows/${managedShowId}/items`,
        authToken,
        { method: "POST", body: JSON.stringify(payload) },
      );
      setAdding(false);
      setAddDraft(emptyDraft(addDraft.listing_type));
      setListingFilter("all");
      // Show it immediately even if the refresh fails.
      setShowItems((current) =>
        current.some((item) => item.item_id === created.item_id)
          ? current
          : [...current, created],
      );
      await refreshShowItems(managedShowId).catch(() => undefined);
      const savedText = `Saved ✓ "${created.title}" is in the listings queue.`;
      setMessage(savedText);
      setSaveFeedback({ kind: "success", text: savedText });
    }, true);

  const saveEdit = () =>
    submit(async () => {
      if (!editingId) return;
      const payload = draftToPayload(editDraft, "this listing");
      const updated = await apiRequest<ShowItem>(
        `/api/shows/${managedShowId}/items/${editingId}`,
        authToken,
        { method: "PATCH", body: JSON.stringify(payload) },
      );
      setEditingId(null);
      setShowItems((current) =>
        current.map((item) => (item.item_id === updated.item_id ? updated : item)),
      );
      await refreshShowItems(managedShowId).catch(() => undefined);
      const savedText = `Saved ✓ "${updated.title}" updated in the queue.`;
      setMessage(savedText);
      setSaveFeedback({ kind: "success", text: savedText });
    }, true);

  const deleteListing = (item: ShowItem) => {
    if (deleteConfirmId !== item.item_id) {
      setDeleteConfirmId(item.item_id);
      setMessage(`Delete "${item.title}"? Tap Delete again to confirm.`);
      return;
    }
    void submit(async () => {
      await apiRequest(`/api/shows/${managedShowId}/items/${item.item_id}`, authToken, {
        method: "DELETE",
      });
      setDeleteConfirmId(null);
      if (editingId === item.item_id) setEditingId(null);
      await refreshShowItems(managedShowId).catch(() => undefined);
      setMessage(`Deleted "${item.title}". Queue renumbered.`);
    });
  };

  const moveListing = (item: ShowItem, direction: -1 | 1) =>
    submit(async () => {
      const ordered = [...showItems];
      const index = ordered.findIndex((entry) => entry.item_id === item.item_id);
      const swap = index + direction;
      if (index < 0 || swap < 0 || swap >= ordered.length) return;
      [ordered[index], ordered[swap]] = [ordered[swap], ordered[index]];
      setShowItems(ordered);
      try {
        await apiRequest(`/api/shows/${managedShowId}/items/reorder`, authToken, {
          method: "POST",
          body: JSON.stringify({ item_ids: ordered.map((entry) => entry.item_id) }),
        });
      } catch (reason) {
        await refreshShowItems(managedShowId).catch(() => undefined);
        throw reason;
      }
      await refreshShowItems(managedShowId).catch(() => undefined);
      setMessage(`Moved "${item.title}" ${direction < 0 ? "up" : "down"} in the queue.`);
    });

  const runGiveawayListing = (item: ShowItem) =>
    submit(async () => {
      const result = await apiRequest<{
        winner_name?: string | null;
        title: string;
        quantity_remaining: number;
        shipping_due_cents?: number;
      }>(
        `/api/shows/${managedShowId}/items/${item.item_id}/giveaway/run`,
        authToken,
        { method: "POST", body: JSON.stringify({}) },
      );
      await refreshShowItems(managedShowId).catch(() => undefined);
      setMessage(
        `Giveaway "${result.title}" awarded${result.winner_name ? ` to ${result.winner_name}` : " to a viewer"}` +
          (result.quantity_remaining > 0
            ? ` · ${result.quantity_remaining} left to award`
            : "") +
          (result.shipping_due_cents
            ? ` · buyer shipping due ${formatPrice(String(result.shipping_due_cents / 100), showCurrency)} (reported, not auto-charged)`
            : ""),
      );
    });

  useEffect(() => {
    if (!giveawayCountdown) return;
    if (giveawayCountdown.seconds <= 0) {
      const item = showItems.find((e) => e.item_id === giveawayCountdown.itemId);
      setGiveawayCountdown(null);
      if (item) void runGiveawayListing(item);
      return;
    }
    const timer = setTimeout(() => setGiveawayCountdown((c) => c ? {...c, seconds:c.seconds-1} : c), 1000);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [giveawayCountdown]);

  const runAdhocGiveaway = () =>
    submit(async () => {
      const result = await apiRequest<{ winner_name?: string | null; title: string }>(
        `/api/shows/${managedShowId}/giveaway`,
        authToken,
        {
          method: "POST",
          body: JSON.stringify({
            title: adhocGiveawayTitle.trim() || "Show giveaway",
            weight: "0",
          }),
        },
      );
      await refreshShowItems(managedShowId).catch(() => undefined);
      setMessage(
        `Giveaway "${result.title}" awarded${result.winner_name ? ` to ${result.winner_name}` : " to a viewer"}.`,
      );
    });

  const saveShippingSettings = () =>
    submit(async () => {
      const weight = Number(shipWeight || "0");
      const cost = Number(shipCost || "0");
      const dispatch = Number(shipDispatch || "0");
      if (!shipProfile.trim()) throw new Error("Enter a shipping profile name");
      if (!Number.isInteger(weight) || weight < 0)
        throw new Error("Default weight must be whole grams (0 or more)");
      if (!Number.isFinite(cost) || cost < 0)
        throw new Error("Enter a valid default shipping cost");
      if (shipPaidBy === "free" && cost > 0)
        throw new Error("Shipping cost must be 0 when shipping is free");
      if (!Number.isInteger(dispatch) || dispatch < 0 || dispatch > 60)
        throw new Error("Dispatch days must be a whole number from 0 to 60");
      const settings = await apiRequest<ShippingSettings>(
        "/api/seller/shipping-settings",
        authToken,
        {
          method: "PATCH",
          body: JSON.stringify({
            shipping_profile_name: shipProfile.trim(),
            shipping_weight_grams: weight,
            shipping_cost_cents: Math.round(cost * 100),
            shipping_paid_by: shipPaidBy || "buyer",
            dispatch_days: dispatch,
            carrier: shipCarrier.trim() || null,
          }),
        },
      );
      applyShippingSettings(settings);
      setMessage(
        "Shipping settings saved. New listings inherit these defaults unless you override them in the listing editor.",
      );
    });

  const endShow = () =>
    submit(async () => {
      const result = await apiRequest<{
        settlement_enqueued?: boolean;
        auction_expired?: boolean;
      }>(`/api/shows/${managedShowId}/end`, authToken, {
        method: "POST",
      });
      previousActiveRef.current = null;
      setActiveItem("");
      setActiveItemId(null);
      setShowStatus("ended");
      announcedResultRef.current = "";
      const refreshed = await refreshShowItems(managedShowId).catch(() => null);
      const refreshedItems = refreshed?.items ?? showItems;
      const pending = settlementPendingItem(refreshedItems);
      const sold = refreshedItems.filter(
        (item) => item.status === "sold" && item.winner_name,
      );
      const summary = pending
        ? `${pending.title} sold to ${pending.winner_name ?? "the buyer"} for ${formatPrice(pending.final_price ?? pending.highest_bid ?? "0", showCurrency)} — settlement ${pending.settlement_status === "failed" ? "failed, tap Retry settlement" : "pending, the order will appear in Orders automatically"}.`
        : sold.length > 0
          ? sold
              .map(
                (item) =>
                  `${item.title} sold to ${item.winner_name} for ${formatPrice(item.final_price ?? item.sold_price ?? "0", showCurrency)}`,
              )
              .join("; ") + ". See Orders."
          : "Orders are ready.";
      setMessage(
        `Show ended. ${summary}` +
          (result.auction_expired && !result.settlement_enqueued && pending
            ? " Settlement could not be queued automatically — tap Retry settlement."
            : ""),
      );
    });

  const retrySettlement = () =>
    submit(async () => {
      await apiRequest(`/api/shows/${managedShowId}/retry-settlement`, authToken, {
        method: "POST",
      });
      announcedResultRef.current = "";
      await refreshShowItems(managedShowId).catch(() => undefined);
      setMessage(
        "Settlement retry queued. This page and Orders update automatically when it lands — if it stays pending, please retry in a moment.",
      );
    });

  const resetDemoShow = () => {
    if (!resetConfirm) {
      setResetConfirm(true);
      setMessage(
        "Reset the demo show? All demo items go back to Upcoming and demo orders/settlements are cleared. Tap again to confirm.",
      );
      return;
    }
    void submit(async () => {
      let result: {
        show_id: string;
        items_reset: number;
        redis_cleared: boolean;
      };
      try {
        result = await apiRequest("/api/shows/demo-show/reset", authToken, {
          method: "POST",
        });
      } catch (reason) {
        if (reason instanceof ApiError && reason.status === 404) {
          throw new Error(
            "Reset endpoint not found — the backend update is not applied yet. Restart FastAPI with the latest backend, then tap Reset demo show again.",
          );
        }
        throw reason;
      }
      setResetConfirm(false);
      previousActiveRef.current = null;
      announcedResultRef.current = "";
      setActiveItem("");
      setActiveItemId(null);
      setEditingId(null);
      setShowStatus("scheduled");
      setManagedShowId(result.show_id);
      await refreshShowItems(result.show_id).catch(() => undefined);
      setTab("live");
      setMessage(
        result.redis_cleared
          ? `Demo refreshed — ${result.items_reset} items ready. Tap Go Live and the first queued product goes live.`
          : `Demo refreshed in the database — ${result.items_reset} items ready, but Redis could not be cleared. Restart Redis, then reset again before going live.`,
      );
    });
  };

  const createAnother = () => {
    previousActiveRef.current = null;
    announcedResultRef.current = "";
    setActiveItem("");
    setActiveItemId(null);
    setShowStatus("");
    setShowItems([]);
    setEditingId(null);
    setAdding(false);
    setResetConfirm(false);
    setMessage("");
    setManagedShowId("");
    setManagedTitle("");
    setTab("setup");
  };

  const openLiveRoom = () =>
    router.push({ pathname: "/live/[showId]", params: { showId: managedShowId } });
  const openOrders = () =>
    router.push({
      pathname: "/orders/[showId]",
      params: { showId: managedShowId },
    });

  const draftAuctions = showItems.filter(
    (item) => item.status === "draft" && listingTypeOf(item) === "auction",
  );
  const giveawayListings = showItems.filter(
    (item) => listingTypeOf(item) === "giveaway",
  );
  const buyNowListings = showItems.filter(
    (item) => listingTypeOf(item) === "buy_now",
  );
  const itemIsLive = Boolean(activeItemId) && showStatus === "live";
  const showLive = showStatus === "live";
  const showEnded = showStatus === "ended";
  const pendingItems = settlementPendingItems(showItems);
  const pendingItem = pendingItems[0];
  const pendingSummary = pendingItems
    .map(
      (item) =>
        `${item.title} sold to ${item.winner_name ?? "the buyer"} for ${formatPrice(item.final_price ?? item.highest_bid ?? "0", showCurrency)} (settlement ${item.settlement_status === "failed" ? "failed — retry below" : "pending"})`,
    )
    .join("; ");
  const liveBanner = !managedShowId
    ? "Create a show or use the demo show to go live."
    : showEnded
      ? `Show ended — no auction is live.${pendingSummary ? ` ${pendingSummary}.` : ""}`
      : itemIsLive
        ? `● LIVE now: ${activeItem}${pendingSummary ? ` · Previous settlement in background: ${pendingSummary}.` : ""}`
        : showLive
          ? `Show is live between items — Buy Now and giveaways can run; tap Next item when ready.${pendingSummary ? ` ${pendingSummary}.` : ""}`
          : pendingSummary
            ? `Not live — ${pendingSummary}. Tap Go Live to start the first queued product.`
            : "Not live yet — tap Go Live and the first queued product goes live for buyers.";

  // Sticky Save bar context: whenever a listing editor is on screen
  // (new-show drafts, add listing, edit listing) a prominent
  // "Save listing" button stays pinned above the bottom tab bar,
  // so it can never hide below the fold of the long editor.
  const saveContext: { reason: string; onSave: () => void } | null =
    tab !== "listings"
      ? null
      : !managedShowId
        ? {
            reason:
              drafts.map(listingMissingReason).find(Boolean) ?? "",
            onSave: () => void schedule(),
          }
        : adding
          ? { reason: listingMissingReason(addDraft), onSave: () => void addListing() }
          : editingId
            ? { reason: listingMissingReason(editDraft), onSave: () => void saveEdit() }
            : null;

  const visibleListings = showItems.filter((item) => {
    if (listingFilter === "all") return true;
    if (listingFilter === "sold")
      return item.status === "sold" || item.status === "unsold";
    return listingTypeOf(item) === listingFilter;
  });

  const tabs: { key: StudioTab; label: string }[] = [
    { key: "setup", label: "Show setup" },
    {
      key: "listings",
      label: `Listings${managedShowId ? ` (${showItems.length})` : ` (${drafts.length})`}`,
    },
    {
      key: "giveaway",
      label: `Giveaway${giveawayListings.length ? ` (${giveawayListings.length})` : ""}`,
    },
    { key: "shipping", label: "Shipping" },
    { key: "live", label: itemIsLive ? "● Go Live" : "Go Live" },
  ];

  const listingRow = (item: ShowItem, indexInQueue: number) => {
    const type = listingTypeOf(item);
    const isDraft = item.status === "draft";
    const priceLine =
      type === "giveaway"
        ? item.status === "sold" || (item.quantity ?? 1) <= 0
          ? `Awarded${item.winner_name ? ` to ${item.winner_name}` : ""}`
          : "Free prize"
        : type === "buy_now"
          ? `${formatPrice(item.buy_now_price ?? item.starting_price, showCurrency)} · ${(item.quantity ?? 1) > 0 ? `${item.quantity} left` : "sold out"}`
          : item.status === "sold" || item.settlement_status === "pending" || item.settlement_status === "failed"
            ? `Sold${item.winner_name ? ` to ${item.winner_name}` : ""} ${formatPrice(item.final_price ?? item.sold_price ?? item.highest_bid ?? item.starting_price, showCurrency)}`
            : `Starts ${formatPrice(item.starting_price, showCurrency)}`;
    return (
      <View key={item.item_id} style={styles.listingRow}>
        <View style={styles.listingThumb}>
          <ItemImage imageUrl={item.image_url} title={item.title} height={52} />
        </View>
        <View style={styles.listingInfo}>
          <Text numberOfLines={1} style={styles.listingTitle}>
            {indexInQueue + 1}. {item.title}
          </Text>
          <View style={styles.badgeRow}>
            <View style={styles.typeBadge}>
              <Text style={styles.typeBadgeText}>{listingTypeLabel(type)}</Text>
            </View>
            <Text style={styles.meta}>
              {item.item_id === activeItemId
                ? "● LIVE"
                : item.status === "draft"
                  ? "Upcoming"
                  : item.status}
              {type === "giveaway" && item.giveaway_followers_only
                ? " · Followers only"
                : ""}
            </Text>
          </View>
          <Text numberOfLines={1} style={styles.meta}>
            {[
              priceLine,
              `Qty ${item.quantity ?? 1}`,
              conditionLabel(item.condition),
              item.category,
              shippingLabel(item, showCurrency),
            ]
              .filter(Boolean)
              .join(" · ")}
          </Text>
          <View style={styles.actionRow}>
            {type === "giveaway" && isDraft && (item.quantity ?? 1) > 0 ? (
              <SmallButton
                title={showLive ? "Run giveaway" : "Run (go live first)"}
                accent
                disabled={busy || !showLive}
                onPress={() => void runGiveawayListing(item)}
              />
            ) : null}
            {isDraft && !showEnded ? (
              <SmallButton
                title={editingId === item.item_id ? "Close edit" : "Edit"}
                disabled={busy}
                onPress={() => {
                  if (editingId === item.item_id) setEditingId(null);
                  else {
                    setEditingId(item.item_id);
                    setEditDraft(draftFromItem(item));
                    setAdding(false);
                  }
                }}
              />
            ) : null}
            <SmallButton
              title="↑"
              accessibilityLabel={`Move ${item.title} up`}
              disabled={busy || indexInQueue === 0}
              onPress={() => void moveListing(item, -1)}
            />
            <SmallButton
              title="↓"
              accessibilityLabel={`Move ${item.title} down`}
              disabled={busy || indexInQueue === showItems.length - 1}
              onPress={() => void moveListing(item, 1)}
            />
            {isDraft && !showEnded ? (
              <SmallButton
                title={deleteConfirmId === item.item_id ? "Confirm delete" : "Delete"}
                danger
                disabled={busy}
                onPress={() => deleteListing(item)}
              />
            ) : null}
          </View>
          {editingId === item.item_id ? (
            <View style={styles.editorBox}>
              <ListingEditor draft={editDraft} onChange={setEditDraft} accessToken={authToken} existingCategories={existingCategories} onCreateCategory={createSellerCategory} />
              <ActionButton
                title="Save listing"
                accent
                disabled={busy}
                onPress={() => void saveEdit()}
              />
              <Text style={styles.meta}>
                Only draft listings can be edited. Type/price lock after a
                sale, giveaway award, or bid (backend rule).
              </Text>
            </View>
          ) : null}
        </View>
      </View>
    );
  };

  return (
    <View style={styles.root}>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.container}
        keyboardShouldPersistTaps="handled"
      >
        <Text style={styles.eyebrow}>SELLER STUDIO</Text>
        <Text style={styles.heading}>
          {managedShowId ? managedTitle || "Your show" : "Create a show"}
        </Text>
        <Text style={styles.subheading}>
          {followerCount === null
            ? "Followers are notified by email/SMS when you go live."
            : `${followerCount} follower${followerCount === 1 ? "" : "s"} notified by email/SMS when you go live (per their settings).`}
          {managedShowId
            ? ` · Status: ${showStatus || "…"}${viewerCount != null ? ` · ${viewerCount} watching` : ""}`
            : " Auction, Buy Now and giveaway listings in one queue."}
        </Text>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.tabRow}
        >
          {tabs.map((entry) => (
            <Pressable
              key={entry.key}
              accessibilityRole="tab"
              accessibilityLabel={entry.label}
              accessibilityState={{ selected: tab === entry.key }}
              onPress={() => setTab(entry.key)}
              style={({ pressed }) => [
                styles.tab,
                tab === entry.key && styles.tabSelected,
                pressed && styles.pressed,
              ]}
            >
              <Text style={[styles.tabText, tab === entry.key && styles.tabTextSelected]}>
                {entry.label}
              </Text>
            </Pressable>
          ))}
          {managedShowId ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Orders"
              onPress={openOrders}
              style={({ pressed }) => [styles.tab, pressed && styles.pressed]}
            >
              <Text style={styles.tabText}>Orders ›</Text>
            </Pressable>
          ) : null}
        </ScrollView>

        {busy ? <ActivityIndicator color={colors.text} /> : null}
        {message ? (
          <View style={styles.messageBox}>
            <Text accessibilityRole="alert" style={styles.message}>{message}</Text>
          </View>
        ) : null}
        {error ? (
          <View style={styles.errorBox}>
            <Text accessibilityRole="alert" style={styles.error}>{error}</Text>
          </View>
        ) : null}

        {tab === "setup" ? (
          managedShowId ? (
            <View style={styles.card}>
              <Text style={styles.sectionTitle}>Show setup</Text>
              <Text style={styles.meta}>Show ID: {managedShowId}</Text>
              <Text style={styles.listingTitle}>{managedTitle || "—"}</Text>
              <Text style={styles.meta}>
                Category:{" "}
                {managedDescription.match(/category:\s*([^\n]+)/i)?.[1] ?? "—"}
                {" · "}Status: {showStatus || "…"} · Currency: {showCurrency}
              </Text>
              {managedDescription.replace(/category:[^\n]*\n?/i, "").trim() ? (
                <Text style={styles.bodyText}>
                  {managedDescription.replace(/category:[^\n]*\n?/i, "").trim()}
                </Text>
              ) : null}
              <Text style={styles.meta}>
                {managedStartsAt
                  ? `Scheduled: ${new Date(managedStartsAt).toLocaleString()}`
                  : "Schedule: starts when you tap Go Live (the show payload does not return a saved starts_at, and there is no edit-show endpoint yet — set the schedule at creation)."}
              </Text>
              <Text style={styles.meta}>
                {showItems.length} listings · {draftAuctions.length} draft
                auctions · {buyNowListings.length} Buy Now ·{" "}
                {giveawayListings.length} giveaway
              </Text>
              <ActionButton title="Orders" secondary disabled={busy} onPress={openOrders} />
              <ActionButton
                title="Create another show"
                secondary
                disabled={busy}
                onPress={createAnother}
              />
            </View>
          ) : (
            <>
              <View style={styles.card}>
                <Text style={styles.sectionTitle}>Show setup</Text>
                <Text style={styles.fieldLabel}>Show title</Text>
                <TextInput
                  value={showTitle}
                  onChangeText={setShowTitle}
                  accessibilityLabel="Show title"
                  placeholder="Show title"
                  placeholderTextColor={colors.muted}
                  style={styles.input}
                />
                <Text style={styles.fieldLabel}>Category</Text>
                <CategoryPicker
                  value={showCategory}
                  onChange={setShowCategory}
                  title={showTitle}
                  description={showDescription}
                  existingCategories={existingCategories}
                  onCreateCategory={createSellerCategory}
                />
                <Text style={styles.fieldLabel}>Description</Text>
                <TextInput
                  value={showDescription}
                  onChangeText={setShowDescription}
                  accessibilityLabel="Show description"
                  placeholder="What are you selling? (optional)"
                  placeholderTextColor={colors.muted}
                  multiline
                  style={[styles.input, styles.multiline]}
                />
                <Text style={styles.fieldLabel}>Schedule (optional)</Text>
                <View style={styles.row}>
                  <TextInput
                    value={scheduleDate}
                    onChangeText={setScheduleDate}
                    accessibilityLabel="Schedule date YYYY-MM-DD"
                    placeholder="Date YYYY-MM-DD"
                    autoCapitalize="none"
                    placeholderTextColor={colors.muted}
                    style={[styles.input, styles.halfInput]}
                  />
                  <TextInput
                    value={scheduleTime}
                    onChangeText={setScheduleTime}
                    accessibilityLabel="Schedule time HH:MM"
                    placeholder="Time HH:MM (24h)"
                    autoCapitalize="none"
                    placeholderTextColor={colors.muted}
                    style={[styles.input, styles.halfInput]}
                  />
                </View>
                <Text style={styles.meta}>
                  Sent as starts_at with your timezone. Leave blank to go
                  live whenever you pin the first auction. Next: add
                  listings, then Create show.
                </Text>
                <ActionButton
                  title="Next: listings ›"
                  secondary
                  disabled={busy}
                  onPress={() => setTab("listings")}
                />
              </View>
              <View style={styles.card}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Toggle demo tools"
                  accessibilityState={{ expanded: demoToolsOpen }}
                  onPress={() => setDemoToolsOpen((open) => !open)}
                  style={({ pressed }) => pressed && styles.pressed}
                >
                  <Text style={styles.sectionTitle}>
                    Demo tools {demoToolsOpen ? "▾" : "▸"}
                  </Text>
                </Pressable>
                {demoToolsOpen ? (
                  <>
                    <Text style={styles.meta}>
                      Buyer login joins the seeded demo show. Use that same
                      show here, otherwise Seller and Buyer end up in
                      different rooms.
                    </Text>
                    <ActionButton
                      title="Use seeded demo show"
                      disabled={busy}
                      onPress={() => void useDemoShow()}
                    />
                    <ActionButton
                      title={resetConfirm ? "Tap again to confirm reset" : "Reset demo show"}
                      secondary
                      disabled={busy}
                      onPress={resetDemoShow}
                    />
                  </>
                ) : null}
              </View>
            </>
          )
        ) : null}

        {tab === "listings" ? (
          managedShowId ? (
            <View style={styles.card}>
              <Text style={styles.sectionTitle}>Listings queue</Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.chipRow}
              >
                {(
                  [
                    { key: "all", label: `All (${showItems.length})` },
                    { key: "auction", label: "Auction" },
                    { key: "buy_now", label: "Buy Now" },
                    { key: "giveaway", label: "Giveaway" },
                    { key: "sold", label: "Sold" },
                  ] as { key: ListingFilter; label: string }[]
                ).map((entry) => (
                  <Chip
                    key={entry.key}
                    label={entry.label}
                    selected={listingFilter === entry.key}
                    onPress={() => setListingFilter(entry.key)}
                  />
                ))}
              </ScrollView>
              {!itemsLoaded ? (
                <ListingRowsSkeleton label="Loading listings…" count={4} />
              ) : visibleListings.length === 0 ? (
                <Text style={styles.meta}>
                  No listings match this filter yet. Add one below.
                </Text>
              ) : (
                visibleListings.map((item) =>
                  listingRow(
                    item,
                    showItems.findIndex((entry) => entry.item_id === item.item_id),
                  ),
                )
              )}
              {adding ? (
                <View style={styles.editorBox}>
                  <Text style={styles.itemHeading}>New listing</Text>
                  <ListingEditor draft={addDraft} onChange={setAddDraft} accessToken={authToken} existingCategories={existingCategories} onCreateCategory={createSellerCategory} />
                  <ActionButton
                    title="Save listing"
                    accent
                    disabled={busy || showEnded}
                    onPress={() => void addListing()}
                  />
                  <ActionButton
                    title="Cancel"
                    secondary
                    disabled={busy}
                    onPress={() => setAdding(false)}
                  />
                </View>
              ) : (
                <ActionButton
                  title="+ Add listing"
                  secondary
                  disabled={busy || showEnded}
                  onPress={() => {
                    setAdding(true);
                    setEditingId(null);
                  }}
                />
              )}
              {showEnded ? (
                <Text style={styles.meta}>
                  Show ended — listings can no longer be added or edited.
                </Text>
              ) : null}
            </View>
          ) : (
            <View style={styles.card}>
              <Text style={styles.sectionTitle}>Listings for the new show</Text>
              <Text style={styles.meta}>
                Mix Auction (60s timed, sudden death), Buy Now (fixed
                price, quantity) and Giveaway (free prize) listings.
                Blank shipping fields inherit your Shipping tab defaults.
                When title and price are filled, tap the yellow
                Save listing button pinned at the bottom — it creates
                your show with these listings.
              </Text>
              {drafts.map((draft, index) => (
                <View key={index} style={styles.editorBox}>
                  <View style={styles.rowBetween}>
                    <Text style={styles.itemHeading}>
                      Listing {index + 1} · {listingTypeLabel(draft.listing_type)}
                    </Text>
                    {drafts.length > 1 ? (
                      <SmallButton
                        title="Remove"
                        danger
                        disabled={busy}
                        onPress={() =>
                          setDrafts((current) =>
                            current.filter((_, entryIndex) => entryIndex !== index),
                          )
                        }
                      />
                    ) : null}
                  </View>
                  <ListingEditor accessToken={authToken} existingCategories={existingCategories} onCreateCategory={createSellerCategory} draft={draft}
                    onChange={(next) =>
                      setDrafts((current) =>
                        current.map((entry, entryIndex) =>
                          entryIndex === index ? next : entry,
                        ),
                      )
                    }
                  />
                </View>
              ))}
              <View style={styles.actionRow}>
                {LISTING_TYPES.map((entry) => (
                  <SmallButton
                    key={entry.key}
                    title={`+ ${entry.label}`}
                    disabled={busy}
                    onPress={() =>
                      setDrafts((current) => [...current, emptyDraft(entry.key)])
                    }
                  />
                ))}
              </View>
              <Text style={styles.meta}>
                No commission is charged in demo mode.
                Live selling fees will be shown here before real payments
                switch on.
              </Text>
              <ActionButton
                title="Save listing"
                accent
                disabled={busy}
                onPress={() => void schedule()}
              />
            </View>
          )
        ) : null}

        {tab === "giveaway" ? (
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Giveaway</Text>
            <Text style={styles.meta}>
              {viewerCount != null
                ? `${viewerCount} entr${viewerCount === 1 ? "y" : "ies"} (viewers in room) — winner picked at random when timer ends or you run the draw.`
                : "Winner is picked at random from viewers watching live."}{" "}
              Giveaways run only while the show is live.
            </Text>
            {!managedShowId ? (
              <>
                <Text style={styles.meta}>
                  Add a Giveaway listing in the Listings tab before
                  creating the show, or create the show first and add one
                  after.
                </Text>
                <ActionButton
                  title="Add giveaway listing"
                  secondary
                  disabled={busy}
                  onPress={() => {
                    setDrafts((current) => [...current, emptyDraft("giveaway")]);
                    setTab("listings");
                  }}
                />
              </>
            ) : giveawayListings.length === 0 ? (
              <>
                <Text style={styles.meta}>
                  No giveaway listings in this show yet. Prepare one so
                  buyers see the prize in the Shop sheet.
                </Text>
                <ActionButton
                  title="Add giveaway listing"
                  secondary
                  disabled={busy || showEnded}
                  onPress={() => {
                    setAddDraft(emptyDraft("giveaway"));
                    setAdding(true);
                    setListingFilter("giveaway");
                    setTab("listings");
                  }}
                />
              </>
            ) : (
              giveawayListings.map((item) => (
                <View key={item.item_id} style={styles.listingRow}>
                  <View style={styles.listingThumb}>
                    <ItemImage imageUrl={item.image_url} title={item.title} height={52} />
                  </View>
                  <View style={styles.listingInfo}>
                    <Text numberOfLines={1} style={styles.listingTitle}>
                      🎁 {item.title}
                    </Text>
                    <Text style={styles.meta}>
                      {[
                        `Qty left ${item.quantity ?? 1}`,
                        item.giveaway_eligibility === "buyers"
                          ? "Buyers only"
                          : item.giveaway_followers_only
                            ? "Followers only"
                            : "Everyone watching",
                        conditionLabel(item.condition),
                        shippingLabel(item, showCurrency),
                        item.winner_name ? `Won by ${item.winner_name}` : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </Text>
                    <View style={styles.actionRow}>
                      <SmallButton
                        title={showLive ? "Run giveaway" : "Run (go live first)"}
                        accent
                        disabled={
                          busy ||
                          !showLive ||
                          item.status !== "draft" ||
                          (item.quantity ?? 1) <= 0
                        }
                        onPress={() => void runGiveawayListing(item)}
                      />
                      {giveawayCountdown?.itemId === item.item_id ? (
                        <SmallButton title={`Drawing in ${giveawayCountdown.seconds}s · Cancel`} disabled={busy} onPress={() => setGiveawayCountdown(null)} />
                      ) : (
                        <SmallButton
                          title={`Start ${item.giveaway_duration_seconds ?? 60}s entry timer`}
                          disabled={busy || !showLive || item.status !== "draft" || (item.quantity ?? 1) <= 0}
                          onPress={() => setGiveawayCountdown({ itemId: item.item_id, seconds: item.giveaway_duration_seconds ?? 60 })}
                        />
                      )}
                      <SmallButton
                        title="Edit in Listings"
                        disabled={busy}
                        onPress={() => {
                          setListingFilter("giveaway");
                          setTab("listings");
                        }}
                      />
                    </View>
                  </View>
                </View>
              ))
            )}
            {managedShowId ? (
              <View style={styles.editorBox}>
                <Text style={styles.itemHeading}>Instant giveaway (no listing)</Text>
                <TextInput
                  value={adhocGiveawayTitle}
                  onChangeText={setAdhocGiveawayTitle}
                  accessibilityLabel="Instant giveaway prize title"
                  placeholder="Prize title"
                  placeholderTextColor={colors.muted}
                  style={styles.input}
                />
                <ActionButton
                  title={showLive ? "Run instant giveaway" : "Run instant giveaway (go live first)"}
                  secondary
                  disabled={busy || !showLive}
                  onPress={() => void runAdhocGiveaway()}
                />
              </View>
            ) : null}
          </View>
        ) : null}

        {tab === "shipping" ? (
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Shipping settings</Text>
            <Text style={styles.meta}>
              Your default shipping profile. New listings inherit these
              unless overridden in the listing editor; orders snapshot the
              listing shipping at sale time.
            </Text>
            {shipError ? <Text style={styles.error}>{shipError}</Text> : null}
            {!shipLoaded && !shipError ? (
              <ListRowsSkeleton
                label="Loading shipping settings…"
                count={2}
                thumb={false}
              />
            ) : null}
            <Text style={styles.fieldLabel}>Profile name</Text>
            <TextInput
              value={shipProfile}
              onChangeText={setShipProfile}
              accessibilityLabel="Shipping profile name"
              placeholder="e.g. Standard parcel"
              placeholderTextColor={colors.muted}
              style={styles.input}
            />
            <View style={styles.row}>
              <View style={styles.halfInput}>
                <Text style={styles.fieldLabel}>Default weight (g)</Text>
                <TextInput
                  value={shipWeight}
                  onChangeText={setShipWeight}
                  accessibilityLabel="Default shipping weight in grams"
                  placeholder="500"
                  keyboardType="number-pad"
                  placeholderTextColor={colors.muted}
                  style={styles.input}
                />
              </View>
              <View style={styles.halfInput}>
                <Text style={styles.fieldLabel}>Default cost (₹)</Text>
                <TextInput
                  value={shipCost}
                  onChangeText={setShipCost}
                  accessibilityLabel="Default shipping cost in rupees"
                  placeholder="49"
                  keyboardType="decimal-pad"
                  placeholderTextColor={colors.muted}
                  style={styles.input}
                />
              </View>
            </View>
            <Text style={styles.fieldLabel}>Shipping paid by</Text>
            <View style={styles.chipRow}>
              {(
                [
                  { key: "buyer", label: "Buyer" },
                  { key: "seller", label: "Seller" },
                  { key: "free", label: "Free" },
                ] as { key: PaidBy; label: string }[]
              ).map((entry) => (
                <Chip
                  key={entry.key}
                  label={entry.label}
                  selected={shipPaidBy === entry.key}
                  onPress={() => setShipPaidBy(entry.key)}
                />
              ))}
            </View>
            <View style={styles.row}>
              <View style={styles.halfInput}>
                <Text style={styles.fieldLabel}>Dispatch (days)</Text>
                <TextInput
                  value={shipDispatch}
                  onChangeText={setShipDispatch}
                  accessibilityLabel="Dispatch days"
                  placeholder="2"
                  keyboardType="number-pad"
                  placeholderTextColor={colors.muted}
                  style={styles.input}
                />
              </View>
              <View style={styles.halfInput}>
                <Text style={styles.fieldLabel}>Carrier</Text>
                <TextInput
                  value={shipCarrier}
                  onChangeText={setShipCarrier}
                  accessibilityLabel="Carrier"
                  placeholder="e.g. Delhivery (optional)"
                  placeholderTextColor={colors.muted}
                  style={styles.input}
                />
              </View>
            </View>
            <ActionButton
              title="Save shipping settings"
              accent
              disabled={busy}
              onPress={() => void saveShippingSettings()}
            />
          </View>
        ) : null}

        {tab === "live" ? (
          !managedShowId ? (
            <View style={styles.card}>
              <Text style={styles.sectionTitle}>Go Live</Text>
              <Text style={styles.meta}>
                Create a show in Show setup + Listings, or use the demo
                show, then tap Go Live — the first queued product goes live.
              </Text>
              <ActionButton
                title="Use seeded demo show"
                disabled={busy}
                onPress={() => void useDemoShow()}
              />
              <ActionButton
                title="Create a show"
                secondary
                disabled={busy}
                onPress={() => setTab("setup")}
              />
            </View>
          ) : (
            <View style={styles.card}>
              <Text style={styles.sectionTitle}>Go Live</Text>
              <View
                style={[
                  styles.banner,
                  itemIsLive && !showEnded ? styles.bannerLive : styles.bannerHint,
                ]}
              >
                <Text style={itemIsLive && !showEnded ? styles.activeItem : styles.notLive}>
                  {liveBanner}
                </Text>
              </View>
              {draftAuctions.length > 0 ? (
                <Text style={styles.meta}>
                  Queue order decides what sells first (reorder in Listings
                  with ↑/↓). {itemIsLive ? "Next up" : "First up"}:{" "}
                  {draftAuctions[0].title} · Starts{" "}
                  {formatPrice(draftAuctions[0].starting_price, showCurrency)}
                  {draftAuctions.length > 1
                    ? ` · then ${draftAuctions.slice(1, 4).map((i) => i.title).join(", ")}${draftAuctions.length > 4 ? "…" : ""}`
                    : ""}
                </Text>
              ) : (
                <Text style={styles.meta}>
                  No queued auctions left. Buy Now / giveaway listings run
                  from the live room Shop sheet and Giveaway tab.
                </Text>
              )}
              <ActionButton
                title={
                  showEnded
                    ? "Show ended"
                    : itemIsLive
                      ? "● Auction live"
                      : showLive
                        ? "▶ Next item"
                        : "● Go Live"
                }
                accent
                loading={busy}
                loadingTitle="Going live…"
                disabled={busy || showEnded || itemIsLive || !draftAuctions.length}
                onPress={() => void goLive()}
              />
              <ActionButton
                title={itemIsLive || showLive ? "Open live stream" : "Open live room (camera setup)"}
                disabled={busy}
                onPress={openLiveRoom}
              />
              <ActionButton
                title="Orders"
                secondary
                disabled={busy}
                onPress={openOrders}
              />
              {pendingItem ? (
                <ActionButton
                  title={
                    pendingItems.length > 1
                      ? `Retry settlement (${pendingItems.length} items)`
                      : pendingItem.settlement_status === "failed"
                        ? "Retry settlement (failed)"
                        : "Retry settlement"
                  }
                  disabled={busy}
                  onPress={() => void retrySettlement()}
                />
              ) : null}
              <ActionButton
                title={showEnded ? "Show ended" : "End show"}
                secondary
                disabled={busy || showEnded}
                onPress={() => void endShow()}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Toggle demo tools"
                accessibilityState={{ expanded: demoToolsOpen }}
                onPress={() => setDemoToolsOpen((open) => !open)}
                style={({ pressed }) => pressed && styles.pressed}
              >
                <Text style={styles.sectionTitle}>
                  Demo tools {demoToolsOpen ? "▾" : "▸"}
                </Text>
              </Pressable>
              {demoToolsOpen ? (
                <>
                  <ActionButton
                    title={resetConfirm ? "Tap again to confirm reset" : "Reset demo show"}
                    secondary
                    disabled={busy}
                    onPress={resetDemoShow}
                  />
                  <ActionButton
                    title="Create another show"
                    secondary
                    disabled={busy}
                    onPress={createAnother}
                  />
                </>
              ) : null}
            </View>
          )
        ) : null}
      </ScrollView>
      {saveContext ? (
        <View style={styles.saveBar}>
          <View style={styles.saveBarInner}>
            {saveFeedback ? (
              <Text
                accessibilityRole="alert"
                style={saveFeedback.kind === "error" ? styles.saveBarError : styles.saveBarSuccess}
              >
                {saveFeedback.text}
              </Text>
            ) : saveContext.reason ? (
              <Text style={styles.saveBarReason}>{saveContext.reason}</Text>
            ) : (
              <Text style={styles.saveBarReason}>
                {!managedShowId
                  ? "Save listing creates your show with these listings."
                  : "Ready — tap Save listing."}
              </Text>
            )}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Save listing"
              accessibilityState={{ disabled: busy || Boolean(saveContext.reason) }}
              disabled={busy || Boolean(saveContext.reason)}
              onPress={saveContext.onSave}
              style={({ pressed }) => [
                styles.saveBarButton,
                (busy || Boolean(saveContext.reason)) && styles.disabled,
                pressed && styles.pressed,
              ]}
            >
              {busy ? <ButtonLoader /> : null}
              <Text style={styles.saveBarButtonText}>
                {busy ? "Saving…" : "Save listing"}
              </Text>
            </Pressable>
          </View>
        </View>
      ) : null}
      <BottomTabBar active="sell" />
    </View>
  );
}

function ListingEditor({
  draft,
  onChange,
  accessToken,
  existingCategories = [],
  onCreateCategory,
}: {
  draft: ListingDraft;
  onChange: (draft: ListingDraft) => void;
  accessToken: string;
  existingCategories?: string[];
  onCreateCategory?: (name: string) => Promise<string>;
}) {
  const set = (patch: Partial<ListingDraft>) => onChange({ ...draft, ...patch });
  // AI auto-fill from captured/uploaded photos (v1.0.14): backend
  // Gemini vision identifies the product (book -> Books, cover
  // title/author when legible). Never overwrites typed text
  // without confirm; unavailable AI leaves fields blank with an
  // honest message — no fake template lines.
  const [suggestion, setSuggestion] = useState<ListingSuggestion | null>(null);
  const [pending, setPending] = useState<ListingSuggestion | null>(null);
  const [suggesting, setSuggesting] = useState(false);
  const [suggestMessage, setSuggestMessage] = useState("");
  const lastMeta = useRef<PhotoMeta[]>([]);
  const applySuggestion = (
    sg: ListingSuggestion,
    base: ListingDraft,
    forceCategory = false,
  ) => {
    onChange({
      ...base,
      title: sg.title || base.title,
      description: sg.description || base.description,
      category: forceCategory || !base.category ? sg.category : base.category,
    });
    setSuggestion(sg);
    setPending(null);
    setSuggestMessage("");
  };
  const offerSuggestion = (sg: ListingSuggestion, base: ListingDraft) => {
    const untouched =
      (!base.title.trim() && !base.description.trim()) ||
      (suggestion !== null && base.title === suggestion.title && base.description === suggestion.description);
    if (untouched) applySuggestion(sg, base);
    else { setSuggestion(sg); setPending(sg); }
  };
  const runVision = async (base: ListingDraft, coverUrl: string) => {
    setSuggesting(true);
    setSuggestMessage("");
    try {
      const { suggestion: vision, message } = await fetchVisionSuggestion(
        accessToken,
        coverUrl,
      );
      if (vision) {
        offerSuggestion(vision, base);
      } else {
        // Honest fallback: only a clearly meaningful photo filename
        // may fill the title; description/category stay blank.
        const fileTitle = lastMeta.current
          .map((m) => titleFromFileName(m.fileName))
          .find(Boolean);
        if (fileTitle && !base.title.trim() && !base.description.trim()) {
          onChange({ ...base, title: fileTitle });
        }
        setSuggestion(null);
        setPending(null);
        setSuggestMessage(message);
      }
    } finally {
      setSuggesting(false);
    }
  };
  const onPhotosAdded = (meta: PhotoMeta[], urls: string[], nextUrls: string[], coverUrl: string) => {
    lastMeta.current = [...lastMeta.current, ...meta];
    const base: ListingDraft = { ...draft, image_urls: nextUrls, image_url: coverUrl };
    onChange(base);
    // Identify the photo just added (capture, upload, replace —
    // single or multiple), not a cover from an earlier photo.
    void runVision(base, urls[0] || coverUrl || "");
  };
  const regenerate = () => {
    void runVision(draft, draft.image_url || draft.image_urls[0] || "");
  };
  const onCoverChange = (coverUrl: string) => {
    void runVision({ ...draft, image_url: coverUrl }, coverUrl);
  };
  // Import from product URL (v1.0.15): paste a product page link
  // (Nike/Amazon/...) or direct image link; backend extracts the
  // main image and AI fills title/description/category. Page price
  // is only offered as a chip — never auto-set.
  const [importUrl, setImportUrl] = useState("");
  const [importing, setImporting] = useState(false);
  const [pagePrice, setPagePrice] = useState("");
  const runImport = async () => {
    const url = importUrl.trim();
    if (!url || importing) return;
    setImporting(true);
    setSuggestMessage("");
    try {
      const result = await importFromProductUrl(accessToken, url);
      const base: ListingDraft = result.imageUrl
        ? {
            ...draft,
            image_url: result.imageUrl,
            image_urls: [
              result.imageUrl,
              ...draft.image_urls.filter((u) => u !== result.imageUrl),
            ].slice(0, 8),
          }
        : draft;
      if (result.imageUrl) onChange(base);
      setPagePrice(
        result.suggestedPrice
          ? `${result.currency && result.currency !== "INR" ? result.currency + " " : "₹"}${result.suggestedPrice}`
          : "",
      );
      if (result.suggestion) {
        offerSuggestion(result.suggestion, base);
        // Keep the honest source note (e.g. AI unavailable, details
        // came from the product page) visible beside the suggestion.
        if (result.message) setSuggestMessage(result.message);
      } else {
        setSuggestion(null);
        setPending(null);
        setSuggestMessage(result.message);
      }
    } finally {
      setImporting(false);
    }
  };
  return (
    <View style={styles.editorFields}>
      <View style={styles.segmented}>
        {LISTING_TYPES.map((entry) => (
          <Pressable
            key={entry.key}
            accessibilityRole="button"
            accessibilityLabel={`Listing type ${entry.label}`}
            accessibilityState={{ selected: draft.listing_type === entry.key }}
            onPress={() => set({ listing_type: entry.key })}
            style={({ pressed }) => [
              styles.segment,
              draft.listing_type === entry.key && styles.segmentSelected,
              pressed && styles.pressed,
            ]}
          >
            <Text
              style={[
                styles.segmentText,
                draft.listing_type === entry.key && styles.segmentTextSelected,
              ]}
            >
              {entry.label}
            </Text>
          </Pressable>
        ))}
      </View>
      <Text style={styles.meta}>
        {draft.listing_type === "auction"
          ? "Timed bidding · 60s fixed timer · sudden death (timer never extends)"
          : draft.listing_type === "buy_now"
            ? "Fixed price — buyers purchase during the live show until quantity runs out."
            : "Free prize — run it live and a viewer is picked at random."}
      </Text>
      <TextInput
        value={draft.title}
        onChangeText={(title) => set({ title })}
        accessibilityLabel="Listing title"
        placeholder="Listing title"
        placeholderTextColor={colors.muted}
        style={styles.input}
      />
      <TextInput
        value={draft.description}
        onChangeText={(description) => set({ description })}
        accessibilityLabel="Listing description"
        placeholder="Description (optional)"
        placeholderTextColor={colors.muted}
        multiline
        style={[styles.input, styles.multiline]}
      />
      {suggesting ? (
        <View style={styles.suggestCard}>
          <Text style={styles.suggestTitle}>Identifying your product…</Text>
          <Text style={styles.meta}>
            AI is reading the cover photo to suggest title, description
            and category.
          </Text>
        </View>
      ) : suggestion ? (
        <View style={styles.suggestCard}>
          <Text style={styles.suggestTitle}>
            {suggestion.source === "page"
              ? pending
                ? "Details from the product page"
                : "Auto-filled from the product page — tap title/description to edit"
              : suggestion.source === "filename"
                ? pending
                  ? "Title from the image file name"
                  : "Title from the image file name — tap to edit, add a description"
                : pending
                  ? "AI suggestion from your photo"
                  : "Auto-filled by AI from your photo — tap title/description to edit"}
          </Text>
          {pending ? (
            <>
              <Text style={styles.meta}>{pending.title}</Text>
              <Text style={styles.meta}>{pending.description}</Text>
              {pending.category ? (
                <Text style={styles.meta}>Category: {pending.category}</Text>
              ) : null}
            </>
          ) : null}
          <Text style={styles.meta}>
            {suggestion.source === "vision"
              ? `${suggestion.confidence} confidence · ${suggestion.basis}. `
              : `${suggestion.basis}. `}
            Check title, author/brand and category before saving —
            everything stays editable.
          </Text>
          {suggestMessage ? (
            <Text style={styles.meta}>{suggestMessage}</Text>
          ) : null}
          <View style={styles.chipRow}>
            {pending ? (
              <>
                <Chip label="Use suggestion (replace mine)" selected={false} onPress={() => applySuggestion(pending, draft, true)} />
                <Chip label="Keep mine" selected={false} onPress={() => setPending(null)} />
              </>
            ) : null}
            {suggestion.source === "vision" ? (
              <Chip label="Regenerate suggestion" selected={false} onPress={regenerate} />
            ) : null}
          </View>
        </View>
      ) : suggestMessage ? (
        <View style={styles.suggestCard}>
          <Text style={styles.meta}>{suggestMessage}</Text>
          <View style={styles.chipRow}>
            <Chip label="Retry AI identification" selected={false} onPress={regenerate} />
          </View>
        </View>
      ) : (
        <Text style={styles.meta}>
          Tip: add a product photo below and AI suggests title, description
          and category — fully editable. Fill the frame with the product.
        </Text>
      )}
      <View style={styles.suggestCard}>
        <Text style={styles.suggestTitle}>Import from product URL</Text>
        <Text style={styles.meta}>
          Paste a product page link (Nike, Amazon, any shop) or a direct
          image link — photo, title, description and category fill from
          the page (AI identifies the photo when available). Everything
          stays editable.
        </Text>
        <TextInput
          value={importUrl}
          onChangeText={setImportUrl}
          accessibilityLabel="Product page URL to import"
          placeholder="https://www.nike.in/… product link"
          autoCapitalize="none"
          keyboardType="url"
          placeholderTextColor={colors.muted}
          style={styles.input}
        />
        <View style={styles.chipRow}>
          <Chip
            label={importing ? "Importing…" : "Import from URL"}
            selected={false}
            onPress={() => void runImport()}
          />
          {pagePrice && draft.listing_type !== "giveaway" ? (
            <Chip
              label={`Use page price ${pagePrice}`}
              selected={false}
              onPress={() =>
                set({ starting_price: pagePrice.replace(/[^0-9.]/g, "") })
              }
            />
          ) : null}
        </View>
        {pagePrice ? (
          <Text style={styles.meta}>
            Page price {pagePrice} — tap to use it as your price, or type
            your own below. It is never set automatically.
          </Text>
        ) : null}
      </View>
      <ListingPhotoCapture
        accessToken={accessToken}
        imageUrls={draft.image_urls}
        coverUrl={draft.image_url}
        title={draft.listing_type === "giveaway" ? "Prize photos" : "Product photos"}
        onChange={(image_urls, cover) => set({ image_urls, image_url: cover })}
        onPhotosAdded={onPhotosAdded}
        onCoverChange={onCoverChange}
      />
      <TextInput
        value={draft.image_url.startsWith("/uploads/") ? "" : draft.image_url}
        onChangeText={(image_url) => set({ image_url, image_urls: image_url ? [image_url] : [] })}
        accessibilityLabel="Listing image URL"
        placeholder="Image URL (optional)"
        autoCapitalize="none"
        keyboardType="url"
        placeholderTextColor={colors.muted}
        style={[styles.input, styles.imageUrlInput]}
      />
      <Text style={styles.fieldLabel}>YouTube video link (optional)</Text>
      <TextInput
        value={draft.youtube_url}
        onChangeText={(youtube_url) => set({ youtube_url })}
        accessibilityLabel="YouTube video link (optional)"
        placeholder="Paste your YouTube video link — buyers can watch it"
        autoCapitalize="none"
        keyboardType="url"
        placeholderTextColor={colors.muted}
        style={styles.input}
      />
      {draft.youtube_url.trim() ? (
        parseYouTubeVideoId(draft.youtube_url) ? (
          <>
            <WatchProductVideo youtubeUrl={draft.youtube_url} compact />
            <View style={styles.chipRow}>
              <Chip
                label="Remove video"
                selected={false}
                onPress={() => set({ youtube_url: "" })}
              />
            </View>
            <Text style={styles.meta}>
              Buyers see this as a recorded product video. It never
              replaces your live camera.
            </Text>
          </>
        ) : (
          <Text style={styles.error}>
            That YouTube link is not valid — paste a youtube.com/watch,
            youtu.be, shorts or live link, or clear the field.
          </Text>
        )
      ) : null}
      <View style={styles.row}>
        {draft.listing_type !== "giveaway" ? (
          <View style={styles.halfInput}>
            <Text style={styles.fieldLabel}>
              {draft.listing_type === "buy_now" ? "Buy Now price (₹)" : "Starting price (₹)"}
            </Text>
            <TextInput
              value={draft.starting_price}
              onChangeText={(starting_price) => set({ starting_price })}
              accessibilityLabel={
                draft.listing_type === "buy_now"
                  ? "Buy Now price in rupees"
                  : "Starting price in rupees"
              }
              placeholder="Price (₹)"
              keyboardType="decimal-pad"
              placeholderTextColor={colors.muted}
              style={styles.input}
            />
          </View>
        ) : null}
        {draft.listing_type === "auction" ? (
          <View style={styles.halfInput}>
            <Text style={styles.fieldLabel}>Min increment (₹)</Text>
            <TextInput
              value={draft.min_increment}
              onChangeText={(min_increment) => set({ min_increment })}
              accessibilityLabel="Minimum increment in rupees"
              placeholder="Min increment (₹)"
              keyboardType="decimal-pad"
              placeholderTextColor={colors.muted}
              style={styles.input}
            />
          </View>
        ) : null}
        <View style={styles.halfInput}>
          <Text style={styles.fieldLabel}>Quantity</Text>
          <TextInput
            value={draft.quantity}
            onChangeText={(quantity) => set({ quantity })}
            accessibilityLabel="Quantity"
            placeholder="1"
            keyboardType="number-pad"
            placeholderTextColor={colors.muted}
            style={styles.input}
          />
        </View>
      </View>
      <Text style={styles.fieldLabel}>Condition</Text>
      <View style={styles.chipRow}>
        {CONDITIONS.map((condition) => (
          <Chip
            key={condition || "none"}
            label={condition ? conditionLabel(condition) ?? condition : "Not set"}
            selected={draft.condition === condition}
            onPress={() => set({ condition })}
          />
        ))}
      </View>
      <Text style={styles.fieldLabel}>Category</Text>
      <CategoryPicker
        value={draft.category}
        onChange={(category) => set({ category })}
        title={draft.title}
        description={draft.description}
        existingCategories={existingCategories}
        allowNotSet
        onCreateCategory={onCreateCategory}
      />
      <Text style={styles.fieldLabel}>Shipping (blank = your Shipping defaults)</Text>
      <View style={styles.row}>
        <View style={styles.halfInput}>
          <TextInput
            value={draft.shipping_cost}
            onChangeText={(shipping_cost) => set({ shipping_cost })}
            accessibilityLabel="Shipping cost in rupees"
            placeholder="Cost (₹)"
            keyboardType="decimal-pad"
            placeholderTextColor={colors.muted}
            style={styles.input}
          />
        </View>
        <View style={styles.halfInput}>
          <TextInput
            value={draft.weight_grams}
            onChangeText={(weight_grams) => set({ weight_grams })}
            accessibilityLabel="Weight in grams"
            placeholder="Weight (g)"
            keyboardType="number-pad"
            placeholderTextColor={colors.muted}
            style={styles.input}
          />
        </View>
      </View>
      <TextInput
        value={draft.shipping_profile_name}
        onChangeText={(shipping_profile_name) => set({ shipping_profile_name })}
        accessibilityLabel="Shipping profile name"
        placeholder="Shipping profile (optional, e.g. Standard parcel)"
        placeholderTextColor={colors.muted}
        style={styles.input}
      />
      <View style={styles.chipRow}>
        {(
          [
            { key: "", label: "Paid by: default" },
            { key: "buyer", label: "Buyer pays" },
            { key: "seller", label: "Seller pays" },
            { key: "free", label: "Free shipping" },
          ] as { key: PaidBy; label: string }[]
        ).map((entry) => (
          <Chip
            key={entry.key || "default"}
            label={entry.label}
            selected={draft.shipping_paid_by === entry.key}
            onPress={() => set({ shipping_paid_by: entry.key })}
          />
        ))}
      </View>
      {draft.listing_type === "giveaway" ? (
        <Pressable
          accessibilityRole="switch"
          accessibilityLabel="Giveaway followers only"
          accessibilityState={{ checked: draft.giveaway_followers_only }}
          onPress={() =>
            set({ giveaway_followers_only: !draft.giveaway_followers_only })
          }
          style={({ pressed }) => [
            styles.toggleRow,
            pressed && styles.pressed,
          ]}
        >
          <Text style={styles.toggleText}>
            Followers only {draft.giveaway_followers_only ? "· On" : "· Off"}
          </Text>
          <Text style={styles.meta}>
            {draft.giveaway_followers_only
              ? "Only followers watching live can win."
              : "Everyone watching live can win."}
          </Text>
        </Pressable>
      ) : null}
      {draft.listing_type === "giveaway" ? (
        <View style={styles.editorFields}>
          <Text style={styles.fieldLabel}>Who can enter</Text>
          <View style={styles.chipRow}>
            {[{k:"everyone",l:"Everyone"},{k:"followers",l:"Followers only"},{k:"buyers",l:"Buyers only"}].map((e)=>(
              <Chip key={e.k} label={e.l} selected={draft.giveaway_eligibility===e.k} onPress={()=>set({giveaway_eligibility:e.k,giveaway_followers_only:e.k==="followers"})} />
            ))}
          </View>
          {draft.giveaway_eligibility==="buyers" ? <Text style={styles.meta}>Create before going live: only buyers who purchase after this giveaway is created can win.</Text> : null}
          <Text style={styles.fieldLabel}>Entry timer before draw</Text>
          <View style={styles.chipRow}>
            {["30", "60", "120", "300"].map((seconds) => (
              <Chip key={seconds} label={`${seconds}s`} selected={draft.giveaway_duration_seconds === seconds} onPress={() => set({ giveaway_duration_seconds: seconds })} />
            ))}
          </View>
          <Text style={styles.meta}>
            Entry rules: viewers watching live when the timer ends are entered automatically
            {draft.giveaway_eligibility !== "everyone" ? ` (${draft.giveaway_eligibility} only)` : ""}. Winner is picked at random and announced in chat.
          </Text>
        </View>
      ) : null}
    </View>
  );
}

function Chip({
  label,
  selected,
  onPress,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.chip,
        selected && styles.chipSelected,
        pressed && styles.pressed,
      ]}
    >
      <Text style={[styles.chipText, selected && styles.chipTextSelected]}>
        {label}
      </Text>
    </Pressable>
  );
}

function SmallButton({
  title,
  onPress,
  disabled,
  accent = false,
  danger = false,
  accessibilityLabel,
}: {
  title: string;
  onPress: () => void;
  disabled?: boolean;
  accent?: boolean;
  danger?: boolean;
  accessibilityLabel?: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      accessibilityState={{ disabled: Boolean(disabled) }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.smallButton,
        accent && styles.smallButtonAccent,
        danger && styles.smallButtonDanger,
        pressed && styles.pressed,
        disabled && styles.disabled,
      ]}
    >
      <Text
        style={[
          styles.smallButtonText,
          accent && styles.smallButtonAccentText,
          danger && styles.smallButtonDangerText,
        ]}
      >
        {title}
      </Text>
    </Pressable>
  );
}

function ActionButton({
  title,
  onPress,
  disabled,
  secondary = false,
  accent = false,
  loading = false,
  loadingTitle,
}: {
  title: string;
  onPress: () => void;
  disabled: boolean;
  secondary?: boolean;
  accent?: boolean;
  loading?: boolean;
  loadingTitle?: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={loading && loadingTitle ? loadingTitle : title}
      accessibilityState={{ disabled, busy: loading }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        accent && styles.accentButton,
        secondary && styles.secondaryButton,
        pressed && styles.pressed,
        disabled && styles.disabled,
      ]}
    >
      {loading ? (
        <ButtonLoader color={accent ? colors.onYellow : colors.text} />
      ) : null}
      <Text
        style={[
          styles.buttonText,
          accent && styles.accentButtonText,
          secondary && styles.secondaryText,
        ]}
      >
        {loading && loadingTitle ? loadingTitle : title}
      </Text>
    </Pressable>
  );
}

const styles = themedStyles(() => StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  scroll: { flex: 1, backgroundColor: colors.background },
  container: {
    flexGrow: 1,
    width: "100%",
    maxWidth: 430,
    alignSelf: "center",
    backgroundColor: colors.background,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  eyebrow: { ...typography.eyebrow },
  heading: { ...typography.heading },
  subheading: { ...typography.subheading },
  card: { ...card, gap: spacing.sm, padding: spacing.md },
  sectionTitle: { ...typography.sectionTitle },
  fieldLabel: { ...typography.label, fontSize: 11 },
  bodyText: { color: colors.textSecondary, fontSize: 12, lineHeight: 17 },
  meta: { color: colors.muted, fontSize: 11, lineHeight: 15 },
  suggestCard: { gap: 6, borderWidth: 1, borderColor: colors.borderStrong, borderRadius: radii.md ?? 12, padding: 10, backgroundColor: colors.surfaceRaised },
  suggestTitle: { color: colors.text, fontSize: 12, fontWeight: "700" },
  input: { ...input, paddingVertical: 8 },
  multiline: { minHeight: 56, textAlignVertical: "top" },
  imageUrlInput: { fontSize: 11, paddingVertical: 6, color: colors.muted },
  row: { flexDirection: "row", gap: 8 },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  halfInput: { flex: 1, gap: 4 },
  tabRow: { gap: 6, paddingVertical: 2 },
  tab: {
    minHeight: 44,
    justifyContent: "center",
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
    paddingHorizontal: 13,
  },
  tabSelected: { backgroundColor: colors.text, borderColor: colors.text },
  tabText: { color: colors.textSecondary, fontWeight: "700", fontSize: 12 },
  tabTextSelected: { color: colors.onAccent },
  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chip: {
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    paddingHorizontal: 11,
    paddingVertical: 6,
    backgroundColor: colors.surface,
  },
  chipSelected: { backgroundColor: colors.text, borderColor: colors.text },
  chipText: { color: colors.textSecondary, fontWeight: "700", fontSize: 11 },
  chipTextSelected: { color: colors.onAccent },
  segmented: {
    flexDirection: "row",
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radii.pill,
    overflow: "hidden",
  },
  segment: {
    flex: 1,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.surface,
  },
  segmentSelected: { backgroundColor: colors.yellow },
  segmentText: { color: colors.textSecondary, fontWeight: "700", fontSize: 12 },
  segmentTextSelected: { color: colors.onYellow },
  editorBox: {
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceRaised,
    borderRadius: radii.md,
    padding: spacing.sm,
    gap: spacing.sm,
  },
  editorFields: { gap: spacing.sm },
  itemHeading: { color: colors.textSecondary, fontWeight: "700", fontSize: 12 },
  listingRow: {
    flexDirection: "row",
    gap: spacing.sm,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    padding: spacing.sm,
    backgroundColor: colors.surface,
  },
  listingThumb: { width: 52, height: 52, borderRadius: radii.md, overflow: "hidden" },
  listingInfo: { flex: 1, minWidth: 0, gap: 3 },
  listingTitle: { color: colors.text, fontSize: 12, fontWeight: "700" },
  badgeRow: { flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" },
  typeBadge: {
    borderRadius: radii.pill,
    backgroundColor: colors.yellowSoft,
    borderWidth: 1,
    borderColor: colors.yellow,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  typeBadgeText: { color: colors.text, fontSize: 10, fontWeight: "800" },
  actionRow: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 2 },
  smallButton: {
    minHeight: 44,
    justifyContent: "center",
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
    paddingHorizontal: 11,
  },
  smallButtonAccent: { backgroundColor: colors.yellow, borderColor: colors.yellow },
  smallButtonDanger: { borderColor: colors.danger },
  smallButtonText: { color: colors.text, fontWeight: "700", fontSize: 11 },
  smallButtonAccentText: { color: colors.onYellow },
  smallButtonDangerText: { color: colors.danger },
  selectRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    padding: spacing.sm,
  },
  selectRowSelected: { borderColor: colors.yellow, backgroundColor: colors.yellowSoft },
  toggleRow: {
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radii.md,
    padding: spacing.sm,
    gap: 2,
    backgroundColor: colors.surface,
  },
  toggleText: { color: colors.text, fontWeight: "700", fontSize: 12 },
  button: {
    minHeight: 46,
    flexDirection: "row",
    gap: 8,
    justifyContent: "center",
    alignItems: "center",
    borderRadius: radii.pill,
    paddingHorizontal: 18,
    backgroundColor: colors.text,
  },
  buttonText: { color: colors.onAccent, fontWeight: "700", fontSize: 12 },
  accentButton: { backgroundColor: colors.yellow },
  accentButtonText: { color: colors.onYellow },
  secondaryButton: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderStrong,
  },
  secondaryText: { color: colors.text, fontWeight: "700", fontSize: 12 },
  banner: { borderRadius: radii.md, padding: spacing.sm },
  bannerLive: { backgroundColor: "#fef2f2", borderWidth: 1, borderColor: colors.live },
  bannerHint: { backgroundColor: colors.yellowSoft, borderWidth: 1, borderColor: colors.yellow },
  activeItem: { color: colors.live, fontWeight: "700", fontSize: 12, lineHeight: 18 },
  notLive: { color: colors.text, fontWeight: "700", fontSize: 12, lineHeight: 18 },
  pressed: { opacity: 0.75 },
  disabled: { opacity: 0.5 },
  messageBox: {
    borderWidth: 1,
    borderColor: colors.success,
    borderRadius: radii.md,
    padding: spacing.sm,
    backgroundColor: "#f0fdf4",
  },
  message: { color: colors.success, fontWeight: "700", fontSize: 12, lineHeight: 17 },
  errorBox: {
    borderWidth: 1,
    borderColor: colors.danger,
    borderRadius: radii.md,
    padding: spacing.sm,
    backgroundColor: "#fef2f2",
  },
  error: { color: colors.danger, fontWeight: "700", fontSize: 12, lineHeight: 17 },
  saveBar: {
    borderTopWidth: 1,
    borderTopColor: colors.borderStrong,
    backgroundColor: colors.background,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.sm,
  },
  saveBarInner: {
    width: "100%",
    maxWidth: 430,
    alignSelf: "center",
    gap: 6,
  },
  saveBarReason: { color: colors.muted, fontSize: 11, lineHeight: 15, textAlign: "center" },
  saveBarError: { color: colors.danger, fontWeight: "700", fontSize: 12, lineHeight: 16, textAlign: "center" },
  saveBarSuccess: { color: colors.success, fontWeight: "700", fontSize: 12, lineHeight: 16, textAlign: "center" },
  saveBarButton: {
    minHeight: 52,
    flexDirection: "row",
    gap: 8,
    justifyContent: "center",
    alignItems: "center",
    borderRadius: radii.pill,
    paddingHorizontal: 18,
    backgroundColor: colors.yellow,
  },
  saveBarButtonText: { color: colors.onYellow, fontWeight: "800", fontSize: 14 },
}));
