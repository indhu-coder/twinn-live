import { useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";

import { useAuth } from "../auth";
import { BottomTabBar } from "../components/BottomTabBar";
import { fetchDemoShowId } from "../shows";
import { card, colors, radii, spacing, typography } from "../theme";

const TABS = ["Purchases", "Bids", "Sales"] as const;
type ActivityTab = (typeof TABS)[number];

const EMPTY_COPY: Record<ActivityTab, { title: string; body: string }> = {
  Purchases: {
    title: "No purchases yet",
    body: "Win a live auction and your purchase will show up here. Join the demo show to try bidding.",
  },
  Bids: {
    title: "No bids yet",
    body: "Bids you place in live rooms will show up here. The demo show is a safe place to place your first one.",
  },
  Sales: {
    title: "No sales yet",
    body: "Sold items and their settlement status live in Seller Studio and Post-show orders.",
  },
};

/**
 * Activity: Purchases / Bids / Sales tabs. There is no per-user
 * activity endpoint yet, so tabs show honest empty states and link to
 * the places that do hold the data today (demo live room for buyers,
 * Seller Studio + demo post-show orders for sellers) instead of
 * inventing rows.
 */
export function ActivityScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const isSeller = user?.role === "seller";
  const tabs = isSeller ? TABS : TABS.filter((entry) => entry !== "Sales");
  const [tab, setTab] = useState<ActivityTab>(
    isSeller ? "Sales" : "Purchases",
  );
  // Buyers never see Sales, even if role resolves after first render.
  const activeTab: ActivityTab =
    !isSeller && tab === "Sales" ? "Purchases" : tab;
  const [demoShowId, setDemoShowId] = useState<string | null>(null);

  useEffect(() => {
    void fetchDemoShowId()
      .then(setDemoShowId)
      .catch(() => setDemoShowId(null));
  }, []);

  const copy = EMPTY_COPY[activeTab];
  return (
    <View style={styles.root}>
      <ScrollView style={styles.scroll} contentContainerStyle={styles.container}>
        <Text style={styles.eyebrow}>YOUR TWINN</Text>
        <Text style={styles.heading}>Activity</Text>

        <View style={styles.tabRow} accessibilityRole="tablist">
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
                  style={[styles.tabText, selected && styles.tabTextSelected]}
                >
                  {entry}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <View style={styles.emptyCard}>
          <Text style={styles.emptyTitle}>{copy.title}</Text>
          <Text style={styles.emptyBody}>{copy.body}</Text>
          {activeTab === "Sales" && isSeller ? (
            <>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Open Seller Studio"
                onPress={() => router.push("/studio")}
                style={({ pressed }) => [styles.yellowButton, pressed && styles.pressed]}
              >
                <Text style={styles.yellowButtonText}>Open Seller Studio</Text>
              </Pressable>
              {demoShowId ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="View demo show post-show orders"
                  onPress={() =>
                    router.push({
                      pathname: "/orders/[showId]",
                      params: { showId: demoShowId },
                    })
                  }
                  style={({ pressed }) => [styles.blackButton, pressed && styles.pressed]}
                >
                  <Text style={styles.blackButtonText}>
                    Demo show orders
                  </Text>
                </Pressable>
              ) : null}
            </>
          ) : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Join the demo show"
              onPress={() =>
                router.push({
                  pathname: "/live/[showId]",
                  params: { showId: demoShowId ?? "demo-show" },
                })
              }
              style={({ pressed }) => [styles.yellowButton, pressed && styles.pressed]}
            >
              <Text style={styles.yellowButtonText}>Join demo show</Text>
            </Pressable>
          )}
        </View>
      </ScrollView>
      <BottomTabBar active="activity" />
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
  tabRow: {
    flexDirection: "row",
    backgroundColor: colors.surfaceRaised,
    borderRadius: radii.pill,
    padding: 4,
    gap: 4,
  },
  tab: {
    flex: 1,
    minHeight: 42,
    borderRadius: radii.pill,
    alignItems: "center",
    justifyContent: "center",
  },
  tabSelected: { backgroundColor: colors.text },
  tabText: { color: colors.muted, fontWeight: "800" },
  tabTextSelected: { color: colors.onAccent, fontWeight: "900" },
  emptyCard: { ...card, gap: spacing.md, alignItems: "stretch" },
  emptyTitle: { ...typography.sectionTitle, textAlign: "center" },
  emptyBody: { color: colors.muted, lineHeight: 21, textAlign: "center" },
  yellowButton: {
    minHeight: 52,
    borderRadius: radii.pill,
    backgroundColor: colors.yellow,
    alignItems: "center",
    justifyContent: "center",
  },
  yellowButtonText: { color: colors.onYellow, fontSize: 16, fontWeight: "900" },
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
