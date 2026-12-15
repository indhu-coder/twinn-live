import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from "react-native";
import { useFocusEffect, useRouter } from "expo-router";

import { useAuth } from "../auth";
import { BottomTabBar } from "../components/BottomTabBar";
import { ItemGallery, formatPrice } from "../components/ItemGallery";
import { ItemImage } from "../components/ItemImage";
import {
  CATEGORIES,
  availableCategories,
  fetchDemoShow,
  fetchShows,
  filterProducts,
  filterShows,
  isShowLive,
  showCategory,
} from "../shows";
import type { DemoShow, ShowSummary } from "../shows";
import { card, colors, radii, spacing, typography } from "../theme";

function statusPill(show: ShowSummary): { label: string; live: boolean } {
  if (isShowLive(show)) return { label: "● Live", live: true };
  // Show is open but between items: never claim an item is live.
  if (show.status === "live")
    return { label: "Next item soon", live: false };
  if (show.status === "scheduled") return { label: "Upcoming", live: false };
  if (show.status === "ended") return { label: "Ended", live: false };
  return { label: show.status, live: false };
}

/**
 * Home live feed: search + category chips filter the fetched shows
 * locally; tapping a card joins that show's live room. If the list is
 * empty or fails to load, the seeded demo show and Seller Studio are
 * offered so the walkthrough never dead-ends.
 */
