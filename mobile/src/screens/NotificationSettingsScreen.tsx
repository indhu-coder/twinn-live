import { themedStyles } from "../theme";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { apiRequest } from "../api";
import { useAuth } from "../auth";
import type { AuthUser } from "../auth";
import {
  AccountShell,
  Field,
  ScreenHeader,
  SectionTitle,
  Toggle,
  ToggleRow,
  acct,
  acctStyles,
  useAccountToast,
} from "../components/AccountChrome";
import { Toast } from "../components/Toast";

type PrefRow = { key: string; label: string; sub?: string };

const BUYER_ROWS: PrefRow[] = [
  { key: "challenges", label: "Challenges" },
  { key: "followed_users", label: "Followed Users", sub: "When sellers you follow go live" },
  { key: "offers", label: "Offers" },
  { key: "pre_bids", label: "Pre-bids", sub: "When you're outbid on a pre-bid" },
  { key: "purchases", label: "Purchases", sub: "Wins, orders and shipping updates" },
  { key: "recommendations", label: "Recommendations" },
  { key: "referrals", label: "Referrals" },
  { key: "rewards", label: "Rewards Club" },
  { key: "saved_content", label: "Saved Content" },
  { key: "social_activity", label: "Social Activity" },
];

const SELLER_ROWS: PrefRow[] = [
  { key: "seller_auctions", label: "Auctions" },
  { key: "seller_orders", label: "Orders" },
  { key: "seller_promote", label: "Promote Tools" },
  { key: "seller_promotional", label: "Promotional Offers" },
  { key: "seller_guidance", label: "Seller Guidance" },
  { key: "seller_shows", label: "Shows", sub: "Reminders before your shows start" },
];

const DEFAULT_PREFS: Record<string, boolean> = {
  push: false,
  challenges: true,
  followed_users: true,
  offers: true,
  pre_bids: true,
  purchases: true,
  recommendations: true,
  referrals: true,
  rewards: true,
  saved_content: true,
  social_activity: true,
  seller_auctions: true,
  seller_orders: true,
  seller_promote: true,
  seller_promotional: false,
  seller_guidance: true,
  seller_shows: true,
  general_promotional: false,
};

/**
 * Notification settings (reference-video layout): Turn on push card,
 * Buyer / Seller / General toggle groups, plus the real go-live
 * email/SMS alerts with phone field. Everything saves together via
 * PATCH /api/auth/me (notification_prefs + notify flags + phone).
 */
