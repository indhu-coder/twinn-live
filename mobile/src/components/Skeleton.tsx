import { useEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  Animated,
  Easing,
  StyleSheet,
  View,
  type DimensionValue,
  type ViewStyle,
} from "react-native";

import { colors, radii, spacing, themedStyles } from "../theme";

/**
 * Professional skeleton screens (v1.0.10): grey placeholder shapes
 * that match the real layout, so content replaces them with no
 * layout shift. Theme-aware (dark/light), subtle shimmer pulse,
 * static when the system asks for reduced motion. The branded
 * ShopOn loader stays for splash and buttons; skeletons are for
 * list/grid content only.
 *
 * Accessibility: each skeleton group announces one polite
 * "Loading …" progressbar; the grey shapes themselves are hidden
 * from assistive tech so they are never read as content.
 */

function useReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((value) => mounted && setReduced(value))
      .catch(() => {});
    const sub = AccessibilityInfo.addEventListener(
      "reduceMotionChanged",
      setReduced,
    );
    return () => {
      mounted = false;
      sub.remove();
    };
  }, []);
  return reduced;
}

/** One grey block. Width/height/radius mirror the real element. */
export function SkeletonBlock({
  width = "100%",
  height = 12,
  radius = 6,
  style,
}: {
  width?: DimensionValue;
  height?: number;
  radius?: number;
  style?: ViewStyle;
}) {
  const reduced = useReducedMotion();
  const opacity = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (reduced) {
      opacity.setValue(1);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, {
          toValue: 0.45,
          duration: 750,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.timing(opacity, {
          toValue: 1,
          duration: 750,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [opacity, reduced]);
  return (
    <Animated.View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        styles.block,
        { width, height, borderRadius: radius, opacity },
        style,
      ]}
    />
  );
}

function SkeletonGroup({
  label,
  children,
  style,
}: {
  label: string;
  children: React.ReactNode;
  style?: ViewStyle;
}) {
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityLiveRegion="polite"
      style={style}
    >
      {children}
    </View>
  );
}

const range = (count: number) => Array.from({ length: count }, (_, i) => i);

/**
 * Home product tiles / live-show cards: 2-column grid, image 150,
 * two title lines, price line, meta line — same card chrome and
 * spacing as the real tiles, so nothing jumps when products land.
 */
export function ProductGridSkeleton({
  label = "Loading products…",
  count = 6,
  imageHeight = 150,
}: {
  label?: string;
  count?: number;
  imageHeight?: number;
}) {
  return (
    <SkeletonGroup label={label} style={styles.grid}>
      {range(count).map((i) => (
        <View key={i} style={styles.tile}>
          <SkeletonBlock height={imageHeight} radius={radii.md} />
          <SkeletonBlock width="92%" height={13} />
          <SkeletonBlock width="64%" height={13} />
          <SkeletonBlock width="42%" height={13} />
          <SkeletonBlock width="76%" height={11} />
        </View>
      ))}
    </SkeletonGroup>
  );
}

/** Categories tiles: 2-column grid, cover 110, title + meta lines. */
export function CategoryGridSkeleton({
  label = "Loading categories…",
  count = 6,
}: {
  label?: string;
  count?: number;
}) {
  return (
    <SkeletonGroup label={label} style={styles.grid}>
      {range(count).map((i) => (
        <View key={i} style={styles.categoryTile}>
          <SkeletonBlock height={110} radius={radii.md} />
          <SkeletonBlock width="58%" height={13} />
          <SkeletonBlock width="44%" height={12} />
          <SkeletonBlock width="80%" height={11} />
        </View>
      ))}
    </SkeletonGroup>
  );
}

/**
 * List rows (Activity purchases/bids/sales, orders): thumbnail 72×64
 * plus title/meta lines, same row-card chrome as the real rows.
 * `thumb={false}` for text-only lists such as saved addresses.
 */
export function ListRowsSkeleton({
  label = "Loading…",
  count = 4,
  thumb = true,
}: {
  label?: string;
  count?: number;
  thumb?: boolean;
}) {
  return (
    <SkeletonGroup label={label} style={styles.list}>
      {range(count).map((i) => (
        <View key={i} style={styles.rowCard}>
          {thumb ? (
            <SkeletonBlock width={72} height={64} radius={radii.md} />
          ) : null}
          <View style={styles.rowText}>
            <SkeletonBlock width="82%" height={13} />
            <SkeletonBlock width="62%" height={11} />
            <SkeletonBlock width="48%" height={11} />
          </View>
        </View>
      ))}
    </SkeletonGroup>
  );
}

/**
 * Seller Studio listings queue rows: thumb 52, title, badge/meta
 * lines and an action-row strip, matching the real listing row.
 */
export function ListingRowsSkeleton({
  label = "Loading listings…",
  count = 4,
}: {
  label?: string;
  count?: number;
}) {
  return (
    <SkeletonGroup label={label} style={styles.list}>
      {range(count).map((i) => (
        <View key={i} style={styles.listingRow}>
          <SkeletonBlock width={52} height={52} radius={radii.md} />
          <View style={styles.rowText}>
            <SkeletonBlock width="78%" height={13} />
            <View style={styles.badgeRow}>
              <SkeletonBlock width={64} height={18} radius={radii.pill} />
              <SkeletonBlock width={72} height={11} />
            </View>
            <SkeletonBlock width="88%" height={11} />
            <View style={styles.badgeRow}>
              <SkeletonBlock width={52} height={28} radius={radii.pill} />
              <SkeletonBlock width={52} height={28} radius={radii.pill} />
              <SkeletonBlock width={64} height={28} radius={radii.pill} />
            </View>
          </View>
        </View>
      ))}
    </SkeletonGroup>
  );
}

const styles = themedStyles(() =>
  StyleSheet.create({
    block: { backgroundColor: colors.skeleton },
    grid: { flexDirection: "row", flexWrap: "wrap", gap: spacing.md },
    tile: {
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
    categoryTile: {
      flexGrow: 1,
      flexBasis: "47.5%",
      maxWidth: "48.5%",
      gap: 4,
      borderWidth: 1,
      borderColor: colors.homeBorder,
      borderRadius: radii.xl,
      backgroundColor: colors.homeSurface,
      padding: spacing.sm,
    },
    list: { gap: spacing.md },
    rowCard: {
      flexDirection: "row",
      gap: spacing.md,
      alignItems: "center",
      borderWidth: 1,
      borderColor: colors.homeBorder,
      borderRadius: radii.xl,
      backgroundColor: colors.homeSurface,
      padding: spacing.md,
      minHeight: 96,
    },
    listingRow: {
      flexDirection: "row",
      gap: spacing.sm,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: radii.md,
      backgroundColor: colors.surface,
      padding: spacing.sm,
    },
    rowText: { flex: 1, gap: 6, justifyContent: "center" },
    badgeRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  }),
);
