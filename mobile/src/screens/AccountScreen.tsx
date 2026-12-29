import { themedStyles } from "../theme";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";

import { apiRequest } from "../api";
import { useAuth } from "../auth";
import type { AuthUser } from "../auth";
import { Avatar } from "../components/Avatar";
import {
  AccountShell,
  InfoSheet,
  MenuRow,
  SectionTitle,
  acct,
  acctStyles,
  useAccountToast,
  usernameOf,
} from "../components/AccountChrome";
import { Toast } from "../components/Toast";
import { HelpChat } from "../components/HelpChat";
import { CurrencySelector } from "../currency";
import { ThemeSelector } from "../themeMode";

/**
 * Account (reference-video layout, ShopOn branding): black screen,
 * avatar + username header with View Profile pill, Sell in Seconds
 * banner, Referrals/Rewards cards, icon-circle menu rows, Help &
 * Legal, white Sign out pill, dark bottom tabs. Rows either navigate
 * to a real screen or open an honest prototype sheet — no dead rows.
 */
export function AccountScreen() {
  const router = useRouter();
  const { user, accessToken, signOut, updateUser } = useAuth();
  const [toast, showToast] = useAccountToast();
  const [sheet, setSheet] = useState<{ title: string; body: string } | null>(null);
  const [prefsOpen, setPrefsOpen] = useState(false);
  const [becomeConfirm, setBecomeConfirm] = useState(false);
  const [becomingSeller, setBecomingSeller] = useState(false);

  // Refresh the profile so username/bio/cover/prefs are current even
  // when the session was created before those fields existed.
  useEffect(() => {
    if (!accessToken) return;
    let cancelled = false;
    apiRequest<{ user: AuthUser }>("/api/auth/me", accessToken)
      .then((result) => {
        if (!cancelled && result.user) updateUser(result.user);
      })
      .catch(() => { /* keep the session copy */ });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accessToken]);

  const isAdmin = user?.role === "admin" || user?.is_admin === true;
  const isSeller = user?.role === "seller";
  const openSheet = (title: string, body: string) => setSheet({ title, body });

  if (!user || !accessToken) {
    return (
      <AccountShell>
        <ScrollView style={acctStyles.scroll} contentContainerStyle={acctStyles.container}>
          <View style={styles.headerRow}>
            <Avatar name="?" size={52} yellowFallback />
            <View style={styles.headerText}>
              <Text style={styles.username}>Not logged in</Text>
              <Text style={styles.headerSub}>Log in to bid and see your activity.</Text>
            </View>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Log in"
            onPress={() => router.replace("/" as never)}
            style={({ pressed }) => [styles.whitePill, pressed && acctStyles.pressed]}
          >
            <Text style={styles.whitePillText}>Log in</Text>
          </Pressable>
        </ScrollView>
        <Toast message={toast?.message ?? null} toastKey={toast?.key} />
      </AccountShell>
    );
  }

  const username = usernameOf(user);

  const becomeSeller = async () => {
    if (becomingSeller) return;
    setBecomingSeller(true);
    try {
      const result = await apiRequest<{ user: AuthUser }>(
        "/api/auth/become-seller",
        accessToken,
        { method: "POST" },
      );
      if (result.user) updateUser(result.user);
      setBecomeConfirm(false);
      showToast("You're a seller now — Sell tab and Seller Studio are ready.");
    } catch (err) {
      showToast(
        err instanceof Error
          ? err.message
          : "Could not set up your seller account. Please try again.",
      );
    } finally {
      setBecomingSeller(false);
    }
  };

  return (
    <AccountShell>
      <ScrollView style={acctStyles.scroll} contentContainerStyle={acctStyles.container}>
        {/* Header: avatar, username, View Profile */}
        <View style={styles.headerRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="View profile"
            onPress={() => router.push("/profile" as never)}
            style={({ pressed }) => pressed && acctStyles.pressed}
          >
            <Avatar name={username} avatarUrl={user.avatar_url} size={52} yellowFallback />
          </Pressable>
          <View style={styles.headerText}>
            <Text numberOfLines={1} style={styles.username}>
              {username}
            </Text>
            <Text numberOfLines={1} style={styles.headerSub}>
              {user.display_name || user.email}
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="View Profile"
            onPress={() => router.push("/profile" as never)}
            style={({ pressed }) => [styles.viewProfilePill, pressed && acctStyles.pressed]}
          >
            <Text style={styles.viewProfileText}>View Profile</Text>
          </Pressable>
        </View>

        {/* Sell in Seconds banner */}
        <View style={styles.banner}>
          <View pointerEvents="none" style={styles.bannerGlow} />
          <View pointerEvents="none" style={styles.bannerGlowSmall} />
          <Text style={styles.bannerTitle}>Sell in Seconds</Text>
          <Text style={styles.bannerSub}>
            {isSeller
              ? "Your Seller Studio is ready — create a show and go live."
              : "Go live, auction your items, and sell to buyers in minutes."}
          </Text>
          <View style={styles.bannerButtons}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Selling FAQ"
              onPress={() =>
                openSheet(
                  "Selling FAQ",
                  "Sellers create a show in Seller Studio, add items with a starting price, then go live and run timed auctions. Buyers bid in ₹ and the highest bid wins when the timer ends.\n\nThis is a prototype: payouts and real payments are not live yet, and no real money moves.",
                )
              }
              style={({ pressed }) => [styles.faqPill, pressed && acctStyles.pressed]}
            >
              <Text style={styles.faqText}>FAQ</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Get Started selling"
              onPress={() => {
                if (isSeller) router.push("/studio" as never);
                else if (!isAdmin) setBecomeConfirm(true);
              }}
              style={({ pressed }) => [styles.getStartedPill, pressed && acctStyles.pressed]}
            >
              <Text style={styles.getStartedText}>Get Started</Text>
            </Pressable>
          </View>
        </View>

        {/* Become a Seller: email/Google buyers upgrade in place,
            same login, no new account. Sellers keep buying/bidding
            in other sellers' shows. */}
        {!isSeller && !isAdmin ? (
          <View style={styles.becomeCard}>
            <Text style={styles.becomeTitle}>Become a Seller</Text>
            <Text style={styles.becomeSub}>
              Sell live from Seller Studio with this same account — no new
              login needed. You can still buy and bid in other sellers'
              shows as before.
            </Text>
            {becomeConfirm ? (
              <View style={styles.becomeButtons}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Cancel becoming a seller"
                  disabled={becomingSeller}
                  onPress={() => setBecomeConfirm(false)}
                  style={({ pressed }) => [
                    styles.becomeCancelPill,
                    pressed && acctStyles.pressed,
                  ]}
                >
                  <Text style={styles.becomeCancelText}>Not now</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Confirm become a seller"
                  accessibilityState={{ disabled: becomingSeller, busy: becomingSeller }}
                  disabled={becomingSeller}
                  onPress={() => void becomeSeller()}
                  style={({ pressed }) => [
                    styles.becomePill,
                    pressed && acctStyles.pressed,
                    becomingSeller && styles.becomeDisabled,
                  ]}
                >
                  <Text style={styles.becomePillText}>
                    {becomingSeller ? "Setting up…" : "Yes, become a Seller"}
                  </Text>
                </Pressable>
              </View>
            ) : (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Become a Seller"
                onPress={() => setBecomeConfirm(true)}
                style={({ pressed }) => [
                  styles.becomePill,
                  pressed && acctStyles.pressed,
                ]}
              >
                <Text style={styles.becomePillText}>Become a Seller</Text>
              </Pressable>
            )}
          </View>
        ) : null}

        {/* Referrals & rewards */}
        <SectionTitle>Account</SectionTitle>
        <View style={styles.rewardRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Referrals and Credit. Total Earned ₹0"
            onPress={() =>
              openSheet(
                "Referrals & Credit",
                "Referral credit isn't live in this prototype yet, so your Total Earned is ₹0. When referrals launch, credit you earn will show here.",
              )
            }
            style={({ pressed }) => [styles.rewardCard, pressed && acctStyles.pressed]}
          >
            <Text style={styles.rewardTitle}>Referrals &amp; Credit</Text>
            <Text style={styles.rewardSub}>Total Earned</Text>
            <Text style={styles.rewardAmount}>₹0</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="My Rewards. View Coupons"
            onPress={() =>
              openSheet(
                "My Rewards",
                "You have no coupons yet. Rewards and coupons aren't live in this prototype — nothing to redeem right now.",
              )
            }
            style={({ pressed }) => [styles.rewardCard, pressed && acctStyles.pressed]}
          >
            <Text style={styles.rewardTitle}>My Rewards</Text>
            <Text style={styles.rewardSub}>Coupons &amp; offers</Text>
            <Text style={styles.rewardLink}>View Coupons ›</Text>
          </Pressable>
        </View>

        {/* Main menu */}
        <View style={acctStyles.card}>
          <MenuRow
            icon="♥"
            label="Account Health"
            onPress={() =>
              openSheet(
                "Account Health",
                "Account health checks aren't available in this prototype yet. There's nothing you need to fix here right now.",
              )
            }
          />
          <MenuRow
            icon="▭"
            label="Payments & Shipping"
            onPress={() => router.push("/payments-shipping" as never)}
          />
          <MenuRow
            icon="⌂"
            label="Addresses"
            onPress={() => router.push("/addresses" as never)}
          />
          <MenuRow
            icon="◔"
            label="Notifications"
            onPress={() => router.push("/notification-settings" as never)}
          />
          <MenuRow
            icon="⚙"
            label="Account Controls"
            onPress={() =>
              openSheet(
                "Account Controls",
                "Extra account controls (blocking, privacy, data download) aren't in this prototype yet. You can edit your profile, manage addresses and notifications, or sign out below.",
              )
            }
          />
          <MenuRow
            icon="✉"
            label="Change email"
            sub={user.email}
            onPress={() =>
              openSheet(
                "Change email",
                `Your account email is ${user.email}. Email changes aren't available in this prototype yet — your login email stays as it is.`,
              )
            }
          />
          <MenuRow
            icon="⚿"
            label="Change password"
            onPress={() =>
              openSheet(
                "Change password",
                "Password changes aren't available in this prototype yet. Keep using your current password to log in.",
              )
            }
          />
          <MenuRow
            icon="◎"
            label="Passkey"
            onPress={() =>
              openSheet(
                "Passkey",
                "Passkey sign-in isn't set up in this prototype yet. You still log in with your email and password.",
              )
            }
          />
          <MenuRow
            icon="☰"
            label="Preferences"
            sub="Theme and display currency"
            expanded={prefsOpen}
            last={!prefsOpen}
            onPress={() => setPrefsOpen((open) => !open)}
          />
          {prefsOpen ? (
            <View style={styles.prefsPanel}>
              <View style={styles.prefsRow}>
                <Text style={styles.prefsLabel}>Theme</Text>
                <ThemeSelector />
              </View>
              <View style={styles.prefsRow}>
                <Text style={styles.prefsLabel}>Display currency (estimate)</Text>
                <CurrencySelector dark />
              </View>
              <Text style={acctStyles.note}>
                Bid amounts show ₹ first with your currency estimate below. Estimate only —
                auctions settle in ₹ INR. Saved on this device.
              </Text>
            </View>
          ) : null}
        </View>

        {/* Help & legal */}
        <SectionTitle>Help &amp; Legal</SectionTitle>
        <View style={acctStyles.card}>
          <MenuRow
            icon="✆"
            label="Contact Us"
            onPress={() =>
              openSheet(
                "Contact Us",
                "Support chat isn't live in this prototype yet, so there's no inbox to message. For now, note down what went wrong and share it with the ShopOn team directly.",
              )
            }
          />
          <MenuRow
            icon="⚑"
            label="User Reports"
            onPress={() =>
              openSheet(
                "User Reports",
                "You haven't reported anyone, and reporting isn't live in this prototype yet. Reports you make will show here when it launches.",
              )
            }
          />
          <MenuRow
            icon="§"
            label="Privacy Policy"
            onPress={() =>
              openSheet(
                "Privacy Policy",
                "ShopOn is a prototype. Your account details, addresses and notification preferences are stored on the ShopOn backend so the app can work; demo payments never charge a real card.\n\nA full privacy policy will be published before any public launch.",
              )
            }
          />
          <MenuRow
            icon="¶"
            label="Terms & Conditions"
            onPress={() =>
              openSheet(
                "Terms & Conditions",
                "ShopOn is a prototype for testing live auctions. Bids are in ₹, the highest bid when the timer ends wins, and demo payment methods are never charged.\n\nFull terms will be published before any public launch.",
              )
            }
          />
          <MenuRow
            icon="?"
            label="FAQs"
            last
            onPress={() =>
              openSheet(
                "FAQs",
                "How do auctions work? Join a live show, tap Bid while the timer runs — highest bid wins.\n\nDo I pay real money? No. This prototype uses a demo payment method and never charges a card.\n\nHow do I sell? Tap Become a Seller on this screen — same account, no new login — then use Seller Studio. You can still buy and bid in other sellers' shows.",
              )
            }
          />
        </View>

        {isAdmin || isSeller ? (
          <View style={acctStyles.card}>
            {isAdmin ? (
              <MenuRow
                icon="⚙"
                label="Admin panel"
                sub="Users, shows, orders and demo reset"
                last={!isSeller}
                onPress={() => router.push("/admin" as never)}
              />
            ) : null}
            {isSeller ? (
              <MenuRow
                icon="+"
                label="Seller Studio"
                sub="Create a show and go live"
                last
                onPress={() => router.push("/studio" as never)}
              />
            ) : null}
          </View>
        ) : null}

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Sign out"
          onPress={() => {
            signOut();
            router.replace("/" as never);
          }}
          style={({ pressed }) => [styles.whitePill, pressed && acctStyles.pressed]}
        >
          <Text style={styles.whitePillText}>Sign out</Text>
        </Pressable>
        <Text style={{ color: acct.muted, fontSize: 11, textAlign: "center" }}>
          ShopOn v1.0.18
        </Text>
      </ScrollView>
      <InfoSheet
        title={sheet?.title ?? null}
        body={sheet?.body ?? ""}
        onClose={() => setSheet(null)}
      />
      <Toast message={toast?.message ?? null} toastKey={toast?.key} />
      <HelpChat />
    </AccountShell>
  );
}

const styles = themedStyles(() => StyleSheet.create({
  headerRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingTop: 6 },
  headerText: { flex: 1, gap: 2 },
  username: { color: acct.text, fontSize: 15, fontWeight: "800" },
  headerSub: { color: acct.muted, fontSize: 11 },
  viewProfilePill: {
    minHeight: 44,
    borderRadius: 999,
    backgroundColor: "#ffffff",
    paddingHorizontal: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  viewProfileText: { color: "#111111", fontSize: 12, fontWeight: "800" },
  banner: {
    backgroundColor: "#1c1a12",
    borderWidth: 1,
    borderColor: "rgba(255,212,0,.28)",
    borderRadius: 16,
    padding: 16,
    gap: 8,
    overflow: "hidden",
  },
  bannerGlow: {
    position: "absolute",
    right: -46,
    top: -56,
    width: 150,
    height: 150,
    borderRadius: 75,
    backgroundColor: "rgba(255,212,0,.20)",
  },
  bannerGlowSmall: {
    position: "absolute",
    right: 34,
    bottom: -52,
    width: 96,
    height: 96,
    borderRadius: 48,
    backgroundColor: "rgba(255,15,123,.16)",
  },
  bannerTitle: { color: acct.text, fontSize: 15, fontWeight: "900" },
  bannerSub: { color: acct.muted, fontSize: 11, lineHeight: 16, maxWidth: 280 },
  bannerButtons: { flexDirection: "row", gap: 10, marginTop: 4 },
  faqPill: {
    minHeight: 44,
    borderRadius: 999,
    backgroundColor: acct.greyPill,
    paddingHorizontal: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  faqText: { color: acct.text, fontSize: 12, fontWeight: "700" },
  getStartedPill: {
    minHeight: 44,
    borderRadius: 999,
    backgroundColor: acct.yellow,
    paddingHorizontal: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  getStartedText: { color: acct.onYellow, fontSize: 12, fontWeight: "800" },
  becomeCard: {
    backgroundColor: acct.card,
    borderWidth: 1,
    borderColor: acct.border,
    borderRadius: 16,
    padding: 16,
    gap: 8,
  },
  becomeTitle: { color: acct.text, fontSize: 14, fontWeight: "900" },
  becomeSub: { color: acct.muted, fontSize: 11, lineHeight: 16 },
  becomeButtons: { flexDirection: "row", gap: 10, marginTop: 4 },
  becomePill: {
    minHeight: 44,
    borderRadius: 999,
    backgroundColor: acct.yellow,
    paddingHorizontal: 20,
    alignItems: "center",
    justifyContent: "center",
    alignSelf: "flex-start",
  },
  becomePillText: { color: acct.onYellow, fontSize: 12, fontWeight: "800" },
  becomeCancelPill: {
    minHeight: 44,
    borderRadius: 999,
    backgroundColor: acct.greyPill,
    paddingHorizontal: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  becomeCancelText: { color: acct.text, fontSize: 12, fontWeight: "700" },
  becomeDisabled: { opacity: 0.6 },
  rewardRow: { flexDirection: "row", gap: 12 },
  rewardCard: {
    flex: 1,
    backgroundColor: acct.card,
    borderWidth: 1,
    borderColor: acct.border,
    borderRadius: 16,
    padding: 14,
    gap: 3,
  },
  rewardTitle: { color: acct.text, fontSize: 12, fontWeight: "800" },
  rewardSub: { color: acct.muted, fontSize: 11 },
  rewardAmount: { color: acct.yellow, fontSize: 15, fontWeight: "900", marginTop: 4 },
  rewardLink: { color: acct.yellow, fontSize: 12, fontWeight: "800", marginTop: 6 },
  prefsPanel: { gap: 10, paddingVertical: 12 },
  prefsRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  prefsLabel: { flex: 1, color: acct.text, fontSize: 12, fontWeight: "600" },
  whitePill: {
    minHeight: 48,
    borderRadius: 999,
    backgroundColor: "#ffffff",
    alignItems: "center",
    justifyContent: "center",
    marginTop: 4,
  },
  whitePillText: { color: "#111111", fontSize: 13, fontWeight: "800" },
}));
