import { themedStyles } from "../theme";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import {
  AccountShell,
  MenuRow,
  ScreenHeader,
  acct,
  acctStyles,
  useAccountToast,
} from "../components/AccountChrome";
import { Toast } from "../components/Toast";

const OPTIONS = [
  { key: "card", icon: "▭", label: "Credit / Debit Card", sub: "Visa, Mastercard, RuPay" },
  { key: "gpay", icon: "G", label: "Google Pay", sub: "Pay with your Google account" },
  { key: "paypal", icon: "P", label: "PayPal", sub: "Pay with your PayPal account" },
  { key: "upi", icon: "₹", label: "UPI", sub: "Any UPI app" },
] as const;

/**
 * Add payment method (reference-video layout): option rows only.
 * Honest prototype — tapping an option explains that no card or
 * wallet is stored and nothing is charged yet.
 */
export function AddPaymentMethodScreen() {
  const [toast, showToast] = useAccountToast();
  const [selected, setSelected] = useState<string | null>(null);

  return (
    <AccountShell>
      <ScreenHeader title="Add payment method" />
      <ScrollView style={acctStyles.scroll} contentContainerStyle={acctStyles.container}>
        <Text style={styles.explainer}>
          Choose how you'd like to pay for your wins. You won't be charged now — payment is
          only taken when you win an auction.
        </Text>

        <View style={acctStyles.card}>
          {OPTIONS.map((option, index) => (
            <MenuRow
              key={option.key}
              icon={option.icon}
              label={option.label}
              sub={selected === option.key ? "Not stored in this prototype" : option.sub}
              last={index === OPTIONS.length - 1}
              onPress={() => {
                setSelected(option.key);
                showToast(
                  `${option.label} isn't stored in this prototype yet — wins settle on the ShopOn demo method, no real charge.`,
                );
              }}
            />
          ))}
        </View>

        <View style={styles.noteCard}>
          <Text style={styles.noteTitle}>You won't be charged</Text>
          <Text style={styles.noteBody}>
            ShopOn is a prototype: no card, wallet or UPI details are collected or stored, and
            the demo payment method on Payments &amp; Shipping covers every win for now.
          </Text>
        </View>
      </ScrollView>
      <Toast message={toast?.message ?? null} toastKey={toast?.key} />
    </AccountShell>
  );
}

const styles = themedStyles(() => StyleSheet.create({
  explainer: { color: acct.muted, fontSize: 12, lineHeight: 18 },
  noteCard: {
    backgroundColor: "rgba(255,212,0,.08)",
    borderWidth: 1,
    borderColor: "rgba(255,212,0,.30)",
    borderRadius: 16,
    padding: 14,
    gap: 5,
  },
  noteTitle: { color: acct.yellow, fontSize: 12, fontWeight: "800" },
  noteBody: { color: acct.muted, fontSize: 11, lineHeight: 16 },
}));
