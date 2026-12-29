import { useEffect, useRef, useState } from "react";
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { apiRequest } from "../api";
import { colors, radii, spacing, themedStyles } from "../theme";
import { ItemImage } from "./ItemImage";
import { dominantColorName, type PhotoMeta } from "../listingSuggest";

type Props = {
  accessToken: string;
  imageUrls: string[];
  coverUrl?: string;
  title: string;
  onChange: (urls: string[], coverUrl: string) => void;
  /** Fired after capture/upload with filename/colour hints for
   * title/description auto-fill. Optional; strip works without it. */
  onPhotosAdded?: (meta: PhotoMeta[], urls: string[], nextUrls: string[], coverUrl: string) => void;
  /** Fired when the seller taps a photo to make it the cover, so AI
   * identification runs on the new cover too. */
  onCoverChange?: (coverUrl: string) => void;
};
const MAX_PHOTOS = 8;

/**
 * Professional horizontal photo strip: eight clean rectangles in one
 * row (scrolls sideways on narrow screens), no numbers, signs or
 * icons inside the slots. Capture/upload fills the next empty slot
 * in order; tap a photo to set it as cover. Replace/remove act on
 * the selected cover photo from discreet text actions below.
 */
export function ListingPhotoCapture({ accessToken, imageUrls, coverUrl, title, onChange, onPhotosAdded, onCoverChange }: Props) {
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
      const nextCover = cover === old ? newUrls[0] : cover || newUrls[0];
      onChange(next, nextCover);
      return { next, nextCover };
    }
    const next = [...imageUrls, ...newUrls].slice(0, MAX_PHOTOS);
    const nextCover = cover || next[0] || "";
    onChange(next, nextCover);
    return { next, nextCover };
  };
  const uploadBatch = async (
    files: { contentType: string; dataBase64: string; meta?: PhotoMeta }[],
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
      const placed = place(urls, replaceAt);
      if (urls.length)
        onPhotosAdded?.(files.slice(0, urls.length).map((f) => f.meta ?? {}), urls, placed.next, placed.nextCover);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Photo upload failed");
    } finally {
      setBusy(false);
    }
  };
  const readFile = (file: any) =>
    new Promise<{ contentType: string; dataBase64: string; meta: PhotoMeta }>((resolve, reject) => {
      if (file.size > 20 * 1024 * 1024)
        return reject(new Error("Photo must be 20 MB or smaller"));
      const reader = new FileReader();
      reader.onload = async () => {
        const original = String(reader.result || "");
        // Resize/compress before upload: phone photos are often
        // 4-12 MB, which the 5 MB upload limit and AI identification
        // both reject or crawl on. Max 1280px JPEG is plenty for a
        // listing cover and for the AI to read cover text.
        let dataBase64 = original;
        let contentType = file.type || "image/jpeg";
        try {
          const img = new Image();
          await new Promise<void>((res, rej) => {
            img.onload = () => res();
            img.onerror = () => rej(new Error("decode"));
            img.src = original;
          });
          const scale = Math.min(1, 1280 / Math.max(img.naturalWidth, img.naturalHeight));
          if (scale < 1 || file.size > 1024 * 1024) {
            const c = document.createElement("canvas");
            c.width = Math.max(1, Math.round(img.naturalWidth * scale));
            c.height = Math.max(1, Math.round(img.naturalHeight * scale));
            const ctx = c.getContext("2d");
            if (ctx) {
              ctx.fillStyle = "#ffffff";
              ctx.fillRect(0, 0, c.width, c.height);
              ctx.drawImage(img, 0, 0, c.width, c.height);
              dataBase64 = c.toDataURL("image/jpeg", 0.85);
              contentType = "image/jpeg";
            }
          }
        } catch {
          if (file.size > 5 * 1024 * 1024)
            return reject(new Error("Photo must be 5 MB or smaller"));
        }
        resolve({
          contentType,
          dataBase64,
          meta: { fileName: file.name, colorName: await dominantColorName(dataBase64) },
        });
      };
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
    const shot = c.toDataURL("image/jpeg", 0.85);
    await uploadBatch(
      [{ contentType: "image/jpeg", dataBase64: shot, meta: { colorName: await dominantColorName(shot), width: c.width, height: c.height } }],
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
        ? await Picker.launchCameraAsync({ mediaTypes: ["images"], quality: 0.7, base64: true })
        : await Picker.launchImageLibraryAsync({
            mediaTypes: ["images"],
            quality: 0.7,
            base64: true,
            allowsMultipleSelection: replaceAt === null,
            selectionLimit: replaceAt === null ? MAX_PHOTOS - imageUrls.length : 1,
          });
      const assets = (result.assets ?? []).filter((a: any) => a?.base64);
      if (result.canceled || !assets.length) return;
      await uploadBatch(
        assets.map((a: any) => ({
          contentType: a.mimeType || "image/jpeg",
          dataBase64: a.base64,
          meta: { fileName: a.fileName ?? undefined, width: a.width, height: a.height },
        })),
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
  const selectedIndex = cover ? imageUrls.indexOf(cover) : -1;

  return (
    <View style={styles.box}>
      <View style={styles.headerRow}>
        <Text style={styles.label}>{title}</Text>
        <Text style={styles.count}>
          {imageUrls.length} of {MAX_PHOTOS}
        </Text>
      </View>
      <Text style={styles.meta}>Add up to eight photos. Tap a photo to set it as the cover.</Text>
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
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.strip}
        accessibilityLabel={`${title} strip`}
      >
        {Array.from({ length: MAX_PHOTOS }, (_, i) => {
          const url = imageUrls[i];
          const isCover = Boolean(url) && url === cover;
          return (
            <Pressable
              key={i}
              accessibilityRole="button"
              accessibilityLabel={
                url
                  ? isCover
                    ? "Cover photo, selected"
                    : "Select this photo as cover"
                  : "Add a photo"
              }
              accessibilityState={{ selected: isCover, disabled: busy }}
              disabled={busy || (!url && nextEmpty < 0)}
              onPress={() => {
                if (url) {
                  onChange(imageUrls, url);
                  if (url !== cover) onCoverChange?.(url);
                } else takePhoto(null);
              }}
              style={({ pressed }) => [
                styles.slot,
                isCover && styles.slotCover,
                pressed && { opacity: 0.85 },
              ]}
            >
              {url ? (
                <ItemImage imageUrl={url} title={title} height={88} square />
              ) : (
                <View style={styles.emptySlot} />
              )}
              {isCover ? (
                <View style={styles.coverLabel}>
                  <Text style={styles.coverLabelText}>Cover</Text>
                </View>
              ) : null}
            </Pressable>
          );
        })}
      </ScrollView>
      {selectedIndex >= 0 ? (
        <View style={styles.selectedRow}>
          <Text style={styles.selectedText}>Cover photo selected</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Replace cover photo"
            disabled={busy}
            onPress={() => takePhoto(selectedIndex)}
            style={({ pressed }) => [styles.textAction, pressed && { opacity: 0.7 }]}
          >
            <Text style={styles.textActionText}>Replace</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Remove cover photo"
            disabled={busy}
            onPress={() => removeSlot(selectedIndex)}
            style={({ pressed }) => [styles.textAction, pressed && { opacity: 0.7 }]}
          >
            <Text style={[styles.textActionText, styles.textActionDanger]}>Remove</Text>
          </Pressable>
        </View>
      ) : null}
      <View style={styles.row}>
        {isWeb && cameraOn ? (
          <>
            <Btn label="Capture" disabled={busy} onPress={() => void captureWeb()} />
            <Btn label="Done" secondary disabled={busy} onPress={stop} />
          </>
        ) : (
          <>
            <Btn
              label="Take photo"
              disabled={busy || !accessToken || imageUrls.length >= MAX_PHOTOS}
              onPress={() => takePhoto(null)}
            />
            <Btn
              label="Upload"
              secondary
              disabled={busy || !accessToken || imageUrls.length >= MAX_PHOTOS}
              onPress={() => uploadPhoto(null)}
            />
            {imageUrls.length >= MAX_PHOTOS ? (
              <Text style={styles.meta}>Photo limit reached</Text>
            ) : null}
          </>
        )}
      </View>
      {busy ? <Text style={styles.meta}>Uploading…</Text> : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
}

function Btn({
  label,
  onPress,
  disabled,
  secondary,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  secondary?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.btn,
        secondary && styles.btnSecondary,
        pressed && { opacity: 0.75 },
        disabled && { opacity: 0.45 },
      ]}
    >
      <Text style={[styles.btnText, secondary && styles.btnSecondaryText]}>{label}</Text>
    </Pressable>
  );
}

const styles = themedStyles(() => StyleSheet.create({
  box: { gap: spacing.sm },
  headerRow: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between" },
  label: { color: colors.text, fontSize: 12, fontWeight: "700", letterSpacing: 0.2 },
  count: { color: colors.muted, fontSize: 11 },
  meta: { color: colors.muted, fontSize: 11, lineHeight: 15 },
  error: { color: colors.danger, fontSize: 11, lineHeight: 15 },
  strip: { flexDirection: "row", gap: 8, paddingVertical: 2, paddingRight: 2 },
  slot: {
    width: 68,
    height: 88,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    overflow: "hidden",
    backgroundColor: colors.surfaceRaised,
  },
  slotCover: { borderColor: colors.text, borderWidth: 2 },
  emptySlot: { flex: 1, backgroundColor: colors.surfaceRaised },
  coverLabel: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: "rgba(17,17,17,0.72)",
    paddingVertical: 3,
    alignItems: "center",
  },
  coverLabelText: { color: "#fff", fontSize: 10, fontWeight: "700", letterSpacing: 0.6 },
  selectedRow: { flexDirection: "row", alignItems: "center", gap: 14 },
  selectedText: { color: colors.muted, fontSize: 11, flex: 1 },
  textAction: { paddingVertical: 4 },
  textActionText: { color: colors.text, fontSize: 11, fontWeight: "700" },
  textActionDanger: { color: colors.danger },
  row: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm, alignItems: "center" },
  btn: {
    backgroundColor: colors.text,
    borderRadius: radii.pill,
    paddingHorizontal: 16,
    minHeight: 44,
    justifyContent: "center",
  },
  btnSecondary: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderStrong,
  },
  btnText: { color: colors.onAccent, fontSize: 12, fontWeight: "700" },
  btnSecondaryText: { color: colors.text },
}));
