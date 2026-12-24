import { useEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
  Animated,
  Easing,
  StyleSheet,
  Text,
  View,
} from "react-native";

import { colors, radii, themedStyles } from "../theme";
import { ShopOnLogo } from "./ShopOnLogo";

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

/** Small branded spinner for buttons. Colour follows caller context. */
export function ButtonLoader({ color = colors.onYellow }: { color?: string }) {
  return <ActivityIndicator size="small" color={color} />;
}

/** Slim indeterminate progress bar in ShopOn pink/yellow. */
export function BrandProgress({ label }: { label?: string }) {
  const reduced = useReducedMotion();
  const move = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduced) {
      move.setValue(0.55);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(move, {
          toValue: 1,
          duration: 1050,
          easing: Easing.inOut(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(move, {
          toValue: 0,
          duration: 1050,
          easing: Easing.inOut(Easing.cubic),
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [move, reduced]);
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel={label ?? "Loading"}
      style={styles.progressTrack}
    >
      <Animated.View
        style={[
          styles.progressFill,
          {
            transform: [
              {
                translateX: move.interpolate({
                  inputRange: [0, 1],
                  outputRange: [-58, 118],
                }),
              },
            ],
          },
        ]}
      />
    </View>
  );
}

/** Centred branded loader for full-screen waits. */
export function BrandLoader({ label = "Loading ShopOn…" }: { label?: string }) {
  const reduced = useReducedMotion();
  const scale = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (reduced) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(scale, {
          toValue: 1.045,
          duration: 720,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.timing(scale, {
          toValue: 1,
          duration: 720,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [reduced, scale]);
  return (
    <View style={styles.brandRoot} accessibilityLiveRegion="polite">
      <Animated.View style={{ transform: [{ scale }] }}>
        <ShopOnLogo size={56} />
      </Animated.View>
      <BrandProgress label={label} />
      <Text style={styles.brandLabel}>{label}</Text>
    </View>
  );
}

const styles = themedStyles(() =>
  StyleSheet.create({
    progressTrack: {
      width: 148,
      height: 4,
      borderRadius: radii.pill,
      overflow: "hidden",
      backgroundColor: colors.border,
    },
    progressFill: {
      width: 64,
      height: "100%",
      borderRadius: radii.pill,
      backgroundColor: colors.shopPink,
    },
    brandRoot: {
      alignItems: "center",
      justifyContent: "center",
      gap: 14,
      paddingVertical: 28,
    },
    brandLabel: {
      color: colors.muted,
      fontSize: 12,
      fontWeight: "700",
    },
  }),
);
