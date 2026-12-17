import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useFocusEffect, useRouter } from "expo-router";

import { useAuth } from "../auth";
import { Avatar } from "../components/Avatar";
import { BottomTabBar } from "../components/BottomTabBar";
import { formatPrice } from "../components/ItemGallery";
import type { ShowItem } from "../components/ItemGallery";
import { ShopOnLogo } from "../components/ShopOnLogo";
import { CurrencySelector, EstimateText } from "../currency";
import { ItemImage } from "../components/ItemImage";
import {
  CATEGORIES,
  availableCategories,
  categorySummaries,
  fetchDemoShow,
  fetchShows,
  filterProducts,
  filterShows,
  isShowLive,
  itemCategory,
  showCategories,
  showCategory,
} from "../shows";
import type { DemoShow, ShowSummary } from "../shows";
import { toggleSaved, useSaved } from "../saved";
import { Toast } from "../components/Toast";
import { colors, radii, spacing, typography } from "../theme";

function statusPill(show: ShowSummary): { label: string; live: boolean } {
  if (isShowLive(show))
    return {
      label:
        show.viewer_count != null ? `● Live · ${show.viewer_count}` : "● Live",
      live: true,
    };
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
  const categoryCards = useMemo(
    () => categorySummaries(shows, demoShow?.items ?? []),
    [shows, demoShow],
  );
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
  // Mobile-app layout: always 2-column cards inside the phone column.
  const cardBasis = "47.5%";
  const saved = useSaved();
  const savedShowIds = new Set(saved.filter((e) => e.kind === "show").map((e) => e.id));
  const savedItemIds = new Set(saved.filter((e) => e.kind === "product").map((e) => e.id));
  const [toast, setToast] = useState<{ message: string; key: number } | null>(null);
  // Keep the selected chip visible: arriving from Categories with e.g.
  // Electronics selected must not leave the selected chip off-screen.
  const chipScrollRef = useRef<ScrollView>(null);
  const chipPositions = useRef<Record<string, number>>({});
  useEffect(() => {
    const x = chipPositions.current[category];
    if (typeof x === "number") {
      chipScrollRef.current?.scrollTo({ x: Math.max(0, x - 16), animated: true });
    }
  }, [category, chips.length]);
  const showToast = (message: string) => setToast({ message, key: Date.now() });
  const showFallback = !loading && (error !== "" || shows.length === 0);

  const openShow = (showId: string) =>
    router.push({ pathname: "/live/[showId]", params: { showId } });

  // Buyer tap-to-bid: product tile opens that show's live room
  // focused on the tapped item (highlighted in the queue; bid bar
  // ready when it is the pinned/live item).
  const openProduct = (item: ShowItem) => {
    if (!demoShow) return;
    router.push({
      pathname: "/live/[showId]",
      params: { showId: demoShow.show_id, itemId: item.item_id },
    });
  };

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
        {/* Reference top bar: search pill + message/bell/gift icons */}
        <View style={styles.topBar}>
          <ShopOnLogo size={38} />
          <View style={styles.searchPill}>
            <Text style={styles.searchIcon}>⌕</Text>
            <TextInput
              accessibilityLabel="Search ShopOn"
              value={search}
              onChangeText={setSearch}
              placeholder="Search ShopOn"
              placeholderTextColor={colors.homeMuted}
              autoCapitalize="none"
              returnKeyType="search"
              style={styles.searchPillInput}
            />
            {search ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Clear search"
                onPress={() => setSearch("")}
                style={({ pressed }) => [styles.clearButton, pressed && styles.pressed]}
              >
                <Text style={styles.clearButtonText}>×</Text>
              </Pressable>
            ) : null}
          </View>
          {[
            {
              label: "Messages",
              icon: "✉",
              onPress: () => router.replace("/activity" as never),
            },
            {
              label: "Notifications",
              icon: "🔔",
              onPress: () =>
                showToast(
                  liveCount > 0
                    ? `${liveCount} show${liveCount === 1 ? "" : "s"} live now`
                    : "No shows live right now",
                ),
            },
            {
              label: "Giveaways",
              icon: "🎁",
              onPress: () =>
                demoShow
                  ? openShow(demoShow.show_id)
                  : showToast("Join a live show for giveaways"),
            },
          ].map((entry) => (
            <Pressable
              key={entry.label}
              accessibilityRole="button"
              accessibilityLabel={entry.label}
              onPress={entry.onPress}
              style={({ pressed }) => [styles.topIcon, pressed && styles.pressed]}
            >
              <Text style={styles.topIconText}>{entry.icon}</Text>
            </Pressable>
          ))}
        </View>
        <Text style={styles.headerSub}>
          {user
            ? `Hi ${user.display_name || user.email} — tap a product to bid`
            : "Every Win Matters"}
          {liveCount > 0 ? ` · ● ${liveCount} LIVE` : " · No shows live"}
        </Text>
        <View style={styles.currencyRow}>
          <Text style={styles.currencyLabel}>Prices in ₹ · estimate in</Text>
          <CurrencySelector dark />
        </View>

        {search.trim() ? (
          <Text style={styles.resultCount}>
            {visible.length} {visible.length === 1 ? "show" : "shows"} · {visibleProducts.length} products match “{search.trim()}”
          </Text>
        ) : null}

        {/* Category cards row (dark tiles with cover image/icon) */}
        <ScrollView
          ref={chipScrollRef}
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.categoryCards}
        >
          {categoryCards.map((summary) => {
            const entry = summary.category;
            const selected = category === entry;
            return (
              <Pressable
                key={entry}
                onLayout={(event) => {
                  chipPositions.current[entry] = event.nativeEvent.layout.x;
                  if (entry === category) {
                    chipScrollRef.current?.scrollTo({
                      x: Math.max(0, event.nativeEvent.layout.x - 16),
                      animated: false,
                    });
                  }
                }}
                accessibilityRole="button"
                accessibilityLabel={`Filter by ${entry}`}
                accessibilityState={{ selected }}
                onPress={() => setCategory(entry)}
                style={({ pressed }) => [
                  styles.categoryCard,
                  selected && styles.categoryCardSelected,
                  pressed && styles.pressed,
                ]}
              >
                {entry === "For You" ? (
                  <Avatar
                    name={user?.display_name || user?.email || "ShopOn"}
                    avatarUrl={user?.avatar_url}
                    size={44}
                  />
                ) : summary.coverImageUrl ? (
                  <View style={styles.categoryThumb}>
                    <ItemImage
                      imageUrl={summary.coverImageUrl}
                      title={entry}
                      height={44}
                    />
                  </View>
                ) : (
                  <Text style={styles.categoryIcon}>
                    {entry === "Live Now"
                      ? "●"
                      : entry === "Trending"
                        ? "↗"
                        : "▦"}
                  </Text>
                )}
                <Text
                  numberOfLines={2}
                  style={[
                    styles.categoryLabel,
                    selected && styles.categoryLabelSelected,
                  ]}
                >
                  {entry}
                </Text>
                {summary.liveCount > 0 ? (
                  <Text style={styles.categoryLive}>
                    ● {summary.liveCount} live
                  </Text>
                ) : (
                  <Text style={styles.categoryCount}>
                    {summary.productCount} products
                  </Text>
                )}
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
            <Text style={styles.sellBannerTitle}>Sell on ShopOn</Text>
            <Text style={styles.sellBannerSub}>
              Create a show and it goes live at the top of the feed instantly.
            </Text>
          </View>
          <View style={styles.sellBannerButton}>
            <Text style={styles.sellBannerButtonText}>Go live</Text>
          </View>
        </Pressable>
        ) : null}

        <View style={styles.productsCard}>
          {demoLoading && !demoShow ? (
            <>
              <Text style={styles.sectionTitle}>Products in the demo show</Text>
              <View style={styles.stateBox}>
                <ActivityIndicator color={colors.brandYellow} />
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
                <>
                  <Text style={styles.sectionTitle}>
                    {category === "For You"
                      ? "Shop live products"
                      : `${category} products`}
                  </Text>
                  <Text style={styles.productsSub}>
                    {visibleProducts.length} of {demoShow.items.length} products
                    — scroll and tap one to bid.
                  </Text>
                  <View style={styles.grid}>
                    {visibleProducts.map((item) => {
                      const ended =
                        item.status !== "draft" &&
                        (Boolean(item.is_auction_ended) ||
                          item.settlement_status === "pending" ||
                          item.settlement_status === "failed" ||
                          item.status === "sold" ||
                          item.status === "unsold");
                      const live = !ended && item.status === "active" && demoIsLive;
                      const demoViewerCount =
                        shows.find((show) => show.show_id === demoShow.show_id)
                          ?.viewer_count ?? demoShow.viewer_count;
                      const pillLabel = live
                        ? demoViewerCount != null
                          ? `● Live · ${demoViewerCount}`
                          : "● Live"
                        : ended
                          ? item.status === "unsold"
                            ? "Ended"
                            : "Sold"
                          : item.status === "active"
                            ? "Next item soon"
                            : "Upcoming";
                      const price =
                        item.final_price ??
                        item.sold_price ??
                        item.highest_bid ??
                        item.starting_price;
                      const seller =
                        demoShow.seller_name ??
                        shows.find((show) => show.show_id === demoShow.show_id)
                          ?.seller_name ??
                        "ShopOn seller";
                      return (
                        <Pressable
                          key={item.item_id}
                          accessibilityRole="button"
                          accessibilityLabel={`${item.title}, ${pillLabel}, tap to bid`}
                          onPress={() => openProduct(item)}
                          style={({ pressed }) => [
                            styles.productTile,
                            live && styles.productTileLive,
                            pressed && styles.pressed,
                          ]}
                        >
                          <View>
                            <ItemImage
                              imageUrl={item.image_url}
                              title={item.title}
                              height={150}
                            />
                            <View
                              style={[
                                styles.statusPill,
                                live && styles.statusPillLive,
                              ]}
                            >
                              <Text
                                style={[
                                  styles.statusText,
                                  live && styles.statusTextLive,
                                ]}
                              >
                                {pillLabel}
                              </Text>
                            </View>
                            <Pressable
                              accessibilityRole="button"
                              accessibilityLabel={`${savedItemIds.has(item.item_id) ? "Remove" : "Save"} ${item.title}`}
                              onPress={() => {
                                const nowSaved = toggleSaved({
                                  kind: "product",
                                  id: item.item_id,
                                  title: item.title,
                                  subtitle: demoShow.title,
                                  imageUrl: item.image_url,
                                  showId: demoShow.show_id,
                                });
                                showToast(
                                  nowSaved
                                    ? "Saved on this device"
                                    : "Removed from saved",
                                );
                              }}
                              style={({ pressed }) => [
                                styles.saveOverlay,
                                pressed && styles.pressed,
                              ]}
                            >
                              <Text style={styles.saveOverlayText}>
                                {savedItemIds.has(item.item_id) ? "♥" : "♡"}
                              </Text>
                            </Pressable>
                          </View>
                          <Text numberOfLines={2} style={styles.showTitle}>
                            {item.title}
                          </Text>
                          <Text style={styles.productPrice}>
                            {formatPrice(price, demoShow.currency)}
                            {live ? " · bid now" : ""}
                          </Text>
                          <EstimateText inrAmount={Number(price)} style={styles.estimateDark} />
                          <Text numberOfLines={1} style={styles.showMeta}>
                            {seller} · {itemCategory(item)}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </>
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

        {loading ? (
          <View style={styles.stateBox}>
            <ActivityIndicator color={colors.brandYellow} />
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
          <Text style={styles.sectionTitle}>Live shows</Text>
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
                  <View style={styles.sellerRow}>
                    <Avatar
                      name={show.seller_name}
                      avatarUrl={show.seller_avatar_url}
                      size={26}
                    />
                    <Text numberOfLines={1} style={styles.sellerName}>
                      {show.seller_name}
                    </Text>
                  </View>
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
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`${savedShowIds.has(show.show_id) ? "Remove" : "Save"} ${show.title}`}
                      onPress={() => {
                        const nowSaved = toggleSaved({
                          kind: "show",
                          id: show.show_id,
                          title: show.title,
                          subtitle: show.seller_name,
                          imageUrl: show.cover_image_url,
                          showId: show.show_id,
                        });
                        showToast(nowSaved ? "Saved on this device" : "Removed from saved");
                      }}
                      style={({ pressed }) => [styles.saveOverlay, pressed && styles.pressed]}
                    >
                      <Text style={styles.saveOverlayText}>
                        {savedShowIds.has(show.show_id) ? "♥" : "♡"}
                      </Text>
                    </Pressable>
                  </View>
                  <Text numberOfLines={2} style={styles.showTitle}>
                    {show.title}
                  </Text>
                  <View style={styles.tagRow}>
                    {showCategories(show).slice(0, 3).map((tag) => (
                      <View key={tag} style={styles.tag}>
                        <Text style={styles.tagText}>{tag}</Text>
                      </View>
                    ))}
                  </View>
                  <Text numberOfLines={1} style={styles.showMeta}>
                    {showCategory(show)} · {show.item_count}{" "}
                    {show.item_count === 1 ? "item" : "items"}
                    {show.starting_price
                      ? ` · from ${formatPrice(show.starting_price, show.currency)}`
                      : ""}
                  </Text>
                  {show.starting_price ? (
                    <EstimateText inrAmount={Number(show.starting_price)} style={styles.estimateDark} />
                  ) : null}
                  {isShowLive(show) && show.live_item ? (
                    <Text numberOfLines={1} style={styles.liveItem}>
                      Now: {show.live_item.title}
                    </Text>
                  ) : show.status === "live" ? (
                    <Text numberOfLines={1} style={styles.liveItem}>
                      Next item soon
                    </Text>
                  ) : show.status === "scheduled" && show.starts_at ? (
                    <Text numberOfLines={1} style={styles.showMeta}>
                      Starts {new Date(show.starts_at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}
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

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Refresh shows"
          onPress={() => void loadAll()}
          style={({ pressed }) => [styles.refresh, pressed && styles.pressed]}
        >
          <Text style={styles.refreshText}>Refresh shows</Text>
        </Pressable>
      </ScrollView>
      <Toast message={toast?.message ?? null} toastKey={toast?.key} />
      <BottomTabBar active="home" dark />
    </View>
  );
}

const styles = StyleSheet.create({
  estimateDark: { color: colors.liveMuted },
  currencyRow: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 8 },
  currencyLabel: { color: colors.liveMuted, fontSize: 11 },
  root: { flex: 1, backgroundColor: colors.homeBackground },
  scroll: { flex: 1 },
  container: {
    flexGrow: 1,
    width: "100%",
    maxWidth: 430,
    alignSelf: "center",
    padding: spacing.lg,
    gap: spacing.md,
  },
  header: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  brandMark: {
    width: 44,
    height: 44,
    borderRadius: radii.md,
    backgroundColor: colors.text,
    alignItems: "center",
    justifyContent: "center",
  },
  brandMarkText: { color: colors.brandYellow, fontSize: 15, fontWeight: "700" },
  headerText: { flex: 1 },
  wordmark: { color: colors.text, fontSize: 16, fontWeight: "700", letterSpacing: -0.5 },
  headerSub: { ...typography.caption, color: colors.homeMuted, fontSize: 12 },
  livePill: {
    backgroundColor: colors.live,
    borderRadius: radii.pill,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  livePillText: { color: colors.onAccent, fontSize: 11, fontWeight: "700", letterSpacing: 1 },
  noLivePill: { backgroundColor: colors.homeSurfaceRaised, borderWidth: 1, borderColor: colors.homeBorder },
  noLivePillText: { color: colors.homeMuted },
  search: {
    minHeight: 50,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.homeBorder,
    backgroundColor: colors.homeSurfaceRaised,
    paddingHorizontal: spacing.lg,
    fontSize: 12,
    color: colors.homeText,
  },
  chips: { gap: spacing.sm, paddingVertical: 2 },
  chip: {
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.homeBorder,
    paddingHorizontal: 14,
    minHeight: 44,
    justifyContent: "center",
    paddingVertical: 8,
    backgroundColor: colors.homeSurfaceRaised,
  },
  chipSelected: { backgroundColor: colors.brandYellow, borderColor: colors.brandYellow },
  chipText: { color: colors.homeMuted, fontWeight: "700", fontSize: 12 },
  chipTextSelected: { color: colors.onYellow, fontWeight: "700" },
  sellBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    backgroundColor: colors.homeSurface,
    borderWidth: 1,
    borderColor: colors.homeBorder,
    borderRadius: radii.xl,
    shadowColor: "#111111",
    shadowOpacity: 0.08,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
    elevation: 2,
    padding: spacing.lg,
  },
  sellBannerText: { flex: 1, gap: 2 },
  sellBannerTitle: { color: colors.homeText, fontSize: 13, fontWeight: "700" },
  sellBannerSub: { color: colors.homeMuted, fontSize: 12, lineHeight: 18 },
  sellBannerButton: {
    backgroundColor: colors.shopPink,
    borderRadius: radii.pill,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  sellBannerButtonText: { color: colors.onAccent, fontWeight: "700" },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: spacing.md },
  showCard: {
    flexGrow: 1,
    maxWidth: 460,
    gap: 6,
    borderWidth: 1,
    borderColor: colors.homeBorder,
    borderRadius: radii.lg,
    backgroundColor: colors.homeSurface,
    padding: spacing.sm,
    shadowColor: "#111111",
    shadowOpacity: 0.08,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
    elevation: 2,
  },
  statusPill: {
    position: "absolute",
    top: 8,
    left: 8,
    backgroundColor: "rgba(10,10,12,.72)",
    borderRadius: radii.pill,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  statusPillLive: { backgroundColor: colors.live },
  statusText: { color: colors.homeText, fontSize: 11, fontWeight: "700" },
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
  avatarText: { color: colors.onYellow, fontSize: 11, fontWeight: "700" },
  sellerName: { flex: 1, color: colors.homeMuted, fontSize: 11, fontWeight: "700" },
  showTitle: { color: colors.homeText, fontSize: 12, fontWeight: "700", lineHeight: 20 },
  showMeta: { color: colors.homeMuted, fontSize: 11 },
  liveItem: { color: colors.live, fontSize: 11, fontWeight: "700" },
  stateBox: { alignItems: "center", gap: spacing.sm, paddingVertical: spacing.xl },
  stateTitle: { ...typography.sectionTitle, color: colors.homeText },
  stateText: { color: colors.homeMuted, lineHeight: 20, textAlign: "center" },
  fallbackCard: { gap: spacing.md, alignItems: "stretch", backgroundColor: colors.homeSurface, borderWidth: 1, borderColor: colors.homeBorder, borderRadius: radii.xl, padding: spacing.lg },
  productsCard: { gap: spacing.md },
  sectionTitle: { ...typography.sectionTitle, color: colors.homeText },
  yellowButton: {
    minHeight: 52,
    borderRadius: radii.pill,
    backgroundColor: colors.yellow,
    alignItems: "center",
    justifyContent: "center",
  },
  yellowButtonText: { color: colors.onYellow, fontSize: 12, fontWeight: "700" },
  blackButton: {
    minHeight: 52,
    borderRadius: radii.pill,
    backgroundColor: colors.brandYellow,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.lg,
  },
  blackButtonText: { color: colors.onYellow, fontSize: 12, fontWeight: "700" },
  errorBox: {
    borderWidth: 1,
    borderColor: colors.danger,
    borderRadius: radii.md,
    padding: spacing.md,
    backgroundColor: "rgba(220,38,38,.14)",
  },
  error: { color: colors.danger, fontWeight: "700", lineHeight: 20 },
  refresh: { alignItems: "center", paddingVertical: spacing.sm },
  refreshText: { color: colors.homeMuted, fontWeight: "700", fontSize: 12 },
  pressed: { opacity: 0.75 },
  productsSub: { color: colors.homeMuted, fontSize: 12 },
  productTile: {
    flexGrow: 1,
    flexBasis: "47.5%",
    maxWidth: "48.5%",
    gap: 6,
    borderWidth: 1,
    borderColor: colors.homeBorder,
    borderRadius: radii.lg,
    backgroundColor: colors.homeSurface,
    padding: spacing.sm,
  },
  productTileLive: { borderColor: colors.live, borderWidth: 2 },
  productPrice: { color: colors.brandYellow, fontSize: 12, fontWeight: "700" },
  iconRow: { flexDirection: "row", gap: spacing.sm },
  iconButton: { flex: 1, minHeight: 48, borderRadius: radii.pill, borderWidth: 1, borderColor: colors.homeBorder, backgroundColor: colors.homeSurfaceRaised, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6 },
  iconButtonText: { color: colors.brandYellow, fontSize: 13, fontWeight: "700" },
  iconButtonLabel: { color: colors.homeText, fontSize: 11, fontWeight: "700" },
  searchRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  searchInput: { flex: 1 },
  clearButton: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.brandYellow, alignItems: "center", justifyContent: "center" },
  clearButtonText: { color: colors.onYellow, fontSize: 14, fontWeight: "700", lineHeight: 24 },
  resultCount: { color: colors.homeMuted, fontSize: 11, fontWeight: "700" },
  saveOverlay: { position: "absolute", top: 6, right: 6, width: 44, height: 44, borderRadius: 22, backgroundColor: colors.overlay, alignItems: "center", justifyContent: "center" },
  saveOverlayText: { color: colors.shopPink, fontSize: 13, fontWeight: "700" },
  tagRow: { flexDirection: "row", flexWrap: "wrap", gap: 4 },
  tag: { backgroundColor: colors.homeSurfaceRaised, borderRadius: radii.pill, paddingHorizontal: 7, paddingVertical: 2 },
  tagText: { color: colors.homeMuted, fontSize: 10, fontWeight: "700" },
  topBar: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  searchPill: {
    flex: 1,
    minWidth: 0,
    minHeight: 46,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.homeBorder,
    backgroundColor: colors.homeSurfaceRaised,
    paddingHorizontal: spacing.md,
  },
  searchIcon: { color: colors.homeMuted, fontSize: 13, fontWeight: "700" },
  searchPillInput: { flex: 1, minWidth: 0, color: colors.homeText, fontSize: 12, paddingVertical: 10 },
  topIcon: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.homeBorder,
    backgroundColor: colors.homeSurfaceRaised,
    alignItems: "center",
    justifyContent: "center",
  },
  topIconText: { fontSize: 13 },
  categoryCards: { gap: spacing.sm, paddingVertical: 2 },
  categoryCard: {
    width: 84,
    minHeight: 104,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.homeBorder,
    backgroundColor: colors.homeSurface,
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    padding: spacing.sm,
  },
  categoryCardSelected: { borderColor: colors.brandYellow, borderWidth: 2, backgroundColor: colors.homeSurfaceRaised },
  categoryThumb: { width: 52, height: 44, borderRadius: radii.sm, overflow: "hidden" },
  categoryAvatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.shopPink,
    alignItems: "center",
    justifyContent: "center",
  },
  categoryAvatarText: { color: colors.onAccent, fontSize: 13, fontWeight: "700" },
  categoryIcon: { color: colors.brandYellow, fontSize: 16, fontWeight: "700", height: 44, lineHeight: 44 },
  categoryLabel: { color: colors.homeText, fontSize: 11, fontWeight: "700", textAlign: "center", lineHeight: 14 },
  categoryLabelSelected: { color: colors.brandYellow },
  categoryLive: { color: colors.live, fontSize: 10, fontWeight: "700" },
  categoryCount: { color: colors.homeMuted, fontSize: 10, fontWeight: "700" },
});
