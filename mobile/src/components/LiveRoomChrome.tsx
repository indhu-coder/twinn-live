import { useEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  Animated,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

import { colors, radii, spacing, themedStyles } from "../theme";
import { apiRequest } from "../api";
import { useAuth } from "../auth";
import { Avatar } from "./Avatar";
import { ItemImage } from "./ItemImage";
import { WatchProductVideo } from "./WatchProductVideo";
import type { ChatMessage } from "../hooks/useAuctionSocket";
import { ButtonLoader } from "./ShopOnLoader";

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
  /** Real share count badge; omitted when unknown (never faked). */
  shareCount?: number;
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
  shareCount,
}: RailProps) {
  const actions = [
    { key: "more", icon: "···", label: "More", onPress: onMore },
    { key: "clip", icon: "🎬", label: "Clip", onPress: onClip },
    {
      key: "boost",
      icon: "⬆",
      label: boostCount > 0 ? `Boost ${boostCount}` : "Boost",
      onPress: onBoost,
    },
    { key: "share", icon: "⇪", label: "Share", onPress: onShare },
    { key: "wallet", icon: "▭", label: "Wallet", onPress: onWallet },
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
          {action.key === "share" && shareCount != null && shareCount > 0 ? (
            <View style={styles.railBadge}>
              <Text style={styles.railBadgeText}>{shareCount}</Text>
            </View>
          ) : null}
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
          <ItemImage imageUrl={shopThumbUrl} title={shopThumbTitle} height={34} />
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
            {
              translateY: progress.interpolate({
                inputRange: [0, 1],
                outputRange: [0, -270],
              }),
            },
            {
              translateX: progress.interpolate({
                inputRange: [0, 0.5, 1],
                outputRange: [offsetX, offsetX - 10, offsetX + 6],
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
      ♥
    </Animated.Text>
  );
}

type GiveawayProps = {
  isHost: boolean;
  showLive: boolean;
  busy: boolean;
  lastGiveaway: { title: string; winnerId: string | null; winnerName?: string | null } | null;
  /** Next prepared giveaway listing's prize title, when one exists. */
  prizeTitle?: string | null;
  prizeFollowersOnly?: boolean;
  /** Winner label for the latest awarded giveaway, when known. */
  winnerName?: string | null;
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
  prizeTitle,
  prizeFollowersOnly = false,
  winnerName,
  message,
  entriesCount,
  onRunGiveaway,
}: GiveawayProps) {
  const shownWinner = winnerName ?? lastGiveaway?.winnerName ?? null;
  const [open, setOpen] = useState(false);
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Giveaway"
        onPress={() => setOpen(true)}
        style={({ pressed }) => [styles.giveawayPill, pressed && styles.pressed]}
      >
        <Text numberOfLines={1} style={styles.giveawayPillText}>
          Giveaway{lastGiveaway && !prizeTitle ? " ✓" : ""}
        </Text>
        {prizeTitle ? (
          <Text numberOfLines={1} style={styles.giveawaySub}>
            🎁 {prizeTitle}
          </Text>
        ) : shownWinner ? (
          <Text numberOfLines={1} style={styles.giveawaySub}>
            Won by {shownWinner}
          </Text>
        ) : null}
        <View style={styles.giveawayEntriesRow}>
          <Text style={styles.giveawayGift}>🎁</Text>
          <View>
            <Text style={styles.giveawayCount}>
              {entriesCount != null ? entriesCount : "—"}
            </Text>
            <Text style={styles.giveawaySub}>Entries</Text>
          </View>
        </View>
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
            {prizeTitle ? (
              <Text style={styles.sheetText}>
                Prize: “{prizeTitle}”
                {prizeFollowersOnly ? " · followers only" : ""}.{" "}
                {isHost
                  ? "Run it and a viewer watching live is picked at random."
                  : "Stay in the room — the seller can award it while the show is live."}
              </Text>
            ) : null}
            {lastGiveaway ? (
              <Text style={styles.sheetText}>
                Latest: “{lastGiveaway.title}” was awarded
                {shownWinner ? ` to ${shownWinner}` : " to a viewer in this show"}.
                {prizeTitle ? "" : " Watch the chat for the next one."}
              </Text>
            ) : prizeTitle ? null : (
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
                      ? prizeTitle
                        ? `Run giveaway: ${prizeTitle}`
                        : "Run giveaway now"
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

function ChatBubbleRow({
  message,
  highlighted,
}: {
  message: ChatMessage;
  highlighted: boolean;
}) {
  const anim = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const a = Animated.timing(anim, {
      toValue: 1,
      duration: 260,
      useNativeDriver: true,
    });
    a.start();
    return () => a.stop();
  }, [anim]);
  return (
    <Animated.View
      style={[
        styles.chatBubbleRow,
        highlighted && styles.chatBubbleHighlighted,
        {
          opacity: anim,
          transform: [
            {
              translateX: anim.interpolate({
                inputRange: [0, 1],
                outputRange: [-14, 0],
              }),
            },
          ],
        },
      ]}
    >
      <Avatar name={message.name} avatarUrl={message.avatarUrl} size={26} />
      <View style={styles.chatBubbleText}>
        <Text numberOfLines={1} style={styles.chatBubbleName}>
          {message.name}
          {highlighted ? "  ·  AI answering" : ""}
        </Text>
        <Text numberOfLines={2} style={styles.chatBubbleMessage}>
          {message.text}
        </Text>
      </View>
    </Animated.View>
  );
}

export function LiveChatOverlay({
  chat,
  compact = false,
  bubbles = false,
  highlightName,
  highlightText,
}: {
  chat: ChatMessage[];
  compact?: boolean;
  /** Sample-video style: dark bubbles bottom-left, max 4. */
  bubbles?: boolean;
  highlightName?: string | null;
  highlightText?: string | null;
}) {
  const scrollRef = useRef<ScrollView>(null);
  useEffect(() => {
    scrollRef.current?.scrollToEnd({ animated: true });
  }, [chat.length]);
  if (bubbles) {
    const visible = chat
      .filter(
        (message, index, all) =>
          !message.system ||
          !all.slice(index + 1).some((m) => m.system && m.text === message.text),
      )
      .slice(-4);
    return (
      <View style={styles.chatBubbles} pointerEvents="none">
        {visible.length === 0 ? (
          <View style={styles.chatBubbleRow}>
            <Text style={styles.chatBubbleMessage}>
              Welcome to the room — say hello 👋
            </Text>
          </View>
        ) : null}
        {visible.map((message) =>
          message.system ? (
            <Text key={message.id} numberOfLines={1} style={styles.systemText}>
              {message.text}
            </Text>
          ) : (
            <ChatBubbleRow
              key={message.id}
              message={message}
              highlighted={Boolean(
                highlightText &&
                  message.name === highlightName &&
                  message.text === highlightText,
              )}
            />
          ),
        )}
      </View>
    );
  }
  return (
    // Display-only: pointerEvents none so mouse wheel / touch swipe
    // over chat scrolls the vertical feed to the next show.
    <View style={styles.chatOverlay} pointerEvents="none">
      <ScrollView
        ref={scrollRef}
        style={[styles.chatScroll, compact && styles.chatScrollCompact]}
        contentContainerStyle={styles.chatContent}
        showsVerticalScrollIndicator={false}
      >
        {chat.length === 0 ? (
          <Text style={styles.chatText}>Welcome to the room — say hello 👋</Text>
        ) : null}
        {chat
          .filter((message, index, all) =>
            !message.system ||
            !all.slice(index + 1).some((m) => m.system && m.text === message.text),
          )
          .slice(-12)
          .map((message) =>
          message.system ? (
            <Text key={message.id} numberOfLines={1} style={styles.systemText}>
              {message.text}
            </Text>
          ) : (
            <View key={message.id} style={styles.chatRow}>
              <Avatar name={message.name} avatarUrl={message.avatarUrl} size={30} />
              <View style={styles.chatBubbleText}>
                <Text numberOfLines={1} style={styles.chatName}>{message.name}</Text>
                <Text numberOfLines={2} style={styles.chatText}>{message.text}</Text>
              </View>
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
  speakerMuted,
  onToggleSpeaker,
}: {
  value: string;
  onChangeText: (text: string) => void;
  onSend: () => void;
  /** Avatar voice toggle, shown only in AI Avatar mode. */
  speakerMuted?: boolean;
  onToggleSpeaker?: () => void;
}) {
  const [likeCount, setLikeCount] = useState(0);
  const [hearts, setHearts] = useState<{ id: number; x: number }[]>([]);
  const [reduceMotion, setReduceMotion] = useState(false);
  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => {
        if (alive) setReduceMotion(Boolean(enabled));
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  const sendHeart = () => {
    setLikeCount((count) => count + 1);
    if (reduceMotion) return;
    const id = Date.now() + Math.random();
    setHearts((existing) => [
      ...existing.slice(-11),
      { id, x: Math.round(Math.random() * 24) - 12 },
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
      {onToggleSpeaker ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={speakerMuted ? "Turn avatar voice on" : "Mute avatar voice"}
          accessibilityState={{ selected: Boolean(speakerMuted) }}
          onPress={onToggleSpeaker}
          style={({ pressed }) => [styles.speakerCircle, pressed && styles.pressed]}
        >
          <Text style={styles.speakerIcon}>{speakerMuted ? "🔇" : "🔊"}</Text>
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
          <Text style={styles.heartIcon}>♥</Text>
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
  youtubeUrl?: string | null;
  /** Sample-video white product card with a real action button. */
  sampleCard?: boolean;
  actionLabel?: string;
  onAction?: () => void;
  actionDisabled?: boolean;
  secondaryLabel?: string;
  onSecondary?: () => void;
};

/** Compact pinned-product overlay: thumb, title, price, timer. */
export function PinnedProductOverlay({
  title,
  imageUrl,
  priceLabel,
  estimateLabel,
  timerLabel,
  statusLabel,
  conditionLabel: _conditionLabel,
  boosted,
  youtubeUrl,
  sampleCard,
  actionLabel,
  onAction,
  actionDisabled,
  secondaryLabel,
  onSecondary,
}: PinnedProps) {
  if (sampleCard) {
    return (
      <View style={{ gap: 6 }}>
        <View style={styles.sampleCard}>
          <View style={styles.sampleThumb}>
            <ItemImage imageUrl={imageUrl} title={title} height={62} />
          </View>
          <View style={styles.sampleInfo}>
            <Text numberOfLines={2} style={styles.sampleTitle}>
              {title}
            </Text>
            <View style={styles.samplePriceRow}>
              <Text style={styles.samplePrice}>{priceLabel}</Text>
              {timerLabel ? (
                <Text style={styles.sampleTimer}>{timerLabel}</Text>
              ) : null}
            </View>
            <View style={styles.sampleChip}>
              <Text style={styles.sampleChipText}>
                {statusLabel} · + shipping + taxes
              </Text>
            </View>
          </View>
          <View style={styles.sampleActions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={actionLabel ?? "Buy Now"}
              accessibilityState={{ disabled: Boolean(actionDisabled) }}
              disabled={actionDisabled}
              onPress={onAction}
              style={({ pressed }) => [
                styles.sampleAction,
                actionDisabled && styles.sampleActionDisabled,
                pressed && styles.pressed,
              ]}
            >
              <Text style={styles.sampleActionText}>{actionLabel ?? "Buy Now"}</Text>
            </Pressable>
            {secondaryLabel && onSecondary ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={secondaryLabel}
                onPress={onSecondary}
                style={({ pressed }) => [styles.sampleSecondary, pressed && styles.pressed]}
              >
                <Text style={styles.sampleSecondaryText}>{secondaryLabel}</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
        {youtubeUrl ? <WatchProductVideo youtubeUrl={youtubeUrl} compact /> : null}
      </View>
    );
  }
  return (
    <View style={{ gap: 6 }}>
    <View style={[styles.pinnedCard, boosted && styles.pinnedCardBoosted]}>
      <View style={styles.pinnedThumb}>
        <ItemImage imageUrl={imageUrl} title={title} height={54} />
      </View>
      <View style={styles.pinnedInfo}>
        {statusLabel !== "PINNED ITEM" ? (
          <Text style={styles.pinnedStatus}>{statusLabel}</Text>
        ) : null}
        <Text numberOfLines={1} style={styles.pinnedTitle}>
          {title}
        </Text>
        <View style={styles.shippingChip}>
          <Text style={styles.shippingChipText}>+ shipping + taxes</Text>
        </View>
      </View>
      <View style={styles.pinnedRight}>
        <Text style={styles.pinnedPrice}>{priceLabel}</Text>
        {estimateLabel ? (
          <Text numberOfLines={1} style={styles.estimateText}>
            est. {estimateLabel}
          </Text>
        ) : null}
        <Text style={styles.pinnedTimer}>{timerLabel}</Text>
      </View>
    </View>
    {youtubeUrl ? <WatchProductVideo youtubeUrl={youtubeUrl} compact /> : null}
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
      <View style={styles.watchCoin}>
        <Text style={styles.watchCoinText}>◉</Text>
      </View>
      <Text style={styles.watchChipText}>Watch to earn</Text>
      <Text style={styles.watchTimer}>{label}</Text>
      <View style={styles.watchProgressTrack}>
        <View
          style={[styles.watchProgressFill, { width: `${((seconds % 60) / 60) * 100}%` }]}
        />
      </View>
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
      <View style={styles.viewerLiveIcon}>
        <Text style={styles.viewerLiveIconText}>((•))</Text>
      </View>
      <Text style={styles.viewerPillText}>
        {count != null ? count : live ? "Live" : "—"}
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

/** Winning line above the pinned row: avatar + name + yellow word. */
export function WinningLine({
  name,
  avatarUrl,
}: {
  name: string;
  avatarUrl?: string | null;
}) {
  return (
    <View style={styles.winningRow}>
      <Avatar name={name} avatarUrl={avatarUrl} size={18} />
      <Text numberOfLines={1} style={styles.winningLine}>
        {name} is <Text style={styles.winningWord}>winning!</Text>
      </Text>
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
  winningName,
  winningAvatarUrl,
  bidLabel,
  estimateLabel,
  endedLabel,
  onBid,
  onCustom,
}: {
  state: LiveBidBarState;
  winningLine?: string | null;
  winningName?: string | null;
  winningAvatarUrl?: string | null;
  bidLabel: string;
  estimateLabel?: string | null;
  endedLabel: string;
  onBid: () => void;
  onCustom: () => void;
}) {
  const [sending, setSending] = useState(false);
  useEffect(() => setSending(false), [bidLabel, state]);
  useEffect(() => {
    if (!sending) return;
    const timer = setTimeout(() => setSending(false), 4000);
    return () => clearTimeout(timer);
  }, [sending]);
  return (
    <View style={styles.bidBarWrap}>
      {winningName ? (
        <View style={styles.winningRow}>
          <Avatar name={winningName} avatarUrl={winningAvatarUrl} size={18} />
          <Text numberOfLines={1} style={styles.winningLine}>
            {winningName} is <Text style={styles.winningWord}>winning!</Text>
          </Text>
        </View>
      ) : winningLine ? (
        <Text numberOfLines={1} style={styles.winningLine}>
          {winningLine}
        </Text>
      ) : null}
      {state === "loading" ? (
        <Text style={styles.bidNote}>Loading room…</Text>
      ) : state === "host" ? null : state === "awaiting" ? (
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
            accessibilityLabel={sending ? "Sending bid" : bidLabel}
            accessibilityState={{ disabled: sending, busy: sending }}
            disabled={sending}
            onPress={() => {
              setSending(true);
              onBid();
            }}
            style={({ pressed }) => [
              styles.bigBidButton,
              sending && styles.bidSending,
              pressed && styles.pressed,
            ]}
          >
            {sending ? <ButtonLoader color={colors.onYellow} /> : null}
            <Text numberOfLines={1} style={styles.bigBidText}>
              {sending ? "Sending bid…" : bidLabel}{" "}
              {!sending ? <Text style={styles.bigBidArrows}>»</Text> : null}
            </Text>
            {estimateLabel ? (
              <Text numberOfLines={1} style={styles.bidEstimate}>
                est. {estimateLabel} · settles in ₹
              </Text>
            ) : null}
          </Pressable>
        </View>
      )}
    </View>
  );
}

/** Layered translucent bands faking a bottom dark gradient. */
export function LiveTopGradient() {
  return (
    <View pointerEvents="none" style={styles.topGradient}>
      <View style={[styles.gradientBand, { opacity: 0.66 }]} />
      <View style={[styles.gradientBand, { opacity: 0.38 }]} />
      <View style={[styles.gradientBand, { opacity: 0.18 }]} />
      <View style={[styles.gradientBand, { opacity: 0.06 }]} />
    </View>
  );
}

export function LiveBottomGradient() {
  return (
    <View pointerEvents="none" style={styles.gradient}>
      <View style={[styles.gradientBand, { opacity: 0.06 }]} />
      <View style={[styles.gradientBand, { opacity: 0.18 }]} />
      <View style={[styles.gradientBand, { opacity: 0.38 }]} />
      <View style={[styles.gradientBand, { opacity: 0.66 }]} />
    </View>
  );
}

const styles = themedStyles(() => StyleSheet.create({
  estimateText: { color: "rgba(255,255,255,.72)", fontSize: 10, lineHeight: 12, textShadowColor: "rgba(0,0,0,.85)", textShadowRadius: 3 },
  bidEstimate: { color: colors.onYellow, fontSize: 10, lineHeight: 12, opacity: 0.75 },
  pressed: { opacity: 0.72 },
  // Rail zone (2026-12-22 correction): reference proportions —
  // starts ~42% down the page (middle-to-lower right), NOT upper.
  // bottom:314 anchoring pushed it into the top third. Compact
  // (~232px tall) so Shop ends above Bid; chat/pinned/composer
  // reserve the right 58-60px column, so no collisions.
  rail: { position: "absolute", right: 6, top: "42%", width: 52, alignItems: "center", gap: 3, zIndex: 20 },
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
  heartCircle: { width: 42, height: 42, borderRadius: 21, backgroundColor: "rgba(0,0,0,.16)", borderWidth: 1, borderColor: "rgba(255,255,255,.55)", alignItems: "center", justifyContent: "center" },
  heartCount: { color: colors.heartYellow, fontSize: 9, fontWeight: "700", lineHeight: 10, marginTop: -5 },
  floatingHeart: { position: "absolute", bottom: 0, fontSize: 22, color: "#ff4d6d", textShadowColor: "rgba(255,255,255,.9)", textShadowRadius: 2 },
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
  heartIcon: { color: colors.heartYellow, fontSize: 20, lineHeight: 23, textShadowColor: "rgba(0,0,0,.6)", textShadowRadius: 3 },
  railButton: { width: 52, minHeight: 32, alignItems: "center", justifyContent: "center", backgroundColor: "transparent" },
  railButtonBoosted: { opacity: 1 },
  railIcon: { color: colors.liveText, fontSize: 20, lineHeight: 22, fontWeight: "300", textShadowColor: "rgba(0,0,0,.85)", textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 4 },
  railLabel: { color: colors.liveText, fontSize: 10, fontWeight: "600", lineHeight: 12, textShadowColor: "rgba(0,0,0,.9)", textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 4 },
  railBadge: { position: "absolute", top: -2, right: 2, minWidth: 20, height: 17, borderRadius: 9, backgroundColor: "#ffffff", alignItems: "center", justifyContent: "center", paddingHorizontal: 4, zIndex: 2 },
  railBadgeText: { color: "#111111", fontSize: 10, fontWeight: "800" },
  giveawayPill: { position: "absolute", top: 60, right: 0, width: 105, borderTopLeftRadius: 12, borderBottomLeftRadius: 12, backgroundColor: "rgba(18,18,20,.45)", paddingLeft: 12, paddingRight: 8, paddingVertical: 8, zIndex: 20 },
  giveawayPillText: { color: colors.liveText, fontSize: 13, fontWeight: "800", textShadowColor: "rgba(0,0,0,.7)", textShadowRadius: 3 },
  giveawaySub: { color: "rgba(255,255,255,.78)", fontSize: 9, lineHeight: 11 },
  giveawayEntriesRow: { flexDirection: "row", alignItems: "center", gap: 7, marginTop: 3 },
  giveawayGift: { fontSize: 16 },
  giveawayCount: { color: colors.liveText, fontSize: 13, fontWeight: "800", lineHeight: 15 },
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
  // Chat zone: IN FLOW inside the bottom stack, directly above the
  // composer. It can never overlap the composer/pinned/bid rows or
  // any message list, whatever the stack height. Transparent, left,
  // fixed max height, newest at the bottom.
  chatOverlay: { alignSelf: "flex-start", width: "70%", maxWidth: 260, zIndex: 15 },
  chatScroll: { maxHeight: 88 },
  chatScrollCompact: { maxHeight: 46 },
  chatContent: { gap: 5, paddingVertical: 2, flexGrow: 1, justifyContent: "flex-end" },
  // Transparent chat (user request): no bubble/yellow background at
  // all — white text with a soft shadow straight over the stage,
  // avatar + name + message inline like the reference.
  chatText: { color: colors.liveText, fontSize: 12, fontWeight: "700", lineHeight: 15, flexShrink: 1, textShadowColor: "rgba(0,0,0,.9)", textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 4 },
  chatName: { color: "rgba(255,255,255,.66)", fontSize: 10, lineHeight: 12, textShadowColor: "rgba(0,0,0,.9)", textShadowRadius: 4 },
  chatBubbleText: { flexShrink: 1, minWidth: 0 },
  systemText: {
    color: colors.heartYellow,
    fontSize: 11,
    fontWeight: "700",
    lineHeight: 16,
    textShadowColor: "rgba(0,0,0,.85)",
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  composer: { flexDirection: "row", alignItems: "center", gap: 8, paddingRight: 58, backgroundColor: "transparent" },
  composerInput: { flex: 1, minWidth: 0, height: 42, borderRadius: radii.pill, paddingHorizontal: 14, color: colors.liveText, backgroundColor: "rgba(0,0,0,.16)", borderWidth: 1, borderColor: "rgba(255,255,255,.52)", fontSize: 12 },
  composerSend: { minWidth: 52, height: 42, borderRadius: radii.pill, backgroundColor: colors.yellow, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.md },
  composerSendText: { color: colors.onYellow, fontWeight: "700" },
  pinnedCard: { flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: "transparent", zIndex: 16, paddingRight: 60 },
  pinnedCardBoosted: { opacity: 1 },
  pinnedThumb: { width: 54, height: 54, borderRadius: 10, overflow: "hidden", borderWidth: 1, borderColor: "rgba(255,255,255,.35)" },
  pinnedInfo: { flex: 1, minWidth: 0, gap: 2 },
  pinnedStatus: {
    color: colors.heartYellow,
    fontSize: 10,
    fontWeight: "700",
    letterSpacing: 1.2,
  },
  pinnedTitle: { color: colors.liveText, fontSize: 13, fontWeight: "800", textShadowColor: "rgba(0,0,0,.9)", textShadowRadius: 4 },
  pinnedPrice: { color: colors.liveText, fontSize: 15, fontWeight: "800", textShadowColor: "rgba(0,0,0,.9)", textShadowRadius: 4 },
  pinnedCondition: { color: "rgba(255,255,255,.88)", fontSize: 11, lineHeight: 13, textShadowColor: "rgba(0,0,0,.9)", textShadowRadius: 4 },
  shippingChip: { alignSelf: "flex-start", backgroundColor: "rgba(30,30,32,.45)", borderRadius: 5, paddingHorizontal: 6, paddingVertical: 2, marginTop: 1 },
  shippingChipText: { color: colors.liveText, fontSize: 9, fontWeight: "600" },
  pinnedTimer: { color: "#ff3b30", fontSize: 12, fontWeight: "800", textShadowColor: "rgba(0,0,0,.9)", textShadowRadius: 4 },
  gradient: { position: "absolute", left: 0, right: 0, bottom: 0, height: 220, zIndex: 5 },
  topGradient: { position: "absolute", left: 0, right: 0, top: 0, height: 150, zIndex: 5 },
  gradientBand: { flex: 1, backgroundColor: "#000000" },
  shopRailButton: { width: 52, alignItems: "center", backgroundColor: "transparent", gap: 3 },
  shopThumb: { width: 34, height: 34, borderRadius: 9, overflow: "hidden", borderWidth: 1.5, borderColor: "rgba(255,255,255,.85)" },
  shopBadge: { position: "absolute", top: -6, right: 0, minWidth: 22, height: 18, borderRadius: 9, backgroundColor: "#ffffff", alignItems: "center", justifyContent: "center", paddingHorizontal: 5, zIndex: 2 },
  shopBadgeText: { color: "#111111", fontSize: 10, fontWeight: "800" },
  chatRow: { flexDirection: "row", alignItems: "flex-start", gap: 9, maxWidth: "100%" },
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
  followPill: { minHeight: 30, borderRadius: radii.pill, backgroundColor: colors.brandYellow, alignItems: "center", justifyContent: "center", paddingHorizontal: 14 },
  followPillActive: { backgroundColor: colors.brandYellow },
  followText: { color: colors.onYellow, fontSize: 11, fontWeight: "800" },
  followTextActive: { color: colors.onYellow },
  watchChip: { alignSelf: "flex-start", width: 110, backgroundColor: "rgba(18,18,20,.45)", borderRadius: 12, paddingHorizontal: 10, paddingTop: 13, paddingBottom: 7, marginTop: 12 },
  watchChipText: { color: colors.liveText, fontSize: 11, fontWeight: "800" },
  watchCoin: { position: "absolute", top: -12, alignSelf: "center", width: 26, height: 26, borderRadius: 13, backgroundColor: colors.brandYellow, alignItems: "center", justifyContent: "center", borderWidth: 2, borderColor: "rgba(255,255,255,.85)" },
  watchCoinText: { color: "#ffffff", fontSize: 13, fontWeight: "800" },
  watchTimer: { color: "rgba(255,255,255,.72)", fontSize: 10, textAlign: "center", marginTop: 1 },
  watchProgressTrack: { height: 3, borderRadius: 2, backgroundColor: "rgba(255,255,255,.28)", marginTop: 5, overflow: "hidden" },
  watchProgressFill: { height: 4, borderRadius: 2, backgroundColor: colors.brandYellow },
  viewerPill: { position: "absolute", top: 12, right: 56, flexDirection: "row", alignItems: "center", gap: 6, minHeight: 32, borderRadius: radii.pill, backgroundColor: "rgba(18,18,20,.45)", paddingLeft: 2, paddingRight: 10, zIndex: 21 },
  viewerPillIdle: { opacity: 0.85 },
  viewerPillText: { color: colors.liveText, fontSize: 13, fontWeight: "800", textShadowColor: "rgba(0,0,0,.85)", textShadowRadius: 4 },
  viewerLiveIcon: { width: 28, height: 28, borderRadius: 14, backgroundColor: colors.live, alignItems: "center", justifyContent: "center" },
  viewerLiveIconText: { color: "#ffffff", fontSize: 9, fontWeight: "800" },
  viewerChevron: { width: 38, height: 38, borderRadius: 19, backgroundColor: "rgba(18,18,20,.52)", alignItems: "center", justifyContent: "center" },
  viewerChevronText: { color: "#ffffff", fontSize: 19, lineHeight: 21 },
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
  chatBubbles: { alignSelf: "flex-start", width: "76%", maxWidth: 280, gap: 6, zIndex: 15 },
  chatBubbleRow: {
    flexDirection: "row", alignItems: "flex-start", gap: 8,
    alignSelf: "flex-start", maxWidth: "100%",
    backgroundColor: "rgba(18,18,24,.58)",
    borderRadius: 16, borderBottomLeftRadius: 5,
    paddingHorizontal: 9, paddingVertical: 6,
  },
  chatBubbleHighlighted: {
    backgroundColor: "rgba(60,44,4,.78)",
    borderWidth: 1, borderColor: colors.heartYellow,
  },
  chatBubbleName: { color: "rgba(255,255,255,.72)", fontSize: 10, fontWeight: "700", lineHeight: 13 },
  chatBubbleMessage: { color: "#ffffff", fontSize: 12, fontWeight: "600", lineHeight: 16 },
  speakerCircle: {
    width: 42, height: 42, borderRadius: 21,
    backgroundColor: "rgba(0,0,0,.42)",
    borderWidth: 1, borderColor: "rgba(255,255,255,.55)",
    alignItems: "center", justifyContent: "center",
  },
  speakerIcon: { fontSize: 17 },
  sampleCard: {
    flexDirection: "row", alignItems: "center", gap: 10,
    backgroundColor: "#ffffff",
    borderRadius: 16,
    padding: 10,
    marginRight: 52,
    shadowColor: "#000000", shadowOpacity: 0.28, shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 }, elevation: 5,
    zIndex: 16,
  },
  sampleThumb: { width: 62, height: 62, borderRadius: 10, overflow: "hidden", backgroundColor: "#f4f4f6" },
  sampleInfo: { flex: 1, minWidth: 0, gap: 3 },
  sampleTitle: { color: "#17171c", fontSize: 13, fontWeight: "700", lineHeight: 17 },
  samplePriceRow: { flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" },
  samplePrice: { color: colors.shopPink, fontSize: 16, fontWeight: "800" },
  sampleTimer: { color: "#e53935", fontSize: 12, fontWeight: "800" },
  sampleChip: { alignSelf: "flex-start", backgroundColor: "#f1f1f4", borderRadius: 5, paddingHorizontal: 6, paddingVertical: 2 },
  sampleChipText: { color: "#55555f", fontSize: 9, fontWeight: "700" },
  sampleActions: { gap: 6, alignItems: "stretch" },
  sampleAction: {
    minWidth: 92, minHeight: 42, borderRadius: 10,
    backgroundColor: colors.shopPink,
    alignItems: "center", justifyContent: "center",
    paddingHorizontal: 12,
  },
  sampleActionDisabled: { backgroundColor: "#b9b9c2" },
  sampleActionText: { color: "#ffffff", fontSize: 13, fontWeight: "800", textAlign: "center" },
  sampleSecondary: {
    minHeight: 32, borderRadius: 10,
    borderWidth: 1, borderColor: "#d8d8e0",
    alignItems: "center", justifyContent: "center", paddingHorizontal: 10,
  },
  sampleSecondaryText: { color: "#33333c", fontSize: 11, fontWeight: "700" },
  bidBarWrap: { gap: 6 },
  winningLine: { color: colors.liveText, fontSize: 12, fontWeight: "800", textShadowColor: "rgba(0,0,0,.9)", textShadowRadius: 4 },
  winningRow: { flexDirection: "row", alignItems: "center", gap: 7 },
  winningWord: { color: colors.heartYellow },
  bidNote: { color: colors.liveMuted, fontWeight: "700", fontSize: 12, textAlign: "center", paddingVertical: 10 },
  awaitingBar: { minHeight: 50, borderRadius: radii.pill, backgroundColor: "rgba(90,90,92,.5)", alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.lg },
  awaitingText: { color: colors.liveText, fontSize: 12, fontWeight: "700", textAlign: "center" },
  bidRow: { flexDirection: "row", gap: 10 },
  customButton: { flex: 0.86, height: 50, borderRadius: 25, backgroundColor: "rgba(105,105,108,.45)", alignItems: "center", justifyContent: "center" },
  customButtonText: { color: colors.liveText, fontSize: 13, fontWeight: "700" },
  bidSending: { opacity: 0.82, flexDirection: "row", gap: 8 },
  bigBidButton: { flex: 1.28, height: 50, borderRadius: 25, backgroundColor: colors.yellow, borderWidth: 2, borderColor: "rgba(255,214,10,.95)", alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.md, shadowColor: "#000000", shadowOpacity: 0.35, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 4 },
  bigBidText: { color: colors.onYellow, fontSize: 14, fontWeight: "800" },
  bigBidArrows: { color: "rgba(17,17,17,.55)", fontSize: 14, fontWeight: "900" },
}));
