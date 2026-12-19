import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useFocusEffect, useRouter } from "expo-router";

import { apiRequest } from "../api";
import { useAuth } from "../auth";
import { Avatar } from "../components/Avatar";
import { BottomTabBar } from "../components/BottomTabBar";
import { formatPrice } from "../components/ItemGallery";
import { EstimateText } from "../currency";
import { ItemImage } from "../components/ItemImage";
import { removeSaved, useSaved } from "../saved";
import { fetchDemoShowId, fetchShows } from "../shows";
import { card, colors, radii, spacing, typography } from "../theme";

const TABS = ["Purchases", "Bids", "Offers", "Saved", "Sales"] as const;
type ActivityTab = (typeof TABS)[number];

type SaleRow = {
  key: string;
  showId: string;
  showTitle: string;
  title: string;
  imageUrl?: string | null;
  buyerName: string;
  amount: string;
  currency: string;
  statusLabel: string;
};

type OrdersResponse = {
  orders: {
    order_id: string;
    buyer_name: string;
    status_label?: string;
    status: string;
    total_amount: string;
    currency: string;
    items: { title: string; image_url?: string | null; unit_price: string }[];
  }[];
  pending_settlements?: {
    item_id: string;
    title: string;
    image_url?: string | null;
    buyer_name: string | null;
    amount: string | null;
    currency: string;
    settlement_status: string;
  }[];
};

type ActivityRow = {
  id: string; show_id: string; show_title: string; item_id: string;
  title: string; image_url?: string | null; amount: string; currency: string;
  status?: string; shipping_status?: string; item_status?: string;
};
type ActivityResponse = { purchases: ActivityRow[]; bids: ActivityRow[]; offers: ActivityRow[] };

const EMPTY_COPY: Record<string, { title: string; body: string }> = {
  Purchases: {
    title: "No purchases yet",
    body: "Win a live auction or buy now and your purchase will show up here.",
  },
  Bids: {
    title: "No bids yet",
    body: "Place a bid in a live show and it will show up here.",
  },
  Offers: {
    title: "No offers yet",
    body: "Offers on listed items will live here. ShopOn auctions are timed bidding for now — join a live show to bid.",
  },
  Saved: {
    title: "Nothing saved yet",
    body: "Tap ♡ Save on a show or product and it will be kept here on this device.",
  },
  Sales: {
    title: "No sales yet",
    body: "Sold items and settlement status from your shows will appear here.",
  },
};

/**
 * Activity: Purchases / Bids / Offers / Saved / Sales.
 * Saved is real but local-only (no watchlist endpoint yet, labelled
 * on-device). Sales is real: the seller's shows are found from the
 * public feed and each show's orders endpoint is aggregated.
 * Purchases/Bids are real via GET /api/account/activity. Offers
 * have no model yet, so that tab stays an honest empty state.
 */
