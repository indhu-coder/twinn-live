import type { ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";

import { useAuth } from "../auth";
import { card, colors, radii, spacing, typography, themedStyles } from "../theme";
import { BottomTabBar } from "./BottomTabBar";

/**
 * Route guard for seller-only screens (Seller Studio, post-show
 * orders). Buyers and logged-out visitors who navigate here directly
 * get a clear explanation and a way back home instead of the studio.
 * The backend also enforces seller-only schedule/start/orders, so this
 * is presentation, not the security boundary.
 */
export function SellerOnly({ children }: { children: ReactNode }) {
  const router = useRouter();
  const { user, accessToken } = useAuth();

  if (user?.role === "seller") return <>{children}</>;

  return (
    <View style={styles.root}>
      <ScrollView contentContainerStyle={styles.container}>
        <View style={styles.card}>
          <Text style={styles.eyebrow}>SELLERS ONLY</Text>
          <Text style={styles.title}>Seller account required</Text>
          <Text style={styles.body}>
            {accessToken
              ? "You're signed in with a buyer account, so Seller Studio and go-live options aren't available. You can browse live shows, join auctions, and bid from the home feed."
              : "Log in with a seller account to open Seller Studio. As a guest you can still browse live shows from the home feed."}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back to home feed"
            onPress={() => router.replace("/home" as never)}
            style={({ pressed }) => [styles.blackButton, pressed && styles.pressed]}
          >
            <Text style={styles.blackButtonText}>Back to home</Text>
          </Pressable>
          {!accessToken ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Log in"
              onPress={() => router.replace("/" as never)}
              style={({ pressed }) => [styles.yellowButton, pressed && styles.pressed]}
            >
              <Text style={styles.yellowButtonText}>Log in</Text>
            </Pressable>
          ) : null}
        </View>
      </ScrollView>
      <BottomTabBar active="home" />
    </View>
  );
}

const styles = themedStyles(() => StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  container: {
    flexGrow: 1,
    width: "100%",
    maxWidth: 430,
    alignSelf: "center",
    justifyContent: "center",
    padding: spacing.xl,
  },
  card: { ...card, gap: spacing.md, padding: spacing.xl },
  eyebrow: { ...typography.eyebrow },
  title: { ...typography.heading },
  body: { color: colors.muted, lineHeight: 21 },
  blackButton: {
    minHeight: 52,
    borderRadius: radii.pill,
    backgroundColor: colors.text,
    alignItems: "center",
    justifyContent: "center",
  },
  blackButtonText: { color: colors.onAccent, fontSize: 12, fontWeight: "700" },
  yellowButton: {
    minHeight: 52,
    borderRadius: radii.pill,
    backgroundColor: colors.yellow,
    alignItems: "center",
    justifyContent: "center",
  },
  yellowButtonText: { color: colors.onYellow, fontSize: 12, fontWeight: "700" },
  pressed: { opacity: 0.75 },
}));
