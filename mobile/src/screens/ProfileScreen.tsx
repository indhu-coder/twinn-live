import { useCallback, useEffect, useState } from "react";
import { Image, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";

import { apiRequest } from "../api";
import { useAuth } from "../auth";
import { Avatar, resolveAvatarUrl } from "../components/Avatar";
import {
  AccountShell,
  acct,
  acctStyles,
  formatRupees,
  useAccountToast,
  usernameOf,
} from "../components/AccountChrome";
import { ItemImage } from "../components/ItemImage";
import { Toast } from "../components/Toast";

type ProfileItem = {
  id: string;
  title: string;
  image_url?: string | null;
  price?: string | number | null;
  show_id?: string | null;
};

type ProfileShow = {
  id: string;
  title: string;
  status?: string | null;
  item_count?: number | null;
  cover_image_url?: string | null;
};

type ProfileData = {
  username: string;
  displayName: string;
  bio: string;
  avatarUrl: string | null;
  coverUrl: string | null;
  followers: number;
  following: number;
  items: ProfileItem[];
  shows: ProfileShow[];
};

const TABS = ["Shop", "Shows", "Reviews", "Clips"] as const;
type ProfileTab = (typeof TABS)[number];

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function asCount(...values: unknown[]): number {
  for (const value of values) {
    const count = Number(value);
    if (Number.isFinite(count) && count >= 0) return count;
  }
  return 0;
}

function asText(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

/** GET /api/account/profile, parsed tolerantly: the payload may nest
 * the user under `user`/`profile` or be flat, and lists may be named
 * items/products or shows. */
function parseProfile(raw: unknown, fallback: ProfileData): ProfileData {
  const root = asRecord(raw);
  const user = { ...root, ...asRecord(root.user), ...asRecord(root.profile) };
  const rawItems = (root.items ?? root.products ?? root.shop_items ?? user.items ?? []) as unknown;
  const rawShows = (root.shows ?? user.shows ?? []) as unknown;
  const items: ProfileItem[] = (Array.isArray(rawItems) ? rawItems : []).map((entry, index) => {
    const item = asRecord(entry);
    return {
      id: asText(item.id, item.item_id) || `item-${index}`,
      title: asText(item.title, item.name) || "Item",
      image_url: asText(item.image_url, item.cover_image_url) || null,
      price:
        (item.price as string | number | undefined) ??
        (item.current_price as string | number | undefined) ??
        (item.final_price as string | number | undefined) ??
        (item.sold_price as string | number | undefined) ??
        (item.starting_price as string | number | undefined) ??
        null,
      show_id: asText(item.show_id) || null,
    };
  });
  const shows: ProfileShow[] = (Array.isArray(rawShows) ? rawShows : []).map((entry, index) => {
    const show = asRecord(entry);
    return {
      id: asText(show.id, show.show_id) || `show-${index}`,
      title: asText(show.title, show.name) || "Show",
      status: asText(show.status) || null,
      item_count: asCount(show.item_count, show.items_count) || null,
      cover_image_url: asText(show.cover_image_url, show.image_url) || null,
    };
  });
  return {
    username: asText(user.username).replace(/^@/, "") || fallback.username,
    displayName: asText(user.display_name, user.name) || fallback.displayName,
    bio: asText(user.bio) || fallback.bio,
    avatarUrl: asText(user.avatar_url) || fallback.avatarUrl,
    coverUrl: asText(user.cover_url) || fallback.coverUrl,
    followers: asCount(
      root.followers_count, root.follower_count, root.followers,
      user.followers_count, user.follower_count, user.followers,
    ),
    following: asCount(
      root.following_count, root.following,
      user.following_count, user.following,
    ),
    items,
    shows,
  };
}

/**
 * Profile (reference-video layout): cover band, back/share, avatar,
 * username, display name, bio, follower counts, Messages / Edit
 * profile pills, Shop/Shows/Reviews/Clips tabs. Counts and lists
 * come from GET /api/account/profile; Reviews/Clips are honestly
 * empty until those exist.
 */
export function ProfileScreen() {
  const router = useRouter();
  const { user, accessToken } = useAuth();
  const [toast, showToast] = useAccountToast();
  const [tab, setTab] = useState<ProfileTab>("Shop");
  const [loading, setLoading] = useState(true);
  const [profile, setProfile] = useState<ProfileData>({
    username: usernameOf(user),
    displayName: user?.display_name ?? "",
    bio: user?.bio ?? "",
    avatarUrl: user?.avatar_url ?? null,
    coverUrl: user?.cover_url ?? null,
    followers: 0,
    following: 0,
    items: [],
    shows: [],
  });

  const load = useCallback(() => {
    if (!accessToken) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    apiRequest<unknown>("/api/account/profile", accessToken)
      .then((raw) => {
        if (!cancelled) setProfile((current) => parseProfile(raw, current));
      })
      .catch(() => {
        if (!cancelled) showToast("Couldn't load profile details — showing your account info.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accessToken]);

  useEffect(load, [load]);
  // Refetch after Edit profile so changes show without a restart.
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const share = async () => {
    const text = `Find @${profile.username} on ShopOn`;
    if (Platform.OS === "web") {
      const nav = globalThis.navigator as
        | { share?: (data: { title: string; text: string }) => Promise<void>;
            clipboard?: { writeText: (value: string) => Promise<void> } }
        | undefined;
      try {
        if (nav?.share) {
          await nav.share({ title: "ShopOn profile", text });
          return;
        }
        if (nav?.clipboard) {
          await nav.clipboard.writeText(text);
          showToast("Profile text copied — paste it anywhere to share.");
          return;
        }
      } catch {
        /* user cancelled the share sheet */
        return;
      }
    }
    showToast("Sharing isn't available in this prototype yet.");
  };

  const coverUri = resolveAvatarUrl(profile.coverUrl);

  return (
    <AccountShell>
      <ScrollView style={acctStyles.scroll} contentContainerStyle={styles.container}>
        {/* Cover band with back / share */}
        <View style={styles.cover}>
          {coverUri ? (
            <Image
              accessibilityLabel="Profile cover"
              source={{ uri: coverUri }}
              resizeMode="cover"
              style={styles.coverImage}
            />
          ) : (
            <>
              <View pointerEvents="none" style={styles.coverGlow} />
              <View pointerEvents="none" style={styles.coverGlowPink} />
            </>
          )}
          <View style={styles.coverBar}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Go back"
              onPress={() => (router.canGoBack() ? router.back() : router.replace("/account" as never))}
              style={({ pressed }) => [styles.coverButton, pressed && acctStyles.pressed]}
            >
              <Text style={styles.coverButtonText}>‹</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Share profile"
              onPress={() => void share()}
              style={({ pressed }) => [styles.coverButton, pressed && acctStyles.pressed]}
            >
              <Text style={styles.shareGlyph}>↗</Text>
            </Pressable>
          </View>
        </View>

        <View style={styles.body}>
          <View style={styles.avatarRow}>
            <View style={styles.avatarRing}>
              <Avatar name={profile.username} avatarUrl={profile.avatarUrl} size={72} yellowFallback />
            </View>
            <View style={styles.counts}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${profile.followers} followers`}
                onPress={() => showToast("Follower lists aren't available in this prototype yet.")}
                style={({ pressed }) => [styles.count, pressed && acctStyles.pressed]}
              >
                <Text style={styles.countNumber}>{profile.followers}</Text>
                <Text style={styles.countLabel}>Followers</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${profile.following} following`}
                onPress={() => showToast("Following lists aren't available in this prototype yet.")}
                style={({ pressed }) => [styles.count, pressed && acctStyles.pressed]}
              >
                <Text style={styles.countNumber}>{profile.following}</Text>
                <Text style={styles.countLabel}>Following</Text>
              </Pressable>
            </View>
          </View>

          <Text numberOfLines={1} style={styles.username}>
            {profile.username}
          </Text>
          {profile.displayName ? (
            <Text numberOfLines={1} style={styles.displayName}>
              {profile.displayName}
            </Text>
          ) : null}
          {profile.bio ? <Text style={styles.bio}>{profile.bio}</Text> : null}

          <View style={styles.actionRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Messages"
              onPress={() => showToast("Messages aren't available in this prototype yet.")}
              style={({ pressed }) => [styles.messagesPill, pressed && acctStyles.pressed]}
            >
              <Text style={styles.messagesText}>Messages</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Edit profile"
              onPress={() => router.push("/edit-profile" as never)}
              style={({ pressed }) => [styles.editPill, pressed && acctStyles.pressed]}
            >
              <Text style={styles.editText}>Edit profile</Text>
            </Pressable>
          </View>

          {/* Tabs */}
          <View style={styles.tabRow}>
            {TABS.map((entry) => (
              <Pressable
                key={entry}
                accessibilityRole="tab"
                accessibilityLabel={entry}
                accessibilityState={{ selected: tab === entry }}
                onPress={() => setTab(entry)}
                style={({ pressed }) => [styles.tab, pressed && acctStyles.pressed]}
              >
                <Text style={[styles.tabText, tab === entry && styles.tabTextSelected]}>
                  {entry}
                </Text>
                <View style={[styles.tabUnderline, tab === entry && styles.tabUnderlineOn]} />
              </Pressable>
            ))}
          </View>

          {loading ? <Text style={styles.loading}>Loading profile…</Text> : null}

          {!loading && tab === "Shop" ? (
            profile.items.length > 0 ? (
              <View style={styles.grid}>
                {profile.items.map((item) => (
                  <Pressable
                    key={item.id}
                    accessibilityRole="button"
                    accessibilityLabel={`${item.title}, ${formatRupees(item.price)}`}
                    onPress={() => {
                      if (item.show_id) {
                        router.push({ pathname: "/live/[showId]", params: { showId: item.show_id } });
                      } else {
                        showToast("This item isn't in a live show right now.");
                      }
                    }}
                    style={({ pressed }) => [styles.gridCard, pressed && acctStyles.pressed]}
                  >
                    <ItemImage imageUrl={resolveAvatarUrl(item.image_url)} title={item.title} height={110} />
                    <Text numberOfLines={2} style={styles.gridTitle}>
                      {item.title}
                    </Text>
                    <Text style={styles.gridPrice}>{formatRupees(item.price)}</Text>
                  </Pressable>
                ))}
              </View>
            ) : (
              <View style={acctStyles.empty}>
                <Text style={acctStyles.emptyTitle}>Nothing here yet</Text>
                <Text style={acctStyles.emptyBody}>
                  Items from your shows will appear in your shop.
                </Text>
              </View>
            )
          ) : null}

          {!loading && tab === "Shows" ? (
            profile.shows.length > 0 ? (
              <View style={styles.showList}>
                {profile.shows.map((show) => (
                  <Pressable
                    key={show.id}
                    accessibilityRole="button"
                    accessibilityLabel={show.title}
                    onPress={() =>
                      router.push({ pathname: "/live/[showId]", params: { showId: show.id } })
                    }
                    style={({ pressed }) => [styles.showRow, pressed && acctStyles.pressed]}
                  >
                    <View style={styles.showThumb}>
                      <ItemImage
                        imageUrl={resolveAvatarUrl(show.cover_image_url)}
                        title={show.title}
                        height={52}
                      />
                    </View>
                    <View style={styles.showText}>
                      <Text numberOfLines={1} style={styles.showTitle}>
                        {show.title}
                      </Text>
                      <Text style={styles.showSub}>
                        {[
                          show.status ? show.status.replace(/_/g, " ") : null,
                          show.item_count ? `${show.item_count} items` : null,
                        ]
                          .filter(Boolean)
                          .join(" · ") || "Show"}
                      </Text>
                    </View>
                    <Text style={styles.chevron}>›</Text>
                  </Pressable>
                ))}
              </View>
            ) : (
              <View style={acctStyles.empty}>
                <Text style={acctStyles.emptyTitle}>Nothing here yet</Text>
                <Text style={acctStyles.emptyBody}>Shows you host will appear here.</Text>
              </View>
            )
          ) : null}

          {!loading && (tab === "Reviews" || tab === "Clips") ? (
            <View style={acctStyles.empty}>
              <Text style={acctStyles.emptyTitle}>Nothing here yet</Text>
              <Text style={acctStyles.emptyBody}>
                {tab === "Reviews"
                  ? "Reviews aren't live in this prototype yet."
                  : "Clips aren't live in this prototype yet."}
              </Text>
            </View>
          ) : null}
        </View>
      </ScrollView>
      <Toast message={toast?.message ?? null} toastKey={toast?.key} />
    </AccountShell>
  );
}

const styles = StyleSheet.create({
  container: { width: "100%", maxWidth: 430, alignSelf: "center", paddingBottom: 24 },
  cover: { height: 118, backgroundColor: "#1c1a12", overflow: "hidden" },
  coverImage: { position: "absolute", left: 0, right: 0, top: 0, bottom: 0, width: "100%", height: "100%" },
  coverGlow: {
    position: "absolute",
    right: -40,
    top: -70,
    width: 190,
    height: 190,
    borderRadius: 95,
    backgroundColor: "rgba(255,212,0,.22)",
  },
  coverGlowPink: {
    position: "absolute",
    left: -30,
    bottom: -80,
    width: 150,
    height: 150,
    borderRadius: 75,
    backgroundColor: "rgba(255,15,123,.18)",
  },
  coverBar: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    paddingTop: 10,
  },
  coverButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: "rgba(0,0,0,.55)",
    alignItems: "center",
    justifyContent: "center",
  },
  coverButtonText: { color: acct.text, fontSize: 22, fontWeight: "700", lineHeight: 24 },
  shareGlyph: { color: acct.text, fontSize: 15, fontWeight: "700" },
  body: { paddingHorizontal: 16, gap: 8 },
  avatarRow: { flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between" },
  avatarRing: {
    marginTop: -36,
    borderWidth: 3,
    borderColor: acct.bg,
    borderRadius: 999,
    backgroundColor: acct.bg,
  },
  counts: { flexDirection: "row", gap: 22, paddingBottom: 4 },
  count: { alignItems: "center", minWidth: 56, minHeight: 40, justifyContent: "center" },
  countNumber: { color: acct.text, fontSize: 14, fontWeight: "900" },
  countLabel: { color: acct.muted, fontSize: 11 },
  username: { color: acct.text, fontSize: 15, fontWeight: "900", marginTop: 2 },
  displayName: { color: acct.muted, fontSize: 12 },
  bio: { color: acct.text, fontSize: 12, lineHeight: 17 },
  actionRow: { flexDirection: "row", gap: 10, marginTop: 6 },
  messagesPill: {
    flex: 1,
    minHeight: 42,
    borderRadius: 999,
    backgroundColor: "#ffffff",
    alignItems: "center",
    justifyContent: "center",
  },
  messagesText: { color: "#111111", fontSize: 12, fontWeight: "800" },
  editPill: {
    flex: 1,
    minHeight: 42,
    borderRadius: 999,
    backgroundColor: acct.greyPill,
    borderWidth: 1,
    borderColor: acct.border,
    alignItems: "center",
    justifyContent: "center",
  },
  editText: { color: acct.text, fontSize: 12, fontWeight: "800" },
  tabRow: {
    flexDirection: "row",
    borderBottomWidth: 1,
    borderBottomColor: acct.border,
    marginTop: 10,
  },
  tab: { flex: 1, alignItems: "center", minHeight: 42, justifyContent: "flex-end", gap: 7 },
  tabText: { color: acct.muted, fontSize: 12, fontWeight: "700" },
  tabTextSelected: { color: acct.text },
  tabUnderline: { height: 2, width: "70%", borderRadius: 1, backgroundColor: "transparent" },
  tabUnderlineOn: { backgroundColor: acct.yellow },
  loading: { color: acct.muted, fontSize: 11, textAlign: "center", paddingVertical: 24 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 12, paddingTop: 14 },
  gridCard: {
    width: "47.5%",
    flexGrow: 1,
    backgroundColor: acct.card,
    borderWidth: 1,
    borderColor: acct.border,
    borderRadius: 14,
    padding: 8,
    gap: 5,
  },
  gridTitle: { color: acct.text, fontSize: 12, fontWeight: "600", lineHeight: 16, minHeight: 32 },
  gridPrice: { color: acct.yellow, fontSize: 12, fontWeight: "900" },
  showList: { gap: 10, paddingTop: 14 },
  showRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: acct.card,
    borderWidth: 1,
    borderColor: acct.border,
    borderRadius: 14,
    padding: 10,
  },
  showThumb: { width: 64, borderRadius: 10, overflow: "hidden" },
  showText: { flex: 1, gap: 2 },
  showTitle: { color: acct.text, fontSize: 13, fontWeight: "700" },
  showSub: { color: acct.muted, fontSize: 11, textTransform: "capitalize" },
  chevron: { color: acct.faint, fontSize: 16, fontWeight: "700" },
});
