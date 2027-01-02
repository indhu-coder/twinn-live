import { Image, StyleSheet, Text, View } from "react-native";

import { colors, radii } from "../theme";

/** Phone: the real Anam avatar video plays on web (JS SDK);
 * here buyers see the avatar poster + captions. No cartoon. */
export type AnamTalkRequest = { key: string; text: string } | null;

export function AnamVideo({
  posterUrl,
}: {
  authToken: string;
  showId?: string;
  purpose: "preview" | "view";
  active: boolean;
  talkRequest: AnamTalkRequest;
  voiceOff?: boolean;
  posterUrl?: string;
  onEnded?: (reason: string) => void;
}) {
  return (
    <View style={styles.wrap}>
      {posterUrl ? (
        <Image
          source={{ uri: posterUrl }}
          style={styles.poster}
          resizeMode="cover"
        />
      ) : null}
      <View style={styles.messageBox} pointerEvents="none">
        <Text style={styles.messageText}>
          Real AI avatar is presenting — video plays on web, captions
          below on phone.
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    overflow: "hidden",
    backgroundColor: "#141016",
  },
  poster: { width: "100%", height: "100%" },
  messageBox: {
    position: "absolute",
    top: "38%",
    alignSelf: "center",
    maxWidth: "84%",
    backgroundColor: "rgba(10,10,14,.82)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,.3)",
    borderRadius: radii.md,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  messageText: {
    color: "#ffffff",
    fontSize: 12,
    lineHeight: 17,
    fontWeight: "700",
    textAlign: "center",
  },
});
