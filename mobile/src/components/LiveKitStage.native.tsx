import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
// Order matters: registerGlobals() must run BEFORE livekit-client
// is evaluated and before any Room is created. Static imports are
// hoisted, so use sequential requires in this lazily-loaded module.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const livekitRN = require("@livekit/react-native") as typeof import("@livekit/react-native");
const { AudioSession, LiveKitRoom, VideoTrack, isTrackReference, useLocalParticipant, useTracks } = livekitRN;
livekitRN.registerGlobals();
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { Track } = require("livekit-client") as typeof import("livekit-client");

import { colors, radii, spacing, themedStyles } from "../theme";
import { friendlyLiveVideoError, isIntentionalMediaStop } from "../livekitDiagnostics";

/**
 * Native LiveKit stage. This module is ONLY loaded via dynamic
 * import() after an explicit user tap (seller "Allow camera & go
 * live" / buyer "Watch seller video"). Importing
 * @livekit/react-native at live-room mount crashed the whole app
 * on CMF Phone 1 / Android 16 for both roles, so nothing in the
 * live feed/room import graph may statically import this file.
 */

function RoomVideoView({ fallback, isHost, setupMode }: { fallback?: ReactNode; isHost: boolean; setupMode?: boolean }) {
  const tracks = useTracks([Track.Source.Camera]);
  const allRefs = tracks.filter((t) => isTrackReference(t) && Boolean(t.publication?.track));
  // Muted/unpublished camera = paused: show product fallback, never
  // a frozen/black frame.
  const refs = allRefs.filter((t) => !t.publication?.isMuted);
  const cameraPaused = refs.length === 0 && allRefs.length > 0;
  const cameraTrack =
    refs.find((ref) => ref.participant.isLocal === isHost) ??
    refs.find((ref) => !ref.participant.isLocal) ??
    refs[0];
  return cameraTrack ? (
    <VideoTrack trackRef={cameraTrack} style={styles.video} objectFit="cover" />
  ) : (
    <View style={styles.videoFallback}>
      {fallback}
      <Text style={styles.fallbackText}>
        {cameraPaused
          ? isHost
            ? "Camera off — buyers see the product."
            : "Seller camera is paused — showing the product."
          : isHost
            ? "Connecting camera… buyers see you once publishing starts."
            : "Seller camera isn't live yet — showing the product. It appears automatically when the seller goes live with camera."}
      </Text>
    </View>
  );
}

function HostControls({ setupMode }: { setupMode?: boolean }) {
  const { localParticipant, isCameraEnabled, isMicrophoneEnabled } = useLocalParticipant();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const toggle = async (kind: "camera" | "mic") => {
    if (busy) return;
    setBusy(true);
    try {
      if (kind === "camera") await localParticipant.setCameraEnabled(!isCameraEnabled);
      else await localParticipant.setMicrophoneEnabled(!isMicrophoneEnabled);
      setNote("");
    } catch (reason) {
      // Intentional off during pending publication: not an error.
      if (isIntentionalMediaStop(reason)) setNote("");
      else {
        console.warn("[ShopOn LiveKit] toggle failed", reason);
        setNote(kind === "camera" ? "Camera could not switch. Try again." : "Microphone could not switch. Try again.");
      }
    } finally { setBusy(false); }
  };
  const liveLabel = isCameraEnabled
    ? "● Live to buyers — camera publishing"
    : isMicrophoneEnabled
      ? "● Live audio to buyers — camera off, buyers see the product"
      : "Connected — camera and microphone off, buyers see the product";
  if (!setupMode) {
    return (
      <View style={styles.compactControls}>
        <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy }} disabled={busy} accessibilityLabel={isMicrophoneEnabled ? "Mute microphone" : "Unmute microphone"} style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]} onPress={() => void toggle("mic")}>
          <Text style={styles.iconText}>{isMicrophoneEnabled ? "🎤" : "🔇"}</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy }} disabled={busy} accessibilityLabel={isCameraEnabled ? "Turn camera off" : "Turn camera on"} style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]} onPress={() => void toggle("camera")}>
          <Text style={styles.iconText}>{isCameraEnabled ? "📷" : "🚫"}</Text>
        </Pressable>
        <Text style={isCameraEnabled || isMicrophoneEnabled ? styles.compactLive : styles.compactOff}>{liveLabel}</Text>
        {note ? <Text style={styles.compactOff}>{note}</Text> : null}
      </View>
    );
  }
  return (
    <View style={styles.streamControls}>
      <Text style={styles.streamStatus}>{liveLabel}{isMicrophoneEnabled ? " · Mic on" : " · Mic muted"}</Text>
      {note ? <Text style={styles.streamStatus}>{note}</Text> : null}
      <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy }} disabled={busy} accessibilityLabel={isCameraEnabled ? "Turn camera off" : "Turn camera on"} style={({ pressed }) => [styles.streamButton, pressed && styles.pressed]} onPress={() => void toggle("camera")}>
        <Text style={styles.streamButtonText}>{isCameraEnabled ? "Turn camera off" : "Turn camera on"}</Text>
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy }} disabled={busy} accessibilityLabel={isMicrophoneEnabled ? "Mute microphone" : "Unmute microphone"} style={({ pressed }) => [styles.streamButton, pressed && styles.pressed]} onPress={() => void toggle("mic")}>
        <Text style={styles.streamButtonText}>{isMicrophoneEnabled ? "Mute microphone" : "Unmute microphone"}</Text>
      </Pressable>
    </View>
  );
}

