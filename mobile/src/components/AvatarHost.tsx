import { createElement, useEffect, useMemo, useRef, useState } from "react";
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
  AVATAR_CHARACTERS,
  AVATAR_VOICES,
  HAIR_COLORS,
  OUTFIT_COLORS,
  SKIN_TONES,
  avatarCharacter,
  avatarConfigFromPhoto,
  characterWithConfig,
  configFromCharacter,
  estimatedSpeechMs,
  isAnswerableQuestion,
  mouthAmplitudeAt,
  speakAvatarText,
  stopAvatarSpeech,
  visemeAt,
} from "../avatarHost";
import type {
  AvatarAnswer,
  AvatarCharacterDef,
  AvatarConfig,
  AvatarId,
  AvatarPresent,
} from "../avatarHost";
import type { ChatMessage } from "../hooks/useAuctionSocket";
import { colors, radii, spacing, themedStyles } from "../theme";

/**
 * AI Avatar Host: a ready-made animated avatar character (not a
 * photo) VISIBLY speaks — viseme mouth shapes synced to the AI
 * voice, blinking, gestures. Voice is device text-to-speech
 * ("AI voice"), not the seller's voice, not photoreal lip-sync.
 */

/** Ready-made animated avatar character (drawn in code — not a
 * photo). Visibly speaks: viseme mouth shapes synced to the AI
 * voice, blinking, brows, head nod/tilt, hand gestures. */
export function AvatarCharacter({
  avatarId,
  config,
  speakingText,
  speaking,
  gesture = "idle",
  height,
}: {
  avatarId: AvatarId;
  config?: AvatarConfig | null;
  speakingText: string;
  speaking: boolean;
  gesture?: "idle" | "wave" | "point" | "thumbsup";
  height?: number;
}) {
  const character = characterWithConfig(avatarId, config);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const canvasRef = useRef<unknown>(null);
  const stateRef = useRef({ speaking, speakingText, gesture, startedAt: 0, amp: 0 });
  stateRef.current.speaking = speaking;
  stateRef.current.speakingText = speakingText;
  stateRef.current.gesture = gesture;
  const wasSpeaking = useRef(false);
  if (speaking && !wasSpeaking.current) stateRef.current.startedAt = Date.now();
  wasSpeaking.current = speaking;

  const [nativeTick, setNativeTick] = useState(0);
  useEffect(() => {
    if (Platform.OS === "web") return;
    const timer = setInterval(() => setNativeTick((n) => n + 1), 90);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (Platform.OS !== "web") return;
    let raf = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const canvas = canvasRef.current as HTMLCanvasElement | null;
      if (!canvas || !size.width || !size.height) return;
      const dpr = Math.min(2, (globalThis as { devicePixelRatio?: number }).devicePixelRatio ?? 1);
      const W = size.width;
      const H = size.height;
      if (canvas.width !== Math.round(W * dpr)) {
        canvas.width = Math.round(W * dpr);
        canvas.height = Math.round(H * dpr);
      }
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawAvatar(ctx, W, H, character, stateRef.current, Date.now());
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size.width, size.height, avatarId, config]);

  const wrapStyle = height
    ? { width: "100%" as const, height, borderRadius: 14, overflow: "hidden" as const, backgroundColor: "#17101d" }
    : styles.stagePhotoWrap;

  if (Platform.OS !== "web") {
    // Native approximation: layered shapes, animated mouth/blink.
    const elapsed = speaking ? nativeTick * 90 : 0;
    const amp = speaking ? mouthAmplitudeAt(speakingText, elapsed) : 0;
    const blink = nativeTick % 38 === 0;
    const W = size.width || 320;
    const face = Math.min(W * 0.46, 210);
    return (
      <View
        style={[wrapStyle, { alignItems: "center", backgroundColor: "#1d1226" }]}
        onLayout={(e) => setSize({ width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height })}
      >
        <View style={{ position: "absolute", bottom: 0, width: W * 0.92, height: "42%", backgroundColor: character.outfit, borderTopLeftRadius: 90, borderTopRightRadius: 90 }} />
        <View style={{ position: "absolute", bottom: "34%", width: face * 0.34, height: face * 0.4, backgroundColor: character.skinShade, borderRadius: 18 }} />
        {character.hairStyle === "long" ? (
          <View style={{ position: "absolute", top: "9%", width: face * 1.28, height: face * 1.9, backgroundColor: character.hair, borderRadius: face * 0.64 }} />
        ) : null}
        <View style={{ position: "absolute", top: "12%", width: face, height: face * 1.18, backgroundColor: character.skin, borderRadius: face * 0.5, alignItems: "center" }}>
          <View style={{ position: "absolute", top: -face * 0.08, width: face * 1.02, height: face * (character.hairStyle === "bun" ? 0.42 : 0.36), backgroundColor: character.hair, borderTopLeftRadius: face * 0.5, borderTopRightRadius: face * 0.5 }} />
          {character.hairStyle === "bun" ? (
            <View style={{ position: "absolute", top: -face * 0.3, width: face * 0.36, height: face * 0.36, borderRadius: face * 0.18, backgroundColor: character.hair }} />
          ) : null}
          <View style={{ flexDirection: "row", gap: face * 0.22, marginTop: face * 0.48 }}>
            {[0, 1].map((i) => (
              <View key={i} style={{ width: face * 0.11, height: blink ? 2 : face * 0.075, borderRadius: 99, backgroundColor: "#221612" }} />
            ))}
          </View>
          <View
            style={{
              marginTop: face * 0.2,
              width: face * (0.2 + amp * 0.08),
              height: Math.max(3, amp * face * 0.16),
              borderRadius: 99,
              backgroundColor: amp > 0.06 ? "#5c1d24" : character.lip,
              borderWidth: 2,
              borderColor: character.lip,
              overflow: "hidden",
            }}
          >
            {amp > 0.4 ? <View style={{ height: "34%", backgroundColor: "#fffaf0", marginHorizontal: "16%" }} /> : null}
          </View>
        </View>
        <Text style={{ position: "absolute", bottom: 10, color: "#fff", fontSize: 11, fontWeight: "800" }}>
          {character.name} · AI host
        </Text>
      </View>
    );
  }

  return (
    <View
      style={wrapStyle}
      onLayout={(e) => setSize({ width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height })}
    >
      {createElement("canvas", {
        ref: canvasRef,
        style: { width: "100%", height: "100%", display: "block" },
        "aria-label": `${character.name}, AI Avatar host speaking`,
      })}
    </View>
  );
}

