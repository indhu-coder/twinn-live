import { createElement, useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { ImageStyle, StyleProp, ViewStyle } from "react-native";

import { colors, radii } from "../theme";

type Props = {
  imageUrl?: string | null;
  title: string;
  style?: StyleProp<ViewStyle & ImageStyle>;
  height?: number;
};

/**
 * Web item photo: a native <img> instead of RN Image.
 *
 * Some product-photo CDNs (Unsplash and friends) serve hotlink
 * protection / referrer checks that can make RN Web's Image fail or
 * render blank even though the URL is fine. A plain <img> with
 * referrerPolicy="no-referrer" loads those URLs reliably, and its
 * onError only fires on a true load failure, so the placeholder
 * below means the image really is missing — never a false fallback.
 * The placeholder always shows the product title, never a blank box.
 */
export function ItemImage({ imageUrl, title, style, height = 140 }: Props) {
  const [failed, setFailed] = useState(false);
  const uri = imageUrl?.trim() ? imageUrl.trim() : null;

  useEffect(() => {
    setFailed(false);
  }, [uri]);

  if (!uri || failed) {
    return (
      <View
        accessibilityLabel={`No image for ${title}`}
        style={[styles.placeholder, { height }, style]}
      >
        <Text style={styles.placeholderMark}>TWINN LIVE</Text>
        <Text numberOfLines={2} style={styles.placeholderTitle}>
          {title}
        </Text>
        <Text style={styles.placeholderHint}>No image yet</Text>
      </View>
    );
  }

  return createElement("img", {
    src: uri,
    alt: `Image of ${title}`,
    loading: "eager",
    decoding: "async",
    referrerPolicy: "no-referrer",
    onLoad: () => setFailed(false),
    onError: () => setFailed(true),
    style: {
      width: "100%",
      height,
      objectFit: "cover",
      display: "block",
      borderRadius: radii.md,
      backgroundColor: colors.surfaceRaised,
    },
  });
}

const styles = StyleSheet.create({
  placeholder: {
    width: "100%",
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.yellowSoft,
    alignItems: "center",
    justifyContent: "center",
    padding: 12,
    gap: 4,
  },
  placeholderMark: {
    color: colors.warning,
    fontSize: 11,
    fontWeight: "900",
    letterSpacing: 2,
  },
  placeholderTitle: {
    color: colors.text,
    fontSize: 15,
    fontWeight: "800",
    textAlign: "center",
  },
  placeholderHint: { color: colors.muted, fontSize: 12 },
});