export function HomeFeedScreen({
  initialCategory,
}: {
  initialCategory?: string;
}) {
  const router = useRouter();
  const { user } = useAuth();
  const isSeller = user?.role === "seller";
  const { width } = useWindowDimensions();
  const [shows, setShows] = useState<ShowSummary[]>([]);
  const [demoShow, setDemoShow] = useState<DemoShow | null>(null);
  const [demoError, setDemoError] = useState("");
  const [demoLoading, setDemoLoading] = useState(true);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<string>(
    initialCategory &&
      (CATEGORIES as readonly string[]).includes(initialCategory)
      ? initialCategory
      : "For You",
  );

  useEffect(() => {
    if (
      initialCategory &&
      (CATEGORIES as readonly string[]).includes(initialCategory)
    ) {
      setCategory(initialCategory);
    }
  }, [initialCategory]);

  const load = useCallback(async () => {
    try {
      setShows(await fetchShows());
      setError("");
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Unable to load shows. Is FastAPI running?",
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  // Demo products are loaded separately from the shows feed so a
  // feed failure can never hide the product grid (and vice versa).
  const loadProducts = useCallback(async () => {
    try {
      setDemoShow(await fetchDemoShow());
      setDemoError("");
    } catch (reason) {
      setDemoError(
        reason instanceof Error
          ? reason.message
          : "Unable to load demo products. Is FastAPI running?",
      );
    } finally {
      setDemoLoading(false);
    }
  }, []);

  const loadAll = useCallback(async () => {
    await Promise.all([load(), loadProducts()]);
  }, [load, loadProducts]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Freshness: refetch when the tab regains focus and poll while
  // mounted, so ending a show flips its card/header count to
  // Ended/no-live within seconds instead of waiting for a reload.
  useFocusEffect(
    useCallback(() => {
      void loadAll();
      const timer = setInterval(() => void loadAll(), 10000);
      return () => clearInterval(timer);
    }, [loadAll]),
  );

  const liveCount = shows.filter((show) => isShowLive(show)).length;

  const visible = useMemo(
    () => filterShows(shows, category, search),
    [shows, category, search],
  );
  // Chips are derived from actual products/shows: categories with
  // nothing behind them are not rendered at all. The currently
  // selected chip stays visible even if it just emptied (e.g. the
  // last live show ended) so its empty state can explain itself.
  const chips = useMemo(() => {
    const derived = availableCategories(shows, demoShow?.items ?? []);
    return derived.includes(category) ? derived : [...derived, category];
  }, [shows, demoShow, category]);
  const demoIsLive = Boolean(
    demoShow &&
      shows.some(
        (show) => show.show_id === demoShow.show_id && isShowLive(show),
      ),
  );
  const visibleProducts = useMemo(
    () =>
      filterProducts(demoShow?.items ?? [], category, search, {
        showIsLive: demoIsLive,
      }),
    [demoShow, category, search, demoIsLive],
  );
  const resetFilters = () => {
    setSearch("");
    setCategory("For You");
  };
  const cardBasis = width >= 900 ? "31.5%" : "47.5%";
  const showFallback = !loading && (error !== "" || shows.length === 0);

  const openShow = (showId: string) =>
    router.push({ pathname: "/live/[showId]", params: { showId } });

  return (
    <View style={styles.root}>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.container}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              void loadAll();
            }}
          />
        }
      >
        <View style={styles.header}>
          <View style={styles.brandMark}>
            <Text style={styles.brandMarkText}>T</Text>
          </View>
          <View style={styles.headerText}>
            <Text style={styles.wordmark}>twinn</Text>
            <Text style={styles.headerSub}>
              {user
                ? `Hi ${user.display_name || user.email} — what's live?`
                : "AI twins, live auctions"}
            </Text>
          </View>
          <View
            style={[styles.livePill, liveCount === 0 && styles.noLivePill]}
          >
            <Text
              style={[
                styles.livePillText,
                liveCount === 0 && styles.noLivePillText,
              ]}
            >
              {liveCount > 0 ? `● ${liveCount} LIVE` : "No shows live"}
            </Text>
          </View>
        </View>

        <TextInput
          accessibilityLabel="Search shows"
          value={search}
          onChangeText={setSearch}
          placeholder="Search shows, products, categories…"
          placeholderTextColor={colors.muted}
          autoCapitalize="none"
          returnKeyType="search"
          style={styles.search}
        />

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chips}
        >
          {chips.map((entry) => {
            const selected = category === entry;
            return (
              <Pressable
                key={entry}
                accessibilityRole="button"
                accessibilityLabel={`Filter by ${entry}`}
                accessibilityState={{ selected }}
                onPress={() => setCategory(entry)}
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
        </ScrollView>

        {isSeller ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open Seller Studio to go live"
          onPress={() => router.push("/studio")}
          style={({ pressed }) => [styles.sellBanner, pressed && styles.pressed]}
        >
          <View style={styles.sellBannerText}>
            <Text style={styles.sellBannerTitle}>Sell on Twinn</Text>
            <Text style={styles.sellBannerSub}>
              Create a show and it goes live at the top of the feed instantly.
            </Text>
          </View>
          <View style={styles.sellBannerButton}>
            <Text style={styles.sellBannerButtonText}>Go live</Text>
          </View>
        </Pressable>
        ) : null}

        {loading ? (
          <View style={styles.stateBox}>
            <ActivityIndicator color={colors.text} />
            <Text style={styles.stateText}>Loading live shows…</Text>
          </View>
        ) : null}

        {error ? (
          <View style={styles.errorBox}>
            <Text accessibilityRole="alert" style={styles.error}>
              {error} You can still join the demo show
              {isSeller ? " or open Seller Studio" : ""} below.
            </Text>
          </View>
        ) : null}

        {visible.length > 0 ? (
          <View style={styles.grid}>
            {visible.map((show) => {
              const pill = statusPill(show);
              return (
                <Pressable
                  key={show.show_id}
                  accessibilityRole="button"
                  accessibilityLabel={`Join ${show.title} by ${show.seller_name}`}
                  onPress={() => openShow(show.show_id)}
                  style={({ pressed }) => [
                    styles.showCard,
                    { flexBasis: cardBasis },
                    pressed && styles.pressed,
                  ]}
                >
                  <View>
                    <ItemImage
                      imageUrl={show.cover_image_url}
                      title={show.cover_item_title ?? show.title}
                      height={150}
                    />
                    <View
                      style={[
                        styles.statusPill,
                        pill.live && styles.statusPillLive,
                      ]}
                    >
                      <Text
                        style={[
                          styles.statusText,
                          pill.live && styles.statusTextLive,
                        ]}
                      >
                        {pill.label}
                      </Text>
                    </View>
                  </View>
                  <View style={styles.sellerRow}>
                    <View style={styles.avatar}>
                      <Text style={styles.avatarText}>
                        {(show.seller_name || "T").charAt(0).toUpperCase()}
                      </Text>
                    </View>
                    <Text numberOfLines={1} style={styles.sellerName}>
                      {show.seller_name}
                    </Text>
                  </View>
                  <Text numberOfLines={2} style={styles.showTitle}>
                    {show.title}
                  </Text>
                  <Text numberOfLines={1} style={styles.showMeta}>
                    {showCategory(show)} · {show.item_count}{" "}
                    {show.item_count === 1 ? "item" : "items"}
                    {show.starting_price
                      ? ` · from ${formatPrice(show.starting_price, show.currency)}`
                      : ""}
                  </Text>
                  {isShowLive(show) && show.live_item ? (
                    <Text numberOfLines={1} style={styles.liveItem}>
                      Now: {show.live_item.title}
                    </Text>
                  ) : show.status === "live" ? (
                    <Text numberOfLines={1} style={styles.liveItem}>
                      Next item soon
                    </Text>
                  ) : null}
                </Pressable>
              );
            })}
          </View>
        ) : null}

        {!loading && !showFallback && visible.length === 0 ? (
          <View style={styles.stateBox}>
            <Text style={styles.stateTitle}>
              {category === "Live Now"
                ? "No shows live right now"
                : "No shows match"}
            </Text>
            <Text style={styles.stateText}>
              {category === "Live Now"
                ? "Products below are upcoming — join the demo show to see them."
                : "Matching products are below, or show all products."}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Clear search and filters"
              onPress={resetFilters}
              style={({ pressed }) => [styles.blackButton, pressed && styles.pressed]}
            >
              <Text style={styles.blackButtonText}>Show all products</Text>
            </Pressable>
          </View>
        ) : null}

        {showFallback ? (
          <View style={styles.fallbackCard}>
            <Text style={styles.sectionTitle}>Start with the demo</Text>
            <Text style={styles.stateText}>
              {shows.length === 0 && !error
                ? isSeller
                  ? "No shows yet. Join the seeded demo show, or create your own in Seller Studio."
                  : "No shows yet. Join the seeded demo show to see a live auction."
                : "The feed could not load, but the demo walkthrough still works."}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Join the seeded demo show"
              onPress={() => openShow("demo-show")}
              style={({ pressed }) => [styles.yellowButton, pressed && styles.pressed]}
            >
              <Text style={styles.yellowButtonText}>Join demo show</Text>
            </Pressable>
            {isSeller ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Open Seller Studio"
                onPress={() => router.push("/studio")}
                style={({ pressed }) => [styles.blackButton, pressed && styles.pressed]}
              >
                <Text style={styles.blackButtonText}>Open Seller Studio</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        <View style={styles.productsCard}>
          {demoLoading && !demoShow ? (
            <>
              <Text style={styles.sectionTitle}>Products in the demo show</Text>
              <View style={styles.stateBox}>
                <ActivityIndicator color={colors.text} />
                <Text style={styles.stateText}>Loading products…</Text>
              </View>
            </>
          ) : demoError && !demoShow ? (
            <>
              <Text style={styles.sectionTitle}>Products in the demo show</Text>
              <View style={styles.errorBox}>
                <Text accessibilityRole="alert" style={styles.error}>
                  {demoError}
                </Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Retry loading demo products"
                onPress={() => {
                  setDemoLoading(true);
                  void loadProducts();
                }}
                style={({ pressed }) => [styles.blackButton, pressed && styles.pressed]}
              >
                <Text style={styles.blackButtonText}>Retry products</Text>
              </Pressable>
            </>
          ) : demoShow ? (
            <>
              {category === "Live Now" && !demoIsLive ? (
                <Text style={styles.stateText}>
                  No shows live right now — products below are upcoming.
                </Text>
              ) : null}
              {visibleProducts.length > 0 ? (
                <ItemGallery
                  items={visibleProducts}
                  currency={demoShow.currency}
                  heading={
                    category === "For You"
                      ? "Products in the demo show"
                      : `${category} products`
                  }
                  subheading={`${visibleProducts.length} of ${demoShow.items.length} products with images and descriptions — tap Join to enter the live room.`}
                  onJoinItem={() => openShow(demoShow.show_id)}
                />
              ) : (
                <View style={styles.stateBox}>
                  <Text style={styles.stateTitle}>
                    No products match {category}
                    {search.trim() ? ` for “${search.trim()}”` : ""}
                  </Text>
                  <Text style={styles.stateText}>
                    Try another category, or show all products in the demo
                    show.
                  </Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Show all products"
                    onPress={resetFilters}
                    style={({ pressed }) => [
                      styles.blackButton,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text style={styles.blackButtonText}>
                      Show all products
                    </Text>
                  </Pressable>
                </View>
              )}
            </>
          ) : null}
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Refresh shows"
          onPress={() => void loadAll()}
          style={({ pressed }) => [styles.refresh, pressed && styles.pressed]}
        >
          <Text style={styles.refreshText}>Refresh shows</Text>
        </Pressable>
      </ScrollView>
      <BottomTabBar active="home" />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  scroll: { flex: 1 },
  container: {
    flexGrow: 1,
    width: "100%",
    maxWidth: 980,
    alignSelf: "center",
    padding: spacing.lg,
    gap: spacing.md,
  },
  header: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  brandMark: {
    width: 44,
    height: 44,
    borderRadius: radii.md,
    backgroundColor: colors.yellow,
    alignItems: "center",
    justifyContent: "center",
  },
  brandMarkText: { color: colors.onYellow, fontSize: 24, fontWeight: "900" },
  headerText: { flex: 1 },
  wordmark: { color: colors.text, fontSize: 26, fontWeight: "900", letterSpacing: -0.5 },
  headerSub: { ...typography.caption, fontSize: 13 },
  livePill: {
    backgroundColor: colors.live,
    borderRadius: radii.pill,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  livePillText: { color: colors.onAccent, fontSize: 11, fontWeight: "900", letterSpacing: 1 },
  noLivePill: { backgroundColor: colors.surfaceRaised, borderWidth: 1, borderColor: colors.border },
  noLivePillText: { color: colors.muted },
  search: {
    minHeight: 50,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surfaceRaised,
    paddingHorizontal: spacing.lg,
    fontSize: 16,
    color: colors.text,
  },
  chips: { gap: spacing.sm, paddingVertical: 2 },
  chip: {
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: colors.surface,
  },
  chipSelected: { backgroundColor: colors.text, borderColor: colors.text },
  chipText: { color: colors.textSecondary, fontWeight: "700", fontSize: 13 },
  chipTextSelected: { color: colors.onAccent, fontWeight: "900" },
  sellBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    backgroundColor: colors.yellowSoft,
    borderWidth: 1,
    borderColor: colors.yellow,
    borderRadius: radii.xl,
    padding: spacing.lg,
  },
  sellBannerText: { flex: 1, gap: 2 },
  sellBannerTitle: { color: colors.text, fontSize: 17, fontWeight: "900" },
  sellBannerSub: { color: colors.textSecondary, fontSize: 13, lineHeight: 18 },
  sellBannerButton: {
    backgroundColor: colors.text,
    borderRadius: radii.pill,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  sellBannerButtonText: { color: colors.onAccent, fontWeight: "900" },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: spacing.md },
  showCard: {
    flexGrow: 1,
    maxWidth: 460,
    gap: 6,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.lg,
    backgroundColor: colors.surface,
    padding: spacing.sm,
  },
  statusPill: {
    position: "absolute",
    top: 8,
    left: 8,
    backgroundColor: colors.surface,
    borderRadius: radii.pill,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  statusPillLive: { backgroundColor: colors.live },
  statusText: { color: colors.textSecondary, fontSize: 11, fontWeight: "900" },
  statusTextLive: { color: colors.onAccent },
  sellerRow: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 2 },
  avatar: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: colors.yellow,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: { color: colors.onYellow, fontSize: 12, fontWeight: "900" },
  sellerName: { flex: 1, color: colors.muted, fontSize: 12, fontWeight: "700" },
  showTitle: { color: colors.text, fontSize: 15, fontWeight: "800", lineHeight: 20 },
  showMeta: { color: colors.muted, fontSize: 12 },
  liveItem: { color: colors.live, fontSize: 12, fontWeight: "800" },
  stateBox: { alignItems: "center", gap: spacing.sm, paddingVertical: spacing.xl },
  stateTitle: { ...typography.sectionTitle },
  stateText: { color: colors.muted, lineHeight: 20, textAlign: "center" },
  fallbackCard: { ...card, gap: spacing.md, alignItems: "stretch" },
  productsCard: { ...card, gap: spacing.md },
  sectionTitle: { ...typography.sectionTitle },
  yellowButton: {
    minHeight: 52,
    borderRadius: radii.pill,
    backgroundColor: colors.yellow,
    alignItems: "center",
    justifyContent: "center",
  },
  yellowButtonText: { color: colors.onYellow, fontSize: 16, fontWeight: "900" },
  blackButton: {
    minHeight: 52,
    borderRadius: radii.pill,
    backgroundColor: colors.text,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.lg,
  },
  blackButtonText: { color: colors.onAccent, fontSize: 16, fontWeight: "900" },
  errorBox: {
    borderWidth: 1,
    borderColor: colors.danger,
    borderRadius: radii.md,
    padding: spacing.md,
    backgroundColor: "#fef2f2",
  },
  error: { color: colors.danger, fontWeight: "700", lineHeight: 20 },
  refresh: { alignItems: "center", paddingVertical: spacing.sm },
  refreshText: { color: colors.muted, fontWeight: "800", fontSize: 13 },
  pressed: { opacity: 0.75 },
});
