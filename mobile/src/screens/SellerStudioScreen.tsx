import { useEffect, useRef, useState } from "react";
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
import { useCallback } from "react";

import { ApiError, apiRequest, getApiBaseUrl } from "../api";
import { ItemGallery, formatPrice } from "../components/ItemGallery";
import type { ShowItem } from "../components/ItemGallery";
import { ItemImage } from "../components/ItemImage";
import { useAuth } from "../auth";
import { BottomTabBar } from "../components/BottomTabBar";
import { CATEGORIES } from "../shows";
import { card, colors, input, radii, spacing, typography } from "../theme";

type Props = {
  showId?: string;
};

type ItemDraft = {
  title: string;
  image_url: string;
  starting_price: string;
  min_increment: string;
  weight: string;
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

const emptyItem = (): ItemDraft => ({
  title: "",
  image_url: "",
  starting_price: "",
  min_increment: "1.00",
  weight: "0",
});

export function SellerStudioScreen({ showId }: Props) {
  const router = useRouter();
  const { accessToken, user } = useAuth();
  const authToken = accessToken ?? "";
  const [managedShowId, setManagedShowId] = useState(showId ?? "");
  const [showTitle, setShowTitle] = useState("");
  const [showCategory, setShowCategory] = useState<string>("Collectibles");
  const [items, setItems] = useState<ItemDraft[]>([emptyItem()]);
  const [activeItem, setActiveItem] = useState("");
  const [activeItemId, setActiveItemId] = useState<string | null>(null);
  const [showStatus, setShowStatus] = useState("");
  // Item that was live at the last poll, so its end can be announced
  // exactly once; and the last announced result, so polling does not
  // keep overwriting other messages.
  const previousActiveRef = useRef<{ item_id: string; title: string } | null>(
    null,
  );
  const announcedResultRef = useRef("");
  const [showItems, setShowItems] = useState<ShowItem[]>([]);
  const [showCurrency, setShowCurrency] = useState("INR");
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // Demo refresh: two-tap confirm state for Reset demo show.
  const [resetConfirm, setResetConfirm] = useState(false);
  const [followerCount, setFollowerCount] = useState<number | null>(null);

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

  useEffect(() => {
    setManagedShowId(showId ?? "");
  }, [showId]);

  const endedResultMessage = (
    item: ShowItem,
    fetched: ShowItem[],
    currency: string,
  ) => {
    const hasDraft = fetched.some((entry) => entry.status === "draft");
    const nextStep = hasDraft
      ? " Select the next draft item below to start another auction."
      : " All items are done — tap End show to finish.";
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
          ? " Settlement failed in the background — tap Retry settlement below (check Celery and PAYMENTS_DEMO_MODE); you can still start the next item."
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
      status?: string;
      currency?: string;
      items?: ShowItem[];
    };
    const fetched = show.items ?? [];
    const currency = show.currency ?? showCurrency;
    setShowItems(fetched);
    if (show.currency) setShowCurrency(show.currency);
    setShowStatus(show.status ?? "");
    // Keep the selection only while that item is still draft.
    setSelectedItemId((current) =>
      current &&
      fetched.some(
        (item) => item.item_id === current && item.status === "draft",
      )
        ? current
        : null,
    );
    // "Live" on the seller page means an item is actively being
    // auctioned. The show itself stays LIVE between items (multi-item
    // shows), so deriving the banner/message from show status alone left
    // the page claiming live after an item sold. Derive from the active
    // item instead, and announce the result when it ends.
    const live = trulyLiveItem(fetched);
    setActiveItem(live ? live.title : "");
    setActiveItemId(live ? live.item_id : null);
    if (live) {
      previousActiveRef.current = { item_id: live.item_id, title: live.title };
    } else {
      const previous = previousActiveRef.current;
      previousActiveRef.current = null;
      {
        const terminal = fetched.filter(
          (item) =>
            item.status === "sold" ||
            item.status === "unsold" ||
            item.settlement_status === "pending" ||
            item.settlement_status === "failed",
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
    }
    return { items: fetched, status: show.status ?? "" };
  };

  useEffect(() => {
    if (!managedShowId) {
      setShowItems([]);
      setSelectedItemId(null);
      return;
    }
    void refreshShowItems(managedShowId).catch(() => undefined);
    // refreshShowItems only reads managedShowId via its argument.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [managedShowId]);

  // Poll while a show is managed so a timer expiry stops the seller page
  // showing LIVE and flips the gallery card to Sold-to-buyer / Unsold
  // without a manual refresh.
  const hasPendingSettlement = Boolean(settlementPendingItem(showItems));
  useEffect(() => {
    if (!managedShowId) return;
    // Keep polling after End show until settlement resolves so the
    // buyer name/order appear without a manual refresh; stop once the
    // show is ended and nothing is pending.
    const timer = setInterval(() => {
      void refreshShowItems(managedShowId).catch(() => undefined);
    }, 2500);
    return () => clearInterval(timer);
    // refreshShowItems only reads its argument and state setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [managedShowId, showStatus, hasPendingSettlement, showItems.length]);

  useFocusEffect(
    useCallback(() => {
      if (managedShowId) {
        void refreshShowItems(managedShowId).catch(() => undefined);
      }
      // refreshShowItems only reads its argument.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [managedShowId]),
  );

  const submit = async (action: () => Promise<void>) => {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      if (!authToken) throw new Error("Log in to continue.");
      await action();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Request failed");
    } finally {
      setBusy(false);
    }
  };

  const schedule = () =>
    submit(async () => {
      if (!showTitle.trim()) throw new Error("Enter a show title");

      const preparedItems = items.map((item, index) => {
        const startingPrice = Number(item.starting_price);
        const minIncrement = Number(item.min_increment);
        const weightGrams = Number(item.weight);
        if (!item.title.trim()) {
          throw new Error(`Enter a title for auction item ${index + 1}`);
        }
        const imageUrl = item.image_url.trim();
        if (
          imageUrl &&
          !imageUrl.startsWith("https://") &&
          !imageUrl.startsWith("http://")
        ) {
          throw new Error(
            `Image URL for auction item ${index + 1} must start with http:// or https://`,
          );
        }
        if (!Number.isFinite(startingPrice) || startingPrice <= 0) {
          throw new Error(`Enter a valid starting price for auction item ${index + 1}`);
        }
        if (!Number.isFinite(minIncrement) || minIncrement <= 0) {
          throw new Error(`Enter a valid minimum increment for auction item ${index + 1}`);
        }
        if (!Number.isFinite(weightGrams) || weightGrams < 0) {
          throw new Error(`Enter a valid weight in grams for auction item ${index + 1}`);
        }
        return {
          title: item.title.trim(),
          image_url: imageUrl || undefined,
          starting_price: String(startingPrice),
          min_increment: String(minIncrement),
          weight: String(weightGrams / 1000),
        };
      });

      const result = await apiRequest<{ show_id: string; title: string }>(
        "/api/shows",
        authToken,
        {
          method: "POST",
          body: JSON.stringify({
            title: showTitle.trim(),
            // Category rides in the description until there is a
            // categories table; the home feed filters on this tag.
            description: `Category: ${showCategory}`,
            currency: "INR",
            items: preparedItems,
          }),
        },
      );
      previousActiveRef.current = null;
      announcedResultRef.current = "";
      setResetConfirm(false);
      setManagedShowId(result.show_id);
      await refreshShowItems(result.show_id).catch(() => undefined);
      setMessage(
        `Created "${result.title}". Select an item below, then tap Pin & start to go live.`,
      );
    });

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
      const refreshed = await refreshShowItems(show.show_id).catch(
        () => null,
      );
      const refreshedItems = refreshed?.items ?? show.items ?? [];
      const liveItem = trulyLiveItem(refreshedItems);
      const hasTerminal = refreshedItems.some(
        (item) =>
          item.status === "sold" ||
          item.status === "unsold" ||
          item.settlement_status === "pending" ||
          item.settlement_status === "failed",
      );
      if (liveItem) {
        setMessage(
          `Now live: ${liveItem.title}. Buyers can join and bid now.`,
        );
      } else if (!hasTerminal) {
        setMessage(
          `Using seeded demo show "${show.title ?? "Friday Collectibles Drop"}". ` +
            "Select an item image below, get the Buyer ready, then tap Start auction and bid from the Buyer window.",
        );
      }
      // With a terminal item, refreshShowItems already announced the
      // sold-to/unsold result; do not overwrite it.
    });

  const startItem = (itemId?: string) =>
    submit(async () => {
      const result = await apiRequest<{ title: string; item_id: string }>(
        `/api/shows/${managedShowId}/start-next`,
        authToken,
        {
          method: "POST",
          body: JSON.stringify(itemId ? { item_id: itemId } : {}),
        },
      );
      setActiveItem(result.title);
      setActiveItemId(result.item_id);
      setShowStatus("live");
      previousActiveRef.current = {
        item_id: result.item_id,
        title: result.title,
      };
      setSelectedItemId(null);
      await refreshShowItems(managedShowId).catch(() => undefined);
      setMessage(`Now live: ${result.title}. Buyers can join and bid now.`);
    });

  const startNext = () => startItem();
  const startSelected = () => {
    if (!selectedItemId) {
      setError("Select an item image first, then tap Start auction.");
      return;
    }
    startItem(selectedItemId);
  };

  const runGiveaway = () =>
    submit(async () => {
      const result = await apiRequest<{ winner_id: string; title: string }>(
        `/api/shows/${managedShowId}/giveaway`,
        authToken,
        {
          method: "POST",
          body: JSON.stringify({ title: "Show giveaway", weight: "0" }),
        },
      );
      setMessage(`Giveaway awarded to ${result.winner_id}`);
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
      const refreshed = await refreshShowItems(managedShowId).catch(
        () => null,
      );
      const refreshedItems = refreshed?.items ?? showItems;
      const pending = settlementPendingItem(refreshedItems);
      const sold = refreshedItems.filter(
        (item) => item.status === "sold" && item.winner_name,
      );
      const summary = pending
        ? `${pending.title} sold to ${pending.winner_name ?? "the buyer"} for ${formatPrice(pending.final_price ?? pending.highest_bid ?? "0", showCurrency)} — settlement ${pending.settlement_status === "failed" ? "failed, tap Retry settlement" : "pending, the order will appear in Post-show orders automatically"}.`
        : sold.length > 0
          ? sold
              .map(
                (item) =>
                  `${item.title} sold to ${item.winner_name} for ${formatPrice(item.final_price ?? item.sold_price ?? "0", showCurrency)}`,
              )
              .join("; ") + ". See Post-show orders."
          : "Post-show orders are ready.";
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
        "Settlement retry queued. This page and Post-show orders update automatically when it lands — if it stays pending, check the Celery Worker window and PAYMENTS_DEMO_MODE.",
      );
    });

  // Reset demo show is visible to every seller who reaches the
  // studio (SellerOnly already guards this screen), not only the
  // seeded demo seller: she may be signed in as a newly registered
  // seller. The backend likewise allows any seller to reset the
  // shared demo show, scoped strictly to that show.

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
            "Reset endpoint not found — the backend update is not applied yet. Unzip the demo-refresh update over the project and restart FastAPI, then tap Reset demo show again.",
          );
        }
        throw reason;
      }
      setResetConfirm(false);
      previousActiveRef.current = null;
      announcedResultRef.current = "";
      setActiveItem("");
      setActiveItemId(null);
      setSelectedItemId(null);
      setShowStatus("scheduled");
      setManagedShowId(result.show_id);
      await refreshShowItems(result.show_id).catch(() => undefined);
      setMessage(
        result.redis_cleared
          ? `Demo refreshed — ${result.items_reset} items ready. Select item 1 below and Pin & start.`
          : `Demo refreshed in the database — ${result.items_reset} items ready, but Redis could not be cleared. Restart Redis, then reset again before pinning.`,
      );
    });
  };

  const openLiveRoom = () =>
    router.push({ pathname: "/live/[showId]", params: { showId: managedShowId } });

  const hasDraftItems = showItems.some((item) => item.status === "draft");
  const hasTerminalItems = showItems.some(
    (item) => item.status === "sold" || item.status === "unsold",
  );
  const allItemsDone =
    showItems.length > 0 &&
    showItems.every(
      (item) => item.status === "sold" || item.status === "unsold",
    );
  const itemIsLive = Boolean(activeItemId) && showStatus === "live";
  const showEnded = showStatus === "ended";
  const pendingItems = settlementPendingItems(showItems);
  const pendingItem = pendingItems[0];
  // Only a genuinely live auction blocks starting the next item. A
  // previous item's pending/failed settlement runs in the background
  // from its snapshot and never blocks the show.
  const auctionBlocking = itemIsLive;
  const pendingSummary = pendingItems
    .map(
      (item) =>
        `${item.title} sold to ${item.winner_name ?? "the buyer"} for ${formatPrice(item.final_price ?? item.highest_bid ?? "0", showCurrency)} (settlement ${item.settlement_status === "failed" ? "failed — retry below" : "pending"})`,
    )
    .join("; ");
  const liveBanner = showEnded
    ? `Show ended — no auction is live.${pendingSummary ? ` ${pendingSummary}.` : ""}`
    : itemIsLive
      ? `● LIVE now: ${activeItem}${pendingSummary ? ` · Previous settlement in background: ${pendingSummary}.` : ""}`
      : allItemsDone
        ? `All items are done — no auction is live. Tap End show to finish.${pendingSummary ? ` ${pendingSummary}.` : ""}`
        : pendingSummary
          ? `Not live — ${pendingSummary}. Select the next draft item to start another auction.`
          : hasTerminalItems
            ? "Not live — the last auction ended. Select the next draft item to start another auction."
            : "Not live yet — select a draft item to start the first auction.";

  return (
    <View style={styles.root}>
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={styles.container}
      keyboardShouldPersistTaps="handled"
    >
      <Text style={styles.eyebrow}>SELLER STUDIO</Text>
      <Text style={styles.heading}>Create a show</Text>
      <Text style={styles.subheading}>
        Create a show and it goes live at the top of the feed instantly.
        Pin an item, start its 60-second auction, and settle orders when
        the timer ends.
      </Text>
      <View style={[styles.banner, styles.bannerHint]}>
        <Text style={styles.notLive}>
          {followerCount === null
            ? "Followers will be notified by email/SMS when you go live."
            : `${followerCount} follower${followerCount === 1 ? "" : "s"} will be notified by email/SMS when you go live (per their settings). You get a confirmation too.`}
        </Text>
      </View>
      {!managedShowId ? (
        <>
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Demo walkthrough</Text>
          <Text style={styles.subtle}>
            Buyer login automatically joins the seeded demo show. Use that same
            show here, otherwise Seller and Buyer end up in different rooms and
            the Buyer never sees the pinned item.
          </Text>
          <ActionButton
            title="Use seeded demo show"
            disabled={busy}
            onPress={() => void useDemoShow()}
          />
          <ActionButton
            title={
              resetConfirm ? "Tap again to confirm reset" : "Reset demo show"
            }
            secondary
            disabled={busy}
            onPress={resetDemoShow}
          />
        </View>
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Show details</Text>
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
          <View style={styles.chipRow}>
            {CATEGORIES.filter(
              (entry) =>
                entry !== "For You" && entry !== "Trending" && entry !== "Live Now",
            ).map((entry) => {
              const selected = showCategory === entry;
              return (
                <Pressable
                  key={entry}
                  accessibilityRole="button"
                  accessibilityLabel={`Category ${entry}`}
                  accessibilityState={{ selected }}
                  onPress={() => setShowCategory(entry)}
                  style={({ pressed }) => [
                    styles.chip,
                    selected && styles.chipSelected,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text
                    style={[styles.chipText, selected && styles.chipTextSelected]}
                  >
                    {entry}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <Text style={styles.fieldLabel}>Listing type</Text>
          <View style={styles.listingType}>
            <Text style={styles.listingTypeText}>
              Auction item · timed bidding · 60s fixed timer · Sudden death
              (timer never extends)
            </Text>
          </View>
          {items.some((item) => item.title.trim() && !item.image_url.trim()) ? (
            <View style={styles.repairCard}>
              <Text style={styles.repairTitle}>Some lots are missing product images</Text>
              <Text style={styles.repairBody}>
                Buyers bid more when they can see the item. Add an image link
                to each lot below before going live.
              </Text>
            </View>
          ) : null}
          {items.map((item, index) => (
            <View key={index} style={styles.itemEditor}>
              <Text style={styles.itemHeading}>{index === 0 ? "First lot" : `Lot ${index + 1}`}</Text>
              <Text style={styles.fieldLabel}>Lot title</Text>
              <TextInput
                value={item.title}
                onChangeText={(title) =>
                  setItems((current) =>
                    current.map((entry, itemIndex) =>
                      itemIndex === index ? { ...entry, title } : entry,
                    ),
                  )
                }
                accessibilityLabel="Item name"
                placeholder="Item name"
                placeholderTextColor={colors.muted}
                style={styles.input}
              />
              <TextInput
                value={item.image_url}
                onChangeText={(image_url) =>
                  setItems((current) =>
                    current.map((entry, itemIndex) =>
                      itemIndex === index ? { ...entry, image_url } : entry,
                    ),
                  )
                }
                accessibilityLabel="Item image URL"
                placeholder="Product image link (https://...)"
                autoCapitalize="none"
                keyboardType="url"
                placeholderTextColor={colors.muted}
                style={styles.input}
              />
              <ItemImage
                imageUrl={item.image_url}
                title={item.title.trim() || `Auction item ${index + 1}`}
                height={150}
              />
              <Text style={styles.fieldLabel}>Starting price (₹) · min increment (₹)</Text>
              <View style={styles.row}>
                <TextInput
                  value={item.starting_price}
                  onChangeText={(starting_price) =>
                    setItems((current) =>
                      current.map((entry, itemIndex) =>
                        itemIndex === index ? { ...entry, starting_price } : entry,
                      ),
                    )
                  }
                  accessibilityLabel="Starting price in rupees"
                placeholder="Starting price (₹)"
                  keyboardType="decimal-pad"
                  placeholderTextColor={colors.muted}
                  style={[styles.input, styles.halfInput]}
                />
                <TextInput
                  value={item.min_increment}
                  onChangeText={(min_increment) =>
                    setItems((current) =>
                      current.map((entry, itemIndex) =>
                        itemIndex === index ? { ...entry, min_increment } : entry,
                      ),
                    )
                  }
                  accessibilityLabel="Minimum increment in rupees"
                placeholder="Min increment (₹)"
                  keyboardType="decimal-pad"
                  placeholderTextColor={colors.muted}
                  style={[styles.input, styles.halfInput]}
                />
              </View>
              <TextInput
                value={item.weight}
                onChangeText={(weight) =>
                  setItems((current) =>
                    current.map((entry, itemIndex) =>
                      itemIndex === index ? { ...entry, weight } : entry,
                    ),
                  )
                }
                accessibilityLabel="Weight in grams"
                placeholder="Weight (g)"
                keyboardType="decimal-pad"
                placeholderTextColor={colors.muted}
                style={styles.input}
              />
            </View>
          ))}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Add another item"
            style={({ pressed }) => [styles.secondaryButton, pressed && styles.pressed]}
            onPress={() => setItems((current) => [...current, emptyItem()])}
          >
            <Text style={styles.secondaryText}>Add another item</Text>
          </Pressable>
          <Text style={styles.commissionNote}>
            Prototype note: no commission is charged in demo mode. Live
            selling fees will be shown here before real payments switch on.
          </Text>
          <ActionButton
            title="Create show"
            disabled={busy}
            onPress={() => void schedule()}
          />
        </View>
        </>
      ) : (
        <>
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Show controls</Text>
            <Text style={styles.subtle}>Show ID: {managedShowId}</Text>
            <View
              style={[
                styles.banner,
                itemIsLive && !showEnded ? styles.bannerLive : styles.bannerHint,
              ]}
            >
              <Text
                style={itemIsLive && !showEnded ? styles.activeItem : styles.notLive}
              >
                {liveBanner}
              </Text>
            </View>
            <ItemGallery
              items={showItems}
              currency={showCurrency}
              heading="Products in this show"
              subheading="Tap a draft item to select it, or Pin & start on its card. Buyers see these same images and can join the live item."
              selectedItemId={selectedItemId}
              onSelectItem={(item) => setSelectedItemId(item.item_id)}
              onStartItem={(item) => startItem(item.item_id)}
              startDisabled={showEnded || auctionBlocking}
              busy={busy}
            />
            {selectedItemId &&
            showItems.find((item) => item.item_id === selectedItemId)
              ?.description ? (
              <Text style={styles.subtle}>
                {
                  showItems.find((item) => item.item_id === selectedItemId)
                    ?.description
                }
              </Text>
            ) : null}
            <ActionButton
              title={
                showEnded
                  ? "Show ended"
                  : itemIsLive
                    ? "Auction live — wait for it to end"
                    : selectedItemId
                      ? "Start auction for selected item"
                      : hasDraftItems
                        ? "Select an item image to start"
                        : "No draft items left"
              }
              accent
              disabled={busy || showEnded || auctionBlocking || !selectedItemId}
              onPress={startSelected}
            />
            <ActionButton
              title={
                auctionBlocking
                  ? "Pin next item (after current auction ends)"
                  : hasDraftItems
                    ? "Pin and start next item"
                    : "All items done"
              }
              secondary
              disabled={busy || showEnded || auctionBlocking || !hasDraftItems}
              onPress={() => void startNext()}
            />
            <ActionButton
              title="Run instant giveaway"
              disabled={busy || showStatus !== "live"}
              onPress={() => void runGiveaway()}
            />
            <ActionButton
              title={itemIsLive ? "Open live stream" : "Open live room"}
              disabled={busy}
              onPress={openLiveRoom}
            />
            <ActionButton
              title={showEnded ? "Show ended" : "End show"}
              disabled={busy || showEnded}
              onPress={() => void endShow()}
              secondary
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
              title={
                resetConfirm
                  ? "Tap again to confirm reset"
                  : "Reset demo show"
              }
              secondary
              disabled={busy}
              onPress={resetDemoShow}
            />
            <ActionButton
              title={showEnded ? "View post-show orders" : "Post-show orders"}
              disabled={busy}
              onPress={() =>
                router.push({
                  pathname: "/orders/[showId]",
                  params: { showId: managedShowId },
                })
              }
              secondary
            />
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Create another show"
            style={({ pressed }) => [styles.secondaryButton, pressed && styles.pressed]}
            onPress={() => {
              previousActiveRef.current = null;
              announcedResultRef.current = "";
              setActiveItem("");
              setActiveItemId(null);
              setShowStatus("");
              setShowItems([]);
              setSelectedItemId(null);
              setResetConfirm(false);
              setMessage("");
              setManagedShowId("");
            }}
          >
            <Text style={styles.secondaryText}>Create another show</Text>
          </Pressable>
        </>
      )}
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
    </ScrollView>
    <BottomTabBar active="sell" />
    </View>
  );
}

function ActionButton({
  title,
  onPress,
  disabled,
  secondary = false,
  accent = false,
}: {
  title: string;
  onPress: () => void;
  disabled: boolean;
  secondary?: boolean;
  /** Yellow accent CTA (start auction). Default is the black pill. */
  accent?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled }}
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
      <Text
        style={[
          styles.buttonText,
          accent && styles.accentButtonText,
          secondary && styles.secondaryText,
        ]}
      >
        {title}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  scroll: { flex: 1, backgroundColor: colors.background },
  container: {
    flexGrow: 1,
    width: "100%",
    maxWidth: 430,
    alignSelf: "center",
    backgroundColor: colors.background,
    padding: spacing.xl,
    gap: spacing.md,
  },
  eyebrow: { ...typography.eyebrow },
  heading: { ...typography.heading },
  subheading: { ...typography.subheading, marginBottom: spacing.sm },
  card: { ...card, gap: spacing.md },
  sectionTitle: { ...typography.sectionTitle },
  itemEditor: {
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceRaised,
    borderRadius: radii.md,
    padding: spacing.md,
    gap: spacing.sm,
  },
  itemHeading: { color: colors.textSecondary, fontWeight: "700" },
  input: { ...input },
  row: { flexDirection: "row", gap: 8 },
  halfInput: { flex: 1 },
  button: {
    minHeight: 52,
    justifyContent: "center",
    alignItems: "center",
    borderRadius: radii.pill,
    paddingHorizontal: 18,
    backgroundColor: colors.text,
  },
  buttonText: { color: colors.onAccent, fontWeight: "700", fontSize: 12 },
  accentButton: { backgroundColor: colors.yellow },
  accentButtonText: { color: colors.onYellow },
  fieldLabel: { ...typography.label },
  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  chip: {
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: colors.surface,
  },
  chipSelected: { backgroundColor: colors.text, borderColor: colors.text },
  chipText: { color: colors.textSecondary, fontWeight: "700", fontSize: 12 },
  chipTextSelected: { color: colors.onAccent, fontWeight: "700" },
  listingType: {
    borderRadius: radii.md,
    backgroundColor: colors.yellowSoft,
    borderWidth: 1,
    borderColor: colors.yellow,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  listingTypeText: { color: colors.text, fontWeight: "700", fontSize: 12 },
  banner: { borderRadius: radii.md, padding: spacing.md },
  bannerLive: { backgroundColor: "#fef2f2", borderWidth: 1, borderColor: colors.live },
  bannerHint: { backgroundColor: colors.yellowSoft, borderWidth: 1, borderColor: colors.yellow },
  secondaryButton: {
    minHeight: 48,
    justifyContent: "center",
    alignItems: "center",
    borderRadius: radii.pill,
    backgroundColor: colors.surface,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: colors.borderStrong,
  },
  secondaryText: { color: colors.text, fontWeight: "700" },
  pressed: { opacity: 0.75 },
  disabled: { opacity: 0.55 },
  activeItem: { color: colors.live, fontWeight: "700", fontSize: 12, lineHeight: 22 },
  notLive: { color: colors.text, fontWeight: "700", fontSize: 12, lineHeight: 21 },
  subtle: { color: colors.muted, fontSize: 11 },
  messageBox: {
    borderWidth: 1,
    borderColor: colors.success,
    borderRadius: radii.md,
    padding: spacing.md,
    backgroundColor: "#f0fdf4",
  },
  message: { color: colors.success, fontWeight: "700", lineHeight: 20 },
  errorBox: {
    borderWidth: 1,
    borderColor: colors.danger,
    borderRadius: radii.md,
    padding: spacing.md,
    backgroundColor: "#fef2f2",
  },
  error: { color: colors.danger, fontWeight: "700", lineHeight: 20 },
  repairCard: { backgroundColor: colors.yellowSoft, borderWidth: 1, borderColor: colors.yellow, borderRadius: radii.lg, padding: spacing.md, gap: 4 },
  repairTitle: { color: colors.text, fontWeight: "700", fontSize: 12 },
  repairBody: { color: colors.textSecondary, lineHeight: 19, fontSize: 12 },
  commissionNote: { color: colors.muted, fontSize: 11, lineHeight: 17 },
});
