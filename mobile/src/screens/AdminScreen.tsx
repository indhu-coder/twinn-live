import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useRouter } from "expo-router";

import { apiRequest } from "../api";
import { useAuth } from "../auth";
import { Avatar } from "../components/Avatar";
import { BottomTabBar } from "../components/BottomTabBar";
import { Toast } from "../components/Toast";
import { EstimateText } from "../currency";
import { card, colors, radii, spacing, typography, themedStyles } from "../theme";

type Stats = {
  users: number;
  sellers: number;
  buyers: number;
  admins: number;
  shows: number;
  live_shows: number;
  orders: number;
  paid_orders: number;
  revenue_inr: string;
};

type AdminUser = {
  id: string;
  email: string;
  display_name: string;
  avatar_url?: string | null;
  role: string;
  is_active: boolean;
  store_name?: string | null;
  kyc_status?: string | null;
};

type AdminShow = {
  show_id: string;
  title: string;
  status: string;
  is_live?: boolean;
  seller_name: string;
  seller_avatar_url?: string | null;
  item_count: number;
};

type AdminNotification = {
  id: string;
  show_title?: string | null;
  recipient_name?: string | null;
  channel: string;
  kind: string;
  status: string;
  destination_masked?: string | null;
  detail?: string | null;
  created_at?: string | null;
};

type AdminOrder = {
  order_id: string;
  buyer_name: string;
  buyer_avatar_url?: string | null;
  show_title: string;
  status: string;
  total_amount: string;
  currency: string;
};

/**
 * Admin panel: dashboard stats, users (activate/deactivate, seller
 * verification), shows (end any show, reset demo), recent orders.
 * Visible only to admins; the backend re-checks is_admin on every
 * /api/admin call, so a buyer/seller deep link gets a guard screen
 * here and 403 from the API.
 */
