import { useEffect, useMemo, useRef, useState } from "react";
import {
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
  estimatedSpeechMs,
  isAnswerableQuestion,
} from "../avatarHost";
import type {
  AnamProviderStatus,
  AnamSavedConfig,
  AvatarAnswer,
  AvatarPresent,
} from "../avatarHost";
import type { ChatMessage } from "../hooks/useAuctionSocket";
import { colors, radii, spacing, themedStyles } from "../theme";
import { AnamVideo } from "./AnamVideo";
import type { AnamTalkRequest } from "./AnamVideo";

/**
 * REAL photoreal AI Avatar Host (Anam, v1.0.24). No animated or
 * cartoon avatar anywhere: buyers stream the seller's photoreal
 * Anam avatar (created from their own photo, or a stock real
 * avatar) speaking the grounded script and chat answers.
 */

export function AvatarStage({
  present,
  answer,
  isHost,
  authToken,
  showId,
  voiceOff = false,
  onStop,
}: {
  present: AvatarPresent;
  answer: AvatarAnswer | null;
  isHost: boolean;
  authToken: string;
  showId: string;
  voiceOff?: boolean;
  onStop?: () => void;
}) {
  // Free plan = 1 simultaneous Anam session. The seller does not
  // burn it by default: buyers get the session, seller watches
  // only on tap. Buyers start automatically.
  const [watching, setWatching] = useState(!isHost);
  const [ended, setEnded] = useState("");
  useEffect(() => {
    setWatching(!isHost);
    setEnded("");
  }, [present.startedAt, isHost]);

  const talkRequest: AnamTalkRequest = useMemo(() => {
    if (answer && !answer.replay) {
      return {
        key: `answer-${answer.startedAt}`,
        text: `${answer.askerName} asks: ${answer.question}. ${answer.answer}`,
      };
    }
    // Late joiner: script already spoken — caption only, the
    // avatar idles until the next answer instead of repeating.
    if (Date.now() - present.startedAt > estimatedSpeechMs(present.script)) {
      return null;
    }
    return { key: `present-${present.startedAt}`, text: present.script };
  }, [answer, present]);

  return (
    <View style={styles.stageWrap} pointerEvents="box-none">
      <AnamVideo
        authToken={authToken}
        showId={showId}
        purpose="view"
        active={watching && !ended}
        talkRequest={talkRequest}
        voiceOff={voiceOff}
        posterUrl={present.avatarImageUrl}
        onEnded={(reason) => setEnded(reason)}
      />
      <View pointerEvents="none" style={styles.stageScrimTop} />
      <View pointerEvents="none" style={styles.stageScrimBottom} />
      <View style={styles.aiLabel} pointerEvents="none">
        <View style={styles.aiDot} />
        <Text style={styles.aiLabelText}>
          {`${present.avatarName || "AI host"} · Real AI avatar`}
        </Text>
      </View>
      {isHost && !watching ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Watch buyer view of real avatar"
          onPress={() => setWatching(true)}
          style={({ pressed }) => [styles.watchButton, pressed && styles.pressed]}
        >
          <Text style={styles.watchButtonText}>
            ▶ Watch buyer view (uses your 1 Free session)
          </Text>
        </Pressable>
      ) : null}
      {ended ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Restart real avatar session"
          onPress={() => {
            setEnded("");
            setWatching(true);
          }}
          style={({ pressed }) => [styles.watchButton, pressed && styles.pressed]}
        >
          <Text style={styles.watchButtonText}>↻ Restart avatar session</Text>
        </Pressable>
      ) : null}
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

/** Caption in the bottom stack, above the product card and below
 * chat — never over the avatar's face. */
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
      <Text numberOfLines={2} style={styles.captionText}>
        {caption}
      </Text>
    </View>
  );
}

type StockAvatar = {
  id: string;
  display_name: string;
  image_url: string;
  available_versions: string[];
};
type StockVoice = { id: string; display_name: string; description: string };

type PanelProps = {
  showId: string;
  authToken: string;
  sellerName: string;
  itemId: string | null;
  itemTitle: string;
  presenting: boolean;
  chat: ChatMessage[];
  pauseAnswers: boolean;
  onClose: () => void;
  onPresentingChange: (presenting: boolean) => void;
};

