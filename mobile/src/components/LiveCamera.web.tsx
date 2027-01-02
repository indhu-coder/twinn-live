import { createElement, useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Room, RoomEvent, Track, createLocalTracks } from "livekit-client";
import type {
  LocalTrack,
  RemoteParticipant,
  RemoteTrack,
  RemoteTrackPublication,
} from "livekit-client";

import { getApiBaseUrl } from "../api";
import {
  friendlyLiveVideoError,
  isIntentionalMediaStop,
  liveKitDiagnostics,
  type LiveKitDiagnostics,
} from "../livekitDiagnostics";
import { colors, radii, spacing, themedStyles } from "../theme";

type Props = {
  /** Resolved show UUID (never the demo-show slug). */
  showId: string;
  authToken: string;
  /** True only for the seller who owns this show. Parent must mount
   * this only once the role is known, keyed by show+role. */
  isHost: boolean;
  /** Product-image preview shown when no camera video is on screen. */
  fallback: ReactNode;
  /** Stage height for the immersive black live room. Controls are
   * overlaid on the stage, so the component is exactly this tall —
   * in feed mode nothing is pushed below the fold. */
  height?: number;
  /** Seller camera SETUP (Product/My camera toggle, Allow camera &
   * go live, Preview only) is shown only while this is true: host
   * only, before the show goes live. During the live auction the
   * host gets compact icon controls only, and buyers never see any
   * camera tiles/options. */
  setupMode?: boolean;
  /** Seller picked AI Avatar in setup toggle. */
  onAvatarMode?: () => void;
};

type HostState = "off" | "starting" | "preview" | "connecting" | "live" | "error";

type RoomToken = {
  server_url: string;
  token: string;
  room: string;
  role: "host" | "viewer";
  can_publish: boolean;
  can_subscribe?: boolean;
  diagnostics: LiveKitDiagnostics;
};

async function fetchRoomToken(showId: string, authToken: string): Promise<RoomToken> {
  const apiBaseUrl = getApiBaseUrl();
  const response = await fetch(`${apiBaseUrl}/api/shows/${showId}/token`, {
    method: "POST",
    headers: { Authorization: `Bearer ${authToken}` },
  });
  const body = (await response.json().catch(() => null)) as
    | (RoomToken & { detail?: string })
    | null;
  if (!response.ok || !body?.token || !body.server_url) {
    console.warn("[ShopOn LiveKit] token request failed", response.status, body?.detail);
    throw new Error(body?.detail ?? "Could not join the live room. Please try again.");
  }
  const diagnostics = liveKitDiagnostics({
    apiBaseUrl,
    serverUrl: body.server_url,
    token: body.token,
    role: body.role,
    room: body.room,
  });
  // Safe shape only — never log the token itself. This line in the
  // browser console proves WHICH backend minted the token (hosted
  // Railway vs localhost fallback) and WHICH LiveKit host/issuer it
  // targets, the two facts behind every "invalid token" so far.
  console.info("[ShopOn LiveKit]", diagnostics.summary);
  return { ...body, diagnostics };
}

function errorName(reason: unknown): string {
  return reason && typeof reason === "object" && "name" in reason
    ? String((reason as { name: unknown }).name)
    : "";
}

/** iPhone/iPad Safari is the only iOS browser engine with full
 * getUserMedia; in-app webviews (WhatsApp/Instagram/Facebook) often
 * block camera entirely. Detect so the message can say so. */
function iosBrowserHint(): string | null {
  if (typeof navigator === "undefined") return null;
  const ua = navigator.userAgent;
  const isIOS = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (!isIOS) return null;
  const inApp = /FBAN|FBAV|Instagram|WhatsApp|Line\/|Twitter/.test(ua);
  const isSafari = /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS/.test(ua);
  if (inApp) return "Camera is blocked inside this app's built-in browser on iPhone. Tap the share/menu button, open this link in Safari, then allow camera there.";
  if (!isSafari) return "On iPhone, camera works best in Safari. Open this link in Safari, then allow camera when asked.";
  return null;
}

function friendlyCameraError(reason: unknown): string {
  const hint = iosBrowserHint();
  if (hint) return hint;
  const name = errorName(reason);
  if (name === "NotAllowedError" || name === "SecurityError") {
    return "Camera/microphone permission was denied. Click the camera icon in the browser address bar, allow access for this site, then tap Allow camera & go live again.";
  }
  if (name === "NotFoundError" || name === "OverconstrainedError") {
    return "No camera was found on this device. Connect a camera, then try again.";
  }
  if (name === "NotReadableError" || name === "AbortError") {
    return "The camera is busy in another app or tab (Zoom/Meet/Teams/another ShopOn tab). Close it there, then try again.";
  }
  return reason instanceof Error ? reason.message : "Camera could not start.";
}

