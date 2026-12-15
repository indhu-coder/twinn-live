import { useCallback, useEffect, useRef, useState } from "react";
import {
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

import { useAuctionSocket } from "../hooks/useAuctionSocket";
import { useAuth } from "../auth";
import { card, colors, radii, spacing } from "../theme";
import { getApiBaseUrl } from "../api";
import { ItemGallery } from "../components/ItemGallery";
import type { ShowItem } from "../components/ItemGallery";
import { ItemImage } from "../components/ItemImage";
import { LiveCamera } from "../components/LiveCamera.web";

type Props = {
  showId: string;
};

export function LiveRoomScreen({ showId }: Props) {
  const { accessToken, user } = useAuth();
  const authToken = accessToken ?? "";
  const [resolvedShowId, setResolvedShowId] = useState("");
  const [showTitle, setShowTitle] = useState("");
  const [sellerId, setSellerId] = useState("");
  const [showError, setShowError] = useState("");
  const [chatInput, setChatInput] = useState("");
  const [showItems, setShowItems] = useState<ShowItem[]>([]);
  const [showCurrency, setShowCurrency] = useState("INR");
  const [showStatus, setShowStatus] = useState("");
  const scrollRef = useRef<ScrollView>(null);
  const bidSectionY = useRef(0);
  const contentY = useRef(0);
  const refreshShow = useCallback(
    async (signal?: AbortSignal) => {
      const response = await fetch(`${getApiBaseUrl()}/api/shows/${showId}`, {
        signal,
      });
      if (!response.ok) throw new Error("Unable to load this show.");
      const show = (await response.json()) as {
        show_id: string;
        title: string;
        status?: string;
        seller_id?: string;
        currency?: string;
        items?: ShowItem[];
      };
      setResolvedShowId(show.show_id);
      setShowTitle(show.title);
      if (show.status) setShowStatus(show.status);
      if (show.seller_id) setSellerId(show.seller_id);
      setShowItems(show.items ?? []);
      if (show.currency) setShowCurrency(show.currency);
      return show;
    },
    [showId],
  );

  useEffect(() => {
    const controller = new AbortController();
    setResolvedShowId("");
    setShowTitle("");
    setSellerId("");
    setShowError("");
    void refreshShow(controller.signal)
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) {
          setShowError(
            reason instanceof Error ? reason.message : "Unable to load this show.",
          );
        }
      });
    return () => controller.abort();
  }, [refreshShow]);
  const isHost =
    user?.role === "seller" && Boolean(sellerId) && user.id === sellerId;
  const auction = useAuctionSocket(
    resolvedShowId,
    isHost ? "host" : "viewer",
    authToken,
  );

  // Keep the gallery statuses fresh: when a new item is pinned and on a
  // slow poll (covers expiry/settlement while the buyer watches).
  useEffect(() => {
    if (!resolvedShowId) return;
    void refreshShow().catch(() => undefined);
  }, [auction.pinnedItemId, refreshShow, resolvedShowId]);

  useEffect(() => {
    if (!resolvedShowId) return;
    const timer = setInterval(() => {
      void refreshShow().catch(() => undefined);
    }, 5000);
    return () => clearInterval(timer);
  }, [refreshShow, resolvedShowId]);

  // The moment the auction ends, refresh the gallery right away and again
  // shortly after, so the card flips to Sold/Ended with the frozen final
  // amount as soon as Celery settlement lands in the database.
  useEffect(() => {
    if (!resolvedShowId || !auction.isEnded) return;
    void refreshShow().catch(() => undefined);
    const timers = [1500, 4000].map((delay) =>
      setTimeout(() => void refreshShow().catch(() => undefined), delay),
    );
    return () => timers.forEach(clearTimeout);
  }, [auction.isEnded, auction.settlementStatus, refreshShow, resolvedShowId]);

  // A late settlement event for a previous item (seller already pinned
  // the next one) refreshes that item's gallery card only; the hook
  // guarantees it does not end/freeze the live item.
  useEffect(() => {
    if (!resolvedShowId || auction.settlementEventSeq === 0) return;
    void refreshShow().catch(() => undefined);
  }, [auction.settlementEventSeq, refreshShow, resolvedShowId]);

  const joinAuction = () => {
    scrollRef.current?.scrollTo({
      y: Math.max(0, contentY.current + bidSectionY.current - 16),
      animated: true,
    });
  };

  const formatMoney = (cents: number) =>
    (cents / 100).toLocaleString("en-IN", {
      style: "currency",
      currency: showCurrency || "INR",
    });
  const showEnded = auction.showEnded || showStatus === "ended";
  const endedLabel = showEnded
    ? "ENDED"
    : auction.hasWinner
      ? "SOLD"
      : "ENDED";
  const frozenCents =
    auction.finalBidCents ?? auction.frozenBidCents ?? auction.currentBidCents;
  // Winner name arrives on the sold event and/or the gallery refresh
  // (GET /api/shows/{id} winner_name); until then show amount only.
  const winnerName =
    auction.winnerName ??
    showItems.find((item) => item.item_id === auction.pinnedItemId)
      ?.winner_name ??
    null;
  const soldText = winnerName
    ? `sold to ${winnerName} for ${formatMoney(frozenCents)}`
    : `sold for ${formatMoney(frozenCents)}`;

  const pinnedShowItem = showItems.find(
    (item) => item.item_id === auction.pinnedItemId,
  );

  const submitChat = () => {
    auction.sendChat(chatInput);
    setChatInput("");
  };

  return (
    <View style={styles.root}>
    <ScrollView ref={scrollRef} style={styles.scroll} contentContainerStyle={styles.rootContent}>
      <StatusBar hidden />
      <View style={styles.preview}>
        <LiveCamera
          showId={resolvedShowId}
          authToken={authToken}
          isHost={isHost}
          fallback={
            <ItemImage
              imageUrl={auction.pinnedItemImageUrl ?? pinnedShowItem?.image_url}
              title={auction.pinnedItem ?? showTitle ?? "Live show"}
              height={260}
            />
          }
        />
        <View
          style={[
            styles.livePill,
            (showEnded || auction.isEnded || !auction.pinnedItemId) &&
              styles.endedPill,
          ]}
        >
          <View
            style={[
              styles.liveDot,
              (showEnded || auction.isEnded || !auction.pinnedItemId) &&
                styles.endedDot,
            ]}
          />
          <Text
            style={[
              styles.livePillText,
              (showEnded || auction.isEnded || !auction.pinnedItemId) &&
                styles.endedPillText,
            ]}
          >
            {showEnded || auction.isEnded
              ? endedLabel
              : auction.pinnedItemId
                ? "LIVE"
                : "NOT LIVE"}
          </Text>
        </View>
        <Text style={styles.previewTitle}>{showTitle || "Live video preview"}</Text>
        <Text style={[styles.previewMessage, showError ? styles.previewError : null]}>
          {showError ||
            (showEnded
              ? auction.hasWinner
                ? `Show ended — ${soldText}. Thanks for watching.`
                : "Show ended — thanks for watching."
              : auction.isEnded
              ? auction.hasWinner
                ? `Auction ended — ${soldText}.`
                : "Auction ended — no bids, item unsold."
              : auction.pinnedItemId
                ? isHost
                  ? "You're hosting this auction."
                  : "The seller is live — place your bid below."
                : showTitle
                  ? "Waiting for the seller to start an item."
                  : "Loading show...")}
        </Text>
      </View>

      <View
        style={styles.content}
        onLayout={(event) => {
          contentY.current = event.nativeEvent.layout.y;
        }}
      >
        <View style={styles.galleryCard}>
          <ItemGallery
            items={showItems}
            currency={showCurrency}
            heading="Products in this show"
            subheading="All products with images and descriptions. Tap Join auction on the live item to jump straight to bidding."
            activeItemId={showEnded || auction.isEnded ? null : auction.pinnedItemId}
            endedItemId={auction.isEnded ? auction.pinnedItemId : null}
            endedFinalPriceCents={frozenCents}
            endedHasWinner={auction.hasWinner}
            endedWinnerName={winnerName}
            onJoinItem={joinAuction}
          />
        </View>

        <View
          style={styles.itemCard}
          onLayout={(event) => {
            bidSectionY.current = event.nativeEvent.layout.y;
          }}
        >
          <Text style={styles.label}>
            {auction.isEnded
              ? auction.hasWinner
                ? "SOLD ITEM"
                : "ENDED ITEM"
              : "PINNED ITEM"}
          </Text>
          <ItemImage
            imageUrl={
              auction.pinnedItemImageUrl ??
              showItems.find((item) => item.item_id === auction.pinnedItemId)
                ?.image_url
            }
            title={auction.pinnedItem ?? "Waiting for pinned item"}
            height={220}
          />
          <Text style={styles.itemTitle}>
            {auction.pinnedItem ?? "Waiting for pinned item"}
          </Text>
          {pinnedShowItem?.description ? (
            <Text numberOfLines={3} style={styles.itemDescription}>
              {pinnedShowItem.description}
            </Text>
          ) : null}
          <Text style={styles.bidLabel}>
            {formatMoney(auction.isEnded ? frozenCents : auction.currentBidCents)}
          </Text>
          <Text style={styles.countdown}>
            {auction.isEnded ? "Ended" : auction.countdown}
          </Text>
          <Text style={styles.nextBid}>
            {auction.isEnded
              ? auction.hasWinner
                ? winnerName
                  ? `Sold to ${winnerName} for ${formatMoney(frozenCents)} — amount frozen with this item`
                  : `Final bid ${formatMoney(frozenCents)} — amount frozen with this item`
                : "No bids — unsold"
              : `Next minimum bid: ${formatMoney(auction.nextMinimumBidCents)}`}
          </Text>
          {auction.bidError ? (
            <Text accessibilityRole="alert" style={styles.bidError}>
              {auction.bidError}
            </Text>
          ) : null}
        </View>

        <View style={styles.chatCard}>
          <Text style={styles.label}>{showEnded ? "CHAT" : "LIVE CHAT"}</Text>
          {auction.chat.length === 0 ? (
            <Text style={styles.chatEmpty}>No messages yet. Say hello to the room.</Text>
          ) : null}
          {auction.chat.map((message) => (
            <Text key={message.id} style={styles.chatMessage}>
              <Text style={styles.chatName}>{message.name}: </Text>
              {message.text}
            </Text>
          ))}
        </View>


        <View style={styles.chatComposer}>
          <TextInput
            value={chatInput}
            onChangeText={setChatInput}
            onSubmitEditing={submitChat}
            accessibilityLabel="Chat message"
            placeholder="Chat..."
            placeholderTextColor={colors.muted}
            style={styles.chatInput}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Send chat message"
            onPress={submitChat}
            style={({ pressed }) => [styles.sendButton, pressed && styles.pressed]}
          >
            <Text style={styles.buttonText}>Send</Text>
          </Pressable>
        </View>
      </View>
    </ScrollView>

    {/* Sticky bid bar: amount, countdown, and the bid button stay
        reachable without scrolling, like the reference live room. */}
    <View style={styles.bidBar}>
      <View style={styles.bidBarInfo}>
        <Text numberOfLines={1} style={styles.bidBarTitle}>
          {auction.pinnedItem ?? "Waiting for pinned item"}
        </Text>
        <Text style={styles.bidBarAmount}>
          {formatMoney(auction.isEnded ? frozenCents : auction.currentBidCents)}
          {"  ·  "}
          {auction.isEnded ? endedLabel : auction.countdown}
        </Text>
      </View>
      {isHost && auction.role === "host" ? (
        <Text style={styles.hostNote}>You are hosting</Text>
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={auction.isEnded ? "Auction ended" : "Place bid"}
          accessibilityState={{ disabled: auction.isEnded }}
          disabled={auction.isEnded}
          onPress={auction.placeBid}
          style={({ pressed }) => [
            styles.bidButton,
            auction.isEnded && styles.bidButtonEnded,
            pressed && !auction.isEnded && styles.pressed,
          ]}
        >
          <Text style={styles.bidButtonText}>
            {auction.isEnded
              ? auction.hasWinner
                ? `Sold to ${winnerName ?? "buyer"} · ${formatMoney(frozenCents)}`
                : "Auction ended — no bids"
              : `Bid ${formatMoney(auction.nextMinimumBidCents)}`}
          </Text>
        </Pressable>
      )}
    </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  scroll: { flex: 1 },
  rootContent: { padding: spacing.lg, gap: spacing.lg, paddingBottom: 120 },
  preview: {
    width: "100%",
    maxWidth: 900,
    alignSelf: "center",
    alignItems: "stretch",
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radii.xl,
    padding: spacing.md,
    gap: spacing.sm,
  },
  livePill: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: colors.live,
    borderRadius: radii.pill,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  liveDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.onAccent },
  livePillText: { color: colors.onAccent, fontSize: 11, fontWeight: "900", letterSpacing: 1.5 },
  endedPill: { backgroundColor: colors.surfaceRaised },
  endedDot: { backgroundColor: colors.muted },
  endedPillText: { color: colors.muted },
  bidButtonEnded: { backgroundColor: colors.surfaceRaised, opacity: 0.9 },
  previewError: { color: colors.danger },
  previewTitle: { color: colors.text, fontSize: 22, fontWeight: "900" },
  previewMessage: { color: colors.muted, lineHeight: 20 },
  content: {
    width: "100%",
    maxWidth: 900,
    alignSelf: "center",
    gap: 12,
    paddingBottom: 20,
  },
  galleryCard: { ...card, padding: spacing.lg },
  itemCard: { ...card, padding: spacing.lg, gap: spacing.sm },
  label: { color: colors.muted, fontSize: 11, fontWeight: "900", letterSpacing: 1.5 },
  itemTitle: { color: colors.text, fontSize: 20, fontWeight: "900", marginTop: 4 },
  itemDescription: { color: colors.muted, fontSize: 14, lineHeight: 20, marginTop: 4 },
  bidLabel: { color: colors.text, fontSize: 30, fontWeight: "900", marginTop: 8 },
  countdown: { color: colors.live, fontSize: 18, fontWeight: "900" },
  nextBid: { color: colors.muted, fontSize: 13, fontWeight: "700", marginTop: 4 },
  bidError: { color: colors.danger, fontWeight: "700", marginTop: 8 },
  chatCard: { ...card, maxHeight: 180, padding: spacing.md, gap: spacing.xs },
  chatMessage: { color: colors.text, marginVertical: 2 },
  chatName: { fontWeight: "900", color: colors.text },
  chatEmpty: { color: colors.muted, lineHeight: 20 },
  bidBar: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  bidBarInfo: { flex: 1, minWidth: 0 },
  bidBarTitle: { color: colors.muted, fontSize: 12, fontWeight: "700" },
  bidBarAmount: { color: colors.text, fontSize: 17, fontWeight: "900" },
  hostNote: { color: colors.muted, fontWeight: "800", fontSize: 13 },
  bidButton: {
    minHeight: 54,
    minWidth: 170,
    borderRadius: radii.pill,
    backgroundColor: colors.yellow,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.lg,
  },
  bidButtonText: { color: colors.onYellow, fontSize: 16, fontWeight: "900" },
  pressed: { opacity: 0.75 },
  chatComposer: { flexDirection: "row", gap: 8 },
  chatInput: {
    flex: 1,
    minHeight: 48,
    borderRadius: radii.pill,
    paddingHorizontal: 16,
    color: colors.text,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.borderStrong,
  },
  sendButton: {
    minWidth: 76,
    minHeight: 48,
    borderRadius: radii.pill,
    backgroundColor: colors.text,
    alignItems: "center",
    justifyContent: "center",
  },
  buttonText: { color: colors.onAccent, fontWeight: "800" },
});
