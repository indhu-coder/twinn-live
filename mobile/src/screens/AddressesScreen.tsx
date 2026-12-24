import { themedStyles } from "../theme";
import { useCallback, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";

import { apiRequest } from "../api";
import { useAuth } from "../auth";
import {
  AccountShell,
  ScreenHeader,
  acct,
  acctStyles,
  parseAddresses,
  useAccountToast,
} from "../components/AccountChrome";
import type { AccountAddress } from "../components/AccountChrome";
import { Toast } from "../components/Toast";
import { ListRowsSkeleton } from "../components/Skeleton";

/**
 * Addresses: saved shipping/return addresses from
 * GET /api/account/addresses, with delete and Add address.
 * Refetches on focus so a just-added address shows immediately.
 */
export function AddressesScreen() {
  const router = useRouter();
  const { accessToken } = useAuth();
  const [toast, showToast] = useAccountToast();
  const [addresses, setAddresses] = useState<AccountAddress[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const load = useCallback(() => {
    if (!accessToken) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    apiRequest<unknown>("/api/account/addresses", accessToken)
      .then((raw) => {
        if (cancelled) return;
        setAddresses(parseAddresses(raw));
        setError(null);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Could not load addresses.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [accessToken]);

  useFocusEffect(load);

  const remove = async (address: AccountAddress) => {
    if (!accessToken || deletingId) return;
    setDeletingId(address.id);
    try {
      await apiRequest(`/api/account/addresses/${address.id}`, accessToken, {
        method: "DELETE",
      });
      setAddresses((current) => current.filter((entry) => entry.id !== address.id));
      showToast("Address deleted.");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not delete address.");
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <AccountShell>
      <ScreenHeader title="Addresses" />
      <ScrollView style={acctStyles.scroll} contentContainerStyle={acctStyles.container}>
        {loading && addresses.length === 0 ? (
          <ListRowsSkeleton label="Loading addresses…" count={3} thumb={false} />
        ) : null}

        {!loading && error ? (
          <View style={acctStyles.empty}>
            <Text style={acctStyles.emptyTitle}>Couldn't load addresses</Text>
            <Text style={acctStyles.emptyBody}>{error}</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Retry loading addresses"
              onPress={load}
              style={({ pressed }) => [styles.retryPill, pressed && acctStyles.pressed]}
            >
              <Text style={styles.retryText}>Retry</Text>
            </Pressable>
          </View>
        ) : null}

        {!loading && !error && addresses.length === 0 ? (
          <View style={acctStyles.empty}>
            <Text style={acctStyles.emptyTitle}>Nothing here yet</Text>
            <Text style={acctStyles.emptyBody}>
              Add a shipping address so sellers know where to send your wins.
            </Text>
          </View>
        ) : null}

        {addresses.map((address) => (
          <View key={address.id} style={styles.addressCard}>
            <View style={styles.addressText}>
              <Text style={styles.addressName}>{address.full_name || "Address"}</Text>
              <Text style={styles.addressLine}>
                {[address.line1, address.line2].filter(Boolean).join(", ")}
              </Text>
              <Text style={styles.addressLine}>
                {[address.city, address.state, address.postal_code].filter(Boolean).join(", ")}
              </Text>
              {address.country ? (
                <Text style={styles.addressLine}>{address.country}</Text>
              ) : null}
              {address.is_default_shipping || address.is_return ? (
                <View style={styles.badgeRow}>
                  {address.is_default_shipping ? (
                    <View style={styles.badge}>
                      <Text style={styles.badgeText}>Default Shipping</Text>
                    </View>
                  ) : null}
                  {address.is_return ? (
                    <View style={styles.badge}>
                      <Text style={styles.badgeText}>Return</Text>
                    </View>
                  ) : null}
                </View>
              ) : null}
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Delete address for ${address.full_name || address.city}`}
              disabled={deletingId === address.id}
              onPress={() => void remove(address)}
              style={({ pressed }) => [styles.deleteButton, pressed && acctStyles.pressed]}
            >
              <Text style={styles.deleteText}>
                {deletingId === address.id ? "Deleting…" : "Delete"}
              </Text>
            </Pressable>
          </View>
        ))}

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Add address"
          onPress={() => router.push("/add-address" as never)}
          style={({ pressed }) => [styles.addPill, pressed && acctStyles.pressed]}
        >
          <Text style={styles.addPillText}>+ Add address</Text>
        </Pressable>
      </ScrollView>
      <Toast message={toast?.message ?? null} toastKey={toast?.key} />
    </AccountShell>
  );
}

const styles = themedStyles(() => StyleSheet.create({
  loading: { color: acct.muted, fontSize: 11, textAlign: "center", paddingVertical: 24 },
  retryPill: {
    minHeight: 40,
    borderRadius: 999,
    backgroundColor: acct.yellow,
    paddingHorizontal: 22,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 6,
  },
  retryText: { color: acct.onYellow, fontSize: 12, fontWeight: "800" },
  addressCard: {
    flexDirection: "row",
    gap: 12,
    backgroundColor: acct.card,
    borderWidth: 1,
    borderColor: acct.border,
    borderRadius: 16,
    padding: 14,
  },
  addressText: { flex: 1, gap: 2 },
  addressName: { color: acct.text, fontSize: 13, fontWeight: "800" },
  addressLine: { color: acct.muted, fontSize: 11, lineHeight: 16 },
  badgeRow: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 6 },
  badge: {
    borderRadius: 999,
    backgroundColor: "rgba(255,212,0,.16)",
    borderWidth: 1,
    borderColor: "rgba(255,212,0,.45)",
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  badgeText: { color: acct.yellow, fontSize: 10, fontWeight: "800" },
  deleteButton: { minHeight: 40, justifyContent: "center", paddingHorizontal: 6 },
  deleteText: { color: acct.danger, fontSize: 12, fontWeight: "700" },
  addPill: {
    minHeight: 48,
    borderRadius: 999,
    backgroundColor: acct.yellow,
    alignItems: "center",
    justifyContent: "center",
  },
  addPillText: { color: acct.onYellow, fontSize: 13, fontWeight: "800" },
}));
