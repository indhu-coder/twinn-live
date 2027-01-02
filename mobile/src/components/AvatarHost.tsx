import { useEffect, useMemo, useRef, useState } from "react";
import {
  Animated,
  Image,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

import { apiRequest } from "../api";
import {
  AVATAR_VOICES,
  isAnswerableQuestion,
  resolveAvatarPhoto,
  speakAvatarText,
  stopAvatarSpeech,
} from "../avatarHost";
import type { AvatarAnswer, AvatarPresent } from "../avatarHost";
import type { ChatMessage } from "../hooks/useAuctionSocket";
import { colors, radii, spacing, themedStyles } from "../theme";

/**
 * AI Avatar Host stage 1: seller's own photo presents the product.
 * Gentle bob + speaking ring + captions — not lip-sync. Voice is
 * the device text-to-speech ("AI voice"), not the seller's voice.
 */

export function AvatarStage({
  present,
  answer,
  isHost,
  voiceOff = false,
  onStop,
}: {
  present: AvatarPresent;
  answer: AvatarAnswer | null;
  isHost: boolean;
  voiceOff?: boolean;
  onStop?: () => void;
}) {
  const bob = useRef(new Animated.Value(0)).current;
  const spokenKey = useRef("");

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(bob, { toValue: 1, duration: 900, useNativeDriver: true }),
        Animated.timing(bob, { toValue: 0, duration: 900, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [bob]);

  useEffect(() => {
    if (voiceOff) {
      stopAvatarSpeech();
      return;
    }
    const key = answer
      ? `answer-${answer.startedAt}`
      : `present-${present.startedAt}`;
    if (spokenKey.current === key) return;
    // Late joiner replay: show caption, don't suddenly speak.
    if (answer?.replay) {
      spokenKey.current = key;
      return;
    }
    spokenKey.current = key;
    speakAvatarText(
      answer
        ? `${answer.askerName} asks: ${answer.question}. ${answer.answer}`
        : present.script,
      answer?.voiceLang ?? present.voiceLang,
    );
  }, [answer, present, voiceOff]);

  useEffect(() => () => stopAvatarSpeech(), []);

  const photo = resolveAvatarPhoto(present.photoUrl);
  // Sample-matched stage (2027-01-02 reference video): the seller
  // photo fills the whole portrait stage, face-safe top crop,
  // gentle sway while speaking. Honest animation only — this is
  // not lip-sync and there is no mouth overlay on the photo.
  return (
    <View style={styles.stageWrap} pointerEvents="box-none">
      {photo ? (
        <Image
          source={{ uri: photo }}
          style={[styles.stageBackdrop, { opacity: 0.4 }]}
          resizeMode="cover"
          blurRadius={18}
        />
      ) : null}
      <Animated.View
        style={[
          styles.stagePhotoWrap,
          {
            transform: [
              {
                translateX: bob.interpolate({
                  inputRange: [0, 1],
                  outputRange: [-3, 3],
                }),
              },
              {
                translateY: bob.interpolate({
                  inputRange: [0, 1],
                  outputRange: [0, -4],
                }),
              },
              {
                scale: bob.interpolate({
                  inputRange: [0, 1],
                  outputRange: [1.05, 1.08],
                }),
              },
            ],
          },
        ]}
      >
        {photo ? (
          <Image
            source={{ uri: photo }}
            style={styles.stagePhoto}
            resizeMode="cover"
          />
        ) : (
          <View style={[styles.stagePhoto, styles.photoFallback]}>
            <Text style={styles.photoInitial}>
              {(present.sellerName || "S").slice(0, 1).toUpperCase()}
            </Text>
          </View>
        )}
      </Animated.View>
      <View pointerEvents="none" style={styles.stageScrimTop} />
      <View pointerEvents="none" style={styles.stageScrimBottom} />
      <View style={styles.aiLabel}>
        <View style={styles.aiDot} />
        <Text style={styles.aiLabelText}>AI Avatar · AI voice</Text>
        <Text style={styles.equalizer}>▂▅▃▆▂</Text>
      </View>
      {isHost && onStop ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Stop AI Avatar"
          onPress={onStop}
          style={({ pressed }) => [styles.stageStop, pressed && styles.pressed]}
        >
          <Text style={styles.smallButtonText}>⏹ Stop</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** Caption line rendered in the bottom stack, above the product
 *  card and below chat — never over the avatar's face. */
export function AvatarCaption({
  present,
  answer,
}: {
  present: AvatarPresent;
  answer: AvatarAnswer | null;
}) {
  const caption = answer
    ? `${answer.askerName} asks: ${answer.question} — ${answer.answer}`
    : present.script;
  if (!caption.trim()) return null;
  return (
    <View style={styles.captionBox} pointerEvents="none">
      <Text numberOfLines={3} style={styles.captionText}>
        {caption}
      </Text>
    </View>
  );
}

type PanelProps = {
  showId: string;
  authToken: string;
  photoUrl: string | null;
  sellerName: string;
  itemId: string | null;
  itemTitle: string;
  presenting: boolean;
  chat: ChatMessage[];
  /** Pause Q&A in final bid seconds / ended so winner is heard. */
  pauseAnswers: boolean;
  onClose: () => void;
  onPhotoChanged: (photoUrl: string | null) => void;
  onPresentingChange: (presenting: boolean) => void;
};

export function AvatarSetupPanel({
  showId,
  authToken,
  photoUrl,
  sellerName,
  itemId,
  itemTitle,
  presenting,
  chat,
  pauseAnswers,
  onClose,
  onPhotoChanged,
  onPresentingChange,
}: PanelProps) {
  const [consent, setConsent] = useState(false);
  const [voiceLang, setVoiceLang] = useState("en-IN");
  const [script, setScript] = useState("");
  const [scriptSource, setScriptSource] = useState("");
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [answersEnabled, setAnswersEnabled] = useState(false);
  const handledIds = useRef<Set<string>>(new Set());
  const answeringRef = useRef(false);
  const [, setQueueTick] = useState(0);

  const queue = useMemo(
    () =>
      chat.filter(
        (m) =>
          !m.system &&
          m.name !== sellerName &&
          !handledIds.current.has(m.id) &&
          isAnswerableQuestion(m.text),
      ),
    // handledIds changes bump queueTick to recompute.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [chat, sellerName],
  );

  const generateScript = async () => {
    if (busy) return;
    setBusy("script");
    setMessage("");
    try {
      const result = await apiRequest<{
        script: string;
        source: string;
        message?: string;
      }>("/api/shows/avatar-script", authToken, {
        method: "POST",
        body: JSON.stringify({
          show_id: showId,
          item_id: itemId,
          voice_lang: voiceLang,
        }),
      });
      setScript(result.script);
      setScriptSource(
        result.source === "ai"
          ? "AI script from your listing — edit before presenting."
          : result.message ?? "Draft from your listing details — edit before presenting.",
      );
    } catch (reason) {
      setMessage(
        reason instanceof Error ? reason.message : "Script could not be generated.",
      );
    } finally {
      setBusy("");
    }
  };

  const present = async () => {
    if (busy) return;
    if (!photoUrl) {
      setMessage("Add your photo first — the AI Avatar presents with your photo.");
      return;
    }
    if (!consent) {
      setMessage("Tick the consent box: this is my photo / I have rights to use it.");
      return;
    }
    if (!script.trim()) {
      setMessage("Generate or type the script first.");
      return;
    }
    setBusy("present");
    setMessage("");
    try {
      await apiRequest(`/api/shows/${showId}/avatar-present`, authToken, {
        method: "POST",
        body: JSON.stringify({
          script: script.trim(),
          voice_lang: voiceLang,
          item_id: itemId,
          consent_own_photo: true,
        }),
      });
      onPresentingChange(true);
      setMessage("AI Avatar is presenting to buyers now.");
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "Avatar could not start.");
    } finally {
      setBusy("");
    }
  };

  const stop = async () => {
    stopAvatarSpeech();
    setAnswersEnabled(false);
    try {
      await apiRequest(`/api/shows/${showId}/avatar-stop`, authToken, {
        method: "POST",
        body: JSON.stringify({}),
      });
    } catch {
      /* local stop still applies */
    }
    onPresentingChange(false);
    setMessage("AI Avatar stopped. Product / camera is back.");
  };

  const pickPhoto = () => {
    if (Platform.OS !== "web") {
      setMessage("Photo upload is web-only in this prototype — set your profile photo on web, it is used here.");
      return;
    }
    const doc = (globalThis as { document?: Document }).document;
    if (!doc) return;
    const input = doc.createElement("input");
    input.type = "file";
    input.accept = "image/png,image/jpeg,image/gif,image/webp";
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return;
      if (file.size > 2 * 1024 * 1024) {
        setMessage("Photo must be 2 MB or smaller.");
        return;
      }
      const reader = new FileReader();
      reader.onload = async () => {
        const dataUrl = String(reader.result ?? "");
        const base64 = dataUrl.includes(",") ? dataUrl.split(",", 2)[1] : dataUrl;
        setBusy("photo");
        try {
          const uploaded = await apiRequest<{ user: { avatar_url?: string | null } }>(
            "/api/auth/me/avatar",
            authToken,
            {
              method: "POST",
              body: JSON.stringify({ content_type: file.type, data_base64: base64 }),
            },
          );
          onPhotoChanged(uploaded.user.avatar_url ?? null);
          setMessage("Photo updated — your avatar will use this photo.");
        } catch (reason) {
          setMessage(reason instanceof Error ? reason.message : "Photo upload failed.");
        } finally {
          setBusy("");
        }
      };
      reader.readAsDataURL(file);
    };
    input.click();
  };

  const removePhoto = async () => {
    setBusy("photo");
    try {
      await apiRequest("/api/auth/me", authToken, {
        method: "PATCH",
        body: JSON.stringify({ avatar_url: null }),
      });
      onPhotoChanged(null);
      setMessage("Photo removed. Add a photo to use the AI Avatar.");
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "Could not remove photo.");
    } finally {
      setBusy("");
    }
  };

  // Avatar answers chat: pick fairly at random among recent
  // unanswered questions, one at a time, backend cooldown applies.
  useEffect(() => {
    if (!presenting || !answersEnabled || pauseAnswers) return;
    const timer = setInterval(() => {
      if (answeringRef.current) return;
      const candidates = chat.filter(
        (m) =>
          !m.system &&
          m.name !== sellerName &&
          !handledIds.current.has(m.id) &&
          isAnswerableQuestion(m.text),
      );
      if (!candidates.length) return;
      const recent = candidates.slice(-8);
      const pick = recent[Math.floor(Math.random() * recent.length)];
      handledIds.current.add(pick.id);
      setQueueTick((n) => n + 1);
      answeringRef.current = true;
      void apiRequest<{ answered: boolean; skipped?: string }>(
        `/api/shows/${showId}/avatar-answer`,
        authToken,
        {
          method: "POST",
          body: JSON.stringify({
            question: pick.text,
            asker_name: pick.name,
            voice_lang: voiceLang,
            item_id: itemId,
            answers_enabled: true,
          }),
        },
      )
        .catch(() => undefined)
        .finally(() => {
          answeringRef.current = false;
        });
    }, 14000);
    return () => clearInterval(timer);
  }, [presenting, answersEnabled, pauseAnswers, chat, sellerName, showId, authToken, voiceLang, itemId]);

  const photo = resolveAvatarPhoto(photoUrl);
  return (
    <View style={styles.panel}>
      <View style={styles.panelHeader}>
        <Text style={styles.panelTitle}>AI Avatar Host</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Close AI Avatar panel" onPress={onClose} style={({ pressed }) => [styles.smallButton, pressed && styles.pressed]}>
          <Text style={styles.smallButtonText}>Close</Text>
        </Pressable>
      </View>
      <ScrollView style={styles.panelScroll} showsVerticalScrollIndicator={false}>
        <Text style={styles.help}>
          Your photo presents {itemTitle || "the product"} with an AI voice
          (device voice, not your voice) and captions. Buyers see an
          “AI Avatar” label — it is not your live camera.
        </Text>
        <View style={styles.photoRow}>
          {photo ? (
            <Image source={{ uri: photo }} style={styles.panelPhoto} resizeMode="cover" />
          ) : (
            <View style={[styles.panelPhoto, styles.photoFallback]}>
              <Text style={styles.photoInitial}>{(sellerName || "S").slice(0, 1).toUpperCase()}</Text>
            </View>
          )}
          <View style={styles.photoActions}>
            <Pressable accessibilityRole="button" onPress={pickPhoto} style={({ pressed }) => [styles.smallButton, pressed && styles.pressed]}>
              <Text style={styles.smallButtonText}>{photoUrl ? "Replace photo" : "Upload my photo"}</Text>
            </Pressable>
            {photoUrl ? (
              <Pressable accessibilityRole="button" onPress={() => void removePhoto()} style={({ pressed }) => [styles.smallButton, pressed && styles.pressed]}>
                <Text style={styles.smallButtonText}>Remove photo</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked: consent }}
          accessibilityLabel="This is my photo, I have rights to use it"
          onPress={() => setConsent((v) => !v)}
          style={styles.consentRow}
        >
          <Text style={styles.consentBox}>{consent ? "☑" : "☐"}</Text>
          <Text style={styles.consentText}>
            This is my photo / I have rights to use it
          </Text>
        </Pressable>
        <Text style={styles.label}>Voice language</Text>
        <View style={styles.chipRow}>
          {AVATAR_VOICES.map((voice) => (
            <Pressable
              key={voice.lang}
              accessibilityRole="button"
              accessibilityState={{ selected: voiceLang === voice.lang }}
              onPress={() => setVoiceLang(voice.lang)}
              style={({ pressed }) => [
                styles.chip,
                voiceLang === voice.lang && styles.chipSelected,
                pressed && styles.pressed,
              ]}
            >
              <Text style={[styles.chipText, voiceLang === voice.lang && styles.chipTextSelected]}>
                {voice.label}
              </Text>
            </Pressable>
          ))}
        </View>
        <Pressable
          accessibilityRole="button"
          disabled={Boolean(busy)}
          onPress={() => void generateScript()}
          style={({ pressed }) => [styles.secondaryButton, pressed && styles.pressed]}
        >
          <Text style={styles.secondaryButtonText}>
            {busy === "script" ? "Writing script…" : "✨ Generate script from listing"}
          </Text>
        </Pressable>
        {scriptSource ? <Text style={styles.help}>{scriptSource}</Text> : null}
        <TextInput
          value={script}
          onChangeText={setScript}
          multiline
          placeholder="Avatar script — generate above or type your pitch"
          placeholderTextColor={colors.liveMuted}
          style={styles.scriptInput}
          accessibilityLabel="Avatar script"
        />
        {presenting ? (
          <Pressable accessibilityRole="button" onPress={() => void stop()} style={({ pressed }) => [styles.stopButton, pressed && styles.pressed]}>
            <Text style={styles.stopButtonText}>⏹ Stop avatar</Text>
          </Pressable>
        ) : (
          <Pressable
            accessibilityRole="button"
            disabled={Boolean(busy)}
            onPress={() => void present()}
            style={({ pressed }) => [styles.presentButton, pressed && styles.pressed]}
          >
            <Text style={styles.presentButtonText}>
              {busy === "present" ? "Starting…" : "▶ Present product with AI Avatar"}
            </Text>
          </Pressable>
        )}
        <View style={styles.answersRow}>
          <View style={styles.answersText}>
            <Text style={styles.label}>Avatar answers chat</Text>
            <Text style={styles.help}>
              {answersEnabled
                ? pauseAnswers
                  ? "Paused for final bid seconds — resumes after."
                  : `On — ${queue.length} question${queue.length === 1 ? "" : "s"} waiting. Answers use listing details only.`
                : "Off — turn on and the avatar reads a random buyer question and answers from listing details."}
            </Text>
          </View>
          <Pressable
            accessibilityRole="switch"
            accessibilityState={{ checked: answersEnabled }}
            accessibilityLabel="Avatar answers chat"
            onPress={() => setAnswersEnabled((v) => !v)}
            style={({ pressed }) => [
              styles.toggle,
              answersEnabled && styles.toggleOn,
              pressed && styles.pressed,
            ]}
          >
            <Text style={[styles.toggleText, answersEnabled && styles.toggleTextOn]}>
              {answersEnabled ? "ON" : "OFF"}
            </Text>
          </Pressable>
        </View>
        {queue.length ? (
          <View style={styles.queueBox}>
            <Text style={styles.label}>Waiting questions</Text>
            {queue.slice(-4).map((m) => (
              <Text key={m.id} numberOfLines={1} style={styles.queueText}>
                {m.name}: {m.text}
              </Text>
            ))}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Skip next question"
              onPress={() => {
                const next = queue[queue.length - 1];
                if (next) handledIds.current.add(next.id);
                setQueueTick((n) => n + 1);
              }}
              style={({ pressed }) => [styles.smallButton, pressed && styles.pressed]}
            >
              <Text style={styles.smallButtonText}>Skip question</Text>
            </Pressable>
          </View>
        ) : null}
        {message ? (
          <Text accessibilityRole="alert" style={styles.message}>{message}</Text>
        ) : null}
      </ScrollView>
    </View>
  );
}

const styles = themedStyles(() =>
  StyleSheet.create({
    stageWrap: {
      position: "absolute",
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      zIndex: 3,
      overflow: "hidden",
      backgroundColor: "#141016",
    },
    stageBackdrop: {
      position: "absolute",
      top: 0, left: 0, right: 0, bottom: 0,
      width: "100%",
      height: "100%",
    },
    stagePhotoWrap: {
      position: "absolute",
      top: 0, left: 0, right: 0, bottom: 0,
    },
    stagePhoto: {
      width: "100%",
      height: "100%",
      // Face-safe crop on web: keep the top of the portrait in
      // frame when the photo is wider than the stage.
      objectPosition: "50% 18%",
    } as never,
    stageScrimTop: {
      position: "absolute",
      top: 0, left: 0, right: 0, height: 130,
      backgroundColor: "rgba(0,0,0,.28)",
    },
    stageScrimBottom: {
      position: "absolute",
      left: 0, right: 0, bottom: 0, height: "46%",
      backgroundColor: "rgba(0,0,0,.34)",
    },
    aiDot: {
      width: 7, height: 7, borderRadius: 4,
      backgroundColor: colors.shopPink,
    },
    stageStop: {
      position: "absolute",
      top: 96,
      right: 10,
      minHeight: 32,
      borderRadius: radii.pill,
      backgroundColor: "rgba(10,10,14,.72)",
      borderWidth: 1,
      borderColor: colors.liveBorder,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 10,
      zIndex: 22,
    },
    photoFallback: { alignItems: "center", justifyContent: "center" },
    photoInitial: { color: colors.heartYellow, fontSize: 44, fontWeight: "800" },
    aiLabel: {
      position: "absolute",
      top: 54,
      alignSelf: "center",
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      backgroundColor: "rgba(10,10,14,.72)",
      borderWidth: 1,
      borderColor: "rgba(255,255,255,.35)",
      borderRadius: radii.pill,
      paddingHorizontal: 10,
      paddingVertical: 4,
      zIndex: 22,
    },
    aiLabelText: { color: "#ffffff", fontSize: 10, fontWeight: "800" },
    captionBox: {
      alignSelf: "flex-start",
      maxWidth: "82%",
      backgroundColor: "rgba(10,10,14,.72)",
      borderWidth: 1,
      borderColor: "rgba(255,255,255,.28)",
      borderRadius: radii.md,
      paddingHorizontal: 10,
      paddingVertical: 6,
    },
    captionText: { color: colors.liveText, fontSize: 12, lineHeight: 17, fontWeight: "600" },
    captionRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
    equalizer: { color: colors.heartYellow, fontSize: 12, fontWeight: "800" },
    panel: {
      position: "absolute",
      left: 10,
      right: 10,
      bottom: 150,
      maxHeight: "54%",
      zIndex: 42,
      backgroundColor: "rgba(10,10,14,.96)",
      borderWidth: 1,
      borderColor: colors.liveBorder,
      borderRadius: radii.xl,
      padding: spacing.md,
      gap: spacing.sm,
    },
    panelHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    panelTitle: { color: colors.liveText, fontSize: 15, fontWeight: "800" },
    panelScroll: { flexGrow: 0 },
    help: { color: colors.liveMuted, fontSize: 11, lineHeight: 16 },
    label: { color: colors.liveText, fontSize: 12, fontWeight: "800" },
    photoRow: { flexDirection: "row", alignItems: "center", gap: 12, marginVertical: 8 },
    panelPhoto: { width: 64, height: 64, borderRadius: 32, overflow: "hidden", backgroundColor: colors.liveOverlay },
    photoActions: { gap: 6 },
    consentRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 6 },
    consentBox: { color: colors.heartYellow, fontSize: 18 },
    consentText: { color: colors.liveText, fontSize: 12, fontWeight: "700", flex: 1 },
    chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginVertical: 6 },
    chip: {
      borderWidth: 1, borderColor: colors.liveBorder, borderRadius: radii.pill,
      paddingHorizontal: 10, paddingVertical: 6, backgroundColor: colors.liveOverlay,
    },
    chipSelected: { backgroundColor: colors.heartYellow, borderColor: colors.heartYellow },
    chipText: { color: colors.liveText, fontSize: 11, fontWeight: "700" },
    chipTextSelected: { color: colors.onYellow },
    scriptInput: {
      minHeight: 84, color: colors.liveText, fontSize: 12, lineHeight: 17,
      borderWidth: 1, borderColor: colors.liveBorder, borderRadius: radii.md,
      padding: 10, textAlignVertical: "top", marginVertical: 6,
      backgroundColor: colors.liveOverlay,
    },
    presentButton: {
      minHeight: 48, borderRadius: radii.pill, backgroundColor: colors.heartYellow,
      alignItems: "center", justifyContent: "center", paddingHorizontal: 14,
    },
    presentButtonText: { color: colors.onYellow, fontSize: 13, fontWeight: "800" },
    stopButton: {
      minHeight: 48, borderRadius: radii.pill, backgroundColor: "#e53935",
      alignItems: "center", justifyContent: "center", paddingHorizontal: 14,
    },
    stopButtonText: { color: "#fff", fontSize: 13, fontWeight: "800" },
    secondaryButton: {
      minHeight: 42, borderRadius: radii.pill, borderWidth: 1,
      borderColor: colors.heartYellow, alignItems: "center", justifyContent: "center",
      paddingHorizontal: 12, marginTop: 4,
    },
    secondaryButtonText: { color: colors.heartYellow, fontSize: 12, fontWeight: "800" },
    smallButton: {
      minHeight: 34, borderRadius: radii.pill, backgroundColor: colors.liveOverlay,
      borderWidth: 1, borderColor: colors.liveBorder,
      alignItems: "center", justifyContent: "center", paddingHorizontal: 10,
    },
    smallButtonText: { color: colors.liveText, fontSize: 11, fontWeight: "700" },
    answersRow: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: 12 },
    answersText: { flex: 1, gap: 2 },
    toggle: {
      minWidth: 56, minHeight: 36, borderRadius: radii.pill,
      borderWidth: 1, borderColor: colors.liveBorder,
      alignItems: "center", justifyContent: "center", backgroundColor: colors.liveOverlay,
    },
    toggleOn: { backgroundColor: colors.heartYellow, borderColor: colors.heartYellow },
    toggleText: { color: colors.liveMuted, fontSize: 11, fontWeight: "800" },
    toggleTextOn: { color: colors.onYellow },
    queueBox: { gap: 4, marginTop: 8 },
    queueText: { color: colors.liveMuted, fontSize: 11 },
    message: { color: colors.heartYellow, fontSize: 11, fontWeight: "700", marginTop: 8, lineHeight: 16 },
    pressed: { opacity: 0.72 },
  }),
);
