import { Pressable, StyleSheet, Text, View } from "react-native";

import { colors, radii, spacing } from "../theme";
import { isShowLive } from "../shows";
import type { ShowSummary } from "../shows";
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
  pageHeight,
  onActivate,
}: {
  show: ShowSummary;
  pageHeight: number;
  onActivate: () => void;
}) {
  const live = isShowLive(show);
  const ended = show.status === "ended";
  const betweenItems = !live && !ended && show.status === "live";
  const coverTitle =
    show.live_item?.title ?? show.cover_item_title ?? show.title;
  const coverPrice = show.live_item?.starting_price ?? show.starting_price;
  const statusLabel = live
    ? "● LIVE NOW"
    : ended
      ? "ENDED"
      : betweenItems
        ? "UP NEXT"
        : "UPCOMING";
  const products = show.products?.length
    ? show.products
    : (show.item_titles ?? []).map((title, i) => ({
        item_id: `${show.show_id}-${i}`,
        title,
        image_url: i === 0 ? show.cover_image_url : null,
        starting_price: i === 0 ? show.starting_price ?? "" : "",
        status: "draft",
        listing_type: "auction",
      }));
  return (
    <View style={[styles.page, { height: pageHeight }]}>
      <ItemImage
        imageUrl={show.live_item?.image_url ?? show.cover_image_url}
        title={coverTitle}
        height={pageHeight}
      />
      <LiveBottomGradient />
      <View style={styles.topLeft}>
        <View style={styles.sellerRow}>
          <Avatar
            name={show.seller_name}
            avatarUrl={show.seller_avatar_url}
            size={34}
          />
          <View style={styles.sellerInfo}>
            <Text numberOfLines={1} style={styles.sellerName}>
              {show.seller_name || "ShopOn seller"}
            </Text>
            <Text numberOfLines={1} style={styles.showTitle}>
              {show.title}
            </Text>
          </View>
          <View style={[styles.livePill, !live && styles.idlePill]}>
            <Text style={[styles.livePillText, !live && styles.idlePillText]}>
              {statusLabel}
            </Text>
          </View>
        </View>
      </View>
      <View style={styles.bottom}>
        <View style={styles.productPanel}>
          <Text style={styles.productStatus}>
            {live ? "● Live product" : betweenItems ? "Up next product" : ended ? "Show ended" : "Upcoming product"}
          </Text>
          <Text numberOfLines={2} style={styles.coverTitle}>
            {coverTitle}
          </Text>
          <Text style={styles.meta}>
            {coverPrice
              ? `${live ? "Bidding from" : "Starts"} ${show.currency === "INR" ? "₹" : ""}${coverPrice} · `
              : ""}
            {show.item_count} {show.item_count === 1 ? "product" : "products"} in this show
          </Text>
          {products.length > 1 ? (
            <View style={styles.productStrip}>
              {products.slice(0, 4).map((product) => (
                <View key={product.item_id} style={styles.productChip}>
                  <View style={styles.productChipThumb}>
                    <ItemImage imageUrl={product.image_url} title={product.title} height={40} />
                  </View>
                  <Text numberOfLines={1} style={styles.productChipTitle}>
                    {product.title}
                  </Text>
                  <Text numberOfLines={1} style={styles.productChipMeta}>
                    {product.status === "active"
                      ? "● LIVE"
                      : product.status === "sold"
                        ? "Sold"
                        : product.starting_price
                          ? `${show.currency === "INR" ? "₹" : ""}${product.starting_price}`
                          : "Upcoming"}
                  </Text>
                </View>
              ))}
            </View>
          ) : null}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Watch ${show.title}`}
          onPress={onActivate}
          style={({ pressed }) => [styles.watchButton, pressed && styles.pressed]}
        >
          <Text style={styles.watchText}>
            {live ? "Watch live & bid" : ended ? "View show" : "Open live show"}
          </Text>
        </Pressable>
        <Text style={styles.swipeHint}>Scroll for the next live show ↓</Text>
      </View>
    </View>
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
        show, or head back to products.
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

const styles = StyleSheet.create({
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
    left: 56,
    right: spacing.md,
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
  bottom: {
    position: "absolute",
    left: spacing.lg,
    right: spacing.lg,
    bottom: spacing.xl,
    gap: 8,
    zIndex: 20,
  },
  productPanel: {
    backgroundColor: "rgba(0,0,0,0.55)",
    borderRadius: 14,
    padding: 12,
    gap: 4,
  },
  productStatus: { color: colors.heartYellow, fontSize: 11, fontWeight: "900", letterSpacing: 1 },
  productStrip: { flexDirection: "row", gap: 8, marginTop: 6 },
  productChip: { flex: 1, minWidth: 0, gap: 2 },
  productChipThumb: { borderRadius: 8, overflow: "hidden" },
  productChipTitle: { color: colors.liveText, fontSize: 10, fontWeight: "700" },
  productChipMeta: { color: colors.heartYellow, fontSize: 10, fontWeight: "700" },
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
});
