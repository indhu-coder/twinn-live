import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { BottomTabBar } from "../components/BottomTabBar";
import { ItemImage } from "../components/ItemImage";
import { CategoryGridSkeleton } from "../components/Skeleton";
import {
  categorySummaries,
  fetchDemoShow,
  fetchShows,
} from "../shows";
import type { DemoShow, ShowSummary } from "../shows";
import { colors, radii, spacing, typography, themedStyles } from "../theme";

/**
 * Category grid derived from actual products and shows: a tile only
 * exists when the category has matching products or shows (empty
 * categories are deleted, not shown as dead ends), each tile carries
 * a cover product image and product count, and a tap lands on Home
 * with that category selected, filtering shows and products alike.
 */
export function CategoriesScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [shows, setShows] = useState<ShowSummary[]>([]);
  const [demoShow, setDemoShow] = useState<DemoShow | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const [showsResult, demoResult] = await Promise.allSettled([
      fetchShows(),
      fetchDemoShow(),
    ]);
    if (showsResult.status === "fulfilled") setShows(showsResult.value);
    if (demoResult.status === "fulfilled") setDemoShow(demoResult.value);
    setError(
      showsResult.status === "rejected" && demoResult.status === "rejected"
        ? "Unable to load categories. Check your connection and try again."
        : "",
    );
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Refetch on focus + poll, so "Live Now" appears/disappears within
  // seconds of a show starting/ending instead of going stale here.
  useFocusEffect(
    useCallback(() => {
      void load();
      const timer = setInterval(() => void load(), 10000);
      return () => clearInterval(timer);
    }, [load]),
  );

  const summaries = useMemo(
    () =>
      categorySummaries(shows, demoShow?.items ?? []).filter(
        // "For You"/"Trending" are home-feed views, not categories:
        // as tiles they duplicated each other and showed a tappable
        // "0 products" tile even while loading/errored/empty.
        (summary) =>
          summary.category !== "For You" &&
          summary.category !== "Trending" &&
          summary.category !== "Live Now",
      ),
    [shows, demoShow],
  );

  const openCategory = (category: string) =>
    router.replace({
      pathname: "/home",
      params: { category },
    } as never);

  return (
    <View style={styles.root}>
      <ScrollView style={styles.scroll} contentContainerStyle={[styles.container, { paddingTop: Math.max(insets.top, spacing.lg) }]}>
        <Text style={styles.eyebrow}>BROWSE</Text>
        <Text style={styles.heading}>Categories</Text>
        <Text style={styles.subheading}>
          Pick a category to see its products with images and prices.
        </Text>
        {shows.length > 0 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Open vertical live feed"
            onPress={() =>
              router.push({
                pathname: "/live/[showId]",
                params: { showId: shows[0].show_id },
              })
            }
            style={({ pressed }) => [styles.blackButton, pressed && styles.pressed]}
          >
            <Text style={styles.blackButtonText}>
              Watch live feed
            </Text>
          </Pressable>
        ) : null}

        {loading && summaries.length === 0 ? (
          <CategoryGridSkeleton label="Loading categories…" count={6} />
        ) : null}

        {error ? (
          <View style={styles.stateBox}>
            <Text accessibilityRole="alert" style={styles.error}>
              {error}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Retry loading categories"
              onPress={() => {
                setLoading(true);
                void load();
              }}
              style={({ pressed }) => [
                styles.blackButton,
                pressed && styles.pressed,
              ]}
            >
              <Text style={styles.blackButtonText}>Retry categories</Text>
            </Pressable>
          </View>
        ) : null}

        {!loading && !error && summaries.length === 0 ? (
          <View style={styles.stateBox}>
            <Text style={styles.stateTitle}>No product categories yet</Text>
            <Text style={styles.stateText}>
              Products added to shows will appear here by category.
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Show all products"
              onPress={() => openCategory("For You")}
              style={({ pressed }) => [
                styles.blackButton,
                pressed && styles.pressed,
              ]}
            >
              <Text style={styles.blackButtonText}>Show all products</Text>
            </Pressable>
          </View>
        ) : null}

        <View style={styles.grid}>
          {summaries.map((summary) => (
            <Pressable
              key={summary.category}
              accessibilityRole="button"
              accessibilityLabel={`Browse ${summary.category} products`}
              onPress={() => openCategory(summary.category)}
              style={({ pressed }) => [styles.tile, pressed && styles.pressed]}
            >
              <ItemImage
                imageUrl={summary.coverImageUrl}
                title={summary.coverItem?.title ?? summary.category}
                height={110}
              />
              <View style={styles.tileTitleRow}>
                <Text numberOfLines={1} style={styles.tileTitle}>{summary.category}</Text>
                {summary.liveCount > 0 ? (
                  <View style={styles.livePill}>
                    <Text style={styles.livePillText}>● {summary.liveCount} LIVE</Text>
                  </View>
                ) : null}
              </View>
              <Text style={styles.tileMeta}>
                {summary.productCount}{" "}
                {summary.productCount === 1 ? "product" : "products"}
                {summary.showCount > 0
                  ? ` · ${summary.showCount} ${
                      summary.showCount === 1 ? "show" : "shows"
                    }`
                  : ""}
              </Text>
              {summary.coverItem ? (
                <Text numberOfLines={1} style={styles.tileCover}>
                  {summary.coverItem.title}
                </Text>
              ) : null}
            </Pressable>
          ))}
        </View>
      </ScrollView>
      <BottomTabBar active="categories" dark />
    </View>
  );
}

const styles = themedStyles(() => StyleSheet.create({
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
  eyebrow: { ...typography.eyebrow, color: colors.brandYellow },
  heading: { color: colors.homeText, fontSize: 17, fontWeight: "800", lineHeight: 21 },
  subheading: { color: colors.homeMuted, fontSize: 12, lineHeight: 16, marginBottom: spacing.sm },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: spacing.md },
  tile: {
    flexBasis: "47.5%",
    flexGrow: 1,
    maxWidth: "48.5%",
    borderWidth: 1,
    borderColor: colors.homeBorder,
    borderRadius: radii.xl,
    backgroundColor: colors.homeSurface,
    padding: spacing.sm,
    gap: 4,
  },
  tileTitle: { flex: 1, color: colors.homeText, fontSize: 13, lineHeight: 17, fontWeight: "700" },
  tileMeta: { color: colors.homeMuted, fontSize: 12, fontWeight: "700" },
  tileCover: { color: colors.homeMuted, fontSize: 11 },
  stateBox: { alignItems: "center", gap: spacing.sm, paddingVertical: spacing.xl },
  stateTitle: { color: colors.homeText, fontSize: 13, fontWeight: "800" },
  stateText: { color: colors.homeMuted, lineHeight: 20, textAlign: "center" },
  error: { color: "#fca5a5", fontWeight: "700", lineHeight: 20, textAlign: "center" },
  blackButton: {
    minHeight: 52,
    borderRadius: radii.pill,
    backgroundColor: colors.yellow,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.lg,
  },
  blackButtonText: { color: colors.onYellow, fontSize: 13, fontWeight: "700" },
  pressed: { opacity: 0.75 },
  tileTitleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 },
  livePill: { backgroundColor: colors.live, borderRadius: radii.pill, paddingHorizontal: 8, paddingVertical: 3 },
  livePillText: { color: colors.onAccent, fontSize: 11, fontWeight: "700" },
}));