/** getUserMedia only exists in a secure context: https or localhost.
 * A LAN IP (192.168.x.x) page will never get a permission prompt. */
function cameraUnavailableReason(): string | null {
  if (typeof window === "undefined") return "Camera is only available in the browser.";
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    return `Camera access needs a secure page. Open ShopOn at http://localhost:8081 on this computer (or the HTTPS link) — a ${window.location.hostname} address cannot ask for camera permission.`;
  }
  return null;
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string) {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error(message)), ms)),
  ]);
}

/**
 * Web live camera.
 *
 * Seller (host): ONE tap — "Allow camera & go live" asks permission,
 * shows the local preview AND publishes camera+mic to the show's
 * LiveKit room. (Before, preview and publish were two steps and the
 * publish button sat below the stage, unreachable in feed mode, so
 * the seller saw herself while buyers saw nothing.) Preview-only is
 * still available as a secondary choice. Status only says "Live to
 * buyers" after LiveKit confirms the tracks are published.
 *
 * Buyer (viewer): connects subscribe-only (never asks for camera/mic
 * permission), auto-switches to the seller video when a track
 * arrives, falls back to the product image with a truthful status
 * when there is truly no track, and offers tap-to-unmute when the
 * browser blocks audio autoplay.
 */
export function LiveCamera({ showId, authToken, isHost, fallback, height = 520, setupMode = false, onAvatarMode }: Props) {
  const [mode, setMode] = useState<"product" | "camera" | "avatar">(isHost ? "product" : "camera");
  const [hostState, setHostState] = useState<HostState>("off");
  const [status, setStatus] = useState("");
  const [micOn, setMicOn] = useState(true);
  const [micAvailable, setMicAvailable] = useState(true);
  const [camOn, setCamOn] = useState(true);
  const [cameraCount, setCameraCount] = useState(0);
  const [hasRemoteVideo, setHasRemoteVideo] = useState(false);
  const [viewerStatus, setViewerStatus] = useState("");
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [viewerRetry, setViewerRetry] = useState(0);
  const [viewerFailed, setViewerFailed] = useState(false);
  const [showUnmute, setShowUnmute] = useState(false);

  const roomRef = useRef<Room | null>(null);
  const localTracksRef = useRef<LocalTrack[]>([]);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const remoteVideoTrackRef = useRef<RemoteTrack | null>(null);
  const remoteAudioTrackRef = useRef<RemoteTrack | null>(null);
  const mountedRef = useRef(true);
  const intentionalStopRef = useRef(false);
  const toggleBusyRef = useRef(false);

  const localVideoTrack = () =>
    localTracksRef.current.find((track) => track.kind === Track.Kind.Video);
  const localAudioTrack = () =>
    localTracksRef.current.find((track) => track.kind === Track.Kind.Audio);

  const attachLocalPreview = useCallback(() => {
    const element = videoRef.current;
    const track = localVideoTrack();
    if (element && track) {
      element.muted = true;
      element.playsInline = true;
      element.setAttribute("playsinline", "");
      element.setAttribute("webkit-playsinline", "");
      track.attach(element);
      void element.play().catch(() => undefined);
    }
  }, []);

  const attachRemoteVideo = useCallback(() => {
    const element = videoRef.current;
    const track = remoteVideoTrackRef.current;
    if (element && track) {
      element.muted = true;
      element.playsInline = true;
      element.setAttribute("playsinline", "");
      element.setAttribute("webkit-playsinline", "");
      track.attach(element);
      void element.play().catch(() => undefined);
    }
  }, []);

  const attachRemoteAudio = useCallback(() => {
    const element = audioRef.current;
    const track = remoteAudioTrackRef.current;
    if (!element || !track) return;
    track.attach(element);
    void element
      .play()
      .then(() => setAudioBlocked(false))
      .catch(() => setAudioBlocked(true));
  }, []);

  const stopEverything = useCallback(async () => {
    const room = roomRef.current;
    roomRef.current = null;
    if (room) {
      room.removeAllListeners();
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
    remoteAudioTrackRef.current?.detach();
    remoteAudioTrackRef.current = null;
  }, []);

  // Stop camera/mic and leave the room on unmount (feed page switch,
  // navigation) — never leave a publishing camera behind.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      void stopEverything();
    };
  }, [stopEverything]);

  useEffect(() => {
    if (isHost && mode === "camera" && hostState !== "off" && hostState !== "starting") {
      attachLocalPreview();
    }
  }, [attachLocalPreview, hostState, isHost, mode]);

  useEffect(() => {
    if (!isHost && hasRemoteVideo) attachRemoteVideo();
  }, [attachRemoteVideo, hasRemoteVideo, isHost]);

  const refreshCameraCount = useCallback(async () => {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      if (mountedRef.current) {
        setCameraCount(devices.filter((d) => d.kind === "videoinput").length);
      }
    } catch {
      // Device list is a nicety (switch button); ignore failures.
    }
  }, []);

  /** Permission + local tracks. Mic problems must not block video:
   * if audio+video together fails, retry video-only. */
  const acquireTracks = async (): Promise<LocalTrack[]> => {
    const unavailable = cameraUnavailableReason();
    if (unavailable) throw new Error(unavailable);
    try {
      const tracks = await createLocalTracks({ audio: true, video: true });
      setMicAvailable(tracks.some((t) => t.kind === Track.Kind.Audio));
      return tracks;
    } catch (reason) {
      const name = errorName(reason);
      if (name === "NotAllowedError" || name === "SecurityError") throw reason;
      const tracks = await createLocalTracks({ audio: false, video: true });
      setMicAvailable(false);
      return tracks;
    }
  };

  const publishToRoom = async (tracks: LocalTrack[]) => {
    const roomToken = await fetchRoomToken(showId, authToken);
    if (!roomToken.can_publish) {
      throw new Error(
        "This account is not the host of this show, so it cannot publish camera. Log in as the seller who owns the show.",
      );
    }
    const room = new Room({
      adaptiveStream: false,
      dynacast: true,
      // H.264: iPhone Safari cannot reliably decode the VP8 default,
      // so buyers on iOS saw a black/product stage. H.264 decodes
      // everywhere (Chrome/Android/iOS).
      publishDefaults: { videoCodec: "h264", simulcast: true },
    });
    room.on(RoomEvent.Disconnected, () => {
      if (!mountedRef.current || intentionalStopRef.current) return;
      setHostState((current) => (current === "live" ? "preview" : current));
      setStatus(
        "Disconnected from the live room — buyers see the product. Tap Go live with camera to reconnect.",
      );
    });
    room.on(RoomEvent.Reconnecting, () => {
      if (mountedRef.current) setStatus("Connection dropped — reconnecting…");
    });
    room.on(RoomEvent.Reconnected, () => {
      if (!mountedRef.current) return;
      setHostState("live");
      setCamOn(room.localParticipant.isCameraEnabled);
      setMicOn(room.localParticipant.isMicrophoneEnabled);
      setStatus(
        room.localParticipant.isCameraEnabled
          ? "● Live to buyers — reconnected, camera publishing."
          : "Reconnected — camera is off, buyers see the product.",
      );
    });
    await withTimeout(
      room.connect(roomToken.server_url, roomToken.token, {
        autoSubscribe: true,
      }),
      12000,
      "Live video connection timed out.",
    );
    roomRef.current = room;
    for (const track of tracks) {
      await room.localParticipant.publishTrack(track, {
        source:
          track.kind === Track.Kind.Video
            ? Track.Source.Camera
            : Track.Source.Microphone,
        simulcast: track.kind === Track.Kind.Video,
      });
    }
    // Truthful status: only claim buyers can see it once LiveKit
    // confirms a published, unmuted camera track.
    const published = room.localParticipant.isCameraEnabled;
    if (!published) {
      throw new Error(
        "Connected to LiveKit but the camera track did not publish. Tap Go live with camera to retry.",
      );
    }
  };

  /** One tap: permission -> preview -> publish. */
  const allowCameraAndGoLive = async () => {
    if (!showId || !authToken) {
      setHostState("error");
      setStatus("Log in as the seller who owns this show before going live.");
      return;
    }
    setMode("camera");
    try {
      let tracks = localTracksRef.current;
      if (tracks.length === 0) {
        setHostState("starting");
        setStatus("Asking for camera and microphone permission…");
        tracks = await acquireTracks();
        if (!mountedRef.current) {
          tracks.forEach((track) => track.stop());
          return;
        }
        localTracksRef.current = tracks;
        setMicOn(true);
        setCamOn(true);
        setHostState("preview");
        setTimeout(attachLocalPreview, 0);
        void refreshCameraCount();
      }
      setHostState("connecting");
      setStatus("Publishing your camera to buyers…");
      await publishToRoom(tracks);
      if (!mountedRef.current) {
        await stopEverything();
        return;
      }
      setHostState("live");
      setStatus(
        micAvailable
          ? "● Live to buyers — camera and microphone are publishing."
          : "● Live to buyers — camera publishing (no microphone found).",
      );
      attachLocalPreview();
    } catch (reason) {
      const room = roomRef.current;
      roomRef.current = null;
      if (room) void room.disconnect().catch(() => undefined);
      const hasPreview = localTracksRef.current.length > 0;
      setHostState(hasPreview ? "preview" : "error");
      if (isIntentionalMediaStop(reason)) {
        setHostState(hasPreview ? "preview" : "off");
        setStatus("Camera off — buyers see the product.");
      } else {
        console.warn("[ShopOn LiveKit] host publish failed", reason);
        setStatus(
          hasPreview
            ? `Preview only — buyers can't see you yet. ${friendlyLiveVideoError(reason)}`
            : friendlyCameraError(reason),
        );
      }
      attachLocalPreview();
    }
  };

  const toggleMic = async () => {
    if (toggleBusyRef.current) return;
    toggleBusyRef.current = true;
    const next = !micOn;
    try {
      const room = roomRef.current;
      if (room && hostState === "live") {
        await room.localParticipant.setMicrophoneEnabled(next);
        if (mountedRef.current) setMicOn(room.localParticipant.isMicrophoneEnabled);
      } else {
        const track = localAudioTrack();
        if (!track) return;
        if (next) await track.unmute(); else await track.mute();
        if (mountedRef.current) setMicOn(next);
      }
      if (mountedRef.current && hostState === "live") {
        setStatus(next
          ? (camOn ? "● Live to buyers — camera and microphone publishing." : "● Live audio to buyers — camera off, buyers see the product.")
          : (camOn ? "● Live to buyers — camera publishing, microphone muted." : "Connected — camera and microphone off, buyers see the product."));
      }
    } catch (reason) {
      if (!isIntentionalMediaStop(reason)) {
        console.warn("[ShopOn LiveKit] mic toggle failed", reason);
        if (mountedRef.current) setStatus("Microphone could not switch. Try again.");
      }
    } finally { toggleBusyRef.current = false; }
  };

  const toggleCam = async () => {
    if (toggleBusyRef.current) return;
    toggleBusyRef.current = true;
    const next = !camOn;
    try {
      const room = roomRef.current;
      if (room && hostState === "live") {
        // setCameraEnabled cleanly unpublishes/republishes only the
        // camera; mic publication is untouched and independent.
        await room.localParticipant.setCameraEnabled(next);
        if (mountedRef.current) setCamOn(room.localParticipant.isCameraEnabled);
      } else {
        const track = localVideoTrack();
        if (!track) return;
        if (next) await track.unmute(); else await track.mute();
        if (mountedRef.current) setCamOn(next);
      }
      if (mountedRef.current && hostState === "live") {
        setStatus(next
          ? "● Live to buyers — camera publishing."
          : micOn
            ? "Camera off — buyers see the product, microphone still live. Tap Camera on to resume."
            : "Camera off — buyers see the product. Tap Camera on to resume.");
      }
      if (next) setTimeout(attachLocalPreview, 0);
    } catch (reason) {
      // Turning camera off during a pending publication rejects
      // with "Cancelled publication by calling unpublish" — that
      // is the intentional off succeeding, never an error toast.
      if (isIntentionalMediaStop(reason)) {
        if (mountedRef.current) {
          setCamOn(false);
          if (hostState === "live") setStatus("Camera off — buyers see the product. Tap Camera on to resume.");
        }
      } else {
        console.warn("[ShopOn LiveKit] camera toggle failed", reason);
        if (mountedRef.current) setStatus("Camera could not switch. Try again.");
      }
    } finally { toggleBusyRef.current = false; }
  };

  const switchCamera = async () => {
    try {
      const devices = (await navigator.mediaDevices.enumerateDevices()).filter(
        (d) => d.kind === "videoinput",
      );
      if (devices.length < 2) return;
      const currentId = localVideoTrack()?.mediaStreamTrack.getSettings().deviceId;
      const next = devices.find((d) => d.deviceId !== currentId) ?? devices[0];
      const room = roomRef.current;
      if (room && hostState === "live") {
        await room.switchActiveDevice("videoinput", next.deviceId);
      } else {
        const track = localVideoTrack();
        if (track && "restartTrack" in track) {
          await (track as { restartTrack: (o: object) => Promise<void> }).restartTrack({
            deviceId: { exact: next.deviceId },
          });
        }
      }
      attachLocalPreview();
    } catch (reason) {
      setStatus(`Could not switch camera. ${friendlyCameraError(reason)}`);
    }
  };

  const stopCamera = async () => {
    intentionalStopRef.current = true;
    try { await stopEverything(); } finally { intentionalStopRef.current = false; }
    setHostState("off");
    setMode("product");
    setCamOn(false); setMicOn(false);
    setStatus("Camera off — buyers see the product.");
  };

  // Buyer viewer connection: subscribe-only, no device request, ever.
  useEffect(() => {
    if (isHost) return;
    if (!showId || !authToken) {
      setViewerStatus("Log in to watch the seller camera. Bidding needs login too.");
      return;
    }
    let cancelled = false;
    const room = new Room({ adaptiveStream: false, dynacast: false });
    roomRef.current = room;

    const showRemoteVideo = (track: RemoteTrack) => {
      remoteVideoTrackRef.current = track;
      setHasRemoteVideo(true);
      setViewerFailed(false);
      setMode("camera"); // auto-switch from product image to seller
      setViewerStatus("");
      setTimeout(attachRemoteVideo, 0);
    };
    const hideRemoteVideo = (message: string) => {
      remoteVideoTrackRef.current?.detach();
      remoteVideoTrackRef.current = null;
      if (!cancelled) {
        setHasRemoteVideo(false);
        setViewerStatus(message);
      }
    };

    const onSubscribed = (
      track: RemoteTrack,
      _publication: RemoteTrackPublication,
      _participant: RemoteParticipant,
    ) => {
      if (cancelled) return;
      if (track.kind === Track.Kind.Video) {
        if (!track.isMuted) showRemoteVideo(track);
        else setViewerStatus("Seller camera is paused — showing the product.");
      } else if (track.kind === Track.Kind.Audio) {
        remoteAudioTrackRef.current = track;
        setTimeout(attachRemoteAudio, 0);
      }
    };
    const onUnsubscribed = (track: RemoteTrack) => {
      track.detach();
      if (track === remoteVideoTrackRef.current) {
        hideRemoteVideo("Seller camera stopped — showing the product.");
      }
      if (track === remoteAudioTrackRef.current) {
        remoteAudioTrackRef.current = null;
        setAudioBlocked(false);
      }
    };
    room.on(RoomEvent.TrackSubscribed, onSubscribed);
    room.on(RoomEvent.TrackUnsubscribed, onUnsubscribed);
    room.on(RoomEvent.TrackMuted, (publication, participant) => {
      if (cancelled || participant.isLocal) return;
      if (
        publication.kind === Track.Kind.Video &&
        publication.track === remoteVideoTrackRef.current
      ) {
        hideRemoteVideo("Seller camera is paused — showing the product.");
      }
    });
    room.on(RoomEvent.TrackUnmuted, (publication, participant) => {
      if (cancelled || participant.isLocal) return;
      if (publication.kind === Track.Kind.Video && publication.track) {
        showRemoteVideo(publication.track as RemoteTrack);
      }
    });
    room.on(RoomEvent.ParticipantDisconnected, (participant) => {
      if (cancelled) return;
      const wasVideoOwner = [...participant.trackPublications.values()].some(
        (p) => p.track === remoteVideoTrackRef.current,
      );
      if (wasVideoOwner || remoteVideoTrackRef.current) {
        hideRemoteVideo("Seller left the live room — showing the product.");
      }
    });
    room.on(RoomEvent.AudioPlaybackStatusChanged, () => {
      if (!cancelled) setAudioBlocked(!room.canPlaybackAudio && Boolean(remoteAudioTrackRef.current));
    });
    room.on(RoomEvent.Reconnecting, () => {
      if (!cancelled) setViewerStatus("Seller video connection dropped — reconnecting…");
    });
    room.on(RoomEvent.Disconnected, () => {
      if (!cancelled) {
        setViewerFailed(true);
        hideRemoteVideo("");
      }
    });

    setViewerStatus("Connecting to seller video…");
    void (async () => {
      try {
        const roomToken = await fetchRoomToken(showId, authToken);
        await withTimeout(
          room.connect(roomToken.server_url, roomToken.token, {
            autoSubscribe: true,
          }),
          12000,
          "Live video connection timed out.",
        );
        if (cancelled) return;
        // Tracks already publishing when we joined.
        room.remoteParticipants.forEach((participant) => {
          participant.trackPublications.forEach((publication) => {
            if (publication.track && publication.isSubscribed) {
              onSubscribed(
                publication.track as RemoteTrack,
                publication as RemoteTrackPublication,
                participant,
              );
            }
          });
        });
        if (!remoteVideoTrackRef.current) {
          setViewerStatus(
            "Seller camera isn't live yet — showing the product. It appears here automatically when the seller taps Allow camera & go live.",
          );
        }
        if (!room.canPlaybackAudio && remoteAudioTrackRef.current) {
          setAudioBlocked(true);
        }
      } catch (reason) {
        if (!cancelled) {
          if (isIntentionalMediaStop(reason)) return;
          console.warn("[ShopOn LiveKit] buyer video failed", reason);
          setViewerFailed(true);
          setViewerStatus(friendlyLiveVideoError(reason));
        }
      }
    })();

    return () => {
      cancelled = true;
      room.removeAllListeners();
      void room.disconnect().catch(() => undefined);
      if (roomRef.current === room) roomRef.current = null;
      remoteVideoTrackRef.current = null;
      remoteAudioTrackRef.current = null;
      setHasRemoteVideo(false);
      setAudioBlocked(false);
    };
  }, [attachRemoteAudio, attachRemoteVideo, authToken, isHost, showId, viewerRetry]);

  useEffect(() => {
    if (!audioBlocked) { setShowUnmute(false); return; }
    setShowUnmute(true);
    const timer = setTimeout(() => setShowUnmute(false), 6000);
    return () => clearTimeout(timer);
  }, [audioBlocked]);

  const unmuteAudio = async () => {
    try {
      await roomRef.current?.startAudio();
    } catch {
      // Fall through to direct element play below.
    }
    attachRemoteAudio();
  };

  const showHostVideo =
    isHost && mode === "camera" && hostState !== "off" && hostState !== "starting";
  const showVideo = isHost ? showHostVideo : hasRemoteVideo;
  const busy = hostState === "starting" || hostState === "connecting";

  const videoElement = createElement("video", {
    ref: videoRef,
    autoPlay: true,
    muted: true,
    playsInline: true,
    style: {
      position: "absolute",
      inset: 0,
      width: "100%",
      height: "100%",
      objectFit: "cover",
      backgroundColor: "#111111",
      display: showVideo ? "block" : "none",
      transform: isHost ? "scaleX(-1)" : undefined,
    },
  });
  const audioElement = createElement("audio", {
    ref: audioRef,
    autoPlay: true,
    style: { position: "absolute", width: 1, height: 1, opacity: 0, pointerEvents: "none" },
  });

  return (
    <View style={[styles.wrap, { height }]}>
      {showVideo ? null : <View style={styles.fallbackFill}>{fallback}</View>}
      {videoElement}
      {!isHost ? audioElement : null}

      {isHost && !setupMode ? (
        /* During live: compact icon controls only — no toggle panel
           over the stage. Small start pill if camera never started. */
        <View style={styles.compactControls}>
          {hostState === "off" || hostState === "error" || hostState === "preview" ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Allow camera and go live to buyers"
              onPress={() => void allowCameraAndGoLive()}
              style={({ pressed }) => [styles.compactStart, pressed && styles.pressed]}
            >
              <Text style={styles.compactStartText}>{hostState === "preview" ? "📷 Preview only — tap to go live to buyers" : "📷 Go live to buyers"}</Text>
            </Pressable>
          ) : (
            <>
              {micAvailable ? (
                <Pressable accessibilityRole="button" accessibilityLabel={micOn ? "Mute microphone" : "Unmute microphone"} onPress={() => void toggleMic()} style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}>
                  <Text style={styles.iconText}>{micOn ? "🎤" : "🔇"}</Text>
                </Pressable>
              ) : null}
              <Pressable accessibilityRole="button" accessibilityLabel={camOn ? "Pause camera" : "Resume camera"} onPress={() => void toggleCam()} style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}>
                <Text style={styles.iconText}>{camOn ? "📷" : "🚫"}</Text>
              </Pressable>
              {cameraCount > 1 ? (
                <Pressable accessibilityRole="button" accessibilityLabel="Switch camera" onPress={() => void switchCamera()} style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}>
                  <Text style={styles.iconText}>🔄</Text>
                </Pressable>
              ) : null}
              <Pressable accessibilityRole="button" accessibilityLabel="Stop camera" onPress={() => void stopCamera()} style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}>
                <Text style={styles.iconText}>⏹</Text>
              </Pressable>
            </>
          )}
          {hostState === "live" && camOn ? (
            <Text style={styles.compactLive}>● Live to buyers</Text>
          ) : hostState === "live" && micOn ? (
            <Text style={styles.compactLive}>● Live audio · camera off</Text>
          ) : hostState === "live" ? (
            <Text style={styles.compactStatus}>Camera off</Text>
          ) : busy ? (
            <Text style={styles.compactStatus}>{hostState === "starting" ? "Permission…" : "Publishing…"}</Text>
          ) : status && (hostState === "error" || hostState === "preview") ? (
            <Text selectable accessibilityRole="alert" style={styles.compactStatus}>{status}</Text>
          ) : null}
        </View>
      ) : isHost ? (
        <View style={styles.setupPanel}>
          <View style={styles.toggleRow} accessibilityRole="tablist">
            {(
              [
                ["product", "Product image"],
                ["camera", "My camera"],
                ["avatar", "AI Avatar"],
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
                    if (key === "avatar") onAvatarMode?.();
                    if (key === "camera" && hostState !== "live" && !busy) void allowCameraAndGoLive();
                  }}
                  style={({ pressed }) => [
                    styles.toggle,
                    selected && styles.toggleSelected,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={[styles.toggleText, selected && styles.toggleTextSelected]}>
                    {label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Text
            selectable
            accessibilityRole="alert"
            style={[
              styles.status,
              hostState === "live" && camOn && styles.statusLive,
              hostState === "error" && styles.statusError,
            ]}
          >
            {hostState === "off"
              ? "Buyers see the product image."
              : status}
          </Text>

          <View style={styles.controls}>
            {hostState !== "live" && !busy ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Allow camera and go live to buyers"
                onPress={() => void allowCameraAndGoLive()}
                style={({ pressed }) => [styles.liveButton, pressed && styles.pressed]}
              >
                <Text style={styles.liveButtonText}>
                  {hostState === "preview"
                    ? "● Go live with camera"
                    : "● Allow camera & go live"}
                </Text>
              </Pressable>
            ) : null}
            {busy ? (
              <Text style={styles.status}>
                {hostState === "starting" ? "Waiting for permission…" : "Publishing…"}
              </Text>
            ) : null}
            
            {hostState === "preview" || hostState === "live" ? (
              <>
                {micAvailable ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={micOn ? "Mute microphone" : "Unmute microphone"}
                    onPress={() => void toggleMic()}
                    style={({ pressed }) => [styles.controlButton, pressed && styles.pressed]}
                  >
                    <Text style={styles.controlText}>{micOn ? "Mute mic" : "Unmute mic"}</Text>
                  </Pressable>
                ) : null}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={camOn ? "Pause camera" : "Resume camera"}
                  onPress={() => void toggleCam()}
                  style={({ pressed }) => [styles.controlButton, pressed && styles.pressed]}
                >
                  <Text style={styles.controlText}>{camOn ? "Camera off" : "Camera on"}</Text>
                </Pressable>
                {cameraCount > 1 ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Switch camera"
                    onPress={() => void switchCamera()}
                    style={({ pressed }) => [styles.controlButton, pressed && styles.pressed]}
                  >
                    <Text style={styles.controlText}>Switch camera</Text>
                  </Pressable>
                ) : null}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Stop camera and disconnect"
                  onPress={() => void stopCamera()}
                  style={({ pressed }) => [styles.controlButton, pressed && styles.pressed]}
                >
                  <Text style={styles.controlText}>Stop</Text>
                </Pressable>
              </>
            ) : null}
          </View>
        </View>
      ) : (
        /* Buyer: no camera tiles/options ever. Only a small chip
           when action is needed (unmute / reconnect / camera off). */
        <View style={styles.buyerChipWrap} pointerEvents="box-none">
          {viewerFailed && !hasRemoteVideo ? (
            <View style={styles.buyerChip}>
              {viewerStatus ? <Text selectable style={styles.buyerChipText}>{viewerStatus}</Text> : null}
              <Pressable accessibilityRole="button" accessibilityLabel="Reconnect seller video" onPress={() => { setViewerFailed(false); setViewerRetry((n) => n + 1); }} style={({ pressed }) => [styles.compactStart, pressed && styles.pressed]}>
                <Text style={styles.compactStartText}>Reconnect video</Text>
              </Pressable>
            </View>
          ) : null}
          {audioBlocked && showUnmute ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Unmute seller audio" onPress={() => { setShowUnmute(false); void unmuteAudio(); }} style={({ pressed }) => [styles.compactStart, pressed && styles.pressed]}>
              <Text style={styles.compactStartText}>🔊 Tap to unmute</Text>
            </Pressable>
          ) : null}
        </View>
      )}
    </View>
  );
}

