import { Pressable, StyleSheet, Text, View } from "react-native";

import { colors, radii, spacing, themedStyles } from "../theme";
import { isShowLive } from "../shows";
import type { ShowSummary } from "../shows";
import type { FeedProduct } from "../hooks/useLiveFeed";
import { Avatar } from "./Avatar";
import { ItemImage } from "./ItemImage";
import { LiveBottomGradient } from "./LiveRoomChrome";
import { ShopOnLogo } from "./ShopOnLogo";

/**
 * Inactive page in the vertical live feed: poster only — product
 * image, seller, LIVE/upcoming state. No auction socket and no
 * LiveKit connection until the page becomes the active one, so
 * scrolling the feed never opens parallel rooms.
 */
export function LiveFeedPoster({
  show,
  product,
  pageHeight,
  onActivate,
}: {
  show: ShowSummary;
  /** Upcoming product page in the feed; omit for the show poster. */
  product?: FeedProduct;
  pageHeight: number;
  onActivate: () => void;
}) {
  const live = !product && isShowLive(show);
  const ended = show.status === "ended";
  const betweenItems = !product && !live && !ended && show.status === "live";
  const coverTitle =
    product?.title ?? show.live_item?.title ?? show.cover_item_title ?? show.title;
  const coverPrice =
    product?.starting_price ?? show.live_item?.starting_price ?? show.starting_price;
  const statusLabel = product
    ? "UP NEXT"
    : live
      ? "● LIVE NOW"
      : ended
        ? "ENDED"
        : betweenItems
          ? "UP NEXT"
          : "UPCOMING";
  return (
    // Full-length buyer feed page (2026-12-22): product image fills
    // the ENTIRE page height edge-to-edge, no panel/strip/card.
    // Title/price/status are a bottom text overlay on the image.
    // Tap anywhere activates this show; scroll up/down = next
    // live product/show full page.
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Watch ${coverTitle}, ${statusLabel}`}
      onPress={onActivate}
      style={[styles.page, { height: pageHeight }]}
    >
      <View style={styles.fullBleed} pointerEvents="none">
        <ItemImage
          imageUrl={product?.image_url ?? show.live_item?.image_url ?? show.cover_image_url}
          title={coverTitle}
          height={pageHeight}
          square
        />
      </View>
      <LiveBottomGradient />
      <View style={styles.topLeft} pointerEvents="none">
        <View style={styles.sellerRow}>
          <Avatar name={show.seller_name} avatarUrl={show.seller_avatar_url} size={34} />
          <View style={styles.sellerInfo}>
            <Text numberOfLines={1} style={styles.sellerName}>
              {show.seller_name || "ShopOn seller"}
            </Text>
            <Text numberOfLines={1} style={styles.showTitle}>{show.title}</Text>
          </View>
          <View style={[styles.livePill, !live && styles.idlePill]}>
            <Text style={[styles.livePillText, !live && styles.idlePillText]}>{statusLabel}</Text>
          </View>
        </View>
      </View>
      <View style={styles.bottom} pointerEvents="none">
        <Text style={styles.productStatus}>
{live
            ? "● Live product"
            : product || betweenItems
              ? "Up next product"
              : ended
                ? "Show ended"
                : "Upcoming product"}
        </Text>
        <Text numberOfLines={2} style={styles.coverTitle}>{coverTitle}</Text>
        <Text style={styles.meta}>
          {coverPrice ? `${live ? "Bidding from" : "Starts"} ${show.currency === "INR" ? "₹" : ""}${coverPrice} · ` : ""}
          {show.item_count} {show.item_count === 1 ? "product" : "products"} in this show
        </Text>
        <Text style={styles.swipeHint}>
{live
            ? "Tap to watch live & bid · scroll for next product ↓"
            : product
              ? "Tap to enter the show · scroll for next product ↓"
              : "Scroll for the next product ↓"}
        </Text>
      </View>
    </Pressable>
  );
}

/** Final feed page when there are no more shows below. */
export function LiveFeedEndCard({
  pageHeight,
  onBackToProducts,
}: {
  pageHeight: number;
  onBackToProducts: () => void;
}) {
  return (
    <View style={[styles.page, styles.endCard, { height: pageHeight }]}>
      <ShopOnLogo size={84} />
      <Text style={styles.endTitle}>No more live shows</Text>
      <Text style={styles.endText}>
        You reached the end of the live feed. Scroll up for the previous
        product, or head back to products.
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Back to products"
        onPress={onBackToProducts}
        style={({ pressed }) => [styles.watchButton, pressed && styles.pressed]}
      >
        <Text style={styles.watchText}>Back to products</Text>
      </Pressable>
    </View>
  );
}

const styles = themedStyles(() => StyleSheet.create({
  page: {
    width: "100%",
    maxWidth: 430,
    alignSelf: "center",
    backgroundColor: colors.liveBackground,
    overflow: "hidden",
  },
  topLeft: {
    position: "absolute",
    top: spacing.md,
    left: spacing.md,
    right: 56,
    zIndex: 20,
  },
  sellerRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  sellerAvatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.yellow,
    alignItems: "center",
    justifyContent: "center",
  },
  sellerAvatarText: { color: colors.onYellow, fontWeight: "700", fontSize: 12 },
  sellerInfo: { flexShrink: 1, minWidth: 0 },
  sellerName: {
    color: colors.liveText,
    fontWeight: "700",
    fontSize: 12,
    textShadowColor: "rgba(0,0,0,.8)",
    textShadowRadius: 6,
  },
  showTitle: {
    color: colors.liveMuted,
    fontWeight: "700",
    fontSize: 11,
    textShadowColor: "rgba(0,0,0,.8)",
    textShadowRadius: 6,
  },
  livePill: {
    backgroundColor: colors.live,
    borderRadius: radii.pill,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  idlePill: { backgroundColor: colors.liveOverlay },
  livePillText: {
    color: colors.onAccent,
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 1.5,
  },
  idlePillText: { color: colors.liveMuted },
  fullBleed: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0 },
  bottom: {
    position: "absolute",
    left: spacing.lg,
    right: 76,
    bottom: spacing.xl,
    gap: 4,
    zIndex: 20,
  },
  productStatus: { color: colors.heartYellow, fontSize: 11, fontWeight: "900", letterSpacing: 1 },
  coverTitle: {
    color: colors.liveText,
    fontSize: 17,
    fontWeight: "700",
    textShadowColor: "rgba(0,0,0,.85)",
    textShadowRadius: 8,
  },
  meta: { color: colors.heartYellow, fontSize: 12, fontWeight: "700" },
  watchButton: {
    minHeight: 50,
    alignSelf: "flex-start",
    borderRadius: radii.pill,
    backgroundColor: colors.yellow,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.xl,
  },
  watchText: { color: colors.onYellow, fontSize: 12, fontWeight: "700" },
  swipeHint: { color: colors.liveMuted, fontSize: 11, fontWeight: "700" },
  endCard: {
    alignItems: "center",
    justifyContent: "center",
    gap: 14,
    paddingHorizontal: 32,
  },
  endTitle: { color: colors.liveText, fontSize: 15, fontWeight: "700" },
  endText: {
    color: colors.liveMuted,
    fontSize: 12,
    lineHeight: 20,
    textAlign: "center",
  },
  pressed: { opacity: 0.72 },
}));
