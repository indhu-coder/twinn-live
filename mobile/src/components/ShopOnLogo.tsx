import { StyleSheet, Text, View } from "react-native";

import { colors, getThemeMode, themedStyles } from "../theme";

/**
 * ShopOn logo mark, recreated with plain views from the user's logo:
 * pink rounded square, white stylized S ribbon, pink play triangle
 * in the centre. No image asset is embedded, so it stays crisp at
 * every size (splash, login, home header, feed end card).
 */
export function ShopOnLogo({ size = 92 }: { size?: number }) {
  const capsuleW = size * 0.64;
  const capsuleH = size * 0.3;
  return (
    <View
      accessibilityLabel="ShopOn logo"
      style={[
        styles.mark,
        {
          width: size,
          height: size,
          borderRadius: size * 0.28,
          shadowRadius: size * 0.14,
        },
      ]}
    >
      {/* Gradient feel: lighter pink wash across the top-left. */}
      <View
        pointerEvents="none"
        style={[
          styles.gradientWash,
          {
            width: size * 1.5,
            height: size * 0.72,
            top: -size * 0.34,
            left: -size * 0.3,
            borderRadius: size * 0.36,
          },
        ]}
      />
      {/* White S ribbon: two diagonal capsules + centre connector. */}
      <View
        style={[
          styles.capsule,
          {
            width: capsuleW,
            height: capsuleH,
            borderRadius: capsuleH / 2,
            top: size * 0.17,
            left: size * 0.24,
          },
        ]}
      />
      <View
        style={[
          styles.capsule,
          {
            width: size * 0.4,
            height: capsuleH * 0.92,
            borderRadius: capsuleH / 2,
            top: size * 0.38,
            left: size * 0.3,
          },
        ]}
      />
      <View
        style={[
          styles.capsule,
          {
            width: capsuleW,
            height: capsuleH,
            borderRadius: capsuleH / 2,
            bottom: size * 0.17,
            left: size * 0.13,
          },
        ]}
      />
      {/* Play triangle: white outline layer behind pink fill. */}
      <View style={styles.playWrap}>
        <View
          style={{
            width: 0,
            height: 0,
            marginLeft: size * 0.05,
            borderTopWidth: size * 0.155,
            borderBottomWidth: size * 0.155,
            borderLeftWidth: size * 0.25,
            borderTopColor: "transparent",
            borderBottomColor: "transparent",
            borderLeftColor: "#ffffff",
          }}
        />
        <View
          style={{
            position: "absolute",
            width: 0,
            height: 0,
            marginLeft: size * 0.075,
            borderTopWidth: size * 0.125,
            borderBottomWidth: size * 0.125,
            borderLeftWidth: size * 0.2,
            borderTopColor: "transparent",
            borderBottomColor: "transparent",
            borderLeftColor: colors.shopPink,
          }}
        />
      </View>
    </View>
  );
}

/** Back-compat alias for earlier imports. */
export const ShopOnLogoMark = ShopOnLogo;

export function ShopOnWordmark({
  size = 44,
  onDark = null,
}: {
  size?: number;
  onDark?: boolean | null;
}) {
  return (
    <Text
      accessibilityLabel="ShopOn"
      style={{
        fontSize: size,
        fontWeight: "900",
        letterSpacing: -1,
        color: (onDark ?? getThemeMode() === "dark") ? "#ffffff" : colors.shopNavy,
      }}
    >
      Shop<Text style={{ color: colors.shopPink }}>On</Text>
    </Text>
  );
}

const styles = themedStyles(() => StyleSheet.create({
  mark: {
    backgroundColor: colors.shopPink,
    overflow: "hidden",
    shadowColor: "#111111",
    shadowOpacity: 0.2,
    shadowOffset: { width: 0, height: 6 },
    elevation: 5,
  },
  gradientWash: {
    position: "absolute",
    backgroundColor: "#ff3d68",
    opacity: 0.65,
    transform: [{ rotate: "-18deg" }],
  },
  capsule: {
    position: "absolute",
    backgroundColor: "#ffffff",
    transform: [{ rotate: "-24deg" }],
  },
  playWrap: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: "center",
    justifyContent: "center",
  },
}));
