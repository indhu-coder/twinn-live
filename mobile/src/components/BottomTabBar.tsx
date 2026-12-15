import { usePathname, useRouter } from "expo-router";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useAuth } from "../auth";
import { colors, radii, spacing } from "../theme";

export type TabKey = "home" | "categories" | "sell" | "activity" | "account";

const TABS: { key: TabKey; label: string; icon: string; href: string }[] = [
  { key: "home", label: "Home", icon: "⌂", href: "/home" },
  { key: "categories", label: "Categories", icon: "▦", href: "/categories" },
  { key: "sell", label: "Sell", icon: "+", href: "/studio" },
  { key: "activity", label: "Activity", icon: "◷", href: "/activity" },
  { key: "account", label: "Account", icon: "○", href: "/account" },
];

function tabForPath(pathname: string): TabKey | null {
  if (pathname.startsWith("/home")) return "home";
  if (pathname.startsWith("/categories")) return "categories";
  if (pathname.startsWith("/studio")) return "sell";
  if (pathname.startsWith("/activity") || pathname.startsWith("/orders"))
    return "activity";
  if (pathname.startsWith("/account")) return "account";
  return null;
}

/**
 * Bottom tab bar: Home, Categories, Sell (+), Activity, Account.
 * The Sell tab is seller-only: buyers (and logged-out/demo-watch
 * visitors, who are treated as buyers) get Home, Categories,
 * Activity, Account with no seller entry point.
 * Rendered by each top-level screen below its ScrollView so it works
 * the same on web and native without restructuring existing routes
 * (/live/[showId], /studio, /orders/[showId] stay as they are).
 */
export function BottomTabBar({ active }: { active?: TabKey }) {
  const router = useRouter();
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const isSeller = user?.role === "seller";
  const tabs = isSeller ? TABS : TABS.filter((tab) => tab.key !== "sell");
  const current = active ?? tabForPath(pathname);

  return (
    <View
      accessibilityRole="tablist"
      style={[styles.bar, { paddingBottom: Math.max(insets.bottom, spacing.sm) }]}
    >
      <View style={styles.inner}>
        {tabs.map((tab) => {
          const selected = current === tab.key;
          const isSell = tab.key === "sell";
          return (
            <Pressable
              key={tab.key}
              accessibilityRole="tab"
              accessibilityLabel={isSell ? "Sell — open Seller Studio" : tab.label}
              accessibilityState={{ selected }}
              onPress={() => router.replace(tab.href as never)}
              style={({ pressed }) => [styles.tab, pressed && styles.pressed]}
            >
              <View
                style={[
                  isSell ? styles.sellButton : styles.iconWrap,
                  selected && !isSell && styles.iconWrapSelected,
                ]}
              >
                <Text
                  style={[
                    isSell ? styles.sellIcon : styles.icon,
                    selected && !isSell && styles.iconSelected,
                  ]}
                >
                  {tab.icon}
                </Text>
              </View>
              <Text style={[styles.label, selected && styles.labelSelected]}>
                {tab.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.surface,
    paddingTop: spacing.sm,
  },
  inner: {
    flexDirection: "row",
    width: "100%",
    maxWidth: 760,
    alignSelf: "center",
    paddingHorizontal: spacing.sm,
  },
  tab: { flex: 1, alignItems: "center", gap: 2, minHeight: 52 },
  iconWrap: {
    width: 44,
    height: 30,
    borderRadius: radii.pill,
    alignItems: "center",
    justifyContent: "center",
  },
  iconWrapSelected: { backgroundColor: colors.yellowSoft },
  icon: { color: colors.muted, fontSize: 20, fontWeight: "700", lineHeight: 24 },
  iconSelected: { color: colors.text },
  sellButton: {
    width: 48,
    height: 34,
    borderRadius: radii.pill,
    backgroundColor: colors.yellow,
    alignItems: "center",
    justifyContent: "center",
  },
  sellIcon: { color: colors.onYellow, fontSize: 24, fontWeight: "900", lineHeight: 28 },
  label: { color: colors.muted, fontSize: 11, fontWeight: "700" },
  labelSelected: { color: colors.text, fontWeight: "900" },
  pressed: { opacity: 0.7 },
});
