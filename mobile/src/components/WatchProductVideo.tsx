import { createElement, useState } from "react";
import {
  Image,
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";

import { colors, radii, spacing, themedStyles } from "../theme";
import {
  parseYouTubeVideoId,
  youtubeEmbedUrl,
  youtubeThumbnailUrl,
  youtubeWatchUrl,
} from "../youtube";

/**
 * Recorded product video (seller's YouTube link). Thumbnail + play
 * first — never autoplay. Web plays inline in a youtube-nocookie
 * iframe after tap; native opens the YouTube link (no WebView dep).
 * Clearly labelled recorded so it never reads as the live camera.
 */
export function WatchProductVideo({
  youtubeUrl,
  compact = false,
}: {
  youtubeUrl?: string | null;
  compact?: boolean;
}) {
  const [playing, setPlaying] = useState(false);
  const videoId = youtubeUrl ? parseYouTubeVideoId(youtubeUrl) : null;
  if (!videoId) return null;

  if (playing && Platform.OS === "web") {
    return (
      <View style={styles.box}>
        <Text style={styles.label}>Recorded product video</Text>
        {createElement("iframe", {
          src: `${youtubeEmbedUrl(videoId)}&autoplay=1`,
          title: "Recorded product video",
          allow:
            "accelerometer; encrypted-media; picture-in-picture; fullscreen",
          allowFullScreen: true,
          style: {
            width: "100%",
            aspectRatio: "16 / 9",
            border: 0,
            borderRadius: 12,
            backgroundColor: "#000",
          },
        })}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close product video"
          onPress={() => setPlaying(false)}
          style={({ pressed }) => [styles.close, pressed && styles.pressed]}
        >
          <Text style={styles.closeText}>Close video</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Watch product video (recorded)"
      onPress={() => {
        if (Platform.OS === "web") setPlaying(true);
        else void Linking.openURL(youtubeWatchUrl(videoId));
      }}
      style={({ pressed }) => [
        styles.thumbWrap,
        compact && styles.thumbWrapCompact,
        pressed && styles.pressed,
      ]}
    >
      <Image
        source={{ uri: youtubeThumbnailUrl(videoId) }}
        style={styles.thumb}
        resizeMode="cover"
      />
      <View style={styles.playBadge}>
        <Text style={styles.playIcon}>▶</Text>
      </View>
      <View style={styles.captionBar}>
        <Text numberOfLines={1} style={styles.caption}>
          Watch product video · recorded
        </Text>
      </View>
    </Pressable>
  );
}

const styles = themedStyles(() =>
  StyleSheet.create({
    box: { gap: 6 },
    label: { color: colors.muted, fontSize: 11, fontWeight: "700" },
    close: {
      minHeight: 40,
      justifyContent: "center",
      alignItems: "center",
      borderRadius: radii.pill,
      borderWidth: 1,
      borderColor: colors.borderStrong,
      backgroundColor: colors.surface,
    },
    closeText: { color: colors.text, fontWeight: "700", fontSize: 12 },
    thumbWrap: {
      width: "100%",
      aspectRatio: 16 / 9,
      borderRadius: radii.md,
      overflow: "hidden",
      backgroundColor: "#000",
      justifyContent: "center",
      alignItems: "center",
    },
    thumbWrapCompact: { aspectRatio: 16 / 7 },
    thumb: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0 },
    playBadge: {
      width: 52,
      height: 52,
      borderRadius: 26,
      backgroundColor: "rgba(0,0,0,0.65)",
      justifyContent: "center",
      alignItems: "center",
    },
    playIcon: { color: "#fff", fontSize: 20, fontWeight: "800" },
    captionBar: {
      position: "absolute",
      left: 0,
      right: 0,
      bottom: 0,
      paddingHorizontal: spacing.sm,
      paddingVertical: 6,
      backgroundColor: "rgba(0,0,0,0.65)",
    },
    caption: { color: "#fff", fontSize: 11, fontWeight: "700" },
    pressed: { opacity: 0.8 },
  }),
);
