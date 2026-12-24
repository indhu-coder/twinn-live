import { useEffect, useRef } from "react";
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";

import { colors, radii, themedStyles } from "../theme";

export { ShopOnLogo, ShopOnLogoMark, ShopOnWordmark } from "./ShopOnLogo";
import { ShopOnLogo, ShopOnWordmark } from "./ShopOnLogo";
import { BrandProgress } from "./ShopOnLoader";

// E-commerce things that fly into the bag: start offsets from the
// logo centre (edges of the phone column) with staggered delays.
const FLYERS: { icon: string; x: number; y: number; delay: number }[] = [
  { icon: "👗", x: 118, y: -150, delay: 0 },
  { icon: "👜", x: -138, y: -96, delay: 120 },
  { icon: "⌚", x: 142, y: -30, delay: 240 },
  { icon: "🎧", x: -120, y: 66, delay: 360 },
  { icon: "👟", x: -70, y: 150, delay: 480 },
  { icon: "🕶️", x: 108, y: 118, delay: 600 },
];

/**
 * Opening splash, shown once on cold open: yellow background,
 * "Watch on ShopOn — Every Win Matters", and dress/handbag/watch/
 * headphones/sneakers/sunglasses flying into the ShopOn logo.
 * Auto-continues after ~2.2s; tap anywhere to skip. With reduced
 * motion on, items appear in place and it continues quickly.
 */
export function ShopOnSplash({ onDone }: { onDone: () => void }) {
  const doneRef = useRef(false);
  const finish = () => {
    if (doneRef.current) return;
    doneRef.current = true;
    onDone();
  };
  const flyValues = useRef(FLYERS.map(() => new Animated.Value(0))).current;
  const logoScale = useRef(new Animated.Value(0.85)).current;
  const fade = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = async () => {
      const reduced = await AccessibilityInfo.isReduceMotionEnabled().catch(
        () => false,
      );
      if (cancelled) return;
      if (reduced) {
        flyValues.forEach((value) => value.setValue(1));
        logoScale.setValue(1);
        timer = setTimeout(finish, 700);
        return;
      }
      Animated.parallel([
        Animated.spring(logoScale, {
          toValue: 1,
          friction: 5,
          tension: 60,
          useNativeDriver: true,
        }),
        Animated.stagger(
          120,
          flyValues.map((value) =>
            Animated.timing(value, {
              toValue: 1,
              duration: 780,
              easing: Easing.in(Easing.cubic),
              useNativeDriver: true,
            }),
          ),
        ),
      ]).start(() => {
        if (cancelled) return;
        // Logo pulse as the last item lands inside the bag.
        Animated.sequence([
          Animated.timing(logoScale, {
            toValue: 1.1,
            duration: 150,
            useNativeDriver: true,
          }),
          Animated.timing(logoScale, {
            toValue: 1,
            duration: 180,
            useNativeDriver: true,
          }),
          Animated.timing(fade, {
            toValue: 0,
            duration: 260,
            delay: 320,
            useNativeDriver: true,
          }),
        ]).start(() => {
          if (!cancelled) finish();
        });
      });
      // Hard cap so the splash never blocks the app (~2.2s total).
      timer = setTimeout(finish, 2200);
    };
    void run();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="ShopOn opening — tap to skip"
      onPress={finish}
      style={styles.root}
    >
      <Animated.View style={[styles.inner, { opacity: fade }]}>
        <Text style={styles.watchOn}>Watch on</Text>
        <View style={styles.stage}>
          {FLYERS.map((flyer, index) => {
            const value = flyValues[index];
            return (
              <Animated.Text
                key={flyer.icon}
                style={[
                  styles.flyer,
                  {
                    opacity: value.interpolate({
                      inputRange: [0, 0.75, 1],
                      outputRange: [1, 1, 0],
                    }),
                    transform: [
                      {
                        translateX: value.interpolate({
                          inputRange: [0, 1],
                          outputRange: [flyer.x, 0],
                        }),
                      },
                      {
                        translateY: value.interpolate({
                          inputRange: [0, 1],
                          outputRange: [flyer.y, -8],
                        }),
                      },
                      {
                        scale: value.interpolate({
                          inputRange: [0, 1],
                          outputRange: [1, 0.15],
                        }),
                      },
                      {
                        rotate: value.interpolate({
                          inputRange: [0, 1],
                          outputRange: ["0deg", index % 2 ? "160deg" : "-160deg"],
                        }),
                      },
                    ],
                  },
                ]}
              >
                {flyer.icon}
              </Animated.Text>
            );
          })}
          <Animated.View style={{ transform: [{ scale: logoScale }] }}>
            <ShopOnLogo size={112} />
          </Animated.View>
        </View>
        <ShopOnWordmark size={52} onDark={false} />
        <Text style={styles.tagline}>
          Every <Text style={styles.taglineWin}>Win</Text> Matters
        </Text>
        <View style={styles.swoosh} />
        <View style={styles.loader}><BrandProgress label="Loading ShopOn" /></View>
        <Text style={styles.skipHint}>Tap to skip</Text>
      </Animated.View>
    </Pressable>
  );
}

const styles = themedStyles(() => StyleSheet.create({
  root: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 50,
    backgroundColor: colors.brandYellow,
  },
  inner: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 24,
    gap: 6,
  },
  watchOn: {
    color: colors.shopNavy,
    fontSize: 26,
    fontWeight: "800",
    letterSpacing: -0.5,
  },
  stage: {
    width: "100%",
    maxWidth: 320,
    height: 300,
    alignItems: "center",
    justifyContent: "center",
  },
  flyer: {
    position: "absolute",
    fontSize: 40,
    zIndex: 2,
  },
  tagline: {
    color: colors.shopNavy,
    fontSize: 21,
    fontWeight: "800",
    letterSpacing: -0.3,
  },
  taglineWin: { color: colors.shopNavy, textDecorationLine: "underline", textDecorationColor: colors.shopPink },
  swoosh: {
    width: 210,
    height: 7,
    borderRadius: radii.pill,
    backgroundColor: colors.shopPink,
    transform: [{ rotate: "-2deg" }],
    marginTop: 8,
  },
  loader: { marginTop: 18 },
  skipHint: {
    color: "rgba(20,16,46,.78)",
    fontSize: 12,
    fontWeight: "700",
    marginTop: 26,
  },
}));
