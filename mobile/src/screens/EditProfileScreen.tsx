import { themedStyles } from "../theme";
import { useEffect, useState } from "react";
import { Image, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { apiRequest } from "../api";
import { useAuth } from "../auth";
import type { AuthUser } from "../auth";
import { Avatar, resolveAvatarUrl } from "../components/Avatar";
import {
  AccountShell,
  Field,
  ScreenHeader,
  SectionTitle,
  acct,
  acctStyles,
  useAccountToast,
  usernameOf,
} from "../components/AccountChrome";
import { Toast } from "../components/Toast";

/**
 * Edit profile (reference-video layout): cover band with camera
 * button, avatar with camera badge, Personal Details fields with
 * counts, Save top-right. Saves via PATCH /api/auth/me.
 *
 * Cover: paste an image URL in the field below the cover, or on web
 * tap the camera to pick a photo — the file goes through the existing
 * avatar-upload endpoint to get a hosted path, then that path is
 * saved as cover_url and the previous avatar is restored in the same
 * PATCH, so picking a cover never changes the profile picture.
 * Avatar: tap to upload on web (same endpoint, sets avatar_url).
 */
export function EditProfileScreen() {
  const { user, accessToken, updateUser } = useAuth();
  const [toast, showToast] = useAccountToast();
  const [displayName, setDisplayName] = useState(user?.display_name ?? "");
  const [username, setUsername] = useState(user?.username ?? usernameOf(user));
  const [bio, setBio] = useState(user?.bio ?? "");
  const [coverUrl, setCoverUrl] = useState(user?.cover_url ?? "");
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState<"avatar" | "cover" | null>(null);

  // Pull the freshest profile once so fields start from server truth.
  useEffect(() => {
    if (!accessToken) return;
    let cancelled = false;
    apiRequest<{ user: AuthUser }>("/api/auth/me", accessToken)
      .then((result) => {
        if (cancelled || !result.user) return;
        updateUser(result.user);
        setDisplayName(result.user.display_name ?? "");
        setUsername(result.user.username ?? usernameOf(result.user));
        setBio(result.user.bio ?? "");
        setCoverUrl(result.user.cover_url ?? "");
      })
      .catch(() => { /* keep session values */ });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accessToken]);

  const pickImage = (kind: "avatar" | "cover") => {
    if (!accessToken || uploading) return;
    if (Platform.OS !== "web") {
      showToast(
        kind === "cover"
          ? "Paste a cover image URL below — photo picking is web-only in this prototype."
          : "Photo upload is web-only in this prototype — open ShopOn on web to change your picture.",
      );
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
        showToast("Picture must be 2 MB or smaller.");
        return;
      }
      const reader = new FileReader();
      reader.onload = async () => {
        const dataUrl = String(reader.result ?? "");
        const base64 = dataUrl.includes(",") ? dataUrl.split(",", 2)[1] : dataUrl;
        const previousAvatar = user?.avatar_url ?? null;
        setUploading(kind);
        try {
          const uploaded = await apiRequest<{ user: AuthUser }>(
            "/api/auth/me/avatar",
            accessToken,
            {
              method: "POST",
              body: JSON.stringify({ content_type: file.type, data_base64: base64 }),
            },
          );
          if (kind === "avatar") {
            updateUser(uploaded.user);
            showToast("Profile picture updated.");
          } else {
            const hostedPath = uploaded.user.avatar_url;
            if (!hostedPath) throw new Error("Upload did not return an image path.");
            const patched = await apiRequest<{ user: AuthUser }>("/api/auth/me", accessToken, {
              method: "PATCH",
              body: JSON.stringify({ cover_url: hostedPath, avatar_url: previousAvatar }),
            });
            updateUser(patched.user);
            setCoverUrl(patched.user.cover_url ?? hostedPath);
            showToast("Cover photo updated.");
          }
        } catch (err) {
          showToast(err instanceof Error ? err.message : "Upload failed.");
        } finally {
          setUploading(null);
        }
      };
      reader.readAsDataURL(file);
    };
    input.click();
  };

  const save = async () => {
    if (!accessToken || saving) return;
    if (!displayName.trim()) {
      showToast("Display name can't be empty.");
      return;
    }
    const cleanUsername = username.trim().replace(/^@/, "").toLowerCase();
    if (cleanUsername && !/^[a-z0-9._]+$/.test(cleanUsername)) {
      showToast("Username can use letters, numbers, dots and underscores only.");
      return;
    }
    setSaving(true);
    try {
      const result = await apiRequest<{ user: AuthUser }>("/api/auth/me", accessToken, {
        method: "PATCH",
        body: JSON.stringify({
          display_name: displayName.trim(),
          ...(cleanUsername ? { username: cleanUsername } : {}),
          bio: bio.trim(),
          cover_url: coverUrl.trim() || null,
        }),
      });
      updateUser(result.user);
      setUsername(result.user.username ?? cleanUsername);
      showToast("Profile saved.");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not save profile.");
    } finally {
      setSaving(false);
    }
  };

  const coverUri = resolveAvatarUrl(coverUrl.trim() || null);

  return (
    <AccountShell>
      <ScreenHeader
        title="Edit profile"
        right={
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Save profile"
            disabled={saving}
            onPress={() => void save()}
            style={({ pressed }) => [styles.savePill, pressed && acctStyles.pressed]}
          >
            <Text style={styles.saveText}>{saving ? "Saving…" : "Save"}</Text>
          </Pressable>
        }
      />
      <ScrollView style={acctStyles.scroll} contentContainerStyle={styles.container}>
        {/* Cover */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Change cover photo"
          onPress={() => pickImage("cover")}
          style={({ pressed }) => [styles.cover, pressed && acctStyles.pressed]}
        >
          {coverUri ? (
            <Image
              accessibilityLabel="Cover photo"
              source={{ uri: coverUri }}
              resizeMode="cover"
              style={styles.coverImage}
            />
          ) : (
            <>
              <View pointerEvents="none" style={styles.coverGlow} />
              <View pointerEvents="none" style={styles.coverGlowPink} />
            </>
          )}
          <View style={styles.cameraBadge}>
            <Text style={styles.cameraGlyph}>{uploading === "cover" ? "…" : "◎"}</Text>
          </View>
        </Pressable>

        {/* Avatar */}
        <View style={styles.avatarRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Change profile picture"
            onPress={() => pickImage("avatar")}
            style={({ pressed }) => [styles.avatarWrap, pressed && acctStyles.pressed]}
          >
            <Avatar name={username} avatarUrl={user?.avatar_url} size={72} yellowFallback />
            <View style={styles.avatarCamera}>
              <Text style={styles.avatarCameraGlyph}>{uploading === "avatar" ? "…" : "◎"}</Text>
            </View>
          </Pressable>
          <Text style={styles.avatarHint}>
            {Platform.OS === "web"
              ? "Tap the cover or picture to upload a photo (up to 2 MB), or paste a cover URL below."
              : "Paste a cover image URL below. Photo upload is web-only in this prototype."}
          </Text>
        </View>

        <Field
          label="Cover image URL"
          value={coverUrl}
          onChangeText={setCoverUrl}
          placeholder="https://…/cover.jpg"
          autoCapitalize="none"
        />

        <SectionTitle>Personal Details</SectionTitle>
        <Field
          label="Display Name"
          value={displayName}
          onChangeText={setDisplayName}
          placeholder="Your name or store name"
          autoCapitalize="words"
        />
        <Field
          label="Username"
          value={username}
          onChangeText={(next) => setUsername(next.replace(/^@/, ""))}
          placeholder="username"
          maxLength={30}
          autoCapitalize="none"
        />
        <Field
          label="Bio"
          value={bio}
          onChangeText={setBio}
          placeholder="Tell buyers about yourself…"
          maxLength={750}
          multiline
        />
        <Text style={acctStyles.note}>
          Username is your public @handle on ShopOn. Changes save to your account when you tap
          Save.
        </Text>
      </ScrollView>
      <Toast message={toast?.message ?? null} toastKey={toast?.key} />
    </AccountShell>
  );
}

const styles = themedStyles(() => StyleSheet.create({
  container: {
    width: "100%",
    maxWidth: 430,
    alignSelf: "center",
    paddingHorizontal: 16,
    paddingBottom: 24,
    gap: 14,
  },
  savePill: {
    minHeight: 36,
    borderRadius: 999,
    backgroundColor: acct.yellow,
    paddingHorizontal: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  saveText: { color: acct.onYellow, fontSize: 12, fontWeight: "800" },
  cover: {
    height: 118,
    marginHorizontal: -16,
    backgroundColor: "#1c1a12",
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },
  coverImage: { position: "absolute", left: 0, right: 0, top: 0, bottom: 0, width: "100%", height: "100%" },
  coverGlow: {
    position: "absolute",
    right: -40,
    top: -70,
    width: 190,
    height: 190,
    borderRadius: 95,
    backgroundColor: "rgba(255,212,0,.22)",
  },
  coverGlowPink: {
    position: "absolute",
    left: -30,
    bottom: -80,
    width: 150,
    height: 150,
    borderRadius: 75,
    backgroundColor: "rgba(255,15,123,.18)",
  },
  cameraBadge: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "rgba(0,0,0,.6)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,.35)",
    alignItems: "center",
    justifyContent: "center",
  },
  cameraGlyph: { color: acct.text, fontSize: 17, fontWeight: "700" },
  avatarRow: { flexDirection: "row", alignItems: "center", gap: 14, marginTop: -34 },
  avatarWrap: {
    borderWidth: 3,
    borderColor: acct.bg,
    borderRadius: 999,
    backgroundColor: acct.bg,
  },
  avatarCamera: {
    position: "absolute",
    right: -2,
    bottom: -2,
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: acct.yellow,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 2,
    borderColor: acct.bg,
  },
  avatarCameraGlyph: { color: acct.onYellow, fontSize: 12, fontWeight: "800" },
  avatarHint: { flex: 1, color: acct.muted, fontSize: 11, lineHeight: 16, paddingTop: 30 },
}));
