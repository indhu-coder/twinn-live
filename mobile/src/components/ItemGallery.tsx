import { Pressable, StyleSheet, Text, View } from "react-native";

import { colors, radii, spacing, typography } from "../theme";
import { ItemImage } from "./ItemImage";
import { EstimateText } from "../currency";

export type ShowItem = {
  item_id: string;
  title: string;
  description?: string | null;
  image_url?: string | null;
  starting_price: string;
  min_increment?: string;
  status: string;
  queue_position?: number;
  /** Frozen settled amount for a sold item (decimal string). */
  final_price?: string | null;
  sold_price?: string | null;
  winner_id?: string | null;
  /** Public winner label; never a full email. Present for sold items
   * and for ended items whose settlement is still pending/failed. */
  winner_name?: string | null;
  winner_avatar_url?: string | null;
  /** Highest bid amount (decimal string), settled or not. */
  highest_bid?: string | null;
  /** live | pending | sold | unsold | failed */
  settlement_status?: string | null;
  is_auction_ended?: boolean;
  auction_end_time_ms?: number | null;
  /** auction | buy_now | giveaway (absent on old backends = auction). */
  listing_type?: string | null;
  quantity?: number | null;
  quantity_available?: number | null;
  is_available?: boolean;
  condition?: string | null;
  category?: string | null;
  price?: string | null;
  buy_now_price?: string | null;
  giveaway_followers_only?: boolean;
  giveaway_duration_seconds?: number | null;
  giveaway_eligibility?: string | null;
  image_urls?: string[] | null;
  sort_order?: number | null;
  weight?: string | null;
  weight_grams?: number | null;
  shipping_profile_name?: string | null;
  shipping_cost_cents?: number | null;
  shipping_cost?: string | null;
  shipping_paid_by?: string | null;
  shipping?: {
    profile_name?: string | null;
    weight_grams?: number | null;
    cost_cents?: number | null;
    cost?: string | null;
    paid_by?: string | null;
    buyer_pays_cents?: number | null;
    buyer_pays?: string | null;
    label?: string | null;
  } | null;
};

export type ListingType = "auction" | "buy_now" | "giveaway";

export function listingTypeOf(item: Pick<ShowItem, "listing_type">): ListingType {
  return item.listing_type === "buy_now" || item.listing_type === "giveaway"
    ? item.listing_type
    : "auction";
}

export function listingTypeLabel(type: string | null | undefined): string {
  return type === "buy_now" ? "Buy Now" : type === "giveaway" ? "Giveaway" : "Auction";
}

export function conditionLabel(condition: string | null | undefined): string | null {
  if (!condition) return null;
  const labels: Record<string, string> = {
    new: "New", like_new: "Like new", very_good: "Very good",
    good: "Good", fair: "Fair", poor: "Poor",
  };
  return labels[condition] ?? condition.replace(/_/g, " ");
}

/** Buyer-facing shipping line from the backend snapshot fields. */
export function shippingLabel(item: ShowItem, currency = "INR"): string | null {
  if (item.shipping?.label) {
    // Backend label embeds the raw currency code; reformat buyer-paid
    // amounts with the app price formatter for consistency.
    const buyerPays = item.shipping.buyer_pays_cents ?? 0;
    if (item.shipping.paid_by === "buyer" && buyerPays > 0)
      return `+ ${formatPrice(String(buyerPays / 100), currency)} shipping`;
    return item.shipping.label;
  }
  if (item.shipping_paid_by === "free") return "Free shipping";
  if (item.shipping_paid_by === "seller") return "Shipping paid by seller";
  if (item.shipping_paid_by === "buyer")
    return (item.shipping_cost_cents ?? 0) > 0
      ? `+ ${formatPrice(String((item.shipping_cost_cents ?? 0) / 100), currency)} shipping`
      : "Free shipping";
  return null;
}

