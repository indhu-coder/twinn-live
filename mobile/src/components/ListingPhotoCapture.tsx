import { useEffect, useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { apiRequest } from "../api";
import { colors, radii, spacing } from "../theme";
import { ItemImage } from "./ItemImage";

type Props = {
  accessToken: string;
  imageUrls: string[];
  coverUrl?: string;
  title: string;
  onChange: (urls: string[], coverUrl: string) => void;
};
const MAX_PHOTOS = 8;

/**
 * 8 rectangle slots like the reference capture flow: capture 1 lands
 * in slot 1, capture 2 in slot 2, gallery picks fill next empty slots
 * in order. Tap a filled slot to select it as cover (COVER badge +
 * yellow border on that slot only, no cover button below). Slot order
 * never changes when cover changes. X removes, recycle re-captures.
 */
export function ListingPhotoCapture({ accessToken, imageUrls, coverUrl, title, onChange }: Props) {
  const cover = coverUrl && imageUrls.includes(coverUrl) ? coverUrl : imageUrls[0] ?? "";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [cameraOn, setCameraOn] = useState(false);
  const [targetSlot, setTargetSlot] = useState<number | null>(null);
  const videoRef = useRef<any>(null);
  const streamRef = useRef<any>(null);
  const stop = () => {
    streamRef.current?.getTracks?.().forEach((t: any) => t.stop());
    streamRef.current = null;
    setCameraOn(false);
    setTargetSlot(null);
  };
  useEffect(() => () => stop(), []);

  const uploadOne = async (contentType: string, dataBase64: string) => {
    const r = await apiRequest<{ image_url: string }>("/api/shows/listing-image", accessToken, {
      method: "POST",
      body: JSON.stringify({ content_type: contentType, data_base64: dataBase64 }),
    });
    return r.image_url;
  };
  const place = (newUrls: string[], replaceAt: number | null) => {
    if (replaceAt !== null && newUrls.length) {
      const next = [...imageUrls];
      const old = next[replaceAt];
      next[replaceAt] = newUrls[0];
      onChange(next, cover === old ? newUrls[0] : cover || newUrls[0]);
      return;
    }
    const next = [...imageUrls, ...newUrls].slice(0, MAX_PHOTOS);
    onChange(next, cover || next[0] || "");
  };
  const uploadBatch = async (
    files: { contentType: string; dataBase64: string }[],
    replaceAt: number | null,
  ) => {
    if (!files.length) return;
    setBusy(true);
    setError("");
    try {
      const room = replaceAt !== null ? 1 : MAX_PHOTOS - imageUrls.length;
      const urls: string[] = [];
      for (const file of files.slice(0, Math.max(room, 0))) {
        urls.push(await uploadOne(file.contentType, file.dataBase64));
      }
      place(urls, replaceAt);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Photo upload failed");
    } finally {
      setBusy(false);
    }
  };
  const readFile = (file: any) =>
    new Promise<{ contentType: string; dataBase64: string }>((resolve, reject) => {
      if (file.size > 5 * 1024 * 1024) return reject(new Error("Photo must be 5 MB or smaller"));
      const reader = new FileReader();
      reader.onload = () =>
        resolve({ contentType: file.type || "image/jpeg", dataBase64: String(reader.result || "") });
      reader.onerror = () => reject(new Error("Could not read that photo"));
      reader.readAsDataURL(file);
    });
  const pickWeb = (replaceAt: number | null) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/png,image/jpeg,image/gif,image/webp";
    input.multiple = replaceAt === null;
    input.onchange = async () => {
      try {
        const files = await Promise.all(Array.from(input.files ?? []).map(readFile));
        await uploadBatch(files, replaceAt);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Photo upload failed");
      }
    };
    input.click();
  };
  const startCamera = async (replaceAt: number | null) => {
    setError("");
    setTargetSlot(replaceAt);
    try {
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia)
        throw new Error("Camera needs localhost or HTTPS. Use Upload photo instead.");
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment" },
        audio: false,
      });
      streamRef.current = stream;
      setCameraOn(true);
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play?.();
        }
      }, 50);
    } catch (e) {
      setTargetSlot(null);
      setError(e instanceof Error ? e.message : "Camera unavailable. Use Upload photo.");
    }
  };
  const captureWeb = async () => {
    const v = videoRef.current;
    if (!v) return;
    const c = document.createElement("canvas");
    const scale = Math.min(1, 1280 / Math.max(v.videoWidth || 1280, v.videoHeight || 1280));
    c.width = Math.round((v.videoWidth || 1280) * scale);
    c.height = Math.round((v.videoHeight || 960) * scale);
    c.getContext("2d")?.drawImage(v, 0, 0, c.width, c.height);
    const replaceAt = targetSlot;
    if (replaceAt !== null || imageUrls.length + 1 >= MAX_PHOTOS) stop();
    else setTargetSlot(null);
    await uploadBatch(
      [{ contentType: "image/jpeg", dataBase64: c.toDataURL("image/jpeg", 0.85) }],
      replaceAt,
    );
  };
  const pickNative = async (camera: boolean, replaceAt: number | null) => {
    setError("");
    try {
      const Picker = require("expo-image-picker");
      const perm = camera
        ? await Picker.requestCameraPermissionsAsync()
        : await Picker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        setError(camera ? "Camera permission denied" : "Photo permission denied");
        return;
      }
      const result = camera
        ? await Picker.launchCameraAsync({ mediaTypes: ["images"], quality: 0.8, base64: true })
        : await Picker.launchImageLibraryAsync({
            mediaTypes: ["images"],
            quality: 0.8,
            base64: true,
            allowsMultipleSelection: replaceAt === null,
            selectionLimit: replaceAt === null ? MAX_PHOTOS - imageUrls.length : 1,
          });
      const assets = (result.assets ?? []).filter((a: any) => a?.base64);
      if (result.canceled || !assets.length) return;
      await uploadBatch(
        assets.map((a: any) => ({ contentType: a.mimeType || "image/jpeg", dataBase64: a.base64 })),
        replaceAt,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Photo picker unavailable");
    }
  };
  const isWeb = Platform.OS === "web";
  const takePhoto = (replaceAt: number | null) =>
    isWeb ? void startCamera(replaceAt) : void pickNative(true, replaceAt);
  const uploadPhoto = (replaceAt: number | null) =>
    isWeb ? pickWeb(replaceAt) : void pickNative(false, replaceAt);
  const removeSlot = (index: number) => {
    const removed = imageUrls[index];
    const next = imageUrls.filter((_, j) => j !== index);
    onChange(next, cover === removed ? next[0] ?? "" : cover);
  };
  const nextEmpty = imageUrls.length < MAX_PHOTOS ? imageUrls.length : -1;

  return (
    <View style={styles.box}>
      <Text style={styles.label}>
        {title} · {imageUrls.length}/{MAX_PHOTOS}
      </Text>
      <Text style={styles.meta}>
        Capture fills the rectangles in order — first shot slot 1, second shot slot 2. Tap a
        photo to select it as cover.
      </Text>
      {isWeb && cameraOn ? (
        // @ts-ignore web video element
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          style={{ width: "100%", height: 220, objectFit: "cover", borderRadius: 12, background: "#000" }}
        />
      ) : null}
      <View style={styles.grid}>
        {Array.from({ length: MAX_PHOTOS }, (_, i) => {
          const url = imageUrls[i];
          const isCover = Boolean(url) && url === cover;
          const isNext = i === nextEmpty;
          return (
            <View key={i} style={styles.slotWrap}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  url
                    ? isCover
                      ? `Photo ${i + 1}, selected cover`
                      : `Select photo ${i + 1} as cover`
                    : isNext
                      ? `Capture photo for slot ${i + 1}`
                      : `Empty photo slot ${i + 1}`
                }
                accessibilityState={{ selected: isCover, disabled: busy || (!url && !isNext) }}
                disabled={busy || (!url && !isNext)}
                onPress={() => (url ? onChange(imageUrls, url) : takePhoto(null))}
                style={({ pressed }) => [
                  styles.slot,
                  isCover && styles.slotCover,
                  isNext && styles.slotNext,
                  pressed && { opacity: 0.8 },
                ]}
              >
                {url ? (
                  <ItemImage imageUrl={url} title={`${title} ${i + 1}`} height={72} />
                ) : (
                  <View style={styles.emptySlot}>
                    <Text style={styles.emptyIcon}>{isNext ? "📷" : "＋"}</Text>
                    <Text style={styles.emptyText}>{isNext ? "Next" : `${i + 1}`}</Text>
                  </View>
                )}
                {isCover ? (
                  <View style={styles.coverBadge}>
                    <Text style={styles.coverBadgeText}>COVER</Text>
                  </View>
                ) : null}
                <View style={styles.slotNumber}>
                  <Text style={styles.slotNumberText}>{i + 1}</Text>
                </View>
              </Pressable>
              {url ? (
                <View style={styles.slotActions}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Replace photo ${i + 1}`}
                    disabled={busy}
                    onPress={() => takePhoto(i)}
                    style={({ pressed }) => [styles.slotAction, pressed && { opacity: 0.7 }]}
                  >
                    <Text style={styles.slotActionText}>↻</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Remove photo ${i + 1}`}
                    disabled={busy}
                    onPress={() => removeSlot(i)}
                    style={({ pressed }) => [styles.slotAction, pressed && { opacity: 0.7 }]}
                  >
                    <Text style={styles.slotActionText}>✕</Text>
                  </Pressable>
                </View>
              ) : null}
            </View>
          );
        })}
      </View>
      <View style={styles.row}>
        {isWeb && cameraOn ? (
          <>
            <Btn
              label={
                targetSlot !== null
                  ? `📸 Capture into slot ${targetSlot + 1}`
                  : `📸 Capture into slot ${Math.min(imageUrls.length + 1, MAX_PHOTOS)}`
              }
              disabled={busy}
              onPress={() => void captureWeb()}
            />
            <Btn label="Done" disabled={busy} onPress={stop} />
          </>
        ) : (
          <>
            <Btn
              label="📷 Take photo"
              disabled={busy || !accessToken || imageUrls.length >= MAX_PHOTOS}
              onPress={() => takePhoto(null)}
            />
            <Btn
              label="Upload photos"
              disabled={busy || !accessToken || imageUrls.length >= MAX_PHOTOS}
              onPress={() => uploadPhoto(null)}
            />
            {imageUrls.length >= MAX_PHOTOS ? (
              <Text style={styles.meta}>8 photo limit reached</Text>
            ) : null}
          </>
        )}
      </View>
      {busy ? <Text style={styles.meta}>Uploading photo…</Text> : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
}

