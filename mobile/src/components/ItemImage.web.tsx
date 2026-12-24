import { createElement, useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { ImageStyle, StyleProp, ViewStyle } from "react-native";

import { getApiBaseUrl } from "../api";
import { colors, radii, themedStyles } from "../theme";

type Props = {
  imageUrl?: string | null;
  title: string;
  style?: StyleProp<ViewStyle & ImageStyle>;
  height?: number;
  /** Full-bleed stage image: square corners, edge to edge. */
  square?: boolean;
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
export function ItemImage({ imageUrl, title, style, height = 140, square = false }: Props) {
  const [failed, setFailed] = useState(false);
  const raw = imageUrl?.trim() ? imageUrl.trim() : null;
  const uri = raw?.startsWith("/") ? `${getApiBaseUrl()}${raw}` : raw;

  useEffect(() => {
    setFailed(false);
  }, [uri]);

  if (!uri || failed) {
    return (
      <View
        accessibilityLabel={`No image for ${title}`}
        style={[styles.placeholder, { height }, square && { borderRadius: 0, borderWidth: 0 }, style]}
      >
        <Text style={styles.placeholderMark}>SHOPON</Text>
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
      borderRadius: square ? 0 : radii.md,
      backgroundColor: colors.surfaceRaised,
    },
  });
}

const styles = themedStyles(() => StyleSheet.create({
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
    fontWeight: "700",
    letterSpacing: 2,
  },
  placeholderTitle: {
    color: colors.text,
    fontSize: 12,
    fontWeight: "700",
    textAlign: "center",
  },
  placeholderHint: { color: colors.muted, fontSize: 11 },
}));