type Props = {
  items: ShowItem[];
  currency?: string;
  heading: string;
  subheading?: string;
  /** Item currently pinned/live; its card is highlighted. */
  activeItemId?: string | null;
  /** Seller selection mode. */
  selectedItemId?: string | null;
  onSelectItem?: (item: ShowItem) => void;
  /** Seller queue mode: pin & start this draft item immediately. */
  onStartItem?: (item: ShowItem) => void;
  /** Disable per-item start (e.g. another auction is live). */
  startDisabled?: boolean;
  /** Buyer join mode: called when Join auction is tapped. */
  onJoinItem?: (item: ShowItem) => void;
  busy?: boolean;
  /** Buyer live room: item whose timer just ended, before API refresh. */
  endedItemId?: string | null;
  endedFinalPriceCents?: number | null;
  endedHasWinner?: boolean;
  /** Winner label from the ended event, before API refresh lands. */
  endedWinnerName?: string | null;
  /** Local save/bookmark toggle (prototype, on-device). */
  savedItemIds?: Set<string>;
  onToggleSaveItem?: (item: ShowItem) => void;
  /** Buyer Buy Now purchase (live show, buy_now listings only). */
  onBuyNow?: (item: ShowItem) => void;
  buyNowBusyId?: string | null;
};

export function itemStatusLabel(status: string): string {
  switch (status) {
    case "active":
      return "Live now";
    case "draft":
      return "Upcoming";
    case "sold":
      return "Sold";
    case "pending":
      return "Sold — settling";
    case "failed":
      return "Settlement failed";
    case "unsold":
      return "Ended";
    default:
      return status;
  }
}

export function formatPrice(value: string, currency = "INR"): string {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return value;
  try {
    return amount.toLocaleString("en-IN", {
      style: "currency",
      currency: currency || "INR",
    });
  } catch {
    return `${currency} ${amount.toFixed(2)}`;
  }
}

/**
 * The item-image window shared by Seller Studio (tap a draft card to
 * select it for auction) and the Buyer live room (see what's coming up
 * and join the live auction).
 */