function Btn({ label, onPress, disabled }: { label: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.btn, pressed && { opacity: 0.75 }, disabled && { opacity: 0.45 }]}
    >
      <Text style={styles.btnText}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  box: { gap: spacing.sm },
  label: { color: colors.text, fontSize: 12, fontWeight: "700" },
  meta: { color: colors.muted, fontSize: 11 },
  error: { color: "#c62828", fontSize: 11 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  slotWrap: { width: "23%", minWidth: 64 },
  slot: {
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: colors.border,
    overflow: "hidden",
    backgroundColor: "rgba(0,0,0,0.04)",
  },
  slotCover: { borderColor: colors.yellow, borderWidth: 2.5 },
  slotNext: { borderColor: colors.yellow, borderStyle: "dashed" },
  emptySlot: { height: 72, alignItems: "center", justifyContent: "center", gap: 2 },
  emptyIcon: { fontSize: 18, color: colors.muted },
  emptyText: { fontSize: 10, color: colors.muted, fontWeight: "700" },
  coverBadge: {
    position: "absolute",
    top: 4,
    left: 4,
    backgroundColor: colors.yellow,
    borderRadius: 4,
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  coverBadgeText: { color: "#111", fontSize: 8, fontWeight: "900" },
  slotNumber: {
    position: "absolute",
    bottom: 4,
    right: 4,
    backgroundColor: "rgba(0,0,0,0.65)",
    borderRadius: 8,
    minWidth: 16,
    alignItems: "center",
    paddingHorizontal: 3,
    paddingVertical: 1,
  },
  slotNumberText: { color: "#fff", fontSize: 9, fontWeight: "800" },
  slotActions: { position: "absolute", top: 4, right: 4, flexDirection: "row", gap: 4 },
  slotAction: {
    backgroundColor: "rgba(0,0,0,0.65)",
    borderRadius: 10,
    width: 20,
    height: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  slotActionText: { color: "#fff", fontSize: 11, fontWeight: "800" },
  row: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm, alignItems: "center" },
  btn: { backgroundColor: colors.yellow, borderRadius: radii.pill, paddingHorizontal: 12, paddingVertical: 8 },
  btnText: { color: "#111", fontSize: 12, fontWeight: "700" },
});
