import { useEffect, useRef, useState } from "react";
import {
  Animated,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

import { colors, radii, spacing } from "../theme";
import { apiRequest } from "../api";
import { useAuth } from "../auth";
import { Avatar } from "./Avatar";
import { ItemImage } from "./ItemImage";
import type { ChatMessage } from "../hooks/useAuctionSocket";

/**
 * Shared immersive live-room chrome (web + native parity): right-side
 * Boost / Clip / Wallet / Shop action rail with a yellow heart,
 * top-right Giveaway pill + panel, left chat overlay, and the compact
 * pinned-product card. All overlays are translucent dark on black;
 * nothing here fakes a payment or a giveaway result.
 */

type RailProps = {
  onMore: () => void;
  onClip: () => void;
  onBoost: () => void;
  onShare: () => void;
  onWallet: () => void;
  onShop: () => void;
  boosted?: boolean;
  /** Boosts sent from this device (local count, labelled in sheet). */
  boostCount?: number;
  /** Real product count for the Shop badge. */
  shopCount?: number;
  shopThumbUrl?: string | null;
  shopThumbTitle?: string;
};

/** Right rail, top to bottom: More, Clip, Boost, Share, Wallet,
 *  Shop (product thumb + count badge). The yellow heart lives
 *  beside the chat input, like the reference layout. */
export function LiveActionRail({
  onMore,
  onClip,
  onBoost,
  onShare,
  onWallet,
  onShop,
  boosted,
  boostCount = 0,
  shopCount,
  shopThumbUrl,
  shopThumbTitle = "Shop",
}: RailProps) {
  const actions = [
    { key: "more", icon: "•••", label: "More", onPress: onMore },
    { key: "clip", icon: "✂️", label: "Clip", onPress: onClip },
    {
      key: "boost",
      icon: "🚀",
      label: boostCount > 0 ? `Boost ${boostCount}` : "Boost",
      onPress: onBoost,
    },
    { key: "share", icon: "↗️", label: "Share", onPress: onShare },
    { key: "wallet", icon: "👛", label: "Wallet", onPress: onWallet },
  ] as const;
  return (
    <View style={styles.rail} pointerEvents="box-none">
      {actions.map((action) => (
        <Pressable
          key={action.key}
          accessibilityRole="button"
          accessibilityLabel={action.label}
          onPress={action.onPress}
          style={({ pressed }) => [
            styles.railButton,
            action.key === "boost" && boosted && styles.railButtonBoosted,
            pressed && styles.pressed,
          ]}
        >
          <Text style={styles.railIcon}>{action.icon}</Text>
          <Text style={styles.railLabel}>{action.label}</Text>
        </Pressable>
      ))}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Shop${shopCount != null ? `, ${shopCount} products` : ""}`}
        onPress={onShop}
        style={({ pressed }) => [styles.shopRailButton, pressed && styles.pressed]}
      >
        <View style={styles.shopThumb}>
          <ItemImage imageUrl={shopThumbUrl} title={shopThumbTitle} height={40} />
        </View>
        {shopCount != null && shopCount > 0 ? (
          <View style={styles.shopBadge}>
            <Text style={styles.shopBadgeText}>{shopCount}</Text>
          </View>
        ) : null}
        <Text style={styles.railLabel}>Shop</Text>
      </Pressable>
    </View>
  );
}

function FloatingHeart({ offsetX }: { offsetX: number }) {
  const progress = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const animation = Animated.timing(progress, {
      toValue: 1,
      duration: 1500,
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [progress]);
  return (
    <Animated.Text
      style={[
        styles.floatingHeart,
        {
          transform: [
            { translateX: offsetX },
            {
              translateY: progress.interpolate({
                inputRange: [0, 1],
                outputRange: [0, -190],
              }),
            },
            {
              scale: progress.interpolate({
                inputRange: [0, 0.25, 1],
                outputRange: [0.7, 1.25, 1],
              }),
            },
          ],
          opacity: progress.interpolate({
            inputRange: [0, 0.15, 0.75, 1],
            outputRange: [0, 1, 1, 0],
          }),
        },
      ]}
    >
      💛
    </Animated.Text>
  );
}

type GiveawayProps = {
  isHost: boolean;
  showLive: boolean;
  busy: boolean;
  lastGiveaway: { title: string; winnerId: string | null } | null;
  message: string;
  /** Real presence pool a winner is picked from; null = unknown. */
  entriesCount?: number | null;
  onRunGiveaway: () => void;
};

/** Top-right Giveaway pill; opens a bottom sheet panel. The seller
 *  button calls the real backend giveaway endpoint (live show +
 *  active viewers required); buyers see the honest state. */
export function GiveawayPill({
  isHost,
  showLive,
  busy,
  lastGiveaway,
  message,
  entriesCount,
  onRunGiveaway,
}: GiveawayProps) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Giveaway"
        onPress={() => setOpen(true)}
        style={({ pressed }) => [styles.giveawayPill, pressed && styles.pressed]}
      >
        <Text style={styles.giveawayPillText}>🎁 Giveaway</Text>
        <Text style={styles.giveawaySub}>
          {lastGiveaway
            ? "Awarded in this show"
            : entriesCount != null
              ? `${entriesCount} ${entriesCount === 1 ? "entry" : "entries"} in the room`
              : "Free item for a viewer"}
        </Text>
      </Pressable>
      {open ? (
        <View style={styles.sheetWrap}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close giveaway panel"
            style={styles.sheetBackdrop}
            onPress={() => setOpen(false)}
          />
          <View style={styles.sheet}>
            <Text style={styles.sheetTitle}>🎁 Giveaway</Text>
            {lastGiveaway ? (
              <Text style={styles.sheetText}>
                Latest: “{lastGiveaway.title}” was awarded to a viewer in
                this show. Watch the chat for the next one.
              </Text>
            ) : (
              <Text style={styles.sheetText}>
                No giveaway has run in this show yet.
                {isHost
                  ? " Run one and a viewer watching live is picked at random and awarded a free item."
                  : " Stay in the room — the seller can start one while the show is live."}
              </Text>
            )}
            {entriesCount != null ? (
              <Text style={styles.sheetText}>
                {entriesCount} {entriesCount === 1 ? "viewer is" : "viewers are"} in
                the room — the winner is picked from viewers watching live.
              </Text>
            ) : null}
            {message ? <Text style={styles.sheetMessage}>{message}</Text> : null}
            {isHost ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Run giveaway now"
                accessibilityState={{ disabled: busy || !showLive }}
                disabled={busy || !showLive}
                onPress={onRunGiveaway}
                style={({ pressed }) => [
                  styles.sheetPrimary,
                  (busy || !showLive) && styles.sheetPrimaryDisabled,
                  pressed && !busy && showLive && styles.pressed,
                ]}
              >
                <Text style={styles.sheetPrimaryText}>
                  {busy
                    ? "Picking a viewer…"
                    : showLive
                      ? "Run giveaway now"
                      : "Start the show to run a giveaway"}
                </Text>
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close"
              onPress={() => setOpen(false)}
              style={({ pressed }) => [styles.sheetClose, pressed && styles.pressed]}
            >
              <Text style={styles.sheetCloseText}>Close</Text>
            </Pressable>
          </View>
        </View>
      ) : null}
    </>
  );
}

export function LiveChatOverlay({ chat }: { chat: ChatMessage[] }) {
  const scrollRef = useRef<ScrollView>(null);
  useEffect(() => {
    scrollRef.current?.scrollToEnd({ animated: true });
  }, [chat.length]);
  return (
    <View style={styles.chatOverlay} pointerEvents="box-none">
      <ScrollView
        ref={scrollRef}
        style={styles.chatScroll}
        contentContainerStyle={styles.chatContent}
        showsVerticalScrollIndicator={false}
      >
        {chat.length === 0 ? (
          <Text style={styles.chatText}>Welcome to the room — say hello 👋</Text>
        ) : null}
        {chat.slice(-30).map((message) =>
          message.system ? (
            <Text key={message.id} style={styles.systemText}>
              {message.text}
            </Text>
          ) : (
            <View key={message.id} style={styles.chatRow}>
              <Avatar name={message.name} avatarUrl={message.avatarUrl} size={22} />
              <Text style={styles.chatText}>
                <Text style={styles.chatName}>{message.name} </Text>
                {message.text}
              </Text>
            </View>
          ),
        )}
      </ScrollView>
    </View>
  );
}

export function LiveChatComposer({
  value,
  onChangeText,
  onSend,
}: {
  value: string;
  onChangeText: (text: string) => void;
  onSend: () => void;
}) {
  const [likeCount, setLikeCount] = useState(0);
  const [hearts, setHearts] = useState<{ id: number; x: number }[]>([]);
  const sendHeart = () => {
    setLikeCount((count) => count + 1);
    const id = Date.now() + Math.random();
    setHearts((existing) => [
      ...existing.slice(-11),
      { id, x: Math.round(Math.random() * 36) - 18 },
    ]);
    setTimeout(
      () => setHearts((existing) => existing.filter((heart) => heart.id !== id)),
      1600,
    );
  };
  return (
    <View style={styles.composer}>
      <TextInput
        value={value}
        onChangeText={onChangeText}
        onSubmitEditing={onSend}
        accessibilityLabel="Chat message"
        placeholder="Say something..."
        placeholderTextColor={colors.liveMuted}
        style={styles.composerInput}
      />
      {value.trim() ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Send chat message"
          onPress={onSend}
          style={({ pressed }) => [styles.composerSend, pressed && styles.pressed]}
        >
          <Text style={styles.composerSendText}>Send</Text>
        </Pressable>
      ) : null}
      <View style={styles.heartWrap}>
        <View pointerEvents="none" style={styles.heartLayer}>
          {hearts.map((heart) => (
            <FloatingHeart key={heart.id} offsetX={heart.x} />
          ))}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Send a yellow heart. ${likeCount} sent by you`}
          onPress={sendHeart}
          style={({ pressed }) => [styles.heartCircle, pressed && styles.pressed]}
        >
          <Text style={styles.heartIcon}>💛</Text>
          {likeCount > 0 ? (
            <Text style={styles.heartCount}>{likeCount}</Text>
          ) : null}
        </Pressable>
      </View>
    </View>
  );
}

