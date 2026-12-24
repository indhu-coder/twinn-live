import { themedStyles } from "../theme";
import { useCallback, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";

import { apiRequest } from "../api";
import { useAuth } from "../auth";
import {
  AccountShell,
  MenuRow,
  ScreenHeader,
  SectionTitle,
  acct,
  acctStyles,
  addressSummary,
  parseAddresses,
  useAccountToast,
} from "../components/AccountChrome";
import { Toast } from "../components/Toast";

/**
 * Payments & Shipping (reference-video layout): explainer, shipping
 * address row, payment row, and the honest demo payment method card.
 * No real card is stored or charged in this prototype.
 */
export function PaymentsShippingScreen() {
  const router = useRouter();
  const { accessToken } = useAuth();
  const [toast, showToast] = useAccountToast();
  const [addressSub, setAddressSub] = useState("Add where your wins should ship");

  useFocusEffect(
    useCallback(() => {
      if (!accessToken) return;
      let cancelled = false;
      apiRequest<unknown>("/api/account/addresses", accessToken)
        .then((raw) => {
          if (cancelled) return;
          const addresses = parseAddresses(raw);
          const preferred =
            addresses.find((address) => address.is_default_shipping) ?? addresses[0];
          setAddressSub(
            preferred ? addressSummary(preferred) : "Add where your wins should ship",
          );
        })
        .catch(() => { /* keep the generic sub-line */ });
      return () => { cancelled = true; };
    }, [accessToken]),
  );

  return (
    <AccountShell>
      <ScreenHeader title="Payments & Shipping" />
      <ScrollView style={acctStyles.scroll} contentContainerStyle={acctStyles.container}>
        <Text style={styles.explainer}>
          Add a shipping address so sellers know where to send your wins, and keep a payment
          method ready so bidding never stalls at checkout.
        </Text>

        <View style={acctStyles.card}>
          <MenuRow
            icon="⌂"
            label="Shipping Address"
            sub={addressSub}
            onPress={() => router.push("/addresses" as never)}
          />
          <MenuRow
            icon="▭"
            label="Payment"
            sub="Add a payment method"
            last
            onPress={() => router.push("/add-payment" as never)}
          />
        </View>

        <SectionTitle>Saved payment methods</SectionTitle>
        <View style={styles.demoCard}>
          <View style={styles.demoMark}>
            <Text style={styles.demoMarkText}>S</Text>
          </View>
          <View style={styles.demoText}>
            <Text style={styles.demoTitle}>ShopOn demo payment</Text>
            <Text style={styles.demoSub}>
              Verified for prototype bidding · no real card stored or charged
            </Text>
          </View>
          <View style={styles.defaultBadge}>
            <Text style={styles.defaultBadgeText}>Default</Text>
          </View>
        </View>
        <Text style={acctStyles.note}>
          This prototype settles auctions with the demo method above. Real cards, UPI and
          wallets arrive with live payments — nothing you add here is charged.
        </Text>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Add payment method"
          onPress={() => router.push("/add-payment" as never)}
          style={({ pressed }) => [styles.addPill, pressed && acctStyles.pressed]}
        >
          <Text style={styles.addPillText}>Add payment method</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Why am I not charged"
          onPress={() =>
            showToast("Prototype only: wins settle on the demo method, never a real card.")
          }
          style={({ pressed }) => [styles.ghostPill, pressed && acctStyles.pressed]}
        >
          <Text style={styles.ghostPillText}>Why am I not charged?</Text>
        </Pressable>
      </ScrollView>
      <Toast message={toast?.message ?? null} toastKey={toast?.key} />
    </AccountShell>
  );
}

const styles = themedStyles(() => StyleSheet.create({
  explainer: { color: acct.muted, fontSize: 12, lineHeight: 18 },
  demoCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: acct.card,
    borderWidth: 1,
    borderColor: acct.border,
    borderRadius: 16,
    padding: 14,
  },
  demoMark: {
    width: 46,
    height: 34,
    borderRadius: 8,
    backgroundColor: acct.yellow,
    alignItems: "center",
    justifyContent: "center",
  },
  demoMarkText: { color: acct.onYellow, fontSize: 14, fontWeight: "900" },
  demoText: { flex: 1, gap: 2 },
  demoTitle: { color: acct.text, fontSize: 13, fontWeight: "700" },
  demoSub: { color: acct.muted, fontSize: 11, lineHeight: 15 },
  defaultBadge: {
    borderRadius: 999,
    backgroundColor: "rgba(255,212,0,.16)",
    borderWidth: 1,
    borderColor: "rgba(255,212,0,.45)",
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  defaultBadgeText: { color: acct.yellow, fontSize: 11, fontWeight: "800" },
  addPill: {
    minHeight: 48,
    borderRadius: 999,
    backgroundColor: acct.yellow,
    alignItems: "center",
    justifyContent: "center",
  },
  addPillText: { color: acct.onYellow, fontSize: 13, fontWeight: "800" },
  ghostPill: {
    minHeight: 46,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: acct.border,
    alignItems: "center",
    justifyContent: "center",
  },
  ghostPillText: { color: acct.text, fontSize: 12, fontWeight: "700" },
}));