const styles = themedStyles(() => StyleSheet.create({
  wrap: {
    position: "relative",
    width: "100%",
    overflow: "hidden",
    backgroundColor: colors.liveBackground,
  },
  fallbackFill: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0 },
  // Setup zone: pinned below the header at the top of the stage.
  // It must never sit mid-screen where the bottom stack (chat /
  // composer / pinned / video / Go Live) grows upward into it.
  setupPanel: {
    position: "absolute",
    top: 136,
    left: spacing.md,
    right: 76,
    maxWidth: 320,
    zIndex: 30,
    gap: 6,
    backgroundColor: "rgba(8,8,10,.72)",
    borderWidth: 1,
    borderColor: colors.liveBorder,
    borderRadius: radii.md,
    padding: 8,
  },
  compactControls: {
    position: "absolute",
    top: 204,
    left: spacing.md,
    zIndex: 30,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    maxWidth: 340,
    flexWrap: "wrap",
  },
  iconButton: {
    width: 36, height: 36, borderRadius: 18,
    backgroundColor: "rgba(8,8,10,.72)",
    borderWidth: 1, borderColor: colors.liveBorder,
    alignItems: "center", justifyContent: "center",
  },
  iconText: { fontSize: 15 },
  compactStart: {
    minHeight: 36, borderRadius: radii.pill,
    backgroundColor: colors.live,
    alignItems: "center", justifyContent: "center",
    paddingHorizontal: 12,
  },
  compactStartText: { color: colors.onAccent, fontWeight: "700", fontSize: 11 },
  compactLive: { color: "#4ade80", fontWeight: "700", fontSize: 11, textShadowColor: "rgba(0,0,0,.85)", textShadowRadius: 3 },
  compactStatus: { color: colors.liveText, fontWeight: "700", fontSize: 11, lineHeight: 15, maxWidth: 320, textShadowColor: "rgba(0,0,0,.9)", textShadowRadius: 3 },
  buyerChipWrap: { position: "absolute", top: 136, left: spacing.md, right: 76, zIndex: 30 },
  buyerChip: {
    borderRadius: radii.md,
    backgroundColor: "rgba(8,8,10,.78)",
    borderWidth: 1, borderColor: colors.liveBorder,
    paddingHorizontal: 10, paddingVertical: 8, gap: 5, maxWidth: 340,
  },
  buyerChipText: { color: colors.liveText, fontWeight: "700", fontSize: 11, lineHeight: 15 },
  toggleRow: {
    flexDirection: "row",
    backgroundColor: colors.liveSurface,
    borderRadius: radii.pill,
    padding: 3,
    gap: 3,
  },
  toggle: {
    flex: 1,
    minHeight: 36,
    borderRadius: radii.pill,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 6,
  },
  toggleSelected: { backgroundColor: colors.yellow },
  toggleText: { color: colors.liveMuted, fontWeight: "700", fontSize: 11 },
  toggleTextSelected: { color: colors.onYellow, fontWeight: "700", fontSize: 11 },
  status: { color: colors.liveText, fontSize: 11, fontWeight: "700", lineHeight: 15 },
  statusLive: { color: "#4ade80", fontWeight: "700" },
  statusError: { color: "#fca5a5" },
  controls: { flexDirection: "row", flexWrap: "wrap", gap: 6, alignItems: "center" },
  liveButton: {
    minHeight: 44,
    borderRadius: radii.pill,
    backgroundColor: colors.live,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.md,
  },
  liveButtonText: { color: colors.onAccent, fontWeight: "700", fontSize: 12 },
  controlButton: {
    minHeight: 44,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.liveBorder,
    backgroundColor: colors.liveSurface,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.md,
  },
  controlText: { color: colors.liveText, fontWeight: "700", fontSize: 11 },
  pressed: { opacity: 0.75 },
}));
