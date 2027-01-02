import { createElement, useEffect, useId, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { apiRequest } from "../api";
import { colors, radii } from "../theme";

/**
 * Real photoreal Anam avatar video (web). Session token comes
 * from the ShopOn backend (ANAM_API_KEY stays in Railway); this
 * browser streams one Anam session and speaks the synced script /
 * chat answers via client.talk(). No microphone is requested
 * (disableInputAudio) — buyers type in chat, the avatar answers.
 */

export type AnamTalkRequest = { key: string; text: string } | null;

type SessionResponse = {
  session_token: string;
  max_session_seconds: number;
  scope: string;
};

export function AnamVideo({
  authToken,
  showId,
  purpose,
  active,
  talkRequest,
  voiceOff = false,
  posterUrl,
  onEnded,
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
  const rawId = useId().replace(/[^a-zA-Z0-9]/g, "");
  const videoId = `anam-video-${rawId}`;
  const clientRef = useRef<{
    talk: (text: string) => Promise<void>;
    interruptPersona: () => void;
    stopStreaming: () => Promise<void>;
  } | null>(null);
  const scopeRef = useRef<string>("");
  const readyRef = useRef(false);
  const spokenKeyRef = useRef("");
  const talkRef = useRef<AnamTalkRequest>(talkRequest);
  talkRef.current = talkRequest;
  const [status, setStatus] = useState<
    "idle" | "connecting" | "live" | "ended" | "error"
  >("idle");
  const [message, setMessage] = useState("");
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const [needsSoundTap, setNeedsSoundTap] = useState(false);

  const releaseSlot = () => {
    if (!scopeRef.current) return;
    const scope = scopeRef.current;
    scopeRef.current = "";
    void apiRequest("/api/shows/avatar/anam-session/release", authToken, {
      method: "POST",
      body: JSON.stringify({ scope }),
    }).catch(() => undefined);
  };

  const stopClient = async () => {
    const client = clientRef.current;
    clientRef.current = null;
    readyRef.current = false;
    if (client) {
      try {
        await client.stopStreaming();
      } catch {
        /* already closed */
      }
    }
    releaseSlot();
  };

  // Session lifecycle: start when active, always stop on cleanup
  // (present stop, show end, panel close, unmount) so Anam
  // minutes never keep burning.
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    let countdown: ReturnType<typeof setInterval> | null = null;
    setStatus("connecting");
    setMessage("Connecting to your real AI avatar…");
    (async () => {
      try {
        const session = await apiRequest<SessionResponse>(
          "/api/shows/avatar/anam-session",
          authToken,
          {
            method: "POST",
            body: JSON.stringify({
              show_id: showId ?? null,
              purpose,
            }),
          },
        );
        if (cancelled) return;
        scopeRef.current = session.scope;
        const { createClient, AnamEvent } = await import(
          "@anam-ai/js-sdk"
        );
        if (cancelled) return;
        const client = createClient(session.session_token, {
          disableInputAudio: true,
        });
        clientRef.current = client;
        client.addListener(AnamEvent.SESSION_READY, () => {
          if (cancelled) return;
          readyRef.current = true;
          setStatus("live");
          setMessage("");
          const pending = talkRef.current;
          if (pending && spokenKeyRef.current !== pending.key) {
            spokenKeyRef.current = pending.key;
            void client.talk(pending.text).catch(() => undefined);
          }
        });
        client.addListener(AnamEvent.CONNECTION_CLOSED, () => {
          if (cancelled) return;
          readyRef.current = false;
          setStatus("ended");
          setMessage(
            "Avatar session ended (Free plan: 3-minute sessions). " +
              "Captions continue.",
          );
          releaseSlot();
          onEnded?.("closed");
        });
        await client.streamToVideoElement(videoId);
        if (cancelled) return;
        const video = document.getElementById(
          videoId,
        ) as HTMLVideoElement | null;
        if (video) {
          video.muted = voiceOff;
          try {
            await video.play();
          } catch {
            setNeedsSoundTap(true);
          }
        }
        // Free-plan cap: warn, then auto-stop before Anam cuts it.
        const cap = session.max_session_seconds || 180;
        const started = Date.now();
        setSecondsLeft(cap);
        countdown = setInterval(() => {
          const left = cap - Math.floor((Date.now() - started) / 1000);
          setSecondsLeft(Math.max(0, left));
          if (left <= 2) {
            if (countdown) clearInterval(countdown);
            setStatus("ended");
            setMessage(
              "Avatar session time finished (Free: 3 minutes, " +
                "30 min/month). Present again to restart.",
            );
            void stopClient();
            onEnded?.("cap");
          }
        }, 1000);
      } catch (reason) {
        if (cancelled) return;
        setStatus("error");
        setMessage(
          reason instanceof Error
            ? reason.message
            : "Real avatar could not start.",
        );
        releaseSlot();
        onEnded?.("error");
      }
    })();
    return () => {
      cancelled = true;
      if (countdown) clearInterval(countdown);
      void stopClient();
      setStatus("idle");
      setSecondsLeft(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, authToken, showId, purpose]);

  // Speak each new synced line (script, then chat answers).
  useEffect(() => {
    if (!talkRequest || !readyRef.current || !clientRef.current) return;
    if (spokenKeyRef.current === talkRequest.key) return;
    spokenKeyRef.current = talkRequest.key;
    void clientRef.current.talk(talkRequest.text).catch(() => undefined);
  }, [talkRequest]);

  // Buyer mute: interrupt speech + mute the video element.
  useEffect(() => {
    const video = document.getElementById(
      videoId,
    ) as HTMLVideoElement | null;
    if (video) video.muted = voiceOff;
    if (voiceOff) clientRef.current?.interruptPersona();
  }, [voiceOff, videoId]);

  return (
    <View style={styles.wrap}>
      {posterUrl && status !== "live" ? (
        createElement("img", {
          src: posterUrl,
          alt: "",
          style: {
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            objectFit: "cover",
            objectPosition: "50% 20%",
          },
        })
      ) : null}
      {createElement("video", {
        id: videoId,
        autoPlay: true,
        playsInline: true,
        style: {
          position: "absolute",
          inset: 0,
          width: "100%",
          height: "100%",
          objectFit: "cover",
          objectPosition: "50% 20%",
          backgroundColor: "#141016",
        },
      })}
      {status === "live" && secondsLeft !== null ? (
        <View style={styles.timerChip} pointerEvents="none">
          <Text style={styles.timerText}>
            {secondsLeft <= 30
              ? `Avatar ends in ${secondsLeft}s (Free 3-min session)`
              : `Real avatar · ${Math.floor(secondsLeft / 60)}:${String(
                  secondsLeft % 60,
                ).padStart(2, "0")} left`}
          </Text>
        </View>
      ) : null}
      {message ? (
        <View style={styles.messageBox} pointerEvents="none">
          <Text style={styles.messageText}>{message}</Text>
        </View>
      ) : null}
      {needsSoundTap && status === "live" ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Tap for avatar sound"
          onPress={() => {
            const video = document.getElementById(
              videoId,
            ) as HTMLVideoElement | null;
            if (video) {
              video.muted = false;
              void video.play().catch(() => undefined);
            }
            setNeedsSoundTap(false);
          }}
          style={styles.soundButton}
        >
          <Text style={styles.soundButtonText}>🔊 Tap for sound</Text>
        </Pressable>
      ) : null}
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
  timerChip: {
    position: "absolute",
    top: 92,
    alignSelf: "center",
    backgroundColor: "rgba(10,10,14,.72)",
    borderRadius: radii.pill,
    paddingHorizontal: 10,
    paddingVertical: 4,
    zIndex: 22,
  },
  timerText: { color: colors.heartYellow, fontSize: 10, fontWeight: "800" },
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
    zIndex: 23,
  },
  messageText: {
    color: "#ffffff",
    fontSize: 12,
    lineHeight: 17,
    fontWeight: "700",
    textAlign: "center",
  },
  soundButton: {
    position: "absolute",
    top: "52%",
    alignSelf: "center",
    backgroundColor: colors.heartYellow,
    borderRadius: radii.pill,
    paddingHorizontal: 16,
    paddingVertical: 10,
    zIndex: 24,
  },
  soundButtonText: { color: colors.onYellow, fontSize: 13, fontWeight: "800" },
});
