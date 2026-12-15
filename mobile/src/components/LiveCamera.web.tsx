import { createElement, useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import {
  Room,
  RoomEvent,
  Track,
  createLocalTracks,
} from "livekit-client";
import type { LocalTrack, RemoteTrack } from "livekit-client";

import { getApiBaseUrl } from "../api";
import { colors, radii, spacing } from "../theme";

type Props = {
  /** Resolved show UUID (never the demo-show slug). */
  showId: string;
  authToken: string;
  /** True only for the seller who owns this show. */
  isHost: boolean;
  /** Product-image preview shown when no camera video is on screen. */
  fallback: ReactNode;
};

type HostState =
  | "off"
  | "starting"
  | "preview"
  | "connecting"
  | "live"
  | "error";

type RoomToken = {
  server_url: string;
  token: string;
  room: string;
  role: "host" | "viewer";
  can_publish: boolean;
};

async function fetchRoomToken(
  showId: string,
  authToken: string,
): Promise<RoomToken> {
  const response = await fetch(
    `${getApiBaseUrl()}/api/shows/${showId}/token`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${authToken}` },
    },
  );
  const body = (await response.json().catch(() => null)) as
    | (RoomToken & { detail?: string })
    | null;
  if (!response.ok || !body?.token || !body.server_url) {
    throw new Error(
      body?.detail ??
        "Could not get a live-room token. Is FastAPI running with LiveKit configured?",
    );
  }
  return body;
}

function friendlyCameraError(reason: unknown): string {
  const name =
    reason && typeof reason === "object" && "name" in reason
      ? String((reason as { name: unknown }).name)
      : "";
  if (name === "NotAllowedError" || name === "SecurityError") {
    return "Camera/microphone permission was denied. Allow access in the browser address bar, then tap Start camera again.";
  }
  if (name === "NotFoundError" || name === "OverconstrainedError") {
    return "No camera or microphone was found on this device.";
  }
  if (name === "NotReadableError") {
    return "The camera is busy in another app or tab. Close it there, then try again.";
  }
  return reason instanceof Error ? reason.message : "Camera could not start.";
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string) {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error(message)), ms),
    ),
  ]);
}

/**
 * Web live camera.
 *
 * Seller (host): Product image / My camera toggle, product image
 * by default. Camera starts only on an explicit tap: local preview first, then
 * "Go live with camera" publishes camera+mic to the show's LiveKit
 * room. If LiveKit is unreachable the preview stays and the status
 * says buyers can't see it yet, with the reason.
 *
 * Buyer (viewer): connects subscribe-only to the same room (no
 * camera/mic request, ever) and renders the seller video when a
 * track arrives; otherwise the product-image fallback shows.
 */
export function LiveCamera({ showId, authToken, isHost, fallback }: Props) {
  const [mode, setMode] = useState<"product" | "camera">(
    isHost ? "product" : "camera",
  );
  const [hostState, setHostState] = useState<HostState>("off");
  const [status, setStatus] = useState("");
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(true);
  const [hasRemoteVideo, setHasRemoteVideo] = useState(false);
  const [viewerStatus, setViewerStatus] = useState("");

  const roomRef = useRef<Room | null>(null);
  const localTracksRef = useRef<LocalTrack[]>([]);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const remoteVideoTrackRef = useRef<RemoteTrack | null>(null);
  const mountedRef = useRef(true);

  const localVideoTrack = () =>
    localTracksRef.current.find((track) => track.kind === Track.Kind.Video);
  const localAudioTrack = () =>
    localTracksRef.current.find((track) => track.kind === Track.Kind.Audio);

  const attachLocalPreview = useCallback(() => {
    const element = videoRef.current;
    const track = localVideoTrack();
    if (element && track) {
      track.attach(element);
      element.muted = true;
      void element.play().catch(() => undefined);
    }
  }, []);

  const attachRemoteVideo = useCallback(() => {
    const element = videoRef.current;
    const track = remoteVideoTrackRef.current;
    if (element && track) {
      track.attach(element);
      element.muted = true;
      void element.play().catch(() => undefined);
    }
  }, []);

  const stopEverything = useCallback(async () => {
    const room = roomRef.current;
    roomRef.current = null;
    if (room) {
      try {
        await room.disconnect();
      } catch {
        // Already disconnected; local cleanup below still runs.
      }
    }
    localTracksRef.current.forEach((track) => {
      track.detach();
      track.stop();
    });
    localTracksRef.current = [];
    remoteVideoTrackRef.current?.detach();
    remoteVideoTrackRef.current = null;
  }, []);

  // Stop camera/mic and leave the room on unmount — never leave a
  // publishing camera behind when the seller navigates away.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      void stopEverything();
    };
  }, [stopEverything]);

  // Re-attach whenever the <video> element (re)mounts in camera mode.
  useEffect(() => {
    if (!isHost) return;
    if (mode === "camera" && (hostState === "preview" || hostState === "live" || hostState === "connecting" || hostState === "error")) {
      attachLocalPreview();
    }
  }, [attachLocalPreview, hostState, isHost, mode]);

  useEffect(() => {
    if (!isHost && hasRemoteVideo && mode === "camera") attachRemoteVideo();
  }, [attachRemoteVideo, hasRemoteVideo, isHost, mode]);

  const startPreview = async () => {
    setMode("camera");
    if (localTracksRef.current.length > 0) {
      attachLocalPreview();
      return;
    }
    setHostState("starting");
    setStatus("Asking for camera and microphone…");
    try {
      const tracks = await createLocalTracks({ audio: true, video: true });
      if (!mountedRef.current) {
        tracks.forEach((track) => track.stop());
        return;
      }
      localTracksRef.current = tracks;
      setMicOn(true);
      setCamOn(true);
      setHostState("preview");
      setStatus(
        "Preview only — buyers can't see you yet. Tap Go live with camera to publish.",
      );
      // Element may mount after this state change; effect re-attaches.
      setTimeout(attachLocalPreview, 0);
    } catch (reason) {
      setHostState("error");
      setStatus(friendlyCameraError(reason));
    }
  };

  const goLiveWithCamera = async () => {
    if (!showId || !authToken) {
      setHostState("error");
      setStatus("Log in as the seller and open the show before going live.");
      return;
    }
    setHostState("connecting");
    setStatus("Connecting to the live room…");
    try {
      const roomToken = await fetchRoomToken(showId, authToken);
      if (!roomToken.can_publish) {
        throw new Error(
          "This account is not the host of this show, so it cannot publish camera.",
        );
      }
      const room = new Room({ adaptiveStream: true, dynacast: true });
      room.on(RoomEvent.Disconnected, () => {
        if (!mountedRef.current) return;
        setHostState((current) =>
          current === "live" ? "preview" : current,
        );
        setStatus(
          "Disconnected from the live room — preview only, buyers can't see you. Tap Go live with camera to reconnect.",
        );
      });
      await withTimeout(
        room.connect(roomToken.server_url, roomToken.token),
        12000,
        `LiveKit server unreachable at ${roomToken.server_url}. Is livekit-server running on port 7880? Your preview stays local until it connects.`,
      );
      roomRef.current = room;
      for (const track of localTracksRef.current) {
        await room.localParticipant.publishTrack(track);
      }
      if (!mountedRef.current) {
        await stopEverything();
        return;
      }
      setHostState("live");
      setStatus("● Live to buyers — your camera and microphone are publishing.");
      attachLocalPreview();
    } catch (reason) {
      const room = roomRef.current;
      roomRef.current = null;
      if (room) void room.disconnect().catch(() => undefined);
      setHostState(localTracksRef.current.length > 0 ? "preview" : "error");
      setStatus(
        `Buyers can't see your camera yet. ${
          reason instanceof Error ? reason.message : "Live connection failed."
        }`,
      );
      attachLocalPreview();
    }
  };

  const toggleMic = async () => {
    const track = localAudioTrack();
    if (!track) return;
    if (micOn) await track.mute();
    else await track.unmute();
    setMicOn(!micOn);
  };

  const toggleCam = async () => {
    const track = localVideoTrack();
    if (!track) return;
    if (camOn) await track.mute();
    else await track.unmute();
    setCamOn(!camOn);
    if (!camOn) setTimeout(attachLocalPreview, 0);
  };

  const stopCamera = async () => {
    await stopEverything();
    setHostState("off");
    setMode("product");
    setStatus("Camera off — showing the product image.");
  };

  // Buyer viewer connection: subscribe-only, no device request.
  useEffect(() => {
    if (isHost || !showId || !authToken) return;
    let cancelled = false;
    const room = new Room({ adaptiveStream: true });
    roomRef.current = room;

    const onSubscribed = (track: RemoteTrack) => {
      if (cancelled) return;
      if (track.kind === Track.Kind.Video) {
        remoteVideoTrackRef.current = track;
        setHasRemoteVideo(true);
        setViewerStatus("Seller camera is live.");
        setTimeout(attachRemoteVideo, 0);
      } else if (track.kind === Track.Kind.Audio && audioRef.current) {
        track.attach(audioRef.current);
        void audioRef.current.play().catch(() => undefined);
      }
    };
    const onUnsubscribed = (track: RemoteTrack) => {
      track.detach();
      if (track === remoteVideoTrackRef.current) {
        remoteVideoTrackRef.current = null;
        if (!cancelled) {
          setHasRemoteVideo(false);
          setViewerStatus("Seller camera stopped — showing the product.");
        }
      }
    };
    room.on(RoomEvent.TrackSubscribed, onSubscribed);
    room.on(RoomEvent.TrackUnsubscribed, onUnsubscribed);
    room.on(RoomEvent.Disconnected, () => {
      if (!cancelled) {
        setHasRemoteVideo(false);
        setViewerStatus("Live video disconnected — showing the product.");
      }
    });

    setViewerStatus("Connecting to seller video…");
    void (async () => {
      try {
        const roomToken = await fetchRoomToken(showId, authToken);
        await withTimeout(
          room.connect(roomToken.server_url, roomToken.token),
          12000,
          "LiveKit server unreachable",
        );
        if (cancelled) return;
        // Tracks already publishing when we joined.
        room.remoteParticipants.forEach((participant) => {
          participant.trackPublications.forEach((publication) => {
            if (publication.track && publication.isSubscribed) {
              onSubscribed(publication.track as RemoteTrack);
            }
          });
        });
        if (!remoteVideoTrackRef.current) {
          setViewerStatus(
            "Seller camera isn't on yet — showing the product. It will appear here when the seller goes live with camera.",
          );
        }
      } catch {
        if (!cancelled) {
          setViewerStatus(
            "Seller video unavailable (LiveKit unreachable) — showing the product. Bidding still works.",
          );
        }
      }
    })();

    return () => {
      cancelled = true;
      room.removeAllListeners();
      void room.disconnect().catch(() => undefined);
      if (roomRef.current === room) roomRef.current = null;
      remoteVideoTrackRef.current = null;
      setHasRemoteVideo(false);
    };
  }, [attachRemoteVideo, authToken, isHost, showId]);

  const showHostVideo =
    isHost && mode === "camera" && hostState !== "off" && hostState !== "starting";
  const showVideo =
    mode === "camera" && (isHost ? showHostVideo : hasRemoteVideo);

  const videoElement = createElement("video", {
    ref: videoRef,
    autoPlay: true,
    muted: true,
    playsInline: true,
    style: {
      width: "100%",
      height: 260,
      objectFit: "cover",
      borderRadius: 16,
      backgroundColor: "#111111",
      display: showVideo ? "block" : "none",
      transform: isHost ? "scaleX(-1)" : undefined,
    },
  });
  const audioElement = createElement("audio", {
    ref: audioRef,
    autoPlay: true,
    style: { display: "none" },
  });

  return (
    <View style={styles.wrap}>
      {showVideo ? null : fallback}
      {videoElement}
      {!isHost && mode === "camera" ? audioElement : null}

      {isHost ? (
        <>
          <View style={styles.toggleRow} accessibilityRole="tablist">
            {(
              [
                ["product", "Product image"],
                ["camera", "My camera"],
              ] as const
            ).map(([key, label]) => {
              const selected = mode === key;
              return (
                <Pressable
                  key={key}
                  accessibilityRole="tab"
                  accessibilityLabel={label}
                  accessibilityState={{ selected }}
                  onPress={() => {
                    setMode(key);
                    if (key === "camera") void startPreview();
                  }}
                  style={({ pressed }) => [
                    styles.toggle,
                    selected && styles.toggleSelected,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text
                    style={[
                      styles.toggleText,
                      selected && styles.toggleTextSelected,
                    ]}
                  >
                    {label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Text
            accessibilityRole="alert"
            style={[
              styles.status,
              hostState === "live" && styles.statusLive,
              hostState === "error" && styles.statusError,
            ]}
          >
            {hostState === "off"
              ? "Camera off. Tap My camera for a preview — nothing is shared until you go live."
              : status}
          </Text>

          <View style={styles.controls}>
            {hostState === "off" || hostState === "error" ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Start camera preview"
                onPress={() => void startPreview()}
                style={({ pressed }) => [styles.yellowButton, pressed && styles.pressed]}
              >
                <Text style={styles.yellowButtonText}>Start camera</Text>
              </Pressable>
            ) : null}
            {hostState === "preview" ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Go live with camera"
                onPress={() => void goLiveWithCamera()}
                style={({ pressed }) => [styles.liveButton, pressed && styles.pressed]}
              >
                <Text style={styles.liveButtonText}>● Go live with camera</Text>
              </Pressable>
            ) : null}
            {hostState === "connecting" || hostState === "starting" ? (
              <Text style={styles.status}>
                {hostState === "starting" ? "Starting camera…" : "Connecting…"}
              </Text>
            ) : null}
            {hostState === "preview" || hostState === "live" ? (
              <>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={micOn ? "Mute microphone" : "Unmute microphone"}
                  onPress={() => void toggleMic()}
                  style={({ pressed }) => [styles.controlButton, pressed && styles.pressed]}
                >
                  <Text style={styles.controlText}>{micOn ? "Mute mic" : "Unmute mic"}</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={camOn ? "Turn camera off" : "Turn camera on"}
                  onPress={() => void toggleCam()}
                  style={({ pressed }) => [styles.controlButton, pressed && styles.pressed]}
                >
                  <Text style={styles.controlText}>
                    {camOn ? "Camera off" : "Camera on"}
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Stop camera and disconnect"
                  onPress={() => void stopCamera()}
                  style={({ pressed }) => [styles.stopButton, pressed && styles.pressed]}
                >
                  <Text style={styles.stopText}>Stop</Text>
                </Pressable>
              </>
            ) : null}
          </View>
        </>
      ) : (
        <>
          <View style={styles.toggleRow} accessibilityRole="tablist">
            {(
              [
                ["product", "Product image"],
                ["camera", "Seller camera"],
              ] as const
            ).map(([key, label]) => {
              const selected = mode === key;
              return (
                <Pressable
                  key={key}
                  accessibilityRole="tab"
                  accessibilityLabel={label}
                  accessibilityState={{ selected }}
                  onPress={() => setMode(key)}
                  style={({ pressed }) => [
                    styles.toggle,
                    selected && styles.toggleSelected,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text
                    style={[
                      styles.toggleText,
                      selected && styles.toggleTextSelected,
                    ]}
                  >
                    {label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          {viewerStatus ? (
            <Text style={styles.status}>
              {mode === "product" && hasRemoteVideo
                ? "Seller camera is live — tap Seller camera to watch."
                : viewerStatus}
            </Text>
          ) : null}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.sm },
  toggleRow: {
    flexDirection: "row",
    backgroundColor: colors.surfaceRaised,
    borderRadius: radii.pill,
    padding: 4,
    gap: 4,
  },
  toggle: {
    flex: 1,
    minHeight: 42,
    borderRadius: radii.pill,
    alignItems: "center",
    justifyContent: "center",
  },
  toggleSelected: { backgroundColor: colors.text },
  toggleText: { color: colors.muted, fontWeight: "800" },
  toggleTextSelected: { color: colors.onAccent, fontWeight: "900" },
  status: { color: colors.muted, fontSize: 13, fontWeight: "700", lineHeight: 18 },
  statusLive: { color: colors.live, fontWeight: "900" },
  statusError: { color: colors.danger },
  controls: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.sm,
    alignItems: "center",
  },
  yellowButton: {
    minHeight: 48,
    borderRadius: radii.pill,
    backgroundColor: colors.yellow,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.lg,
  },
  yellowButtonText: { color: colors.onYellow, fontWeight: "900" },
  liveButton: {
    minHeight: 48,
    borderRadius: radii.pill,
    backgroundColor: colors.live,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.lg,
  },
  liveButtonText: { color: colors.onAccent, fontWeight: "900" },
  controlButton: {
    minHeight: 44,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.md,
  },
  controlText: { color: colors.text, fontWeight: "800", fontSize: 13 },
  stopButton: {
    minHeight: 44,
    borderRadius: radii.pill,
    backgroundColor: colors.text,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.md,
  },
  stopText: { color: colors.onAccent, fontWeight: "900", fontSize: 13 },
  pressed: { opacity: 0.75 },
});