export function AvatarSetupPanel({
  showId,
  authToken,
  sellerName,
  itemId,
  itemTitle,
  presenting,
  chat,
  pauseAnswers,
  onClose,
  onPresentingChange,
}: PanelProps) {
  const [provider, setProvider] = useState<AnamProviderStatus | null>(null);
  const [saved, setSaved] = useState<AnamSavedConfig>({
    anam_avatar_id: "",
    anam_voice_id: "",
    anam_persona_id: "",
    avatar_name: "",
    avatar_image_url: "",
  });
  const [stockAvatars, setStockAvatars] = useState<StockAvatar[]>([]);
  const [stockVoices, setStockVoices] = useState<StockVoice[]>([]);
  const [consent, setConsent] = useState(false);
  const [voiceLang, setVoiceLang] = useState("en-IN");
  const [script, setScript] = useState("");
  const [scriptSource, setScriptSource] = useState("");
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [answersEnabled, setAnswersEnabled] = useState(false);
  const [previewOn, setPreviewOn] = useState(false);
  const [previewTalk, setPreviewTalk] = useState<AnamTalkRequest>(null);
  const handledIds = useRef<Set<string>>(new Set());
  const answeringRef = useRef(false);
  const [, setQueueTick] = useState(0);

  useEffect(() => {
    let live = true;
    apiRequest<{ saved: AnamSavedConfig; provider: AnamProviderStatus }>(
      "/api/shows/avatar-config",
      authToken,
    )
      .then((r) => {
        if (!live) return;
        setSaved(r.saved);
        setProvider(r.provider);
        if (r.provider.connected) {
          void apiRequest<{ avatars: StockAvatar[] }>(
            "/api/shows/avatar/anam-avatars",
            authToken,
          )
            .then((a) => live && setStockAvatars(a.avatars))
            .catch(() => undefined);
          void apiRequest<{ voices: StockVoice[] }>(
            "/api/shows/avatar/anam-voices",
            authToken,
          )
            .then((v) => live && setStockVoices(v.voices))
            .catch(() => undefined);
        }
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [authToken]);

  const queue = useMemo(
    () =>
      chat.filter(
        (m) =>
          !m.system &&
          m.name !== sellerName &&
          !handledIds.current.has(m.id) &&
          isAnswerableQuestion(m.text),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [chat, sellerName],
  );

  const createFromPhoto = () => {
    if (!consent) {
      setMessage("Tick the consent box first: this is my photo / I have rights to use it.");
      return;
    }
    if (Platform.OS !== "web") {
      setMessage("Create-from-photo is web-only here — pick a stock real avatar, or create yours on web.");
      return;
    }
    const doc = (globalThis as { document?: Document }).document;
    if (!doc) return;
    const input = doc.createElement("input");
    input.type = "file";
    input.accept = "image/png,image/jpeg,image/webp";
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return;
      if (file.size > 4_500_000) {
        setMessage("Photo is over Anam's 4.5 MB limit — use a smaller JPG/PNG/WebP.");
        return;
      }
      const reader = new FileReader();
      reader.onload = async () => {
        setBusy("create");
        setMessage("Creating your real avatar from your photo… this can take a minute.");
        try {
          const result = await apiRequest<{
            avatar: StockAvatar;
            saved: AnamSavedConfig;
          }>("/api/shows/avatar/anam-create", authToken, {
            method: "POST",
            body: JSON.stringify({
              display_name: (saved.avatar_name || sellerName || "ShopOn host").slice(0, 50),
              image_base64: String(reader.result ?? ""),
              mime: file.type || "image/jpeg",
              consent_own_photo: true,
            }),
          });
          setSaved(result.saved);
          setMessage("✓ Your real avatar is created and saved. Test speaking below, then present.");
        } catch (reason) {
          setMessage(reason instanceof Error ? reason.message : "Avatar could not be created.");
        } finally {
          setBusy("");
        }
      };
      reader.readAsDataURL(file);
    };
    input.click();
  };

  const saveAvatar = async () => {
    setBusy("save");
    try {
      const result = await apiRequest<{ saved: AnamSavedConfig }>(
        "/api/shows/avatar-config",
        authToken,
        { method: "POST", body: JSON.stringify(saved) },
      );
      setSaved(result.saved);
      setMessage("Saved — this real avatar will host your live shows.");
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "Avatar could not be saved.");
    } finally {
      setBusy("");
    }
  };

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
      setMessage(reason instanceof Error ? reason.message : "Script could not be generated.");
    } finally {
      setBusy("");
    }
  };

  const present = async () => {
    if (busy) return;
    if (!script.trim()) {
      setMessage("Generate or type the script first.");
      return;
    }
    setPreviewOn(false); // free the 1 Free session for buyers
    setBusy("present");
    setMessage("");
    try {
      await saveAvatarQuiet();
      await apiRequest(`/api/shows/${showId}/avatar-present`, authToken, {
        method: "POST",
        body: JSON.stringify({
          script: script.trim(),
          voice_lang: voiceLang,
          item_id: itemId,
          avatar_name: saved.avatar_name,
        }),
      });
      onPresentingChange(true);
      setMessage("Real AI avatar is presenting to buyers now.");
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "Avatar could not start.");
    } finally {
      setBusy("");
    }
  };

  const saveAvatarQuiet = async () => {
    const result = await apiRequest<{ saved: AnamSavedConfig }>(
      "/api/shows/avatar-config",
      authToken,
      { method: "POST", body: JSON.stringify(saved) },
    );
    setSaved(result.saved);
  };

  const stop = async () => {
    setAnswersEnabled(false);
    setPreviewOn(false);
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

  // Avatar answers chat: random among recent unanswered, backend
  // cooldown + grounding enforced server-side.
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
      void apiRequest(`/api/shows/${showId}/avatar-answer`, authToken, {
        method: "POST",
        body: JSON.stringify({
          question: pick.text,
          asker_name: pick.name,
          voice_lang: voiceLang,
          item_id: itemId,
          answers_enabled: true,
        }),
      })
        .catch(() => undefined)
        .finally(() => {
          answeringRef.current = false;
        });
    }, 14000);
    return () => clearInterval(timer);
  }, [presenting, answersEnabled, pauseAnswers, chat, sellerName, showId, authToken, voiceLang, itemId]);

  const connected = provider?.connected ?? false;

  return (
    <View style={styles.panel}>
      <View style={styles.panelHeader}>
        <Text style={styles.panelTitle}>Real AI Avatar Host</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close AI Avatar panel"
          onPress={onClose}
          style={({ pressed }) => [styles.smallButton, pressed && styles.pressed]}
        >
          <Text style={styles.smallButtonText}>Close</Text>
        </Pressable>
      </View>

      <ScrollView
        style={styles.panelScroll}
        contentContainerStyle={styles.panelContent}
        showsVerticalScrollIndicator
      >
        {!connected ? (
          <View style={styles.setupBox}>
            <Text style={styles.setupTitle}>Setup pending — real avatar not connected yet</Text>
            <Text style={styles.help}>
              1. Sign up free at lab.anam.ai (no card: 30 min/month, 3-minute
              sessions).{"\n"}
              2. Create an API key in Anam Lab.{"\n"}
              3. In Railway → your backend service → Variables, add
              ANAM_API_KEY with that key (backend only — never paste it in
              chat or the app).{"\n"}
              4. Redeploy, reopen this panel, create your avatar from your
              photo. No cartoon substitute is shown meanwhile.
            </Text>
          </View>
        ) : (
          <Text style={styles.help}>
            Photoreal avatar by Anam ({provider?.model}). {provider?.limits}{" "}
            Every session uses minutes — preview and present only when ready,
            and stop when done.
          </Text>
        )}

        <Text style={styles.sectionTitle}>1 · Your real avatar</Text>
        <Text style={styles.label}>Avatar name</Text>
        <TextInput
          value={saved.avatar_name}
          onChangeText={(v) => setSaved({ ...saved, avatar_name: v })}
          maxLength={50}
          placeholder={sellerName || "ShopOn host"}
          placeholderTextColor={colors.liveMuted}
          style={styles.nameInput}
          accessibilityLabel="Avatar name"
        />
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
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Upload photo and create my real avatar"
          disabled={!connected || busy === "create"}
          onPress={createFromPhoto}
          style={({ pressed }) => [
            styles.presentButton,
            (!connected || busy === "create") && styles.disabled,
            pressed && styles.pressed,
          ]}
        >
          <Text style={styles.presentButtonText}>
            {busy === "create"
              ? "Creating your real avatar…"
              : "📸 Upload photo → Create my real avatar"}
          </Text>
        </Pressable>
        <Text style={styles.help}>
          Clear front-facing photo, JPG/PNG/WebP up to 4.5 MB. Anam creates a
          photoreal avatar from it; your photo itself is not shown on stage.
        </Text>
        {saved.avatar_image_url ? (
          <View style={styles.currentRow}>
            <Image
              source={{ uri: saved.avatar_image_url }}
              style={styles.currentThumb}
              resizeMode="cover"
            />
            <Text style={styles.help}>
              Current avatar: {saved.avatar_name || "saved"} ✓
            </Text>
          </View>
        ) : null}

        {stockAvatars.length ? (
          <>
            <Text style={styles.label}>Or pick a stock real avatar</Text>
            <View style={styles.stockGrid}>
              {stockAvatars.slice(0, 12).map((a) => (
                <Pressable
                  key={a.id}
                  accessibilityRole="button"
                  accessibilityState={{ selected: saved.anam_avatar_id === a.id }}
                  accessibilityLabel={`Choose stock avatar ${a.display_name}`}
                  onPress={() =>
                    setSaved({
                      ...saved,
                      anam_avatar_id: a.id,
                      avatar_name: a.display_name,
                      avatar_image_url: a.image_url,
                    })
                  }
                  style={({ pressed }) => [
                    styles.stockChoice,
                    saved.anam_avatar_id === a.id && styles.stockSelected,
                    pressed && styles.pressed,
                  ]}
                >
                  {a.image_url ? (
                    <Image
                      source={{ uri: a.image_url }}
                      style={styles.stockThumb}
                      resizeMode="cover"
                    />
                  ) : (
                    <View style={styles.stockThumb} />
                  )}
                  <Text numberOfLines={1} style={styles.stockName}>
                    {a.display_name}
                  </Text>
                </Pressable>
              ))}
            </View>
          </>
        ) : null}

        {stockVoices.length ? (
          <>
            <Text style={styles.label}>Voice</Text>
            <View style={styles.chipRow}>
              {stockVoices.slice(0, 10).map((v) => (
                <Pressable
                  key={v.id}
                  accessibilityRole="button"
                  accessibilityState={{ selected: saved.anam_voice_id === v.id }}
                  onPress={() => setSaved({ ...saved, anam_voice_id: v.id })}
                  style={({ pressed }) => [
                    styles.chip,
                    saved.anam_voice_id === v.id && styles.chipSelected,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text
                    style={[
                      styles.chipText,
                      saved.anam_voice_id === v.id && styles.chipTextSelected,
                    ]}
                  >
                    {v.display_name}
                  </Text>
                </Pressable>
              ))}
            </View>
          </>
        ) : null}

        <Text style={styles.label}>Anam persona ID (optional, from Anam Lab)</Text>
        <TextInput
          value={saved.anam_persona_id}
          onChangeText={(v) => setSaved({ ...saved, anam_persona_id: v.trim() })}
          maxLength={64}
          placeholder="Leave empty to use the avatar above"
          placeholderTextColor={colors.liveMuted}
          style={styles.nameInput}
          accessibilityLabel="Anam persona ID"
        />

        <View style={styles.previewBox}>
          <AnamVideo
            authToken={authToken}
            purpose="preview"
            active={previewOn}
            talkRequest={previewTalk}
            posterUrl={saved.avatar_image_url}
            onEnded={() => setPreviewOn(false)}
          />
          {!previewOn ? (
            <View style={styles.previewHint} pointerEvents="none">
              <Text style={styles.help}>
                Preview uses Anam minutes (Free: 3-min session).
              </Text>
            </View>
          ) : null}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Test real avatar speaking"
          disabled={!connected}
          onPress={async () => {
            if (previewOn) {
              setPreviewOn(false);
              return;
            }
            await saveAvatarQuiet().catch(() => undefined);
            setPreviewTalk({
              key: `preview-${Date.now()}`,
              text: `Hello everyone, I am ${saved.avatar_name || "your host"}, your real AI host on ShopOn. Welcome to the show, look at this product and place your bid now.`,
            });
            setPreviewOn(true);
          }}
          style={({ pressed }) => [
            styles.secondaryButton,
            !connected && styles.disabled,
            pressed && styles.pressed,
          ]}
        >
          <Text style={styles.secondaryButtonText}>
            {previewOn ? "⏹ Stop preview" : "▶ Test speaking (real avatar)"}
          </Text>
        </Pressable>

        <Text style={styles.sectionTitle}>2 · Script{itemTitle ? ` — ${itemTitle}` : ""}</Text>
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
              <Text
                style={[
                  styles.chipText,
                  voiceLang === voice.lang && styles.chipTextSelected,
                ]}
              >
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

        <Text style={styles.sectionTitle}>3 · Answers chat</Text>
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
      </ScrollView>

      {message ? (
        <Text accessibilityRole="alert" style={styles.message}>
          {message}
        </Text>
      ) : null}
      <View style={styles.panelFooter}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Save my avatar"
          disabled={busy === "save"}
          onPress={() => void saveAvatar()}
          style={({ pressed }) => [styles.footerSecondary, pressed && styles.pressed]}
        >
          <Text style={styles.secondaryButtonText}>
            {busy === "save" ? "Saving…" : "Save avatar"}
          </Text>
        </Pressable>
        {presenting ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => void stop()}
            style={({ pressed }) => [styles.footerPresent, styles.stopButton, pressed && styles.pressed]}
          >
            <Text style={styles.stopButtonText}>⏹ Stop avatar</Text>
          </Pressable>
        ) : (
          <Pressable
            accessibilityRole="button"
            disabled={!connected || Boolean(busy)}
            onPress={() => void present()}
            style={({ pressed }) => [
              styles.footerPresent,
              styles.presentButton,
              (!connected || Boolean(busy)) && styles.disabled,
              pressed && styles.pressed,
            ]}
          >
            <Text style={styles.presentButtonText}>
              {busy === "present"
                ? "Starting…"
                : connected
                  ? "▶ Present with real avatar"
                  : "Setup pending"}
            </Text>
          </Pressable>
        )}
      </View>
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
    stageScrimTop: {
      position: "absolute",
      top: 0, left: 0, right: 0, height: 120,
      backgroundColor: "rgba(0,0,0,.28)",
      zIndex: 5,
    },
    stageScrimBottom: {
      position: "absolute",
      left: 0, right: 0, bottom: 0, height: "42%",
      backgroundColor: "rgba(0,0,0,.30)",
      zIndex: 5,
    },
    aiDot: {
      width: 7, height: 7, borderRadius: 4,
      backgroundColor: colors.shopPink,
    },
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
    watchButton: {
      position: "absolute",
      top: 118,
      alignSelf: "center",
      backgroundColor: colors.heartYellow,
      borderRadius: radii.pill,
      paddingHorizontal: 14,
      paddingVertical: 9,
      zIndex: 24,
    },
    watchButtonText: { color: colors.onYellow, fontSize: 12, fontWeight: "800" },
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
    captionBox: {
      alignSelf: "flex-start",
      maxWidth: "80%",
      backgroundColor: "rgba(10,10,14,.78)",
      borderWidth: 1,
      borderColor: "rgba(255,255,255,.28)",
      borderRadius: radii.md,
      paddingHorizontal: 10,
      paddingVertical: 6,
    },
    captionText: { color: colors.liveText, fontSize: 12, lineHeight: 17, fontWeight: "600" },
    panel: {
      position: "absolute",
      top: 64,
      left: 10,
      right: 10,
      bottom: 12,
      maxWidth: 560,
      alignSelf: "center",
      zIndex: 60,
      backgroundColor: "#120d18",
      borderWidth: 1,
      borderColor: colors.liveBorder,
      borderRadius: radii.xl,
      padding: spacing.md,
      gap: spacing.sm,
      shadowColor: "#000",
      shadowOpacity: 0.55,
      shadowRadius: 18,
      elevation: 12,
    },
    panelHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingBottom: spacing.sm,
      borderBottomWidth: 1,
      borderBottomColor: colors.liveBorder,
    },
    panelTitle: { color: colors.liveText, fontSize: 15, fontWeight: "800" },
    panelScroll: { flex: 1 },
    panelContent: { gap: spacing.sm, paddingVertical: spacing.sm },
    panelFooter: {
      flexDirection: "row",
      gap: spacing.sm,
      paddingTop: spacing.sm,
      borderTopWidth: 1,
      borderTopColor: colors.liveBorder,
    },
    footerSecondary: {
      flex: 1,
      minHeight: 48,
      borderRadius: radii.pill,
      borderWidth: 1,
      borderColor: colors.heartYellow,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 10,
    },
    footerPresent: { flex: 1.6 },
    setupBox: {
      backgroundColor: "rgba(255,212,0,.10)",
      borderWidth: 1,
      borderColor: colors.heartYellow,
      borderRadius: radii.md,
      padding: spacing.md,
      gap: 6,
    },
    setupTitle: { color: colors.heartYellow, fontSize: 13, fontWeight: "800" },
    sectionTitle: {
      color: colors.liveText,
      fontSize: 13,
      fontWeight: "800",
      marginTop: spacing.md,
      paddingTop: spacing.sm,
      borderTopWidth: 1,
      borderTopColor: colors.liveBorder,
    },
    help: { color: colors.liveMuted, fontSize: 11, lineHeight: 16 },
    label: { color: colors.liveText, fontSize: 12, fontWeight: "800" },
    consentRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 6 },
    consentBox: { color: colors.heartYellow, fontSize: 18 },
    consentText: { color: colors.liveText, fontSize: 12, fontWeight: "700", flex: 1 },
    chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginVertical: 4 },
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
      padding: 10, textAlignVertical: "top",
      backgroundColor: colors.liveOverlay,
    },
    nameInput: {
      minHeight: 42, color: colors.liveText, fontSize: 13, fontWeight: "700",
      borderWidth: 1, borderColor: colors.liveBorder, borderRadius: radii.md,
      paddingHorizontal: 10, backgroundColor: colors.liveOverlay,
    },
    presentButton: {
      minHeight: 48, borderRadius: radii.pill, backgroundColor: colors.heartYellow,
      alignItems: "center", justifyContent: "center", paddingHorizontal: 14,
    },
    presentButtonText: { color: colors.onYellow, fontSize: 13, fontWeight: "800", textAlign: "center" },
    stopButton: {
      minHeight: 48, borderRadius: radii.pill, backgroundColor: "#e53935",
      alignItems: "center", justifyContent: "center", paddingHorizontal: 14,
    },
    stopButtonText: { color: "#fff", fontSize: 13, fontWeight: "800" },
    secondaryButton: {
      minHeight: 42, borderRadius: radii.pill, borderWidth: 1,
      borderColor: colors.heartYellow, alignItems: "center", justifyContent: "center",
      paddingHorizontal: 12,
    },
    secondaryButtonText: { color: colors.heartYellow, fontSize: 12, fontWeight: "800", textAlign: "center" },
    smallButton: {
      minHeight: 34, borderRadius: radii.pill, backgroundColor: colors.liveOverlay,
      borderWidth: 1, borderColor: colors.liveBorder,
      alignItems: "center", justifyContent: "center", paddingHorizontal: 10,
    },
    smallButtonText: { color: colors.liveText, fontSize: 11, fontWeight: "700" },
    answersRow: { flexDirection: "row", alignItems: "center", gap: 10 },
    answersText: { flex: 1, gap: 2 },
    toggle: {
      minWidth: 56, minHeight: 36, borderRadius: radii.pill,
      borderWidth: 1, borderColor: colors.liveBorder,
      alignItems: "center", justifyContent: "center", backgroundColor: colors.liveOverlay,
    },
    toggleOn: { backgroundColor: colors.heartYellow, borderColor: colors.heartYellow },
    toggleText: { color: colors.liveMuted, fontSize: 11, fontWeight: "800" },
    toggleTextOn: { color: colors.onYellow },
    queueBox: { gap: 4 },
    queueText: { color: colors.liveMuted, fontSize: 11 },
    message: { color: colors.heartYellow, fontSize: 11, fontWeight: "700", lineHeight: 16 },
    stockGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    stockChoice: {
      width: "31%",
      borderWidth: 2, borderColor: colors.liveBorder,
      borderRadius: radii.md, padding: 4, gap: 4,
      backgroundColor: colors.liveOverlay,
    },
    stockSelected: { borderColor: colors.heartYellow },
    stockThumb: {
      width: "100%", height: 92, borderRadius: radii.sm ?? 8,
      backgroundColor: colors.liveOverlay,
    },
    stockName: { color: colors.liveText, fontSize: 11, fontWeight: "700", textAlign: "center" },
    currentRow: { flexDirection: "row", alignItems: "center", gap: 10 },
    currentThumb: { width: 52, height: 52, borderRadius: 26 },
    previewBox: {
      height: 280,
      borderRadius: radii.md,
      overflow: "hidden",
      backgroundColor: "#141016",
      borderWidth: 1,
      borderColor: colors.liveBorder,
    },
    previewHint: {
      position: "absolute",
      bottom: 10,
      alignSelf: "center",
      backgroundColor: "rgba(10,10,14,.78)",
      borderRadius: radii.pill,
      paddingHorizontal: 10,
      paddingVertical: 4,
    },
    disabled: { opacity: 0.45 },
    pressed: { opacity: 0.72 },
  }),
);