type PinnedProps = {
  title: string;
  imageUrl?: string | null;
  priceLabel: string;
  estimateLabel?: string | null;
  timerLabel: string;
  statusLabel: string;
  conditionLabel?: string | null;
  boosted?: boolean;
};

/** Compact pinned-product overlay: thumb, title, price, timer. */
export function PinnedProductOverlay({
  title,
  imageUrl,
  priceLabel,
  estimateLabel,
  timerLabel,
  statusLabel,
  conditionLabel,
  boosted,
}: PinnedProps) {
  return (
    <View style={[styles.pinnedCard, boosted && styles.pinnedCardBoosted]}>
      <View style={styles.pinnedThumb}>
        <ItemImage imageUrl={imageUrl} title={title} height={52} />
      </View>
      <View style={styles.pinnedInfo}>
        <Text style={styles.pinnedStatus}>{statusLabel}</Text>
        <Text numberOfLines={1} style={styles.pinnedTitle}>
          {title}
        </Text>
        <Text numberOfLines={1} style={styles.pinnedMeta}>
          {conditionLabel ? `${conditionLabel} · ` : ""}+ shipping + taxes
        </Text>
      </View>
      <View style={styles.pinnedRight}>
        <Text style={styles.pinnedPrice}>{priceLabel}</Text>
        {estimateLabel ? (
          <Text numberOfLines={1} style={styles.estimateText}>
            {estimateLabel} est.
          </Text>
        ) : null}
        <Text style={styles.pinnedMeta}>est. · {timerLabel}</Text>
      </View>
    </View>
  );
}