type DrawState = {
  speaking: boolean;
  speakingText: string;
  gesture: "idle" | "wave" | "point" | "thumbsup";
  startedAt: number;
  amp: number;
};

function ellipse(ctx: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, fill: string) {
  ctx.beginPath();
  ctx.ellipse(x, y, Math.max(0.5, rx), Math.max(0.5, ry), 0, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
}

function limb(
  ctx: CanvasRenderingContext2D,
  x1: number, y1: number, x2: number, y2: number,
  width: number, color: string,
) {
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = "round";
  ctx.stroke();
}

function drawAvatar(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  c: AvatarCharacterDef,
  st: DrawState,
  now: number,
) {
  const target = st.speaking ? mouthAmplitudeAt(st.speakingText, now - st.startedAt) : 0;
  st.amp += (target - st.amp) * 0.5;
  const amp = st.amp;
  const viseme = st.speaking ? visemeAt(st.speakingText, now - st.startedAt) : "closed";
  const breathe = Math.sin(now / 1400) * H * 0.004;
  const nod = st.speaking ? Math.sin(now / 420) * H * 0.006 : Math.sin(now / 1600) * H * 0.003;
  const tilt = (st.speaking ? Math.sin(now / 900) * 0.035 : Math.sin(now / 2200) * 0.015);

  // Stage backdrop: deep plum with soft spotlight + accent ring.
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, "#2a1738");
  bg.addColorStop(0.55, "#1a0f24");
  bg.addColorStop(1, "#100914");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  const spot = ctx.createRadialGradient(W / 2, H * 0.34, 10, W / 2, H * 0.34, W * 0.75);
  spot.addColorStop(0, "rgba(255,212,0,0.20)");
  spot.addColorStop(1, "rgba(255,212,0,0)");
  ctx.fillStyle = spot;
  ctx.fillRect(0, 0, W, H);
  ctx.beginPath();
  ctx.ellipse(W / 2, H * 0.4, W * 0.4, H * 0.34, 0, 0, Math.PI * 2);
  ctx.strokeStyle = "rgba(233,30,99,0.35)";
  ctx.lineWidth = Math.max(2, W * 0.006);
  ctx.stroke();

  const cx = W / 2;
  const faceW = Math.min(W * 0.44, H * 0.34);
  const faceH = faceW * 1.22;
  const headY = H * 0.16 + nod;
  const chinY = headY + faceH;
  const shoulderY = chinY + faceH * 0.34 + breathe;

  // Long hair behind torso.
  if (c.hairStyle === "long") {
    ctx.beginPath();
    ctx.ellipse(cx, headY + faceH * 0.85, faceW * 0.78, faceH * 1.05, 0, 0, Math.PI * 2);
    ctx.fillStyle = c.hair;
    ctx.fill();
  }

  // Torso / outfit with accent collar + ShopOn stripe.
  ctx.beginPath();
  ctx.moveTo(cx - W * 0.46, H);
  ctx.bezierCurveTo(cx - W * 0.44, shoulderY + H * 0.06, cx - faceW * 0.72, shoulderY, cx - faceW * 0.34, shoulderY - H * 0.012);
  ctx.lineTo(cx + faceW * 0.34, shoulderY - H * 0.012);
  ctx.bezierCurveTo(cx + faceW * 0.72, shoulderY, cx + W * 0.44, shoulderY + H * 0.06, cx + W * 0.46, H);
  ctx.closePath();
  ctx.fillStyle = c.outfit;
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(cx - faceW * 0.34, shoulderY);
  ctx.lineTo(cx, shoulderY + faceH * 0.42);
  ctx.lineTo(cx + faceW * 0.34, shoulderY);
  ctx.lineTo(cx + faceW * 0.2, shoulderY);
  ctx.lineTo(cx, shoulderY + faceH * 0.3);
  ctx.lineTo(cx - faceW * 0.2, shoulderY);
  ctx.closePath();
  ctx.fillStyle = c.accent;
  ctx.fill();
  ellipse(ctx, cx, shoulderY + faceH * 0.52, faceW * 0.09, faceW * 0.09, "#ffffff");
  ctx.fillStyle = c.outfit === "#ffd400" ? "#e91e63" : "#ffd400";
  ctx.font = `800 ${Math.round(faceW * 0.13)}px sans-serif`;
  ctx.textAlign = "center";
  ctx.fillText("S", cx, shoulderY + faceH * 0.52 + faceW * 0.045);

  // Arms + gestures (drawn over torso, under head for wave hand).
  const shoulderL = { x: cx - W * 0.34, y: shoulderY + H * 0.05 };
  const shoulderR = { x: cx + W * 0.34, y: shoulderY + H * 0.05 };
  const armW = Math.max(14, W * 0.085);
  // Left arm rests toward centre.
  limb(ctx, shoulderL.x, shoulderL.y, cx - W * 0.2, H * 0.86 + breathe, armW, c.outfit);
  limb(ctx, cx - W * 0.2, H * 0.86 + breathe, cx - W * 0.07, H * 0.93, armW * 0.72, c.skin);
  ellipse(ctx, cx - W * 0.06, H * 0.94, armW * 0.42, armW * 0.36, c.skin);
  // Right arm by gesture.
  if (st.gesture === "wave") {
    const wave = Math.sin(now / 180) * W * 0.035;
    limb(ctx, shoulderR.x, shoulderR.y, cx + W * 0.42, H * 0.52, armW, c.outfit);
    limb(ctx, cx + W * 0.42, H * 0.52, cx + W * 0.4 + wave, H * 0.3, armW * 0.72, c.skin);
    ellipse(ctx, cx + W * 0.4 + wave, H * 0.27, armW * 0.46, armW * 0.58, c.skin);
    for (let i = -1; i <= 1; i++) {
      limb(ctx, cx + W * 0.4 + wave + i * armW * 0.24, H * 0.24, cx + W * 0.4 + wave + i * armW * 0.34, H * 0.19, armW * 0.16, c.skin);
    }
  } else if (st.gesture === "point") {
    const bob = st.speaking ? Math.sin(now / 360) * H * 0.008 : 0;
    limb(ctx, shoulderR.x, shoulderR.y, cx + W * 0.4, H * 0.74 + bob, armW, c.outfit);
    limb(ctx, cx + W * 0.4, H * 0.74 + bob, cx + W * 0.3, H * 0.86 + bob, armW * 0.72, c.skin);
    ellipse(ctx, cx + W * 0.29, H * 0.87 + bob, armW * 0.44, armW * 0.38, c.skin);
    limb(ctx, cx + W * 0.29, H * 0.87 + bob, cx + W * 0.24, H * 0.93 + bob, armW * 0.2, c.skin);
  } else if (st.gesture === "thumbsup") {
    limb(ctx, shoulderR.x, shoulderR.y, cx + W * 0.41, H * 0.72, armW, c.outfit);
    limb(ctx, cx + W * 0.41, H * 0.72, cx + W * 0.36, H * 0.56, armW * 0.72, c.skin);
    ellipse(ctx, cx + W * 0.36, H * 0.53, armW * 0.48, armW * 0.5, c.skin);
    limb(ctx, cx + W * 0.36, H * 0.52, cx + W * 0.36, H * 0.43, armW * 0.34, c.skin);
    ellipse(ctx, cx + W * 0.36, H * 0.42, armW * 0.2, armW * 0.22, c.skin);
  } else {
    limb(ctx, shoulderR.x, shoulderR.y, cx + W * 0.2, H * 0.86 + breathe, armW, c.outfit);
    limb(ctx, cx + W * 0.2, H * 0.86 + breathe, cx + W * 0.07, H * 0.93, armW * 0.72, c.skin);
    ellipse(ctx, cx + W * 0.06, H * 0.94, armW * 0.42, armW * 0.36, c.skin);
  }

  // Neck + head (tilt around neck).
  ctx.save();
  ctx.translate(cx, chinY);
  ctx.rotate(tilt);
  ctx.translate(-cx, -chinY);
  ctx.fillStyle = c.skinShade;
  ctx.fillRect(cx - faceW * 0.17, chinY - faceH * 0.12, faceW * 0.34, faceH * 0.42);
  ellipse(ctx, cx - faceW * 0.52, headY + faceH * 0.52, faceW * 0.09, faceH * 0.11, c.skin);
  ellipse(ctx, cx + faceW * 0.52, headY + faceH * 0.52, faceW * 0.09, faceH * 0.11, c.skin);
  ellipse(ctx, cx, headY + faceH * 0.5, faceW * 0.52, faceH * 0.52, c.skin);
  // Jaw shading + beard.
  if (c.beard) {
    ctx.beginPath();
    ctx.ellipse(cx, headY + faceH * 0.72, faceW * 0.46, faceH * 0.32, 0, 0, Math.PI);
    ctx.fillStyle = c.hair;
    ctx.fill();
    ellipse(ctx, cx, headY + faceH * 0.68, faceW * 0.3, faceH * 0.2, c.skin);
  }
  // Hair.
  if (c.hairStyle === "bun") {
    ellipse(ctx, cx, headY - faceH * 0.1, faceW * 0.24, faceW * 0.24, c.hair);
  }
  ctx.beginPath();
  ctx.ellipse(cx, headY + faceH * 0.16, faceW * 0.56, faceH * 0.34, 0, Math.PI, Math.PI * 2);
  ctx.bezierCurveTo(cx + faceW * 0.5, headY + faceH * 0.3, cx + faceW * 0.3, headY + faceH * 0.12, cx, headY + faceH * 0.14);
  ctx.bezierCurveTo(cx - faceW * 0.3, headY + faceH * 0.12, cx - faceW * 0.5, headY + faceH * 0.3, cx - faceW * 0.56, headY + faceH * 0.16);
  ctx.fillStyle = c.hair;
  ctx.fill();
  if (c.hairStyle === "long") {
    ellipse(ctx, cx - faceW * 0.56, headY + faceH * 0.62, faceW * 0.16, faceH * 0.52, c.hair);
    ellipse(ctx, cx + faceW * 0.56, headY + faceH * 0.62, faceW * 0.16, faceH * 0.52, c.hair);
  }
  // Brows (raise while speaking), eyes with blink, nose, blush.
  const blinkPhase = now % 3400;
  const blink = blinkPhase < 130 ? 0.08 : 1;
  const browLift = st.speaking ? faceH * 0.012 + amp * faceH * 0.01 : 0;
  const eyeY = headY + faceH * 0.46;
  for (const side of [-1, 1]) {
    const ex = cx + side * faceW * 0.21;
    ctx.beginPath();
    ctx.moveTo(ex - faceW * 0.11, eyeY - faceH * 0.13 - browLift);
    ctx.quadraticCurveTo(ex, eyeY - faceH * 0.17 - browLift, ex + faceW * 0.11, eyeY - faceH * 0.125 - browLift);
    ctx.strokeStyle = c.hair;
    ctx.lineWidth = Math.max(2.5, faceW * 0.028);
    ctx.lineCap = "round";
    ctx.stroke();
    ellipse(ctx, ex, eyeY, faceW * 0.085, faceH * 0.045 * blink + 0.6, "#ffffff");
    if (blink > 0.5) {
      ellipse(ctx, ex, eyeY, faceW * 0.042, faceH * 0.04, "#2a1a12");
      ellipse(ctx, ex + faceW * 0.014, eyeY - faceH * 0.014, faceW * 0.013, faceH * 0.012, "#ffffff");
    }
    ellipse(ctx, cx + side * faceW * 0.34, headY + faceH * 0.66, faceW * 0.1, faceH * 0.045, "rgba(233,120,110,0.28)");
  }
  ctx.beginPath();
  ctx.moveTo(cx + faceW * 0.015, headY + faceH * 0.52);
  ctx.quadraticCurveTo(cx + faceW * 0.055, headY + faceH * 0.63, cx, headY + faceH * 0.66);
  ctx.strokeStyle = c.skinShade;
  ctx.lineWidth = Math.max(2, faceW * 0.02);
  ctx.stroke();

  // Mouth viseme — the visible speaking.
  const mouthY = headY + faceH * 0.79;
  const mw = faceW * 0.34;
  if (!st.speaking || viseme === "closed" || amp < 0.05) {
    ctx.beginPath();
    ctx.moveTo(cx - mw / 2, mouthY);
    ctx.quadraticCurveTo(cx, mouthY + faceH * 0.035, cx + mw / 2, mouthY);
    ctx.strokeStyle = c.lip;
    ctx.lineWidth = Math.max(3, faceW * 0.035);
    ctx.lineCap = "round";
    ctx.stroke();
  } else {
    const openH =
      viseme === "round" ? mw * 0.42 * (0.5 + amp * 0.7)
      : viseme === "wide" ? mw * 0.22 * (0.4 + amp)
      : viseme === "teeth" ? mw * 0.3 * (0.4 + amp * 0.8)
      : mw * 0.62 * (0.35 + amp * 0.85);
    const openW =
      viseme === "round" ? mw * 0.52
      : viseme === "wide" ? mw * 1.18
      : mw * (0.9 + amp * 0.15);
    ellipse(ctx, cx, mouthY, openW / 2 + faceW * 0.018, openH / 2 + faceW * 0.018, c.lip);
    ellipse(ctx, cx, mouthY, openW / 2, openH / 2, "#571a20");
    if (viseme !== "round") {
      // Upper teeth + tongue.
      ctx.save();
      ctx.beginPath();
      ctx.ellipse(cx, mouthY, openW / 2, openH / 2, 0, 0, Math.PI * 2);
      ctx.clip();
      ctx.fillStyle = "#fffaf0";
      ctx.fillRect(cx - openW * 0.36, mouthY - openH / 2, openW * 0.72, Math.max(2, openH * 0.3));
      ellipse(ctx, cx, mouthY + openH * 0.42, openW * 0.3, openH * 0.3, "#c46068");
      ctx.restore();
    }
  }
  // Headset mic like a live host.
  ctx.beginPath();
  ctx.ellipse(cx, headY + faceH * 0.34, faceW * 0.6, faceH * 0.42, 0, Math.PI * 1.05, Math.PI * 1.95);
  ctx.strokeStyle = "#14141c";
  ctx.lineWidth = Math.max(3, faceW * 0.035);
  ctx.stroke();
  ellipse(ctx, cx - faceW * 0.58, eyeY + faceH * 0.04, faceW * 0.07, faceH * 0.09, "#14141c");
  ctx.beginPath();
  ctx.moveTo(cx - faceW * 0.58, eyeY + faceH * 0.1);
  ctx.quadraticCurveTo(cx - faceW * 0.5, mouthY + faceH * 0.04, cx - mw * 0.72, mouthY + faceH * 0.015);
  ctx.strokeStyle = "#14141c";
  ctx.lineWidth = Math.max(2.5, faceW * 0.026);
  ctx.stroke();
  ellipse(ctx, cx - mw * 0.72, mouthY + faceH * 0.015, faceW * 0.035, faceW * 0.035, "#e91e63");
  ctx.restore();
}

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
  const spokenKey = useRef("");
  const [speaking, setSpeaking] = useState(false);
  const [speakingText, setSpeakingText] = useState("");
  useEffect(() => {
    if (voiceOff) {
      stopAvatarSpeech();
      setSpeaking(false); // muted: mouth closes, captions remain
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
    const text = answer
      ? `${answer.askerName} asks: ${answer.question}. ${answer.answer}`
      : present.script;
    setSpeakingText(text);
    let ended = false;
    const finish = () => {
      if (!ended) {
        ended = true;
        setSpeaking(false);
      }
    };
    const started = speakAvatarText(text, answer?.voiceLang ?? present.voiceLang, {
      onStart: () => setSpeaking(true),
      onEnd: finish,
    });
    // Mouth moves even where device TTS is unavailable (native /
    // no voice): animate for the estimated speech duration.
    setSpeaking(true);
    const timer = setTimeout(finish, estimatedSpeechMs(text) + (started ? 2500 : 400));
    return () => clearTimeout(timer);
  }, [answer, present, voiceOff]);

  useEffect(() => () => stopAvatarSpeech(), []);

  const gesture = !speaking
    ? "idle"
    : answer
      ? "thumbsup"
      : Date.now() - present.startedAt < 2600
        ? "wave"
        : "point";
  // Sample-matched stage (2027-01-02 reference video): the seller
  // photo fills the whole portrait stage, face-safe top crop,
  // gentle sway while speaking. Honest animation only — this is
  // not lip-sync and there is no mouth overlay on the photo.
  return (
    <View style={styles.stageWrap} pointerEvents="box-none">
      <AvatarCharacter
        avatarId={present.avatarId ?? "maya"}
        config={present.avatarConfig ?? null}
        speakingText={speakingText}
        speaking={speaking && !voiceOff}
        gesture={gesture as "idle" | "wave" | "point" | "thumbsup"}
      />
      <View pointerEvents="none" style={styles.stageScrimTop} />
      <View pointerEvents="none" style={styles.stageScrimBottom} />
      <View style={styles.aiLabel}>
        <View style={styles.aiDot} />
        <Text style={styles.aiLabelText}>{`${present.avatarName || avatarCharacter(present.avatarId).name} · AI host${speaking && !voiceOff ? " · speaking" : ""}`}</Text>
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
  const [avatarId, setAvatarId] = useState<AvatarId>("maya");
  const [avatarName, setAvatarName] = useState("Maya");
  const [testSpeaking, setTestSpeaking] = useState(false);
  const [avatarConfig, setAvatarConfig] = useState<AvatarConfig | null>(null);
  const [consent, setConsent] = useState(false);
  const [photoThumb, setPhotoThumb] = useState<string | null>(null);
  const [createdFromPhoto, setCreatedFromPhoto] = useState(false);
  const [providerLine, setProviderLine] = useState(
    "Realistic lip-sync provider: not connected (animated avatar active)",
  );
  const [voiceLang, setVoiceLang] = useState("en-IN");
  const [script, setScript] = useState("");
  const [scriptSource, setScriptSource] = useState("");
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [answersEnabled, setAnswersEnabled] = useState(false);
  const handledIds = useRef<Set<string>>(new Set());
  const answeringRef = useRef(false);
  const [, setQueueTick] = useState(0);

  useEffect(() => {
    let live = true;
    apiRequest<{ provider: string; connected: boolean }>(
      "/api/shows/avatar-provider", authToken,
    )
      .then((r) => {
        if (live) {
          setProviderLine(
            r.connected
              ? `Realistic lip-sync provider: ${r.provider} connected`
              : "Realistic lip-sync provider: not connected (animated avatar active)",
          );
        }
      })
      .catch(() => undefined);
    apiRequest<{ saved: { avatar_id?: AvatarId; avatar_name?: string; avatar_config?: AvatarConfig | null } | null }>(
      "/api/shows/avatar-config", authToken,
    )
      .then((r) => {
        if (!live || !r.saved) return;
        if (r.saved.avatar_id) setAvatarId(r.saved.avatar_id);
        if (r.saved.avatar_name) setAvatarName(r.saved.avatar_name);
        if (r.saved.avatar_config) {
          setAvatarConfig(r.saved.avatar_config);
          setCreatedFromPhoto(true);
        }
      })
      .catch(() => undefined);
    return () => { live = false; };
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
    // handledIds changes bump queueTick to recompute.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [chat, sellerName],
  );

  const uploadPhotoCreateAvatar = () => {
    if (!consent) {
      setMessage("Tick the consent box first: this is my photo / I have rights to use it.");
      return;
    }
    if (Platform.OS !== "web") {
      setMessage("Avatar creation from photo is web-only in this prototype — pick a preset avatar here, or create yours on web.");
      return;
    }
    const doc = (globalThis as { document?: Document }).document;
    if (!doc) return;
    const input = doc.createElement("input");
    input.type = "file";
    input.accept = "image/png,image/jpeg,image/webp";
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      setBusy("create-avatar");
      setMessage("Creating your avatar from your photo…");
      const config = await avatarConfigFromPhoto(file);
      setPhotoThumb(URL.createObjectURL(file));
      if (!config) {
        setBusy("");
        setMessage("Could not read that photo — try a clear front-facing photo, or pick a preset avatar.");
        return;
      }
      setAvatarConfig(config);
      setCreatedFromPhoto(true);
      setMessage("Avatar created from your photo — adjust hair, skin tone or outfit below, test speaking, then save.");
      setBusy("");
    };
    input.click();
  };

  const saveAvatar = async () => {
    setBusy("save-avatar");
    try {
      await apiRequest("/api/shows/avatar-config", authToken, {
        method: "POST",
        body: JSON.stringify({
          avatar_id: avatarId,
          avatar_name: avatarName.trim() || avatarCharacter(avatarId).name,
          avatar_config: avatarConfig ?? configFromCharacter(avatarCharacter(avatarId)),
        }),
      });
      setMessage("Your avatar is saved — it will host your live shows.");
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
      setMessage(
        reason instanceof Error ? reason.message : "Script could not be generated.",
      );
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
    setBusy("present");
    setMessage("");
    try {
      await apiRequest(`/api/shows/${showId}/avatar-present`, authToken, {
        method: "POST",
        body: JSON.stringify({
          script: script.trim(),
          voice_lang: voiceLang,
          item_id: itemId,
          avatar_id: avatarId,
          avatar_name: avatarName.trim() || avatarCharacter(avatarId).name,
          avatar_config: avatarConfig,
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
          Upload your photo and ShopOn creates your avatar character from
          it — hair, skin tone and outfit colours from your photo. The
          avatar (not your photo) hosts the live show, visibly speaks
          with an AI voice, answers chat and gestures. Stylized avatar,
          not a photoreal clone. Or pick a preset below.
        </Text>
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked: consent }}
          accessibilityLabel="This is my photo, I have rights to use it"
          onPress={() => setConsent((v) => !v)}
          style={styles.consentRow}
        >
          <Text style={styles.consentBox}>{consent ? "☑" : "☐"}</Text>
          <Text style={styles.consentText}>This is my photo / I have rights to use it</Text>
        </Pressable>
        <View style={styles.photoRow}>
          {photoThumb ? (
            <Image source={{ uri: photoThumb }} style={styles.panelPhoto} resizeMode="cover" />
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Upload photo and create my avatar"
            disabled={busy === "create-avatar"}
            onPress={uploadPhotoCreateAvatar}
            style={({ pressed }) => [styles.presentButton, styles.createButton, pressed && styles.pressed]}
          >
            <Text style={styles.presentButtonText}>
              {busy === "create-avatar" ? "Creating avatar…" : "📸 Upload photo → Create my avatar"}
            </Text>
          </Pressable>
        </View>
        {createdFromPhoto ? (
          <Text style={styles.help}>✓ Avatar created from your photo. Adjust below if needed.</Text>
        ) : null}
        <Text style={styles.label}>Or pick a preset avatar</Text>
        <View style={styles.avatarPickerRow}>
          {AVATAR_CHARACTERS.map((c) => (
            <Pressable
              key={c.id}
              accessibilityRole="button"
              accessibilityState={{ selected: avatarId === c.id }}
              accessibilityLabel={`Choose avatar ${c.name}`}
              onPress={() => {
                setAvatarId(c.id);
                setAvatarName(c.name);
                setAvatarConfig(null);
                setCreatedFromPhoto(false);
              }}
              style={({ pressed }) => [
                styles.avatarChoice,
                avatarId === c.id && styles.avatarChoiceSelected,
                pressed && styles.pressed,
              ]}
            >
              <AvatarCharacter avatarId={c.id} speakingText="" speaking={false} height={104} />
              <Text style={styles.avatarChoiceName}>{c.name}</Text>
              <Text style={styles.avatarChoiceTag}>{c.tagline}</Text>
            </Pressable>
          ))}
        </View>
        <Text style={styles.label}>Avatar name</Text>
        <TextInput
          value={avatarName}
          onChangeText={setAvatarName}
          maxLength={30}
          placeholder="Maya"
          placeholderTextColor={colors.liveMuted}
          style={styles.nameInput}
          accessibilityLabel="Avatar name"
        />
        <AvatarCharacter
          avatarId={avatarId}
          config={avatarConfig}
          speakingText="Hello everyone, welcome to ShopOn. Look at this product, place your bid now."
          speaking={testSpeaking}
          gesture={testSpeaking ? "wave" : "idle"}
          height={250}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Test avatar speaking"
          onPress={() => {
            const line = `Hello everyone, I am ${avatarName.trim() || avatarCharacter(avatarId).name}, your AI host. Welcome to ShopOn, look at this product and place your bid now.`;
            setTestSpeaking(true);
            speakAvatarText(line, voiceLang, { onEnd: () => setTestSpeaking(false) });
            setTimeout(() => setTestSpeaking(false), estimatedSpeechMs(line) + 800);
          }}
          style={({ pressed }) => [styles.secondaryButton, pressed && styles.pressed]}
        >
          <Text style={styles.secondaryButtonText}>
            {testSpeaking ? "Avatar is speaking…" : "▶ Test speaking"}
          </Text>
        </Pressable>
        <Text style={styles.label}>Hair style</Text>
        <View style={styles.chipRow}>
          {(["long", "short", "bun"] as const).map((styleName) => {
            const active = (avatarConfig?.hair_style ?? avatarCharacter(avatarId).hairStyle) === styleName;
            return (
              <Pressable
                key={styleName}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() =>
                  setAvatarConfig({
                    ...(avatarConfig ?? configFromCharacter(avatarCharacter(avatarId))),
                    hair_style: styleName,
                  })
                }
                style={({ pressed }) => [styles.chip, active && styles.chipSelected, pressed && styles.pressed]}
              >
                <Text style={[styles.chipText, active && styles.chipTextSelected]}>{styleName}</Text>
              </Pressable>
            );
          })}
        </View>
        {([
          ["Skin tone", SKIN_TONES, "skin"],
          ["Hair colour", HAIR_COLORS, "hair"],
          ["Outfit colour", OUTFIT_COLORS, "outfit"],
        ] as const).map(([label, palette, key]) => (
          <View key={key}>
            <Text style={styles.label}>{label}</Text>
            <View style={styles.chipRow}>
              {palette.map((color) => (
                <Pressable
                  key={color}
                  accessibilityRole="button"
                  accessibilityLabel={`${label} ${color}`}
                  onPress={() =>
                    setAvatarConfig({
                      ...(avatarConfig ?? configFromCharacter(avatarCharacter(avatarId))),
                      [key]: color,
                    })
                  }
                  style={({ pressed }) => [
                    styles.swatch,
                    { backgroundColor: color },
                    pressed && styles.pressed,
                  ]}
                />
              ))}
            </View>
          </View>
        ))}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Save my avatar"
          disabled={busy === "save-avatar"}
          onPress={() => void saveAvatar()}
          style={({ pressed }) => [styles.secondaryButton, pressed && styles.pressed]}
        >
          <Text style={styles.secondaryButtonText}>
            {busy === "save-avatar" ? "Saving avatar…" : "Save my avatar"}
          </Text>
        </Pressable>
        <Text style={styles.help}>{providerLine}</Text>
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
    avatarPickerRow: { flexDirection: "row", gap: 8, marginVertical: 8 },
    avatarChoice: {
      flex: 1, borderWidth: 2, borderColor: colors.liveBorder,
      borderRadius: radii.md, padding: 4, gap: 2,
      backgroundColor: colors.liveOverlay,
    },
    avatarChoiceSelected: { borderColor: colors.heartYellow },
    avatarChoiceName: { color: colors.liveText, fontSize: 12, fontWeight: "800", textAlign: "center" },
    avatarChoiceTag: { color: colors.liveMuted, fontSize: 9, textAlign: "center" },
    nameInput: {
      minHeight: 42, color: colors.liveText, fontSize: 13, fontWeight: "700",
      borderWidth: 1, borderColor: colors.liveBorder, borderRadius: radii.md,
      paddingHorizontal: 10, marginVertical: 6, backgroundColor: colors.liveOverlay,
    },
    createButton: { flex: 1 },
    swatch: {
      width: 34, height: 34, borderRadius: 17,
      borderWidth: 2, borderColor: "rgba(255,255,255,.45)",
    },
    pressed: { opacity: 0.72 },
  }),
);