export function NotificationSettingsScreen() {
  const { user, accessToken, updateUser } = useAuth();
  const [toast, showToast] = useAccountToast();
  const [prefs, setPrefs] = useState<Record<string, boolean>>({
    ...DEFAULT_PREFS,
    ...(user?.notification_prefs ?? {}),
  });
  const [phone, setPhone] = useState(user?.phone ?? "");
  const [notifyEmail, setNotifyEmail] = useState(user?.notify_email_live ?? true);
  const [notifySms, setNotifySms] = useState(user?.notify_sms_live ?? false);
  const [emailConfigured, setEmailConfigured] = useState<boolean | null>(
    user?.email_notifications_configured ?? null,
  );
  const [smsConfigured, setSmsConfigured] = useState<boolean | null>(
    user?.sms_notifications_configured ?? null,
  );
  const [saving, setSaving] = useState(false);
  const isSeller = user?.role === "seller";

  useEffect(() => {
    if (!accessToken) return;
    let cancelled = false;
    apiRequest<{ user: AuthUser }>("/api/auth/me", accessToken)
      .then((result) => {
        if (cancelled || !result.user) return;
        updateUser(result.user);
        setPrefs({ ...DEFAULT_PREFS, ...(result.user.notification_prefs ?? {}) });
        setPhone(result.user.phone ?? "");
        setNotifyEmail(result.user.notify_email_live ?? true);
        setNotifySms(result.user.notify_sms_live ?? false);
        setEmailConfigured(result.user.email_notifications_configured ?? null);
        setSmsConfigured(result.user.sms_notifications_configured ?? null);
      })
      .catch(() => { /* keep session values */ });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accessToken]);

  const setPref = (key: string, value: boolean) =>
    setPrefs((current) => ({ ...current, [key]: value }));

  const save = async () => {
    if (!accessToken || saving) return;
    setSaving(true);
    try {
      const result = await apiRequest<{ user: AuthUser }>("/api/auth/me", accessToken, {
        method: "PATCH",
        body: JSON.stringify({
          notification_prefs: prefs,
          phone: phone.trim() || null,
          notify_email_live: notifyEmail,
          notify_sms_live: notifySms,
        }),
      });
      updateUser(result.user);
      showToast("Notification settings saved.");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not save notifications.");
    } finally {
      setSaving(false);
    }
  };

  const renderRows = (rows: PrefRow[]) => (
    <View style={acctStyles.card}>
      {rows.map((row, index) => (
        <ToggleRow
          key={row.key}
          label={row.label}
          sub={row.sub}
          value={prefs[row.key] ?? false}
          onChange={(next) => setPref(row.key, next)}
          last={index === rows.length - 1}
        />
      ))}
    </View>
  );

  return (
    <AccountShell>
      <ScreenHeader title="Notifications" />
      <ScrollView style={acctStyles.scroll} contentContainerStyle={acctStyles.container}>
        {/* Turn on push */}
        <View style={styles.pushCard}>
          <View style={styles.pushText}>
            <Text style={styles.pushTitle}>Turn on push notifications</Text>
            <Text style={styles.pushSub}>
              Never miss a live show, an outbid alert, or a win. Push delivery isn't live in
              this prototype yet — your choice is saved for launch.
            </Text>
          </View>
          <Toggle
            label="Push notifications"
            value={prefs.push ?? false}
            onChange={(next) => setPref("push", next)}
          />
        </View>

        <SectionTitle>Buyer Notifications</SectionTitle>
        {renderRows(BUYER_ROWS)}

        {isSeller ? (
          <>
            <SectionTitle>Seller Notifications</SectionTitle>
            {renderRows(SELLER_ROWS)}
          </>
        ) : null}

        <SectionTitle>General</SectionTitle>
        {renderRows([{ key: "general_promotional", label: "Promotional" }])}

        <SectionTitle>Go-live alerts</SectionTitle>
        <View style={styles.liveCard}>
          <Text style={acctStyles.note}>
            {isSeller
              ? "Get a confirmation when your live starts — your followers are notified too."
              : "Follow a seller in their live room and we'll alert you when they go live."}
          </Text>
          <ToggleRow
            label="Email me when a followed seller goes live"
            sub={
              emailConfigured === null
                ? undefined
                : emailConfigured
                  ? "Email sending is set up"
                  : "Email not set up on the server yet — alerts are logged until it is"
            }
            value={notifyEmail}
            onChange={setNotifyEmail}
          />
          <ToggleRow
            label="SMS me when a followed seller goes live"
            sub={
              smsConfigured === null
                ? undefined
                : smsConfigured
                  ? "SMS sending is set up"
                  : "SMS not set up on the server yet — alerts are logged until it is"
            }
            value={notifySms}
            onChange={setNotifySms}
            last
          />
          <Field
            label="Phone number (for SMS)"
            value={phone}
            onChangeText={setPhone}
            placeholder="+919876543210"
            keyboardType="phone-pad"
            autoCapitalize="none"
          />
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Save notification settings"
          disabled={saving}
          onPress={() => void save()}
          style={({ pressed }) => [styles.savePill, pressed && acctStyles.pressed]}
        >
          <Text style={styles.saveText}>{saving ? "Saving…" : "Save settings"}</Text>
        </Pressable>
      </ScrollView>
      <Toast message={toast?.message ?? null} toastKey={toast?.key} />
    </AccountShell>
  );
}

const styles = themedStyles(() => StyleSheet.create({
  pushCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: "rgba(255,212,0,.08)",
    borderWidth: 1,
    borderColor: "rgba(255,212,0,.30)",
    borderRadius: 16,
    padding: 14,
  },
  pushText: { flex: 1, gap: 4 },
  pushTitle: { color: acct.text, fontSize: 13, fontWeight: "800" },
  pushSub: { color: acct.muted, fontSize: 11, lineHeight: 16 },
  liveCard: {
    backgroundColor: acct.card,
    borderWidth: 1,
    borderColor: acct.border,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 10,
  },
  savePill: {
    minHeight: 48,
    borderRadius: 999,
    backgroundColor: acct.yellow,
    alignItems: "center",
    justifyContent: "center",
  },
  saveText: { color: acct.onYellow, fontSize: 13, fontWeight: "800" },
}));
