import { useEffect, useRef, useState } from "react";
import { Animated, StyleSheet, Text, View } from "react-native";

import { colors, radii, spacing, themedStyles } from "../theme";

/**
 * Small toast banner: pass a message, it fades in, holds, and fades
 * out. Pass a changing `toastKey` to re-show the same text. Used for
 * live-room confirmations (bid placed, item pinned, sold) instead of
 * permanent inline boxes.
 */
export function Toast({
  message,
  toastKey,
}: {
  message: string | null;
  toastKey?: number | string;
}) {
  const opacity = useRef(new Animated.Value(0)).current;
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!message) return;
    setVisible(true);
    opacity.setValue(0);
    const animation = Animated.sequence([
      Animated.timing(opacity, {
        toValue: 1,
        duration: 180,
        useNativeDriver: true,
      }),
      Animated.delay(2400),
      Animated.timing(opacity, {
        toValue: 0,
        duration: 300,
        useNativeDriver: true,
      }),
    ]);
    animation.start(({ finished }) => {
      if (finished) setVisible(false);
    });
    return () => animation.stop();
  }, [message, toastKey, opacity]);

  if (!visible || !message) return null;
  return (
    <View pointerEvents="none" style={styles.wrap}>
      <Animated.View style={[styles.toast, { opacity }]}>
        <Text style={styles.text}>{message}</Text>
      </Animated.View>
    </View>
  );
}

const styles = themedStyles(() => StyleSheet.create({
  wrap: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 96,
    alignItems: "center",
    zIndex: 50,
    paddingHorizontal: spacing.lg,
  },
  toast: {
    backgroundColor: colors.text,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm + 2,
    maxWidth: "100%",
  },
  text: { color: colors.onAccent, fontWeight: "700", textAlign: "center" },
}));
