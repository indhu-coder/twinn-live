import { useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";

import { useAuth } from "../auth";
import { BottomTabBar } from "../components/BottomTabBar";
import { fetchDemoShowId } from "../shows";
import { card, colors, radii, spacing, typography } from "../theme";

/**
 * Account: who is logged in (from the login response held in auth
 * context), role badge, shortcuts, and sign out. No payment-card
 * saving is shown — there is no wired card vault in the app yet.
 */
export function AccountScreen() {
  const router = useRouter();
  const { user, accessToken, signOut } = useAuth();
  const [demoShowId, setDemoShowId] = useState<string | null>(null);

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
        <Text style={styles.eyebrow}>YOUR TWINN</Text>
        <Text style={styles.heading}>Account</Text>

        {user && accessToken ? (
          <View style={styles.profileCard}>
            <View style={styles.avatar}>
              <Text style={styles.avatarText}>
                {(user.display_name || user.email).charAt(0).toUpperCase()}
              </Text>
            </View>
            <View style={styles.profileText}>
              <Text style={styles.profileName}>
                {user.display_name || user.email}
              </Text>
              <Text style={styles.profileEmail}>{user.email}</Text>
            </View>
            <View style={styles.roleBadge}>
              <Text style={styles.roleBadgeText}>
                {user.role === "seller" ? "Seller" : "Buyer"}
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
    maxWidth: 760,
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
  avatarText: { color: colors.onYellow, fontSize: 26, fontWeight: "900" },
  profileText: { flex: 1, gap: 2 },
  profileName: { color: colors.text, fontSize: 18, fontWeight: "900" },
  profileEmail: { color: colors.muted, fontSize: 13 },
  roleBadge: {
    backgroundColor: colors.text,
    borderRadius: radii.pill,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  roleBadgeText: { color: colors.onAccent, fontSize: 12, fontWeight: "900" },
  linkCard: { ...card, paddingVertical: spacing.sm },
  linkRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    paddingVertical: spacing.md,
  },
  linkRowBorder: { borderTopWidth: 1, borderTopColor: colors.border },
  linkText: { flex: 1, gap: 2 },
  linkLabel: { color: colors.text, fontSize: 16, fontWeight: "800" },
  linkHint: { color: colors.muted, fontSize: 12 },
  linkArrow: { color: colors.muted, fontSize: 24, fontWeight: "700" },
  signOut: {
    minHeight: 52,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    alignItems: "center",
    justifyContent: "center",
  },
  signOutText: { color: colors.danger, fontSize: 16, fontWeight: "900" },
  blackButton: {
    minHeight: 52,
    borderRadius: radii.pill,
    backgroundColor: colors.text,
    alignItems: "center",
    justifyContent: "center",
  },
  blackButtonText: { color: colors.onAccent, fontSize: 16, fontWeight: "900" },
  pressed: { opacity: 0.75 },
});