export function ItemGallery({
  items,
  currency = "INR",
  heading,
  subheading,
  activeItemId,
  selectedItemId,
  onSelectItem,
  onStartItem,
  startDisabled = false,
  onJoinItem,
  busy = false,
  endedItemId,
  endedFinalPriceCents,
  endedHasWinner = false,
  endedWinnerName,
  savedItemIds,
  onToggleSaveItem,
  onBuyNow,
  buyNowBusyId,
}: Props) {
  return (
    <View style={styles.window}>
      <Text style={styles.heading}>{heading}</Text>
      {subheading ? <Text style={styles.subheading}>{subheading}</Text> : null}
      {items.length === 0 ? (
        <Text style={styles.empty}>
          No items yet. Items added to this show will appear here with their
          images.
        </Text>
      ) : (
        <View style={styles.grid}>
          {items.map((item) => {
            const isEndedCard =
              item.item_id === endedItemId &&
              item.status !== "draft" &&
              item.status !== "sold" &&
              item.status !== "unsold";
            // Settlement pending/failed: the auction is over and the
            // item is sold to the winner even though the DB row is
            // still ACTIVE and no order exists yet. Never label it
            // "Live now". A DRAFT item is upcoming, full stop — stale
            // settlement state from before a demo reset must not
            // mark it sold/pending.
            const settlementPending =
              item.status !== "draft" &&
              (item.settlement_status === "pending" ||
                item.settlement_status === "failed");
            const auctionEnded =
              item.status !== "draft" &&
              (isEndedCard ||
                settlementPending ||
                Boolean(item.is_auction_ended));
            const effectiveStatus = settlementPending
              ? item.settlement_status === "failed"
                ? "failed"
                : "pending"
              : isEndedCard
                ? endedHasWinner
                  ? "sold"
                  : "unsold"
                : item.status;
            const isActive =
              !auctionEnded &&
              (item.status === "active" || item.item_id === activeItemId);
            const finalPrice =
              item.final_price ??
              item.sold_price ??
              item.highest_bid ??
              (isEndedCard && endedHasWinner && endedFinalPriceCents != null
                ? String(endedFinalPriceCents / 100)
                : null);
            const winnerName =
              item.winner_name ??
              (isEndedCard && endedHasWinner ? endedWinnerName : null);
            const isSelected = item.item_id === selectedItemId;
            const selectable = Boolean(onSelectItem) && item.status === "draft" && listingTypeOf(item) === "auction";
            const joinable =
              Boolean(onJoinItem) &&
              !auctionEnded &&
              (item.status === "active" || item.status === "draft");
            return (
              <View
                key={item.item_id}
                style={[
                  styles.card,
                  isActive && styles.cardActive,
                  isSelected && styles.cardSelected,
                ]}
              >
                <Pressable
                  accessibilityRole={selectable ? "button" : undefined}
                  accessibilityLabel={
                    selectable
                      ? `Select ${item.title} to start its auction`
                      : item.title
                  }
                  accessibilityState={{ selected: isSelected, disabled: !selectable }}
                  disabled={!selectable || busy}
                  onPress={() => onSelectItem?.(item)}
                  style={({ pressed }) => pressed && selectable && styles.pressed}
                >
                  <ItemImage imageUrl={item.image_url} title={item.title} />
                  <View style={styles.cardBody}>
                    <View style={styles.titleRow}>
                      <Text numberOfLines={2} style={styles.title}>
                        {item.title}
                      </Text>
                      <View
                        style={[
                          styles.statusPill,
                          isActive && styles.statusPillLive,
                        ]}
                      >
                        <Text
                          style={[
                            styles.statusText,
                            isActive && styles.statusTextLive,
                          ]}
                        >
                          {itemStatusLabel(effectiveStatus)}
                        </Text>
                      </View>
                    </View>
                    {item.description ? (
                      <Text numberOfLines={2} style={styles.description}>
                        {item.description}
                      </Text>
                    ) : null}
                    <View style={styles.badgeRow}>
                      <View style={styles.typeBadge}>
                        <Text style={styles.typeBadgeText}>
                          {listingTypeLabel(listingTypeOf(item))}
                        </Text>
                      </View>
                      {listingTypeOf(item) === "giveaway" &&
                      item.giveaway_followers_only ? (
                        <Text style={styles.metaText}>Followers only</Text>
                      ) : null}
                    </View>
                    <Text style={styles.metaText}>
                      {[
                        item.quantity != null
                          ? `Qty ${item.quantity}`
                          : null,
                        conditionLabel(item.condition),
                        item.category ?? null,
                        shippingLabel(item, currency),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </Text>
                    <Text style={styles.price}>
                      {effectiveStatus === "sold" ||
                      effectiveStatus === "pending" ||
                      effectiveStatus === "failed"
                        ? (finalPrice
                            ? winnerName
                              ? `Sold to ${winnerName} for ${formatPrice(finalPrice, currency)}`
                              : `Sold for ${formatPrice(finalPrice, currency)}`
                            : winnerName
                              ? `Sold to ${winnerName}`
                              : "Sold") +
                          (effectiveStatus === "pending"
                            ? " — settlement pending"
                            : effectiveStatus === "failed"
                              ? " — settlement failed, retry needed"
                              : "")
                        : effectiveStatus === "unsold"
                          ? "No bids — unsold"
                          : isActive && winnerName && item.highest_bid
                            ? `Winning bid by ${winnerName} — ${formatPrice(item.highest_bid, currency)}`
                            : listingTypeOf(item) === "giveaway"
                              ? item.status === "sold"
                                ? "Giveaway awarded"
                                : "Free giveaway prize"
                              : listingTypeOf(item) === "buy_now"
                                ? (item.quantity ?? 1) > 0
                                  ? `Buy now ${formatPrice(item.buy_now_price ?? item.starting_price, currency)}`
                                  : "Sold out"
                                : `Starts at ${formatPrice(item.starting_price, currency)}`}
                    </Text>
                    {Number(finalPrice ?? item.highest_bid ?? item.starting_price) > 0 ? (
                      <EstimateText
                        inrAmount={Number(
                          finalPrice ?? item.highest_bid ?? item.starting_price,
                        )}
                      />
                    ) : null}
                    {isSelected ? (
                      <Text style={styles.selectedText}>
                        Selected — tap Start auction below
                      </Text>
                    ) : selectable ? (
                      <Text style={styles.tapHint}>Tap to select this item</Text>
                    ) : null}
                  </View>
                </Pressable>
                {onToggleSaveItem ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`${savedItemIds?.has(item.item_id) ? "Remove" : "Save"} ${item.title}`}
                    accessibilityState={{ selected: Boolean(savedItemIds?.has(item.item_id)) }}
                    onPress={() => onToggleSaveItem(item)}
                    style={({ pressed }) => [styles.saveButton, pressed && styles.pressed]}
                  >
                    <Text style={styles.saveButtonText}>
                      {savedItemIds?.has(item.item_id) ? "♥ Saved" : "♡ Save"}
                    </Text>
                  </Pressable>
                ) : null}
                {onStartItem && item.status === "draft" && listingTypeOf(item) === "auction" ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Pin and start auction for ${item.title}`}
                    accessibilityState={{ disabled: busy || startDisabled }}
                    disabled={busy || startDisabled}
                    onPress={() => onStartItem(item)}
                    style={({ pressed }) => [
                      styles.startButton,
                      (busy || startDisabled) && styles.disabled,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text style={styles.startButtonText}>📌 Pin &amp; start</Text>
                  </Pressable>
                ) : null}
                {onBuyNow &&
                listingTypeOf(item) === "buy_now" &&
                item.status === "draft" &&
                (item.quantity ?? 1) > 0 ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Buy now ${item.title} for ${formatPrice(item.buy_now_price ?? item.starting_price, currency)}`}
                    accessibilityState={{ disabled: busy || buyNowBusyId === item.item_id }}
                    disabled={busy || buyNowBusyId === item.item_id}
                    onPress={() => onBuyNow(item)}
                    style={({ pressed }) => [
                      styles.startButton,
                      (busy || buyNowBusyId === item.item_id) && styles.disabled,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text style={styles.startButtonText}>
                      {buyNowBusyId === item.item_id
                        ? "Buying…"
                        : `Buy Now · ${formatPrice(item.buy_now_price ?? item.starting_price, currency)}`}
                    </Text>
                  </Pressable>
                ) : null}
                {joinable && listingTypeOf(item) === "auction" ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Join auction for ${item.title}`}
                    disabled={busy}
                    onPress={() => onJoinItem?.(item)}
                    style={({ pressed }) => [
                      styles.joinButton,
                      !isActive && styles.joinButtonUpcoming,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text
                      style={[
                        styles.joinButtonText,
                        !isActive && styles.joinButtonTextUpcoming,
                      ]}
                    >
                      {isActive ? "Join auction" : "Join show"}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            );
          })}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  window: { gap: spacing.sm },
  heading: { ...typography.sectionTitle },
  subheading: { ...typography.caption },
  empty: { color: colors.muted, lineHeight: 20 },
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.md,
  },
  card: {
    flexGrow: 1,
    flexBasis: "47%",
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.lg,
    backgroundColor: colors.surface,
    padding: spacing.sm,
    gap: spacing.sm,
  },
  cardActive: { borderColor: colors.live, borderWidth: 2 },
  cardSelected: { borderColor: colors.yellow, borderWidth: 2, backgroundColor: colors.yellowSoft },
  cardBody: { gap: 4, paddingHorizontal: 2, paddingBottom: 2 },
  titleRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 8,
  },
  title: { flex: 1, color: colors.text, fontSize: 12, fontWeight: "700" },
  statusPill: {
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surfaceRaised,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  statusPillLive: { borderColor: colors.live, backgroundColor: colors.live },
  statusText: { color: colors.textSecondary, fontSize: 11, fontWeight: "700" },
  statusTextLive: { color: colors.onAccent },
  description: { color: colors.muted, fontSize: 12, lineHeight: 18 },
  price: { color: colors.text, fontSize: 12, fontWeight: "700" },
  selectedText: { color: colors.warning, fontSize: 11, fontWeight: "700" },
  tapHint: { color: colors.muted, fontSize: 11 },
  badgeRow: { flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" },
  typeBadge: { borderRadius: radii.pill, backgroundColor: colors.yellowSoft, borderWidth: 1, borderColor: colors.yellow, paddingHorizontal: 8, paddingVertical: 2 },
  typeBadgeText: { color: colors.text, fontSize: 10, fontWeight: "800" },
  metaText: { color: colors.muted, fontSize: 11 },
  joinButton: {
    minHeight: 46,
    borderRadius: radii.pill,
    backgroundColor: colors.yellow,
    alignItems: "center",
    justifyContent: "center",
  },
  joinButtonUpcoming: { backgroundColor: colors.text },
  joinButtonText: { color: colors.onYellow, fontWeight: "700", fontSize: 12 },
  joinButtonTextUpcoming: { color: colors.onAccent },
  startButton: {
    minHeight: 46,
    borderRadius: radii.pill,
    backgroundColor: colors.yellow,
    alignItems: "center",
    justifyContent: "center",
  },
  startButtonText: { color: colors.onYellow, fontWeight: "700", fontSize: 12 },
  disabled: { opacity: 0.45 },
  pressed: { opacity: 0.75 },
  saveButton: {
    minHeight: 44,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    alignItems: "center",
    justifyContent: "center",
  },
  saveButtonText: { color: colors.text, fontWeight: "700", fontSize: 12 },
});
