import { useCallback, useEffect, useState } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useLocalSearchParams } from "expo-router";

import { apiRequest } from "../api";
import { useAuth } from "../auth";
import { BottomTabBar } from "../components/BottomTabBar";
import { formatPrice } from "../components/ItemGallery";
import { EstimateText } from "../currency";
import { ItemImage } from "../components/ItemImage";
import { ListRowsSkeleton } from "../components/Skeleton";
import { card, colors, radii, spacing, typography, themedStyles } from "../theme";

type OrderItem = {
  item_id?: string;
  title: string;
  image_url?: string | null;
  unit_price: string;
  quantity?: number;
  listing_type?: string | null;
  weight: string;
  weight_grams?: number | null;
  shipping_cost_cents?: number | null;
  shipping_paid_by?: string | null;
};

type SellerOrder = {
  order_id: string;
  buyer_name: string;
  buyer_email: string;
  status: string;
  status_label?: string;
  total_amount: string;
  currency: string;
  combined_weight: string;
  combined_weight_grams?: number | null;
  shipping_status?: string | null;
  shipping_cost_cents?: number | null;
  shipping_cost?: string | null;
  shipping_paid_by?: string | null;
  shipped_at?: string | null;
  items: OrderItem[];
  tracking_id: string | null;
};

function shippingStatusLabel(status: string | null | undefined): string {
  switch (status) {
    case "label_created": return "Label created";
    case "shipped": return "Shipped";
    case "delivered": return "Delivered";
    case "pending": return "Shipping pending";
    default: return status ? status.replace(/_/g, " ") : "Shipping pending";
  }
}

function paidByLabel(paidBy: string | null | undefined): string {
  return paidBy === "buyer" ? "paid by buyer"
    : paidBy === "seller" ? "paid by seller"
    : paidBy === "free" ? "free shipping" : "";
}

type PendingSettlement = {
  item_id: string;
  title: string;
  image_url?: string | null;
  buyer_name: string | null;
  amount: string | null;
  currency: string;
  settlement_status: string;
  retryable: boolean;
  listing_type?: string | null;
  shipping_cost_cents?: number | null;
  shipping_paid_by?: string | null;
  shipping_status?: string | null;
};

type OrdersResponse = {
  show_status?: string;
  orders: SellerOrder[];
  pending_settlements?: PendingSettlement[];
};

