import { useEffect, useState } from "react";
import { Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useRouter } from "expo-router";

import { apiRequest } from "../api";
import { useAuth } from "../auth";
import type { AuthUser } from "../auth";
import { Avatar } from "../components/Avatar";
import { BottomTabBar } from "../components/BottomTabBar";
import { fetchDemoShowId } from "../shows";
import { Toast } from "../components/Toast";
import { CurrencySelector } from "../currency";
import { card, colors, input, radii, spacing, typography } from "../theme";

/**
 * Account: profile header, settings form, payment methods, shortcuts,
 * sign out. There is no profile/payment-list endpoint yet, so settings
 * save on this device only and payment shows the prototype demo
 * method honestly instead of inventing card details.
 */
export function AccountScreen() {
  const router = useRouter();
  const { user, accessToken, signOut, updateUser } = useAuth();
  const [demoShowId, setDemoShowId] = useState<string | null>(null);
  const [fullName, setFullName] = useState("");
  const [country, setCountry] = useState("India");
  const [avatarUrlInput, setAvatarUrlInput] = useState("");
  const [pictureBusy, setPictureBusy] = useState(false);
  const [phone, setPhone] = useState(user?.phone ?? "");
  const [notifyEmail, setNotifyEmail] = useState(user?.notify_email_live ?? true);
  const [notifySms, setNotifySms] = useState(user?.notify_sms_live ?? false);
  const [emailConfigured, setEmailConfigured] = useState<boolean | null>(null);
  const [smsConfigured, setSmsConfigured] = useState<boolean | null>(null);
  const [notifyBusy, setNotifyBusy] = useState(false);
  const [toast, setToast] = useState<{ message: string; key: number } | null>(null);
  const settingsKey = user
    ? `twinn.accountSettings.v1.${user.id}`
    : "twinn.accountSettings.v1.guest";
  useEffect(() => {
    setFullName(user?.display_name ?? "");
    setCountry("India");
    if (Platform.OS === "web") {
      try {
        const raw = globalThis.localStorage?.getItem(settingsKey);
        if (raw) {
          const parsed = JSON.parse(raw) as { fullName?: string; country?: string };
          if (parsed.fullName) setFullName(parsed.fullName);
          if (parsed.country) setCountry(parsed.country);
        }
      } catch { /* keep defaults */ }
    }
  }, [settingsKey, user?.display_name]);
  useEffect(() => {
    if (!accessToken) return;
    let cancelled = false;
    apiRequest<{ user: AuthUser }>("/api/auth/me", accessToken)
      .then((result) => {
        if (cancelled) return;
        setPhone(result.user.phone ?? "");
        setNotifyEmail(result.user.notify_email_live ?? true);
        setNotifySms(result.user.notify_sms_live ?? false);
        setEmailConfigured(result.user.email_notifications_configured ?? null);
        setSmsConfigured(result.user.sms_notifications_configured ?? null);
      })
      .catch(() => { /* old backend: toggles still editable, save may fail */ });
    return () => { cancelled = true; };
  }, [accessToken]);
  const saveNotifications = async () => {
    if (!accessToken || notifyBusy) return;
    setNotifyBusy(true);
    try {
      const result = await apiRequest<{ user: AuthUser }>("/api/auth/me", accessToken, {
        method: "PATCH",
        body: JSON.stringify({
          phone: phone.trim() || null,
          notify_email_live: notifyEmail,
          notify_sms_live: notifySms,
        }),
      });
      updateUser(result.user);
      setPhone(result.user.phone ?? "");
      setToast({ message: "Notification settings saved", key: Date.now() });
    } catch (err) {
      setToast({
        message: err instanceof Error ? err.message : "Could not save notifications",
        key: Date.now(),
      });
    } finally {
      setNotifyBusy(false);
    }
  };
  const applyProfile = (next: AuthUser) => {
    updateUser(next);
    setFullName(next.display_name);
  };
  const saveSettings = async () => {
    let persisted = false;
    if (Platform.OS === "web") {
      try {
        globalThis.localStorage?.setItem(
          settingsKey,
          JSON.stringify({ fullName, country }),
        );
        persisted = true;
      } catch { /* in-memory only */ }
    }
    // Display name saves to the backend profile (shows in live room,
    // chat and home); country/currency stay device preferences.
    if (accessToken && fullName.trim() && fullName.trim() !== user?.display_name) {
      try {
        const result = await apiRequest<{ user: AuthUser }>(
          "/api/auth/me",
          accessToken,
          { method: "PATCH", body: JSON.stringify({ display_name: fullName.trim() }) },
        );
        applyProfile(result.user);
        setToast({ message: "Profile saved", key: Date.now() });
        return;
      } catch (err) {
        setToast({
          message: err instanceof Error ? err.message : "Could not save profile",
          key: Date.now(),
        });
        return;
      }
    }
    setToast({
      message: persisted
        ? "Saved on this device"
        : "Saved for this session only",
      key: Date.now(),
    });
  };

  const saveAvatarUrl = async (avatarUrl: string | null) => {
    if (!accessToken || pictureBusy) return;
    setPictureBusy(true);
    try {
      const result = await apiRequest<{ user: AuthUser }>(
        "/api/auth/me",
        accessToken,
        { method: "PATCH", body: JSON.stringify({ avatar_url: avatarUrl }) },
      );
      applyProfile(result.user);
      setAvatarUrlInput("");
      setToast({
        message: avatarUrl ? "Profile picture updated" : "Profile picture removed",
        key: Date.now(),
      });
    } catch (err) {
      setToast({
        message: err instanceof Error ? err.message : "Could not save picture",
        key: Date.now(),
      });
    } finally {
      setPictureBusy(false);
    }
  };

  // Web: real file picker -> base64 upload (2 MB, PNG/JPEG/GIF/WebP).
  // Native has no image-picker dependency yet, so URL paste is the
  // fallback there (labelled in the UI).
  const pickPicture = () => {
    if (Platform.OS !== "web" || !accessToken || pictureBusy) return;
    const doc = (globalThis as { document?: Document }).document;
    if (!doc) return;
    const input = doc.createElement("input");
    input.type = "file";
    input.accept = "image/png,image/jpeg,image/gif,image/webp";
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return;
      if (file.size > 2 * 1024 * 1024) {
        setToast({ message: "Picture must be 2 MB or smaller", key: Date.now() });
        return;
      }
      const reader = new FileReader();
      reader.onload = async () => {
        const dataUrl = String(reader.result ?? "");
        const base64 = dataUrl.includes(",") ? dataUrl.split(",", 2)[1] : dataUrl;
        setPictureBusy(true);
        try {
          const result = await apiRequest<{ user: AuthUser }>(
            "/api/auth/me/avatar",
            accessToken,
            {
              method: "POST",
              body: JSON.stringify({
                content_type: file.type,
                data_base64: base64,
              }),
            },
          );
          applyProfile(result.user);
          setToast({ message: "Profile picture updated", key: Date.now() });
        } catch (err) {
          setToast({
            message: err instanceof Error ? err.message : "Upload failed",
            key: Date.now(),
          });
        } finally {
          setPictureBusy(false);
        }
      };
      reader.readAsDataURL(file);
    };
    input.click();
  };

  useEffect(() => {
    if (user?.role !== "seller") return;
    void fetchDemoShowId()
      .then(setDemoShowId)
      .catch(() => setDemoShowId(null));
  }, [user?.role]);

  const links: { label: string; hint: string; onPress: () => void }[] = [
    {
      label: "Home feed",
      hint: "Browse shows",
      onPress: () => router.replace("/home" as never),
    },
    ...(user?.role === "admin" || user?.is_admin
      ? [
          {
            label: "Admin panel",
            hint: "Users, shows, orders and demo reset",
            onPress: () => router.push("/admin" as never),
          },
        ]
      : []),
    ...(user?.role === "seller"
      ? [
          {
            label: "Seller Studio",
            hint: "Create a show and go live",
            onPress: () => router.push("/studio"),
          },
        ]
      : []),
    {
      label: "Activity",
      hint:
        user?.role === "seller"
          ? "Purchases, bids, and sales"
          : "Purchases and bids",
      onPress: () => router.replace("/activity" as never),
    },
    ...(user?.role === "seller" && demoShowId
      ? [
          {
            label: "Demo show orders",
            hint: "Post-show orders and settlement",
            onPress: () =>
              router.push({
                pathname: "/orders/[showId]",
                params: { showId: demoShowId },
              }),
          },
        ]
      : []),
  ];

  return (
    <View style={styles.root}>
      <ScrollView style={styles.scroll} contentContainerStyle={styles.container}>
        <Text style={styles.eyebrow}>YOUR SHOPON</Text>
        <Text style={styles.heading}>Account</Text>

        {user && accessToken ? (
          <View style={styles.profileCard}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Change profile picture"
              onPress={pickPicture}
              style={({ pressed }) => [pressed && styles.pressed]}
            >
              <Avatar
                name={user.display_name || user.email}
                avatarUrl={user.avatar_url}
                size={56}
              />
            </Pressable>
            <View style={styles.profileText}>
              <Text style={styles.profileName}>
                {user.display_name || user.email}
              </Text>
              <Text style={styles.profileEmail}>{user.email}</Text>
            </View>
            <View style={styles.roleBadge}>
              <Text style={styles.roleBadgeText}>
                {user.role === "admin" ? "Admin" : user.role === "seller" ? "Seller" : "Buyer"}
              </Text>
            </View>
          </View>
        ) : (
          <View style={styles.profileCard}>
            <View style={styles.profileText}>
              <Text style={styles.profileName}>Not logged in</Text>
              <Text style={styles.profileEmail}>
                Log in to bid and see your activity.
              </Text>
            </View>
          </View>
        )}

        {user && accessToken ? (
          <>
            <View style={styles.sectionCard}>
              <Text style={styles.sectionTitle}>Profile picture</Text>
              <View style={styles.pictureRow}>
                <Avatar
                  name={user.display_name || user.email}
                  avatarUrl={user.avatar_url}
                  size={64}
                />
                <View style={styles.profileText}>
                  <Text style={styles.profileName}>
                    {user.role === "seller"
                      ? "Shown on your shows, live room and chat"
                      : "Shown in chat, winning line and orders"}
                  </Text>
                  <Text style={styles.hint}>
                    {Platform.OS === "web"
                      ? "Tap the picture or Upload to pick a photo (PNG/JPEG/GIF/WebP, up to 2 MB), or paste an image URL."
                      : "Paste an image URL to set your picture in the app."}
                  </Text>
                </View>
              </View>
              {Platform.OS === "web" ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Upload profile picture"
                  disabled={pictureBusy}
                  onPress={pickPicture}
                  style={({ pressed }) => [styles.blackButton, pressed && styles.pressed]}
                >
                  <Text style={styles.blackButtonText}>
                    {pictureBusy ? "Uploading…" : "Upload picture"}
                  </Text>
                </Pressable>
              ) : null}
              <TextInput
                accessibilityLabel="Profile picture URL"
                value={avatarUrlInput}
                onChangeText={setAvatarUrlInput}
                placeholder="https://…/my-photo.jpg"
                placeholderTextColor={colors.muted}
                autoCapitalize="none"
                style={input}
              />
              <View style={styles.pictureActions}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Save picture URL"
                  disabled={pictureBusy || !avatarUrlInput.trim()}
                  onPress={() => void saveAvatarUrl(avatarUrlInput.trim())}
                  style={({ pressed }) => [styles.outlineButton, styles.pictureAction, pressed && styles.pressed]}
                >
                  <Text style={styles.outlineButtonText}>Use this URL</Text>
                </Pressable>
                {user.avatar_url ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Remove profile picture"
                    disabled={pictureBusy}
                    onPress={() => void saveAvatarUrl(null)}
                    style={({ pressed }) => [styles.outlineButton, styles.pictureAction, pressed && styles.pressed]}
                  >
                    <Text style={styles.outlineButtonText}>Remove picture</Text>
                  </Pressable>
                ) : null}
              </View>
            </View>

            <View style={styles.sectionCard}>
              <Text style={styles.sectionTitle}>Account settings</Text>
              <Text style={styles.fieldLabel}>Full name</Text>
              <TextInput
                accessibilityLabel="Full name"
                value={fullName}
                onChangeText={setFullName}
                placeholder="Your name or store name"
                placeholderTextColor={colors.muted}
                style={input}
              />
              <Text style={styles.fieldLabel}>Country</Text>
              <View style={styles.countryRow}>
                {["India", "United States", "United Kingdom", "UAE", "Singapore"].map((entry) => (
                  <Pressable
                    key={entry}
                    accessibilityRole="button"
                    accessibilityLabel={`Country ${entry}`}
                    accessibilityState={{ selected: country === entry }}
                    onPress={() => setCountry(entry)}
                    style={({ pressed }) => [
                      styles.countryChip,
                      country === entry && styles.countryChipSelected,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text style={[styles.countryText, country === entry && styles.countryTextSelected]}>{entry}</Text>
                  </Pressable>
                ))}
              </View>
              <Text style={styles.fieldLabel}>Display currency (estimate)</Text>
              <CurrencySelector />
              <Text style={styles.hint}>Bid amounts show ₹ first with your currency estimate below. Estimate only — auction settles in ₹ INR.</Text>
              <Text style={styles.fieldLabel}>Email</Text>
              <Text style={styles.readOnly}>{user.email}</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Save changes"
                onPress={() => void saveSettings()}
                style={({ pressed }) => [styles.blackButton, pressed && styles.pressed]}
              >
                <Text style={styles.blackButtonText}>Save changes</Text>
              </Pressable>
              <Text style={styles.hint}>Name and picture save to your ShopOn profile. Country and currency save on this device.</Text>
            </View>

            <View style={styles.sectionCard}>
              <Text style={styles.sectionTitle}>Live notifications</Text>
              <Text style={styles.hint}>
                {user.role === "seller"
                  ? "Get a confirmation when your live starts, and your followers are notified too."
                  : "Follow a seller in their live room and we will notify you when they go live."}
              </Text>
              <Text style={styles.fieldLabel}>Phone number (for SMS)</Text>
              <TextInput
                accessibilityLabel="Phone number for SMS notifications"
                value={phone}
                onChangeText={setPhone}
                placeholder="+919876543210"
                placeholderTextColor={colors.muted}
                keyboardType="phone-pad"
                autoCapitalize="none"
                style={input}
              />
              {[
                { label: "Email me when a followed seller goes live", value: notifyEmail, set: setNotifyEmail,
                  status: emailConfigured === null ? "" : emailConfigured ? "Email sending is set up" : "Email not set up yet on the server (SMTP) — alerts are logged until it is" },
                { label: "SMS me when a followed seller goes live", value: notifySms, set: setNotifySms,
                  status: smsConfigured === null ? "" : smsConfigured ? "SMS sending is set up" : "SMS not set up yet on the server — alerts are logged until it is" },
              ].map((row) => (
                <View key={row.label}>
                  <Pressable
                    accessibilityRole="switch"
                    accessibilityLabel={row.label}
                    accessibilityState={{ checked: row.value }}
                    onPress={() => row.set(!row.value)}
                    style={({ pressed }) => [styles.toggleRow, pressed && styles.pressed]}
                  >
                    <Text style={styles.toggleLabel}>{row.label}</Text>
                    <View style={[styles.toggleTrack, row.value && styles.toggleTrackOn]}>
                      <View style={[styles.toggleThumb, row.value && styles.toggleThumbOn]} />
                    </View>
                  </Pressable>
                  {row.status ? <Text style={styles.hint}>{row.status}</Text> : null}
                </View>
              ))}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Save notification settings"
                disabled={notifyBusy}
                onPress={() => void saveNotifications()}
                style={({ pressed }) => [styles.blackButton, pressed && styles.pressed]}
              >
                <Text style={styles.blackButtonText}>
                  {notifyBusy ? "Saving…" : "Save notification settings"}
                </Text>
              </Pressable>
            </View>

            <View style={styles.sectionCard}>
              <Text style={styles.sectionTitle}>Saved payment methods</Text>
              <View style={styles.paymentRow}>
                <View style={styles.paymentMark}><Text style={styles.paymentMarkText}>T</Text></View>
                <View style={styles.profileText}>
                  <Text style={styles.profileName}>ShopOn demo payment</Text>
                  <Text style={styles.profileEmail}>Verified for prototype bidding · no real card charged</Text>
                </View>
                <View style={styles.roleBadge}><Text style={styles.roleBadgeText}>Default</Text></View>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Add payment method"
                onPress={() => setToast({ message: "Real card saving comes with live payments", key: Date.now() })}
                style={({ pressed }) => [styles.outlineButton, pressed && styles.pressed]}
              >
                <Text style={styles.outlineButtonText}>Add payment method</Text>
              </Pressable>
            </View>
          </>
        ) : null}

        <View style={styles.linkCard}>
          {links.map((link, index) => (
            <Pressable
              key={link.label}
              accessibilityRole="button"
              accessibilityLabel={link.label}
              onPress={link.onPress}
              style={({ pressed }) => [
                styles.linkRow,
                index > 0 && styles.linkRowBorder,
                pressed && styles.pressed,
              ]}
            >
              <View style={styles.linkText}>
                <Text style={styles.linkLabel}>{link.label}</Text>
                <Text style={styles.linkHint}>{link.hint}</Text>
              </View>
              <Text style={styles.linkArrow}>›</Text>
            </Pressable>
          ))}
        </View>

        {accessToken ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Sign out"
            onPress={() => {
              signOut();
              router.replace("/");
            }}
            style={({ pressed }) => [styles.signOut, pressed && styles.pressed]}
          >
            <Text style={styles.signOutText}>Sign out</Text>
          </Pressable>
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Log in"
            onPress={() => router.replace("/")}
            style={({ pressed }) => [styles.blackButton, pressed && styles.pressed]}
          >
            <Text style={styles.blackButtonText}>Log in</Text>
          </Pressable>
        )}
      </ScrollView>
      <Toast message={toast?.message ?? null} toastKey={toast?.key} />
      <BottomTabBar active="account" />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  scroll: { flex: 1 },
  container: {
    flexGrow: 1,
    width: "100%",
    maxWidth: 430,
    alignSelf: "center",
    padding: spacing.xl,
    gap: spacing.md,
  },
  eyebrow: { ...typography.eyebrow },
  heading: { ...typography.heading },
  profileCard: {
    ...card,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
  },
  avatar: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: colors.yellow,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: { color: colors.onYellow, fontSize: 16, fontWeight: "700" },
  profileText: { flex: 1, gap: 2 },
  profileName: { color: colors.text, fontSize: 13, fontWeight: "700" },
  profileEmail: { color: colors.muted, fontSize: 12 },
  roleBadge: {
    backgroundColor: colors.text,
    borderRadius: radii.pill,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  roleBadgeText: { color: colors.onAccent, fontSize: 11, fontWeight: "700" },
  linkCard: { ...card, paddingVertical: spacing.sm },
  linkRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    paddingVertical: spacing.md,
  },
  linkRowBorder: { borderTopWidth: 1, borderTopColor: colors.border },
  linkText: { flex: 1, gap: 2 },
  linkLabel: { color: colors.text, fontSize: 12, fontWeight: "700" },
  linkHint: { color: colors.muted, fontSize: 11 },
  linkArrow: { color: colors.muted, fontSize: 15, fontWeight: "700" },
  signOut: {
    minHeight: 52,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    alignItems: "center",
    justifyContent: "center",
  },
  signOutText: { color: colors.danger, fontSize: 12, fontWeight: "700" },
  blackButton: {
    minHeight: 52,
    borderRadius: radii.pill,
    backgroundColor: colors.text,
    alignItems: "center",
    justifyContent: "center",
  },
  blackButtonText: { color: colors.onAccent, fontSize: 12, fontWeight: "700" },
  pressed: { opacity: 0.75 },
  sectionCard: { ...card, gap: spacing.sm },
  sectionTitle: { ...typography.sectionTitle },
  fieldLabel: { ...typography.label, marginTop: spacing.sm },
  readOnly: { color: colors.muted, fontSize: 12, paddingVertical: 4 },
  hint: { color: colors.muted, fontSize: 11, lineHeight: 17 },
  countryRow: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  countryChip: { minHeight: 44, borderRadius: radii.pill, borderWidth: 1, borderColor: colors.borderStrong, paddingHorizontal: 14, alignItems: "center", justifyContent: "center" },
  countryChipSelected: { backgroundColor: colors.text, borderColor: colors.text },
  countryText: { color: colors.textSecondary, fontWeight: "700", fontSize: 12 },
  countryTextSelected: { color: colors.onAccent, fontWeight: "700" },
  paymentRow: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  paymentMark: { width: 48, height: 34, borderRadius: radii.sm, backgroundColor: colors.yellow, alignItems: "center", justifyContent: "center" },
  paymentMarkText: { color: colors.onYellow, fontWeight: "700", fontSize: 13 },
  outlineButton: { minHeight: 52, borderRadius: radii.pill, borderWidth: 1, borderColor: colors.borderStrong, alignItems: "center", justifyContent: "center" },
  outlineButtonText: { color: colors.text, fontSize: 12, fontWeight: "700" },
  pictureRow: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  pictureActions: { flexDirection: "row", gap: spacing.sm },
  pictureAction: { flex: 1 },
  toggleRow: { minHeight: 48, flexDirection: "row", alignItems: "center", gap: spacing.md },
  toggleLabel: { flex: 1, color: colors.text, fontSize: 12, fontWeight: "600" },
  toggleTrack: { width: 48, height: 28, borderRadius: radii.pill, backgroundColor: colors.borderStrong, justifyContent: "center", paddingHorizontal: 3 },
  toggleTrackOn: { backgroundColor: colors.text },
  toggleThumb: { width: 22, height: 22, borderRadius: 11, backgroundColor: colors.surface },
  toggleThumbOn: { alignSelf: "flex-end", backgroundColor: colors.yellow },
});