export function ActivityScreen({ initialTab }: { initialTab?: string }) {
  const router = useRouter();
  const { user, accessToken } = useAuth();
  const isSeller = user?.role === "seller";
  const tabs = isSeller ? TABS : TABS.filter((entry) => entry !== "Sales");
  const requestedTab = (TABS as readonly string[]).includes(initialTab ?? "")
    ? (initialTab as ActivityTab)
    : null;
  const [tab, setTab] = useState<ActivityTab>(
    requestedTab ?? (isSeller ? "Sales" : "Purchases"),
  );
  // Deep links (e.g. Home "Saved" heart) must land on that tab even if
  // Activity was already mounted in the stack with another tab open.
  useEffect(() => {
    if (requestedTab) setTab(requestedTab);
  }, [requestedTab]);
  const activeTab: ActivityTab =
    !isSeller && tab === "Sales" ? "Purchases" : tab;
  const [demoShowId, setDemoShowId] = useState<string | null>(null);
  const saved = useSaved();
  const [sales, setSales] = useState<SaleRow[]>([]);
  const [salesLoading, setSalesLoading] = useState(false);
  const [salesError, setSalesError] = useState("");
  const [activity, setActivity] = useState<ActivityResponse>({ purchases: [], bids: [], offers: [] });
  const [activityLoading, setActivityLoading] = useState(false);

  useEffect(() => {
    void fetchDemoShowId()
      .then(setDemoShowId)
      .catch(() => setDemoShowId(null));
  }, []);

  const loadSales = useCallback(async () => {
    if (!isSeller || !user || !accessToken) return;
    setSalesLoading(true);
    try {
      const shows = (await fetchShows()).filter(
        (show) => show.seller_id === user.id,
      );
      const rows: SaleRow[] = [];
      for (const show of shows) {
        try {
          const result = await apiRequest<OrdersResponse>(
            `/api/shows/${show.show_id}/orders`,
            accessToken,
          );
          for (const order of result.orders) {
            for (const item of order.items) {
              rows.push({
                key: `${order.order_id}-${item.title}`,
                showId: show.show_id,
                showTitle: show.title,
                title: item.title,
                imageUrl: item.image_url,
                buyerName: order.buyer_name,
                amount: item.unit_price,
                currency: order.currency,
                statusLabel: order.status_label ?? order.status,
              });
            }
          }
          for (const pending of result.pending_settlements ?? []) {
            rows.push({
              key: `pending-${pending.item_id}`,
              showId: show.show_id,
              showTitle: show.title,
              title: pending.title,
              imageUrl: pending.image_url,
              buyerName: pending.buyer_name ?? "Buyer",
              amount: pending.amount ?? "0",
              currency: pending.currency,
              statusLabel:
                pending.settlement_status === "failed"
                  ? "Settlement failed"
                  : "Sold — settling",
            });
          }
        } catch {
          // One show failing must not blank the whole Sales tab.
        }
      }
      setSales(rows);
      setSalesError("");
    } catch {
      setSalesError("Unable to load sales. Is the backend running?");
    } finally {
      setSalesLoading(false);
    }
  }, [accessToken, isSeller, user]);

  const loadActivity = useCallback(async () => {
    if (!accessToken) return;
    setActivityLoading(true);
    try {
      setActivity(await apiRequest<ActivityResponse>("/api/account/activity", accessToken));
    } catch { /* keep honest empty state on failure */ }
    finally { setActivityLoading(false); }
  }, [accessToken]);

  useFocusEffect(
    useCallback(() => {
      if (activeTab === "Sales") void loadSales();
      if (activeTab === "Purchases" || activeTab === "Bids") void loadActivity();
    }, [activeTab, loadSales, loadActivity]),
  );

  const copy = EMPTY_COPY[activeTab];
  const joinDemo = () =>
    router.push({
      pathname: "/live/[showId]",
      params: { showId: demoShowId ?? "demo-show" },
    });

  return (
    <View style={styles.root}>
      <ScrollView style={styles.scroll} contentContainerStyle={styles.container}>
        <Text style={styles.eyebrow}>YOUR SHOPON</Text>
        <View style={styles.headingRow}>
          <Text style={styles.heading}>Activity</Text>
          {user ? (
            <Avatar
              name={user.display_name || user.email}
              avatarUrl={user.avatar_url}
              size={36}
            />
          ) : null}
        </View>

        <View style={styles.tabRow}>
          {tabs.map((entry) => {
            const selected = activeTab === entry;
            return (
              <Pressable
                key={entry}
                accessibilityRole="tab"
                accessibilityLabel={`${entry} tab`}
                accessibilityState={{ selected }}
                onPress={() => setTab(entry)}
                style={({ pressed }) => [
                  styles.tab,
                  selected && styles.tabSelected,
                  pressed && styles.pressed,
                ]}
              >
                <Text
                  numberOfLines={1}
                  style={[styles.tabText, selected && styles.tabTextSelected]}
                >
                  {entry}
                  {entry === "Saved" && saved.length > 0
                    ? ` (${saved.length})`
                    : ""}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {activeTab === "Saved" && saved.length > 0 ? (
          <>
            <Text style={styles.localNote}>
              Saved on this device — account sync is coming.
            </Text>
            {saved.map((entry) => (
              <View key={`${entry.kind}-${entry.id}`} style={styles.rowCard}>
                <View style={styles.rowImage}>
                  <ItemImage imageUrl={entry.imageUrl} title={entry.title} height={64} />
                </View>
                <View style={styles.rowText}>
                  <Text numberOfLines={2} style={styles.rowTitle}>{entry.title}</Text>
                  <Text numberOfLines={1} style={styles.rowMeta}>
                    {entry.kind === "show" ? "Show" : "Product"} · {entry.subtitle}
                  </Text>
                  <View style={styles.rowActions}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Open ${entry.title}`}
                      onPress={() =>
                        router.push({
                          pathname: "/live/[showId]",
                          params: entry.kind === "product" ? { showId: entry.showId, itemId: entry.id } : { showId: entry.showId },
                        })
                      }
                      style={({ pressed }) => [styles.smallBlack, pressed && styles.pressed]}
                    >
                      <Text style={styles.smallBlackText}>Open</Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Remove ${entry.title} from saved`}
                      onPress={() => removeSaved(entry.kind, entry.id)}
                      style={({ pressed }) => [styles.smallOutline, pressed && styles.pressed]}
                    >
                      <Text style={styles.smallOutlineText}>Remove</Text>
                    </Pressable>
                  </View>
                </View>
              </View>
            ))}
          </>
        ) : activeTab === "Sales" && isSeller ? (
          salesLoading && sales.length === 0 ? (
            <View style={styles.emptyCard}>
              <ActivityIndicator color={colors.brandYellow} />
              <Text style={styles.emptyBody}>Loading your sales…</Text>
            </View>
          ) : salesError ? (
            <View style={styles.emptyCard}>
              <Text accessibilityRole="alert" style={styles.error}>{salesError}</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Retry loading sales"
                onPress={() => void loadSales()}
                style={({ pressed }) => [styles.yellowButton, pressed && styles.pressed]}
              >
                <Text style={styles.yellowButtonText}>Retry sales</Text>
              </Pressable>
            </View>
          ) : sales.length > 0 ? (
            sales.map((row) => (
              <Pressable
                key={row.key}
                accessibilityRole="button"
                accessibilityLabel={`View orders for ${row.showTitle}`}
                onPress={() =>
                  router.push({
                    pathname: "/orders/[showId]",
                    params: { showId: row.showId },
                  })
                }
                style={({ pressed }) => [styles.rowCard, pressed && styles.pressed]}
              >
                <View style={styles.rowImage}>
                  <ItemImage imageUrl={row.imageUrl} title={row.title} height={64} />
                </View>
                <View style={styles.rowText}>
                  <Text numberOfLines={2} style={styles.rowTitle}>{row.title}</Text>
                  <Text style={styles.rowMeta}>
                    Sold to {row.buyerName} · {formatPrice(row.amount, row.currency)}
                  </Text>
                  <EstimateText inrAmount={Number(row.amount)} />
                  <Text style={styles.rowMeta}>{row.showTitle} · {row.statusLabel}</Text>
                </View>
              </Pressable>
            ))
          ) : (
            <View style={styles.emptyCard}>
              <Text style={styles.emptyTitle}>{copy.title}</Text>
              <Text style={styles.emptyBody}>{copy.body}</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Open Seller Studio"
                onPress={() => router.push("/studio")}
                style={({ pressed }) => [styles.yellowButton, pressed && styles.pressed]}
              >
                <Text style={styles.yellowButtonText}>Open Seller Studio</Text>
              </Pressable>
            </View>
          )
        ) : (activeTab === "Purchases" || activeTab === "Bids") &&
          (activityLoading || (activeTab === "Purchases" ? activity.purchases : activity.bids).length > 0) ? (
          activityLoading && (activeTab === "Purchases" ? activity.purchases : activity.bids).length === 0 ? (
            <View style={styles.emptyCard}>
              <ActivityIndicator color={colors.brandYellow} />
              <Text style={styles.emptyBody}>Loading {activeTab.toLowerCase()}…</Text>
            </View>
          ) : (
            (activeTab === "Purchases" ? activity.purchases : activity.bids).map((row) => (
              <Pressable
                key={row.id}
                accessibilityRole="button"
                accessibilityLabel={`Open ${row.title}`}
                onPress={() => router.push({ pathname: "/live/[showId]", params: { showId: row.show_id, itemId: row.item_id } })}
                style={({ pressed }) => [styles.rowCard, pressed && styles.pressed]}
              >
                <View style={styles.rowImage}>
                  <ItemImage imageUrl={row.image_url} title={row.title} height={64} />
                </View>
                <View style={styles.rowText}>
                  <Text numberOfLines={2} style={styles.rowTitle}>{row.title}</Text>
                  <Text style={styles.rowMeta}>
                    {activeTab === "Purchases" ? "Paid" : "Your bid"} {formatPrice(row.amount, row.currency)} · {row.show_title}
                  </Text>
                  <EstimateText inrAmount={Number(row.amount)} />
                  <Text style={styles.rowMeta}>
                    {row.shipping_status ? `Shipping: ${row.shipping_status.replace(/_/g, " ")}` : row.item_status ?? row.status ?? ""}
                  </Text>
                </View>
              </Pressable>
            ))
          )
        ) : (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyTitle}>{copy.title}</Text>
            <Text style={styles.emptyBody}>{copy.body}</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Join the demo show"
              onPress={joinDemo}
              style={({ pressed }) => [styles.yellowButton, pressed && styles.pressed]}
            >
              <Text style={styles.yellowButtonText}>Join demo show</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Browse categories"
              onPress={() => router.replace("/categories" as never)}
              style={({ pressed }) => [styles.blackButton, pressed && styles.pressed]}
            >
              <Text style={styles.blackButtonText}>Browse categories</Text>
            </Pressable>
          </View>
        )}
      </ScrollView>
      <BottomTabBar active="activity" dark />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.homeBackground },
  scroll: { flex: 1 },
  container: {
    flexGrow: 1,
    width: "100%",
    maxWidth: 430,
    alignSelf: "center",
    padding: spacing.lg,
    gap: spacing.md,
  },
  eyebrow: { ...typography.eyebrow, color: colors.brandYellow },
  heading: { color: colors.homeText, fontSize: 20, fontWeight: "800", lineHeight: 24 },
  headingRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  tabRow: {
    flexDirection: "row",
    width: "100%",
    backgroundColor: colors.homeSurface,
    borderRadius: radii.pill,
    padding: 4,
    gap: 2,
  },
  tab: {
    // Equal shares so all five seller tabs (incl. default Sales) fit
    // inside the 430px phone column instead of clipping off-screen.
    flex: 1,
    minHeight: 44,
    borderRadius: radii.pill,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 2,
  },
  tabSelected: { backgroundColor: colors.yellow },
  tabText: { color: colors.homeMuted, fontWeight: "700", fontSize: 11 },
  tabTextSelected: { color: colors.onYellow, fontWeight: "700" },
  emptyCard: { backgroundColor: colors.homeSurface, borderColor: colors.homeBorder, borderWidth: 1, borderRadius: radii.xl, padding: spacing.md, gap: spacing.md, alignItems: "stretch" },
  emptyTitle: { color: colors.homeText, fontSize: 13, fontWeight: "800", textAlign: "center" },
  emptyBody: { color: colors.homeMuted, lineHeight: 21, textAlign: "center" },
  error: { color: colors.danger, fontWeight: "700", textAlign: "center" },
  localNote: { color: colors.homeMuted, fontSize: 11, fontWeight: "700" },
  rowCard: {
    backgroundColor: colors.homeSurface,
    borderColor: colors.homeBorder,
    borderWidth: 1,
    borderRadius: radii.xl,
    flexDirection: "row",
    gap: spacing.md,
    alignItems: "center",
    padding: spacing.md,
  },
  rowImage: { width: 72 },
  rowText: { flex: 1, gap: 3 },
  rowTitle: { color: colors.homeText, fontSize: 12, fontWeight: "700" },
  rowMeta: { color: colors.homeMuted, fontSize: 11, lineHeight: 17 },
  rowActions: { flexDirection: "row", gap: spacing.sm, marginTop: 4 },
  smallBlack: {
    minHeight: 44,
    borderRadius: radii.pill,
    backgroundColor: colors.text,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.lg,
  },
  smallBlackText: { color: colors.onAccent, fontWeight: "700" },
  smallOutline: {
    minHeight: 44,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.lg,
  },
  smallOutlineText: { color: colors.text, fontWeight: "700" },
  yellowButton: {
    minHeight: 52,
    borderRadius: radii.pill,
    backgroundColor: colors.yellow,
    alignItems: "center",
    justifyContent: "center",
  },
  yellowButtonText: { color: colors.onYellow, fontSize: 12, fontWeight: "700" },
  blackButton: {
    minHeight: 52,
    borderRadius: radii.pill,
    backgroundColor: colors.text,
    alignItems: "center",
    justifyContent: "center",
  },
  blackButtonText: { color: colors.onAccent, fontSize: 12, fontWeight: "700" },
  pressed: { opacity: 0.75 },
});