/** Yellow Follow pill — real backend follow; followers get
 *  email/SMS when this seller goes live (per their prefs). */
export function FollowPill({
  sellerName,
  sellerId,
}: {
  sellerName: string;
  sellerId?: string;
}) {
  const { accessToken, user } = useAuth();
  const [following, setFollowing] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!sellerId || !accessToken || user?.id === sellerId) return;
    let cancelled = false;
    apiRequest<{ following: boolean }>(`/api/sellers/${sellerId}/follow`, accessToken)
      .then((state) => { if (!cancelled) setFollowing(state.following); })
      .catch(() => { /* old backend: pill stays Follow */ });
    return () => { cancelled = true; };
  }, [sellerId, accessToken, user?.id]);
  const toggle = async () => {
    if (!sellerId || !accessToken || busy) return;
    setBusy(true);
    try {
      const state = await apiRequest<{ following: boolean }>(
        `/api/sellers/${sellerId}/follow`, accessToken, { method: "POST" },
      );
      setFollowing(state.following);
    } catch { /* keep current state on failure */ }
    finally { setBusy(false); }
  };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${following ? "Following" : "Follow"} ${sellerName || "seller"}`}
      accessibilityState={{ selected: following, disabled: busy }}
      disabled={busy}
      onPress={() => void toggle()}
      style={({ pressed }) => [
        styles.followPill,
        following && styles.followPillActive,
        pressed && styles.pressed,
      ]}
    >
      <Text style={[styles.followText, following && styles.followTextActive]}>
        {following ? "Following" : "Follow"}
      </Text>
    </Pressable>
  );
}

/** Watch-time chip: counts time in this room (prototype rewards). */
export function WatchToEarnChip() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setSeconds((value) => value + 1), 1000);
    return () => clearInterval(timer);
  }, []);
  const label = `${Math.floor(seconds / 60)}:${(seconds % 60)
    .toString()
    .padStart(2, "0")}`;
  return (
    <View style={styles.watchChip}>
      <Text style={styles.watchChipText}>◷ Watch to earn · {label}</Text>
    </View>
  );
}

/** Red viewer pill (real presence count; hidden number if unknown). */
export function ViewerCountPill({
  count,
  live,
  onPress,
}: {
  count: number | null;
  live: boolean;
  onPress?: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={
        count != null ? `${count} watching` : live ? "Live now" : "Not live"
      }
      onPress={onPress}
      style={({ pressed }) => [
        styles.viewerPill,
        !live && styles.viewerPillIdle,
        pressed && styles.pressed,
      ]}
    >
      <Text style={styles.viewerPillText}>
        {live ? "● " : ""}
        {count != null ? count : live ? "Live" : "—"} ▾
      </Text>
    </Pressable>
  );
}

/** Centre won overlay with floating yellow hearts. */
export function WonOverlay({
  winnerName,
  winnerAvatarUrl,
  amountLabel,
  estimateLabel,
  onClose,
}: {
  winnerName: string;
  winnerAvatarUrl?: string | null;
  amountLabel: string;
  estimateLabel?: string | null;
  onClose: () => void;
}) {
  const scale = useRef(new Animated.Value(0.7)).current;
  useEffect(() => {
    const animation = Animated.spring(scale, {
      toValue: 1,
      friction: 5,
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [scale]);
  return (
    <View style={styles.wonWrap} pointerEvents="box-none">
      <Animated.View style={[styles.wonCard, { transform: [{ scale }] }]}>
        <View style={styles.wonHearts} pointerEvents="none">
          <Text style={styles.wonHeart}>💛</Text>
          <Text style={[styles.wonHeart, styles.wonHeartBig]}>💛</Text>
          <Text style={styles.wonHeart}>💛</Text>
        </View>
        <View style={styles.wonAvatarWrap}>
          <Avatar name={winnerName} avatarUrl={winnerAvatarUrl} size={50} />
        </View>
        <Text numberOfLines={1} style={styles.wonName}>
          {winnerName}
        </Text>
        <Text style={styles.wonText}>Won the auction!</Text>
        <Text style={styles.wonAmount}>{amountLabel}</Text>
        {estimateLabel ? (
          <Text numberOfLines={1} style={styles.estimateText}>
            {estimateLabel} est.
          </Text>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close winner celebration"
          onPress={onClose}
          style={({ pressed }) => [styles.wonClose, pressed && styles.pressed]}
        >
          <Text style={styles.wonCloseText}>Keep watching</Text>
        </Pressable>
      </Animated.View>
    </View>
  );
}

export type LiveBidBarState =
  | "loading"
  | "host"
  | "awaiting"
  | "live"
  | "ended"
  | "showEnded";

/**
 * Bottom bid row: winning line, dark Custom button, big yellow
 * Bid ₹X » button. Awaiting Next Item / ended states keep the same
 * footprint so the room never jumps.
 */
export function LiveBidBar({
  state,
  winningLine,
  bidLabel,
  estimateLabel,
  endedLabel,
  onBid,
  onCustom,
}: {
  state: LiveBidBarState;
  winningLine?: string | null;
  bidLabel: string;
  estimateLabel?: string | null;
  endedLabel: string;
  onBid: () => void;
  onCustom: () => void;
}) {
  return (
    <View style={styles.bidBarWrap}>
      {winningLine ? (
        <Text numberOfLines={1} style={styles.winningLine}>
          {winningLine}
        </Text>
      ) : null}
      {state === "loading" ? (
        <Text style={styles.bidNote}>Loading room…</Text>
      ) : state === "host" ? (
        <Text style={styles.bidNote}>You are hosting — pin lots from Shop</Text>
      ) : state === "awaiting" ? (
        <View style={styles.awaitingBar}>
          <Text style={styles.awaitingText}>Awaiting Next Item</Text>
        </View>
      ) : state === "ended" || state === "showEnded" ? (
        <View style={styles.awaitingBar}>
          <Text numberOfLines={1} style={styles.awaitingText}>
            {endedLabel}
          </Text>
        </View>
      ) : (
        <View style={styles.bidRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Custom bid amount"
            onPress={onCustom}
            style={({ pressed }) => [styles.customButton, pressed && styles.pressed]}
          >
            <Text style={styles.customButtonText}>Custom</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={bidLabel}
            onPress={onBid}
            style={({ pressed }) => [styles.bigBidButton, pressed && styles.pressed]}
          >
            <Text numberOfLines={1} style={styles.bigBidText}>
              {bidLabel} »
            </Text>
            {estimateLabel ? (
              <Text numberOfLines={1} style={styles.bidEstimate}>
                {estimateLabel} est. · settles in ₹
              </Text>
            ) : null}
          </Pressable>
        </View>
      )}
    </View>
  );
}

/** Layered translucent bands faking a bottom dark gradient. */
export function LiveBottomGradient() {
  return (
    <View pointerEvents="none" style={styles.gradient}>
      <View style={[styles.gradientBand, { opacity: 0.18 }]} />
      <View style={[styles.gradientBand, { opacity: 0.38 }]} />
      <View style={[styles.gradientBand, { opacity: 0.62 }]} />
      <View style={[styles.gradientBand, { opacity: 0.88 }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  estimateText: { color: colors.liveMuted, fontSize: 10, lineHeight: 13 },
  bidEstimate: { color: colors.onYellow, fontSize: 10, lineHeight: 12, opacity: 0.75 },
  pressed: { opacity: 0.72 },
  rail: {
    position: "absolute",
    right: spacing.sm + 2,
    bottom: 84,
    alignItems: "center",
    gap: 6,
    zIndex: 20,
  },
  heartWrap: { alignItems: "center", justifyContent: "center" },
  heartLayer: {
    position: "absolute",
    bottom: 52,
    right: 2,
    width: 44,
    height: 210,
    alignItems: "center",
    zIndex: 30,
  },
  heartCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.brandYellow,
    alignItems: "center",
    justifyContent: "center",
  },
  heartCount: {
    color: colors.onYellow,
    fontSize: 10,
    fontWeight: "700",
    lineHeight: 12,
    marginTop: -4,
  },
  floatingHeart: { position: "absolute", bottom: 0, fontSize: 18 },
  heartButton: {
    width: 44,
    minHeight: 44,
    borderRadius: 22,
    backgroundColor: colors.liveOverlay,
    borderWidth: 1,
    borderColor: colors.heartYellow,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 4,
  },
  heartIcon: { fontSize: 16, lineHeight: 26 },
  railButton: {
    width: 44,
    minHeight: 42,
    borderRadius: 22,
    backgroundColor: colors.liveOverlay,
    borderWidth: 1,
    borderColor: colors.liveBorder,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 4,
  },
  railButtonBoosted: { borderColor: colors.heartYellow, borderWidth: 2 },
  railIcon: { fontSize: 15, lineHeight: 24 },
  railLabel: {
    color: colors.liveText,
    fontSize: 10,
    fontWeight: "700",
    lineHeight: 12,
  },
  giveawayPill: {
    position: "absolute",
    top: 56,
    right: spacing.md,
    minHeight: 38,
    borderRadius: radii.pill,
    backgroundColor: "rgba(0,0,0,.78)",
    borderWidth: 1,
    borderColor: "rgba(255,212,0,.55)",
    shadowColor: "#000000",
    shadowOpacity: 0.45,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 6,
    alignItems: "flex-end",
    justifyContent: "center",
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    zIndex: 20,
  },
  giveawayPillText: { color: colors.heartYellow, fontSize: 12, fontWeight: "700" },
  giveawaySub: { color: colors.liveMuted, fontSize: 10, fontWeight: "700" },
  sheetWrap: {
    position: "absolute",
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    zIndex: 60,
    justifyContent: "flex-end",
  },
  sheetBackdrop: {
    position: "absolute",
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    backgroundColor: "rgba(0,0,0,.55)",
  },
  sheet: {
    backgroundColor: colors.liveSurface,
    borderTopLeftRadius: radii.xl,
    borderTopRightRadius: radii.xl,
    borderWidth: 1,
    borderColor: colors.liveBorder,
    padding: spacing.lg,
    gap: spacing.md,
  },
  sheetTitle: { color: colors.liveText, fontSize: 13, fontWeight: "700" },
  sheetText: { color: colors.liveMuted, fontSize: 12, lineHeight: 20 },
  sheetMessage: { color: colors.heartYellow, fontSize: 12, fontWeight: "700", lineHeight: 18 },
  sheetPrimary: {
    minHeight: 52,
    borderRadius: radii.pill,
    backgroundColor: colors.yellow,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.lg,
  },
  sheetPrimaryDisabled: { backgroundColor: colors.liveOverlaySoft, opacity: 0.75 },
  sheetPrimaryText: { color: colors.onYellow, fontSize: 12, fontWeight: "700", textAlign: "center" },
  sheetClose: {
    minHeight: 48,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.liveBorder,
    alignItems: "center",
    justifyContent: "center",
  },
  sheetCloseText: { color: colors.liveText, fontWeight: "700" },
  chatOverlay: {
    position: "absolute",
    left: spacing.md,
    bottom: 118,
    width: "56%",
    maxWidth: 232,
    zIndex: 15,
  },
  chatScroll: { maxHeight: 132 },
  chatContent: { gap: 6, paddingVertical: 2 },
  // Transparent chat (user request): no bubble/yellow background at
  // all — white text with a soft shadow straight over the stage,
  // avatar + name + message inline like the reference.
  chatText: {
    color: colors.liveText,
    fontSize: 12,
    lineHeight: 17,
    flexShrink: 1,
    textShadowColor: "rgba(0,0,0,.85)",
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  chatName: { color: colors.heartYellow, fontWeight: "700" },
  systemText: {
    color: colors.heartYellow,
    fontSize: 11,
    fontWeight: "700",
    lineHeight: 16,
    textShadowColor: "rgba(0,0,0,.85)",
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  composer: {
    flexDirection: "row",
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    backgroundColor: colors.liveBackground,
  },
  composerInput: {
    flex: 1,
    minWidth: 0,
    minHeight: 40,
    borderRadius: radii.pill,
    paddingHorizontal: 13,
    color: colors.liveText,
    backgroundColor: colors.liveSurface,
    borderWidth: 1,
    borderColor: colors.liveBorder,
    fontSize: 12,
  },
  composerSend: {
    minWidth: 60,
    minHeight: 40,
    borderRadius: radii.pill,
    backgroundColor: colors.yellow,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.md,
  },
  composerSendText: { color: colors.onYellow, fontWeight: "700" },
  pinnedCard: {
    position: "absolute",
    left: spacing.md,
    right: 64,
    bottom: spacing.md,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm + 2,
    backgroundColor: colors.liveOverlay,
    borderWidth: 1,
    borderColor: colors.liveBorder,
    borderRadius: radii.lg,
    padding: spacing.sm,
    zIndex: 16,
  },
  pinnedCardBoosted: { borderColor: colors.heartYellow, borderWidth: 2 },
  pinnedThumb: { width: 42, height: 42, borderRadius: radii.md, overflow: "hidden" },
  pinnedInfo: { flex: 1, minWidth: 0, gap: 1 },
  pinnedStatus: {
    color: colors.heartYellow,
    fontSize: 10,
    fontWeight: "700",
    letterSpacing: 1.2,
  },
  pinnedTitle: { color: colors.liveText, fontSize: 12, fontWeight: "700" },
  pinnedPrice: { color: colors.liveMuted, fontSize: 11, fontWeight: "700" },
  gradient: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    height: 170,
    zIndex: 5,
  },
  gradientBand: { flex: 1, backgroundColor: "#000000" },
  shopRailButton: {
    width: 44,
    minHeight: 48,
    borderRadius: radii.md,
    backgroundColor: colors.liveOverlay,
    borderWidth: 1,
    borderColor: colors.liveBorder,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 4,
    gap: 2,
  },
  shopThumb: { width: 30, height: 26, borderRadius: radii.sm, overflow: "hidden" },
  shopBadge: {
    position: "absolute",
    top: 2,
    right: 2,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: colors.live,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 4,
    zIndex: 2,
  },
  shopBadgeText: { color: colors.onAccent, fontSize: 10, fontWeight: "700" },
  chatRow: { flexDirection: "row", alignItems: "flex-start", gap: 6, maxWidth: "100%" },
  chatAvatar: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: colors.shopPink,
    alignItems: "center",
    justifyContent: "center",
  },
  chatAvatarText: { color: colors.onAccent, fontSize: 11, fontWeight: "700" },
  pinnedRight: { alignItems: "flex-end", gap: 1 },
  pinnedMeta: { color: colors.liveMuted, fontSize: 11, fontWeight: "700" },
  followPill: {
    minHeight: 36,
    borderRadius: radii.pill,
    backgroundColor: colors.brandYellow,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 14,
  },
  followPillActive: { backgroundColor: colors.liveOverlay, borderWidth: 1, borderColor: colors.brandYellow },
  followText: { color: colors.onYellow, fontSize: 11, fontWeight: "700" },
  followTextActive: { color: colors.brandYellow },
  watchChip: {
    alignSelf: "flex-start",
    backgroundColor: colors.liveOverlay,
    borderWidth: 1,
    borderColor: colors.liveBorder,
    borderRadius: radii.pill,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  watchChipText: { color: colors.liveText, fontSize: 11, fontWeight: "700" },
  viewerPill: {
    position: "absolute",
    top: spacing.md,
    right: spacing.md,
    minHeight: 40,
    borderRadius: radii.pill,
    backgroundColor: colors.live,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 12,
    zIndex: 21,
  },
  viewerPillIdle: { backgroundColor: colors.liveOverlay, borderWidth: 1, borderColor: colors.liveBorder },
  viewerPillText: { color: colors.onAccent, fontSize: 11, fontWeight: "700" },
  wonWrap: {
    position: "absolute",
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    alignItems: "center",
    justifyContent: "center",
    zIndex: 55,
  },
  wonCard: {
    alignItems: "center",
    gap: 4,
    backgroundColor: "rgba(10,10,12,.88)",
    borderWidth: 1,
    borderColor: colors.brandYellow,
    borderRadius: radii.xl,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.lg,
    maxWidth: "82%",
  },
  wonHearts: { flexDirection: "row", gap: spacing.md, alignItems: "flex-end" },
  wonHeart: { fontSize: 16 },
  wonHeartBig: { fontSize: 26 },
  wonAvatarWrap: { marginTop: spacing.sm },
  wonName: { color: colors.liveText, fontSize: 14, fontWeight: "700", maxWidth: 240 },
  wonText: { color: colors.brandYellow, fontSize: 12, fontWeight: "700" },
  wonAmount: { color: colors.liveMuted, fontSize: 12, fontWeight: "700" },
  wonClose: {
    minHeight: 44,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.liveBorder,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.lg,
    marginTop: spacing.sm,
  },
  wonCloseText: { color: colors.liveText, fontSize: 12, fontWeight: "700" },
  bidBarWrap: { gap: 6 },
  winningLine: {
    color: colors.brandYellow,
    fontSize: 11,
    fontWeight: "700",
    textAlign: "center",
  },
  bidNote: { color: colors.liveMuted, fontWeight: "700", fontSize: 12, textAlign: "center", paddingVertical: 10 },
  awaitingBar: {
    minHeight: 46,
    borderRadius: radii.pill,
    backgroundColor: colors.liveSurface,
    borderWidth: 1,
    borderColor: colors.liveBorder,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.lg,
  },
  awaitingText: { color: colors.liveMuted, fontSize: 12, fontWeight: "700", textAlign: "center" },
  bidRow: { flexDirection: "row", gap: spacing.sm },
  customButton: {
    minHeight: 46,
    borderRadius: radii.pill,
    backgroundColor: colors.liveSurface,
    borderWidth: 1,
    borderColor: colors.liveBorder,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.lg,
  },
  customButtonText: { color: colors.liveText, fontSize: 12, fontWeight: "700" },
  bigBidButton: {
    flex: 1,
    minHeight: 46,
    borderRadius: radii.pill,
    backgroundColor: colors.yellow,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.lg,
  },
  bigBidText: { color: colors.onYellow, fontSize: 13, fontWeight: "700" },
});
