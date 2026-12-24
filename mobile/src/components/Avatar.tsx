import { useEffect, useState } from "react";
import { Image, StyleSheet, Text, View } from "react-native";

import { getApiBaseUrl } from "../api";
import { colors, themedStyles } from "../theme";

/** Resolve an avatar URL: uploaded pictures are stored as
 * /uploads/avatars/... on the API host; external URLs pass through. */
export function resolveAvatarUrl(url?: string | null): string | null {
  if (!url) return null;
  if (url.startsWith("/")) return `${getApiBaseUrl()}${url}`;
  return url;
}

const FALLBACK_COLORS = [
  colors.shopPink,
  "#7c3aed",
  "#0e7490",
  "#b45309",
  "#15803d",
  "#be185d",
];

/**
 * Profile picture with initials fallback. Seller and buyer pictures
 * show everywhere through this one component; a missing/broken image
 * falls back to a coloured initial circle, never a blank hole.
 */
export function Avatar({
  name,
  avatarUrl,
  size = 36,
  yellowFallback = false,
}: {
  name?: string | null;
  avatarUrl?: string | null;
  size?: number;
  /** Account/profile header: brand-yellow initial instead of a hashed colour. */
  yellowFallback?: boolean;
}) {
  const resolved = resolveAvatarUrl(avatarUrl);
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [resolved]);
  const label = (name || "?").trim();
  const initial = (label.charAt(0) || "?").toUpperCase();
  const colorIndex =
    [...label].reduce((sum, char) => sum + char.charCodeAt(0), 0) %
    FALLBACK_COLORS.length;
  const radius = size / 2;
  if (resolved && !failed) {
    return (
      <Image
        accessibilityLabel={`${label} profile picture`}
        source={{ uri: resolved }}
        onError={() => setFailed(true)}
        style={{ width: size, height: size, borderRadius: radius }}
      />
    );
  }
  return (
    <View
      accessibilityLabel={`${label} profile picture`}
      style={[
        styles.fallback,
        {
          width: size,
          height: size,
          borderRadius: radius,
          backgroundColor: yellowFallback ? colors.yellow : FALLBACK_COLORS[colorIndex],
        },
      ]}
    >
      <Text
        style={[
          styles.initial,
          yellowFallback && { color: colors.onYellow },
          { fontSize: Math.max(10, Math.round(size * 0.42)) },
        ]}
      >
        {initial}
      </Text>
    </View>
  );
}

const styles = themedStyles(() => StyleSheet.create({
  fallback: { alignItems: "center", justifyContent: "center", overflow: "hidden" },
  initial: { color: colors.onAccent, fontWeight: "700" },
}));