export function PostShowOrdersScreen() {
  const { showId } = useLocalSearchParams<{ showId: string }>();
  const { accessToken } = useAuth();
  const authToken = accessToken ?? "";
  const [orders, setOrders] = useState<SellerOrder[]>([]);
  const [pending, setPending] = useState<PendingSettlement[]>([]);
  const [retrying, setRetrying] = useState(false);
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const [busyOrder, setBusyOrder] = useState("");
  const [showStatus, setShowStatus] = useState("");
  const [error, setError] = useState("");

  const loadOrders = useCallback(async () => {
    if (!authToken) {
      setError("Log in to continue.");
      setLoading(false);
      return;
    }
    try {
      const result = await apiRequest<OrdersResponse>(
        `/api/shows/${showId}/orders`,
        authToken,
      );
      setOrders(result.orders);
      if (result.show_status) setShowStatus(result.show_status);
      setPending(result.pending_settlements ?? []);
      setError("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to load orders");
    } finally {
      setLoading(false);
    }
  }, [authToken, showId]);

  useEffect(() => {
    void loadOrders();
  }, [loadOrders]);

  // While settlement is pending/failed, keep refreshing so the order
  // (with buyer name) appears on its own once Celery lands it.
  useEffect(() => {
    if (pending.length === 0) return;
    const timer = setInterval(() => {
      void loadOrders();
    }, 3000);
    return () => clearInterval(timer);
  }, [pending.length, loadOrders]);

  const retrySettlement = async () => {
    setRetrying(true);
    setError("");
    try {
      await apiRequest(`/api/shows/${showId}/retry-settlement`, authToken, {
        method: "POST",
      });
      setNotice(
        "Settlement retry queued — this page refreshes automatically. If it stays pending, please retry again in a moment.",
      );
      await loadOrders();
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Unable to retry settlement",
      );
    } finally {
      setRetrying(false);
    }
  };

  const createLabel = async (orderId: string) => {
    setBusyOrder(orderId);
    setError("");
    try {
      const result = await apiRequest<{
        tracking_id: string;
        shipping_status: string;
        prototype?: boolean;
      }>(`/api/shows/${showId}/orders/${orderId}/label`, authToken, {
        method: "POST",
      });
      setNotice(
        `Shipping label ready — tracking ${result.tracking_id}` +
          (result.prototype ? " · Demo label, no carrier charge" : ""),
      );
      await loadOrders();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to create label");
    } finally {
      setBusyOrder("");
    }
  };

  const markShipped = async (orderId: string) => {
    setBusyOrder(orderId);
    setError("");
    try {
      const result = await apiRequest<{
        tracking_id: string;
        shipping_status: string;
        prototype?: boolean;
      }>(`/api/shows/${showId}/orders/${orderId}/ship`, authToken, {
        method: "POST",
        body: JSON.stringify({}),
      });
      setNotice(
        `Marked shipped — tracking ${result.tracking_id}` +
          (result.prototype ? " · Demo fulfilment" : ""),
      );
      await loadOrders();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to mark shipped");
    } finally {
      setBusyOrder("");
    }
  };

  return (
    <View style={styles.root}>
    <ScrollView style={styles.scroll} contentContainerStyle={styles.container}>
      <Text style={styles.eyebrow}>FULFILLMENT</Text>
      <Text style={styles.heading}>Post-show orders</Text>
      <Text style={styles.subheading}>Combined bundles, weights, and shipping labels</Text>
      {loading && orders.length === 0 && pending.length === 0 ? (
        <ListRowsSkeleton label="Loading orders…" count={3} />
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Refresh orders"
        disabled={loading}
        onPress={() => void loadOrders()}
        style={({ pressed }) => [
          styles.secondaryButton,
          pressed && styles.pressed,
          loading && styles.disabled,
        ]}
      >
        <Text style={styles.secondaryText}>Refresh orders</Text>
      </Pressable>
      {notice ? (
        <View style={styles.noticeBox}>
          <Text accessibilityRole="alert" style={styles.notice}>{notice}</Text>
        </View>
      ) : null}
      {pending.map((entry) => (
        <View key={entry.item_id} style={styles.pendingCard}>
          <ItemImage imageUrl={entry.image_url} title={entry.title} height={140} />
          <Text style={styles.pendingTitle}>
            {entry.settlement_status === "failed"
              ? "Settlement failed"
              : "Settlement pending"}
            {" — "}
            {entry.title}
          </Text>
          <Text style={styles.pendingBuyer}>
            Sold to {entry.buyer_name ?? "the buyer"}
            {entry.amount
              ? ` for ${formatPrice(entry.amount, entry.currency)}`
              : ""}
          </Text>
          {entry.amount ? <EstimateText inrAmount={Number(entry.amount)} /> : null}
          {entry.shipping_cost_cents != null ? (
            <Text style={styles.subtle}>
              Shipping {formatPrice(String(entry.shipping_cost_cents / 100), entry.currency)}
              {paidByLabel(entry.shipping_paid_by) ? ` · ${paidByLabel(entry.shipping_paid_by)}` : ""}
              {" · "}{shippingStatusLabel(entry.shipping_status)}
            </Text>
          ) : null}
          <Text style={styles.subtle}>
            The auction ended and the amount is frozen; the order is
            created when payment settlement completes. This page refreshes
            automatically.
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Retry settlement for ${entry.title}`}
            accessibilityState={{ disabled: retrying, busy: retrying }}
            disabled={retrying}
            onPress={() => void retrySettlement()}
            style={({ pressed }) => [
              styles.button,
              pressed && styles.pressed,
              retrying && styles.disabled,
            ]}
          >
            <Text style={styles.buttonText}>
              {retrying ? "Retrying..." : "Retry settlement"}
            </Text>
          </Pressable>
        </View>
      ))}
      {!loading && orders.length === 0 && pending.length === 0 && !error ? (
        <Text style={styles.empty}>
          No orders or pending settlements for this show yet. Sold items
          appear here as soon as their auction ends.
        </Text>
      ) : null}
      {orders.map((order) => (
        <View key={order.order_id} style={styles.card}>
          <View style={styles.orderHeader}>
            <View style={styles.buyer}>
              <Text style={styles.buyerName}>{order.buyer_name}</Text>
              <Text style={styles.subtle}>{order.buyer_email}</Text>
            </View>
            <View style={styles.statusPill}><Text style={styles.status}>{order.status_label ?? order.status}</Text></View>
          </View>
          {order.items.map((item, index) => (
            <View key={`${item.title}-${index}`} style={styles.itemRow}>
              <View style={styles.itemThumb}>
                <ItemImage imageUrl={item.image_url} title={item.title} height={64} />
              </View>
              <View style={styles.itemText}>
                <Text style={styles.itemTitle}>{item.title}</Text>
                <Text style={styles.subtle}>
                  {item.listing_type === "buy_now" ? "Buy Now · " : item.listing_type === "giveaway" ? "Giveaway · " : ""}
                  Qty {item.quantity ?? 1} · {item.weight} kg · {formatPrice(item.unit_price, order.currency)}
                  {item.shipping_cost_cents != null
                    ? ` · shipping ${formatPrice(String(item.shipping_cost_cents / 100), order.currency)}${paidByLabel(item.shipping_paid_by) ? ` (${paidByLabel(item.shipping_paid_by)})` : ""}`
                    : ""}
                </Text>
              </View>
            </View>
          ))}
          <View style={styles.summary}>
            <Text style={styles.summaryText}>Combined weight</Text>
            <Text style={styles.summaryValue}>{order.combined_weight} kg</Text>
          </View>
          <View style={styles.summary}>
            <Text style={styles.summaryText}>Shipping</Text>
            <Text style={styles.summaryValue}>
              {order.shipping_cost_cents != null
                ? `${formatPrice(order.shipping_cost ?? String(order.shipping_cost_cents / 100), order.currency)}${paidByLabel(order.shipping_paid_by) ? ` · ${paidByLabel(order.shipping_paid_by)}` : ""}`
                : "—"}
            </Text>
          </View>
          <View style={styles.summary}>
            <Text style={styles.summaryText}>Shipping status</Text>
            <Text style={styles.summaryValue}>
              {shippingStatusLabel(order.shipping_status)}
              {order.shipped_at ? ` · ${new Date(order.shipped_at).toLocaleString()}` : ""}
            </Text>
          </View>
          <View style={styles.summary}>
            <Text style={styles.summaryText}>Order total</Text>
            <View>
              <Text style={styles.summaryValue}>
                {formatPrice(order.total_amount, order.currency)}
              </Text>
              <EstimateText inrAmount={Number(order.total_amount)} />
            </View>
          </View>
          {order.tracking_id ? (
            <Text style={styles.tracking}>Tracking ID: {order.tracking_id}</Text>
          ) : null}
          {order.status !== "paid" ? (
            <Text style={styles.subtle}>
              Shipping label is available once this order is paid.
            </Text>
          ) : order.shipping_status === "shipped" ||
            order.shipping_status === "delivered" ? (
            <Text style={styles.subtle}>
              {shippingStatusLabel(order.shipping_status)} — nothing left to ship for this order.
            </Text>
          ) : (
            <>
              {showStatus === "ended" && !order.tracking_id ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Generate shipping label for ${order.buyer_name}`}
                  accessibilityState={{ disabled: busyOrder === order.order_id, busy: busyOrder === order.order_id }}
                  disabled={busyOrder === order.order_id}
                  onPress={() => void createLabel(order.order_id)}
                  style={({ pressed }) => [
                    styles.secondaryButton,
                    pressed && styles.pressed,
                    busyOrder === order.order_id && styles.disabled,
                  ]}
                >
                  <Text style={styles.secondaryText}>
                    {busyOrder === order.order_id ? "Creating label..." : "Generate shipping label"}
                  </Text>
                </Pressable>
              ) : showStatus !== "ended" ? (
                <Text style={styles.subtle}>
                  Shipping labels unlock after the show ends; you can still mark a paid order shipped.
                </Text>
              ) : null}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Mark order for ${order.buyer_name} as shipped`}
                accessibilityState={{ disabled: busyOrder === order.order_id, busy: busyOrder === order.order_id }}
                disabled={busyOrder === order.order_id}
                onPress={() => void markShipped(order.order_id)}
                style={({ pressed }) => [
                  styles.button,
                  pressed && styles.pressed,
                  busyOrder === order.order_id && styles.disabled,
                ]}
              >
                <Text style={styles.buttonText}>
                  {busyOrder === order.order_id ? "Working..." : "Mark as shipped"}
                </Text>
              </Pressable>
            </>
          )}
        </View>
      ))}
      {error ? (
        <View style={styles.errorBox}>
          <Text accessibilityRole="alert" style={styles.error}>{error}</Text>
        </View>
      ) : null}
    </ScrollView>
    <BottomTabBar active="activity" />
    </View>
  );
}

const styles = themedStyles(() => StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  scroll: { flex: 1, backgroundColor: colors.background },
  container: {
    flexGrow: 1,
    width: "100%",
    maxWidth: 430,
    alignSelf: "center",
    backgroundColor: colors.background,
    padding: spacing.xl,
    gap: spacing.md,
  },
  eyebrow: { ...typography.eyebrow },
  heading: { ...typography.heading },
  subheading: { ...typography.subheading, marginBottom: spacing.sm },
  card: { ...card, gap: spacing.md },
  orderHeader: { flexDirection: "row", justifyContent: "space-between", gap: 10 },
  buyer: { flex: 1 },
  buyerName: { color: colors.text, fontSize: 13, fontWeight: "700" },
  subtle: { color: colors.muted, fontSize: 11 },
  statusPill: {
    alignSelf: "flex-start",
    backgroundColor: colors.yellowSoft,
    borderWidth: 1,
    borderColor: colors.yellow,
    borderRadius: radii.pill,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  status: { color: colors.text, fontSize: 11, fontWeight: "700", letterSpacing: 1, textTransform: "uppercase" },
  itemRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: 10,
  },
  itemThumb: { width: 64 },
  itemText: { flex: 1, gap: 2 },
  itemTitle: { color: colors.text, fontWeight: "700" },
  summary: { flexDirection: "row", justifyContent: "space-between" },
  summaryText: { color: colors.muted },
  summaryValue: { color: colors.text, fontWeight: "700" },
  tracking: { color: colors.success, fontWeight: "700" },
  button: {
    minHeight: 52,
    justifyContent: "center",
    alignItems: "center",
    borderRadius: radii.pill,
    backgroundColor: colors.text,
  },
  buttonText: { color: colors.onAccent, fontWeight: "700" },
  secondaryButton: {
    minHeight: 48,
    justifyContent: "center",
    alignItems: "center",
    borderRadius: radii.pill,
    backgroundColor: colors.surface,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: colors.borderStrong,
  },
  secondaryText: { color: colors.text, fontWeight: "700" },
  pendingCard: {
    ...card,
    gap: spacing.sm,
    borderWidth: 1,
    borderColor: colors.yellow,
    backgroundColor: colors.yellowSoft,
  },
  pendingTitle: { color: colors.text, fontSize: 12, fontWeight: "700" },
  pendingBuyer: { color: colors.text, fontSize: 13, fontWeight: "700" },
  noticeBox: {
    borderWidth: 1,
    borderColor: colors.success,
    borderRadius: radii.md,
    padding: spacing.md,
    backgroundColor: "#f0fdf4",
  },
  notice: { color: colors.success, fontWeight: "700", lineHeight: 20 },
  pressed: { opacity: 0.75 },
  disabled: { opacity: 0.55 },
  stateCard: { ...card, alignItems: "center", gap: spacing.sm, paddingVertical: spacing.xl },
  emptyTitle: { color: colors.text, fontSize: 13, fontWeight: "700" },
  empty: { color: colors.muted, textAlign: "center", lineHeight: 20 },
  errorBox: {
    borderWidth: 1,
    borderColor: colors.danger,
    borderRadius: radii.md,
    padding: spacing.md,
    backgroundColor: "#fef2f2",
  },
  error: { color: colors.danger, fontWeight: "700", lineHeight: 20 },
}));
