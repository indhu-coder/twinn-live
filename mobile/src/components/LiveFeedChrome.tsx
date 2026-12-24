import { Pressable, StyleSheet, Text, View } from "react-native";

import { colors, radii, spacing, themedStyles } from "../theme";
import { BrandLoader } from "./ShopOnLoader";

/**
 * Immersive feed chrome: back-to-products button only (bottom tabs
 * are hidden in the feed, this is the clear exit). No page
 * indicator — vertical scroll between shows works silently
 * (user correction 2026-12-21).
 */
export function LiveFeedChrome({
  onBack,
}: {
  index?: number;
  total?: number;
  onBack: () => void;
}) {
  return (
    <View style={styles.root} pointerEvents="box-none">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Back to products"
        onPress={onBack}
        style={({ pressed }) => [styles.backButton, pressed && styles.pressed]}
      >
        <Text style={styles.backText}>⌄</Text>
      </Pressable>
    </View>
  );
}

export function LiveFeedState({
  message,
  onRetry,
  onBack,
}: {
  message: string;
  onRetry?: () => void;
  onBack: () => void;
}) {
  if (!onRetry && message.toLowerCase().includes("loading")) {
    return (
      <View style={styles.stateRoot}>
        <BrandLoader label={message} />
      </View>
    );
  }
  return (
    <View style={styles.stateRoot}>
      <Text style={styles.stateText}>{message}</Text>
      {onRetry ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Retry loading live shows"
          onPress={onRetry}
          style={({ pressed }) => [styles.stateButton, pressed && styles.pressed]}
        >
          <Text style={styles.stateButtonText}>Retry</Text>
        </Pressable>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Back to products"
        onPress={onBack}
        style={({ pressed }) => [styles.stateGhost, pressed && styles.pressed]}
      >
        <Text style={styles.stateGhostText}>Back to products</Text>
      </Pressable>
    </View>
  );
}

const styles = themedStyles(() => StyleSheet.create({
  // Zone: back chevron top-right corner (seller identity owns
  // top-left, viewer pill sits left of the chevron). No page
  // indicator anywhere.
  root: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 60,
  },
  backButton: {
    position: "absolute",
    top: 12,
    right: 12,
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: "rgba(0,0,0,.45)",
    borderWidth: 1,
    borderColor: colors.liveBorder,
    alignItems: "center",
    justifyContent: "center",
  },
  backText: { color: colors.liveText, fontSize: 20, fontWeight: "700", lineHeight: 22 },
  stateRoot: {
    flex: 1,
    backgroundColor: colors.liveBackground,
    alignItems: "center",
    justifyContent: "center",
    gap: 14,
    paddingHorizontal: 32,
  },
  stateText: {
    color: colors.liveText,
    fontSize: 12,
    fontWeight: "700",
    lineHeight: 20,
    textAlign: "center",
  },
  stateButton: {
    minHeight: 48,
    borderRadius: radii.pill,
    backgroundColor: colors.yellow,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.xl,
  },
  stateButtonText: { color: colors.onYellow, fontSize: 12, fontWeight: "700" },
  stateGhost: {
    minHeight: 44,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.liveBorder,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.lg,
  },
  stateGhostText: { color: colors.liveText, fontSize: 12, fontWeight: "700" },
  pressed: { opacity: 0.72 },
}));