export function AdminScreen() {
  const router = useRouter();
  const { user, accessToken } = useAuth();
  const isAdmin = user?.role === "admin" || user?.is_admin === true;
  const [stats, setStats] = useState<Stats | null>(null);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [shows, setShows] = useState<AdminShow[]>([]);
  const [orders, setOrders] = useState<AdminOrder[]>([]);
  const [notifications, setNotifications] = useState<AdminNotification[]>([]);
  const [providers, setProviders] = useState<{
    email_configured: boolean; sms_configured: boolean; sms_provider?: string | null;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string; key: number } | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);

  const showToast = (message: string) => setToast({ message, key: Date.now() });

  const load = useCallback(async () => {
    if (!isAdmin || !accessToken) return;
    setLoading(true);
    setError("");
    try {
      const [statsResult, usersResult, showsResult, ordersResult, notifyResult] =
        await Promise.all([
          apiRequest<Stats>("/api/admin/stats", accessToken),
          apiRequest<{ users: AdminUser[] }>("/api/admin/users", accessToken),
          apiRequest<{ shows: AdminShow[] }>("/api/admin/shows", accessToken),
          apiRequest<{ orders: AdminOrder[] }>("/api/admin/orders", accessToken),
          apiRequest<{
            providers: { email_configured: boolean; sms_configured: boolean; sms_provider?: string | null };
            notifications: AdminNotification[];
          }>("/api/admin/notifications", accessToken).catch(() => null),
        ]);
      setStats(statsResult);
      setUsers(usersResult.users ?? []);
      setShows(showsResult.shows ?? []);
      setOrders(ordersResult.orders ?? []);
      setNotifications(notifyResult?.notifications ?? []);
      setProviders(notifyResult?.providers ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load admin data");
    } finally {
      setLoading(false);
    }
  }, [accessToken, isAdmin]);

  useEffect(() => {
    void load();
  }, [load]);

  const act = async (id: string, run: (token: string) => Promise<string>) => {
    if (!accessToken || busyId) return;
    setBusyId(id);
    try {
      showToast(await run(accessToken));
      await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Action failed");
    } finally {
      setBusyId(null);
    }
  };

  if (!isAdmin) {
    return (
      <View style={styles.root}>
        <View style={styles.container}>
          <Text style={styles.eyebrow}>SHOPON ADMIN</Text>
          <Text style={styles.heading}>Admin account required</Text>
          <View style={styles.sectionCard}>
            <Text style={styles.body}>
              This panel is only for ShopOn admins. Log in with the admin
              account to manage users, shows and orders.
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Back to home"
              onPress={() => router.replace("/home" as never)}
              style={({ pressed }) => [styles.blackButton, pressed && styles.pressed]}
            >
              <Text style={styles.blackButtonText}>Back to home</Text>
            </Pressable>
          </View>
        </View>
        <BottomTabBar active="account" />
      </View>
    );
  }

  const statCards: { label: string; value: string }[] = stats
    ? [
        { label: "Users", value: String(stats.users) },
        { label: "Sellers", value: String(stats.sellers) },
        { label: "Buyers", value: String(stats.buyers) },
        { label: "Live shows", value: String(stats.live_shows) },
        { label: "Shows", value: String(stats.shows) },
        { label: "Orders", value: String(stats.orders) },
        { label: "Paid orders", value: String(stats.paid_orders) },
        {
          label: "Revenue (paid, ₹)",
          value: `₹${Number(stats.revenue_inr).toLocaleString("en-IN")}`,
        },
      ]
    : [];

  return (
    <View style={styles.root}>
      <ScrollView style={styles.scroll} contentContainerStyle={styles.container}>
        <Text style={styles.eyebrow}>SHOPON ADMIN</Text>
        <Text style={styles.heading}>Admin panel</Text>

        <View style={styles.profileCard}>
          <Avatar name={user?.display_name} avatarUrl={user?.avatar_url} size={44} />
          <View style={styles.profileText}>
            <Text style={styles.profileName}>{user?.display_name}</Text>
            <Text style={styles.muted}>{user?.email}</Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Refresh admin data"
            onPress={() => void load()}
            style={({ pressed }) => [styles.smallButton, pressed && styles.pressed]}
          >
            <Text style={styles.smallButtonText}>Refresh</Text>
          </Pressable>
        </View>

        {loading ? <ActivityIndicator color={colors.text} /> : null}
        {error ? (
          <View style={styles.sectionCard}>
            <Text accessibilityRole="alert" style={styles.error}>
              {error}. Check your connection and retry.
            </Text>
          </View>
        ) : null}

        {stats ? (
          <View style={styles.statGrid}>
            {statCards.map((entry) => (
              <View key={entry.label} style={styles.statCard}>
                <Text style={styles.statValue}>{entry.value}</Text>
                <Text style={styles.muted}>{entry.label}</Text>
                {entry.label.startsWith("Revenue") ? (
                  <EstimateText inrAmount={Number(stats.revenue_inr)} style={styles.muted} />
                ) : null}
              </View>
            ))}
          </View>
        ) : null}

        <View style={styles.sectionCard}>
          <Text style={styles.sectionTitle}>Demo show</Text>
          <Text style={styles.body}>
            Refresh the demo catalogue: products back to draft, orders and
            bids cleared. Non-demo shows are never touched.
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Reset demo show"
            disabled={busyId !== null}
            onPress={() => {
              if (!confirmReset) {
                setConfirmReset(true);
                showToast("Tap again to confirm demo reset");
                return;
              }
              setConfirmReset(false);
              void act("reset-demo", async (token) => {
                const result = await apiRequest<{ items_reset: number }>(
                  "/api/admin/demo/reset",
                  token,
                  { method: "POST" },
                );
                return `Demo reset — ${result.items_reset} items ready`;
              });
            }}
            style={({ pressed }) => [styles.blackButton, pressed && styles.pressed]}
          >
            <Text style={styles.blackButtonText}>
              {confirmReset ? "Confirm reset demo show" : "Reset demo show"}
            </Text>
          </Pressable>
        </View>

        <View style={styles.sectionCard}>
          <Text style={styles.sectionTitle}>Shows ({shows.length})</Text>
          {shows.length === 0 ? <Text style={styles.muted}>No shows yet.</Text> : null}
          {shows.map((show) => (
            <View key={show.show_id} style={styles.row}>
              <Avatar name={show.seller_name} avatarUrl={show.seller_avatar_url} size={34} />
              <View style={styles.profileText}>
                <Text numberOfLines={1} style={styles.profileName}>{show.title}</Text>
                <Text numberOfLines={1} style={styles.muted}>
                  {show.seller_name} · {show.item_count} items ·{" "}
                  {show.is_live ? "● LIVE" : show.status}
                </Text>
              </View>
              {show.status !== "ended" && show.status !== "cancelled" ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`End show ${show.title}`}
                  disabled={busyId !== null}
                  onPress={() =>
                    void act(`end-${show.show_id}`, async (token) => {
                      await apiRequest(
                        `/api/admin/shows/${show.show_id}/end`,
                        token,
                        { method: "POST" },
                      );
                      return `Ended “${show.title}”`;
                    })
                  }
                  style={({ pressed }) => [styles.dangerButton, pressed && styles.pressed]}
                >
                  <Text style={styles.dangerButtonText}>End show</Text>
                </Pressable>
              ) : (
                <Text style={styles.muted}>Ended</Text>
              )}
            </View>
          ))}
        </View>

        <View style={styles.sectionCard}>
          <Text style={styles.sectionTitle}>Users ({users.length})</Text>
          {users.map((entry) => (
            <View key={entry.id} style={styles.row}>
              <Avatar name={entry.display_name} avatarUrl={entry.avatar_url} size={34} />
              <View style={styles.profileText}>
                <Text numberOfLines={1} style={styles.profileName}>
                  {entry.display_name} · {entry.role}
                  {entry.is_active ? "" : " · inactive"}
                </Text>
                <Text numberOfLines={1} style={styles.muted}>
                  {entry.email}
                  {entry.store_name ? ` · ${entry.store_name}` : ""}
                  {entry.kyc_status ? ` · verification ${entry.kyc_status}` : ""}
                </Text>
                <View style={styles.actionRow}>
                  {entry.id !== user?.id ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`${entry.is_active ? "Deactivate" : "Activate"} ${entry.display_name}`}
                      disabled={busyId !== null}
                      onPress={() =>
                        void act(`user-${entry.id}`, async (token) => {
                          await apiRequest(`/api/admin/users/${entry.id}`, token, {
                            method: "PATCH",
                            body: JSON.stringify({ is_active: !entry.is_active }),
                          });
                          return entry.is_active
                            ? `Deactivated ${entry.display_name}`
                            : `Activated ${entry.display_name}`;
                        })
                      }
                      style={({ pressed }) => [styles.smallButton, pressed && styles.pressed]}
                    >
                      <Text style={styles.smallButtonText}>
                        {entry.is_active ? "Deactivate" : "Activate"}
                      </Text>
                    </Pressable>
                  ) : null}
                  {entry.role === "seller" && entry.kyc_status !== "approved" ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Verify seller ${entry.display_name}`}
                      disabled={busyId !== null}
                      onPress={() =>
                        void act(`kyc-${entry.id}`, async (token) => {
                          await apiRequest(`/api/admin/users/${entry.id}`, token, {
                            method: "PATCH",
                            body: JSON.stringify({ kyc_status: "approved" }),
                          });
                          return `Verified ${entry.display_name}`;
                        })
                      }
                      style={({ pressed }) => [styles.smallButton, pressed && styles.pressed]}
                    >
                      <Text style={styles.smallButtonText}>Verify seller</Text>
                    </Pressable>
                  ) : null}
                </View>
              </View>
            </View>
          ))}
        </View>

        <View style={styles.sectionCard}>
          <Text style={styles.sectionTitle}>Live notifications</Text>
          <Text style={styles.body}>
            {providers
              ? `Email (SMTP): ${providers.email_configured ? "configured" : "not configured"} · SMS: ${providers.sms_configured ? `configured (${providers.sms_provider ?? "provider"})` : "not configured"}`
              : "Notification status unavailable — backend update may not be applied."}
          </Text>
          <Text style={styles.muted}>
            Set SMTP_HOST/SMTP_PORT/SMTP_USER/SMTP_PASSWORD/SMTP_FROM for email,
            and TWILIO_ACCOUNT_SID/TWILIO_AUTH_TOKEN/TWILIO_FROM or SMS_WEBHOOK_URL
            for SMS, in backend .env, then restart FastAPI. India SMS also needs
            DLT registration/template with the provider.
          </Text>
          {notifications.length === 0 ? (
            <Text style={styles.muted}>No notifications yet — go live with a follower to see log rows.</Text>
          ) : null}
          {notifications.slice(0, 30).map((entry) => (
            <View key={entry.id} style={styles.row}>
              <View style={styles.profileText}>
                <Text numberOfLines={1} style={styles.profileName}>
                  {entry.channel.toUpperCase()} · {entry.status} · {entry.recipient_name ?? "user"}
                  {entry.destination_masked ? ` · ${entry.destination_masked}` : ""}
                </Text>
                <Text numberOfLines={2} style={styles.muted}>
                  {entry.kind === "seller_live" ? "Seller confirmation" : "Follower alert"}
                  {entry.show_title ? ` · ${entry.show_title}` : ""}
                  {entry.detail ? ` · ${entry.detail}` : ""}
                </Text>
              </View>
            </View>
          ))}
        </View>

        <View style={styles.sectionCard}>
          <Text style={styles.sectionTitle}>Recent orders ({orders.length})</Text>
          {orders.length === 0 ? <Text style={styles.muted}>No orders yet.</Text> : null}
          {orders.map((order) => (
            <View key={order.order_id} style={styles.row}>
              <Avatar name={order.buyer_name} avatarUrl={order.buyer_avatar_url} size={34} />
              <View style={styles.profileText}>
                <Text numberOfLines={1} style={styles.profileName}>
                  {order.buyer_name} · ₹{Number(order.total_amount).toLocaleString("en-IN")}
                </Text>
                <Text numberOfLines={1} style={styles.muted}>
                  {order.show_title} · {order.status}
                </Text>
                <EstimateText inrAmount={Number(order.total_amount)} style={styles.muted} />
              </View>
            </View>
          ))}
        </View>
      </ScrollView>
      <Toast message={toast?.message ?? null} toastKey={toast?.key} />
      <BottomTabBar active="admin" />
    </View>
  );
}

const styles = themedStyles(() => StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  scroll: { flex: 1 },
  container: {
    flexGrow: 1,
    width: "100%",
    maxWidth: 430,
    alignSelf: "center",
    padding: spacing.lg,
    gap: spacing.md,
  },
  eyebrow: { ...typography.eyebrow },
  heading: { ...typography.heading },
  profileCard: { ...card, flexDirection: "row", alignItems: "center", gap: spacing.md },
  profileText: { flex: 1, gap: 2, minWidth: 0 },
  profileName: { color: colors.text, fontSize: 13, fontWeight: "700" },
  muted: { color: colors.muted, fontSize: 11, lineHeight: 16 },
  body: { color: colors.textSecondary, fontSize: 13, lineHeight: 18 },
  error: { color: colors.danger, fontSize: 12, lineHeight: 18 },
  sectionCard: { ...card, gap: spacing.sm },
  sectionTitle: { ...typography.sectionTitle },
  statGrid: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  statCard: {
    ...card,
    flexBasis: "47%",
    flexGrow: 1,
    gap: 2,
    paddingVertical: spacing.md,
  },
  statValue: { color: colors.text, fontSize: 17, fontWeight: "700" },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    paddingVertical: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  actionRow: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm, marginTop: 4 },
  smallButton: {
    minHeight: 44,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 14,
  },
  smallButtonText: { color: colors.text, fontSize: 12, fontWeight: "700" },
  dangerButton: {
    minHeight: 44,
    borderRadius: radii.pill,
    backgroundColor: colors.danger,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 14,
  },
  dangerButtonText: { color: colors.onAccent, fontSize: 12, fontWeight: "700" },
  blackButton: {
    minHeight: 48,
    borderRadius: radii.pill,
    backgroundColor: colors.text,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.lg,
  },
  blackButtonText: { color: colors.onAccent, fontSize: 13, fontWeight: "700" },
  pressed: { opacity: 0.75 },
}));
