import { useEffect, useState } from "react";
import { Image, StyleSheet, Text, View } from "react-native";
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
 * Item photo with a graceful placeholder when the URL is empty or the
 * image fails to load, so gallery cards never show a broken image.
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

  return (
    <Image
      accessibilityLabel={`Image of ${title}`}
      source={{ uri }}
      resizeMode="cover"
      onLoad={() => setFailed(false)}
      onError={() => setFailed(true)}
      style={[styles.image, { height }, square && { borderRadius: 0 }, style]}
    />
  );
}

const styles = themedStyles(() => StyleSheet.create({
  image: {
    width: "100%",
    borderRadius: radii.md,
    backgroundColor: colors.surfaceRaised,
  },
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