export type LiveKitStageProps = {
  serverUrl: string;
  token: string;
  role: "host" | "viewer";
  setupMode?: boolean;
  micGranted?: boolean;
  fallback?: ReactNode;
  onStatus: (message: string) => void;
};

export default function LiveKitStage({ serverUrl, token, role, setupMode, micGranted = true, fallback, onStatus }: LiveKitStageProps) {
  const [audioReady, setAudioReady] = useState(role !== "host");
  useEffect(() => {
    if (role !== "host") return;
    let cancelled = false;
    void AudioSession.startAudioSession()
      .catch((e) => console.warn("[ShopOn] audio session", e))
      .finally(() => { if (!cancelled) setAudioReady(true); });
    return () => {
      cancelled = true;
      void AudioSession.stopAudioSession().catch(() => undefined);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [role]);

  if (!audioReady) {
    return (
      <View style={styles.videoFallback}>
        {fallback}
        <Text style={styles.fallbackText}>Starting camera…</Text>
      </View>
    );
  }

  return (
    <LiveKitRoom
      serverUrl={serverUrl}
      token={token}
      connect
      audio={role === "host" && micGranted}
      video={role === "host"}
      onConnected={() => onStatus("")}
      onDisconnected={() => onStatus("Live video disconnected — showing the product. Bidding still works.")}
      onError={(error) => {
        if (isIntentionalMediaStop(error)) return;
        console.warn("[ShopOn LiveKit] room error", error);
        onStatus(friendlyLiveVideoError(error));
      }}
      onMediaDeviceFailure={() => onStatus("Camera/microphone permission denied or no device. Allow access in system Settings for ShopOn, then retry.")}
    >
      <RoomVideoView fallback={fallback} isHost={role === "host"} setupMode={setupMode} />
      {role === "host" ? <HostControls setupMode={setupMode} /> : null}
    </LiveKitRoom>
  );
}

const styles = themedStyles(() => StyleSheet.create({
  video: { position: "absolute", width: "100%", height: "100%" },
  videoFallback: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: colors.liveBackground },
  fallbackText: { position: "absolute", top: 210, left: 24, right: 76, color: colors.liveText, fontSize: 12, fontWeight: "700", textShadowColor: "rgba(0,0,0,.85)", textShadowRadius: 4 },
  streamControls: { position: "absolute", bottom: 258, left: spacing.md, right: 76, zIndex: 25, gap: 8, maxWidth: 320, backgroundColor: "rgba(8,8,10,.72)", borderWidth: 1, borderColor: colors.liveBorder, borderRadius: radii.md, padding: 8 },
  compactControls: { position: "absolute", top: 204, left: spacing.md, zIndex: 25, flexDirection: "row", alignItems: "center", gap: 6 },
  iconButton: { width: 36, height: 36, borderRadius: 18, backgroundColor: "rgba(8,8,10,.72)", borderWidth: 1, borderColor: colors.liveBorder, alignItems: "center", justifyContent: "center" },
  iconText: { fontSize: 15 },
  compactLive: { color: "#4ade80", fontWeight: "700", fontSize: 11, textShadowColor: "rgba(0,0,0,.85)", textShadowRadius: 3 },
  compactOff: { color: colors.liveText, fontWeight: "700", fontSize: 11, textShadowColor: "rgba(0,0,0,.85)", textShadowRadius: 3 },
  streamStatus: { color: colors.liveText, fontWeight: "700", fontSize: 11, backgroundColor: colors.liveOverlay, borderRadius: radii.sm, paddingHorizontal: 8, paddingVertical: 5, overflow: "hidden" },
  streamButton: { minHeight: 44, borderRadius: radii.pill, backgroundColor: colors.liveOverlay, borderWidth: 1, borderColor: colors.liveBorder, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.md },
  streamButtonText: { color: colors.liveText, fontWeight: "700", fontSize: 12 },
  pressed: { opacity: 0.72 },
}));
