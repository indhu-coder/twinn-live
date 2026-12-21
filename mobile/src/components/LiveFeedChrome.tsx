import { Pressable, StyleSheet, Text, View } from "react-native";

import { colors, radii, spacing } from "../theme";

/**
 * Immersive feed chrome: back-to-products button (bottom tabs are
 * hidden in the feed, this is the clear exit) + page indicator.
 * Sits above the active room/poster overlays.
 */
export function LiveFeedChrome({
  index,
  total,
  onBack,
}: {
  index: number;
  total: number;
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
      {total > 1 ? (
        <View style={styles.indicator} pointerEvents="none">
          <Text style={styles.indicatorText}>
            {Math.min(index + 1, total)} / {total} · scroll for next show ↕
          </Text>
        </View>
      ) : null}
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

const styles = StyleSheet.create({
  root: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    zIndex: 60,
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    padding: 12,
  },
  backButton: {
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
  indicator: {
    minHeight: 32,
    borderRadius: radii.pill,
    backgroundColor: "rgba(0,0,0,.62)",
    borderWidth: 1,
    borderColor: colors.liveBorder,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 12,
    marginTop: 6,
  },
  indicatorText: { color: colors.liveText, fontSize: 11, fontWeight: "700" },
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
});
