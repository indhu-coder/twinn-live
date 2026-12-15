import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  Animated,
  PanResponder,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import {
  AudioSession,
  LiveKitRoom,
  VideoTrack,
  isTrackReference,
  registerGlobals,
  useLocalParticipant,
  useTracks,
} from "@livekit/react-native";
import { Track } from "livekit-client";

import { useAuctionSocket } from "../hooks/useAuctionSocket";
import { useAuth } from "../auth";
import { colors, radii, spacing } from "../theme";
import { getApiBaseUrl } from "../api";
import { ItemImage } from "../components/ItemImage";
import { formatPrice, itemStatusLabel } from "../components/ItemGallery";
import type { ShowItem } from "../components/ItemGallery";

type Props = {
  showId: string;
};

type RoomTokenResponse = {
  server_url: string;
  token: string;
  role: "host" | "viewer";
};

type ShowResponse = {
  show_id: string;
  title: string;
  status?: string;
  currency?: string;
  items?: ShowItem[];
};

registerGlobals();

function RoomVideoView({ fallback }: { fallback?: ReactNode }) {
  const tracks = useTracks([Track.Source.Camera]);
  const cameraTrack = tracks.find(isTrackReference);

  return cameraTrack ? (
    <VideoTrack
      trackRef={cameraTrack}
      style={styles.video}
      objectFit="cover"
    />
  ) : (
    <View style={styles.videoFallback}>
      {fallback}
      <Text style={styles.fallbackText}>
        Seller camera will appear here when it goes live.
      </Text>
    </View>
  );
}

function HostStreamControls() {
  const { localParticipant, isCameraEnabled, isMicrophoneEnabled } =
    useLocalParticipant();

  return (
    <View style={styles.streamControls}>
      <Text style={styles.streamStatus}>
        {isCameraEnabled
          ? "● Camera live to buyers"
          : "Camera off — tap Turn camera on to stream"}
        {isMicrophoneEnabled ? " · Mic on" : " · Mic muted"}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={isCameraEnabled ? "Turn camera off" : "Turn camera on"}
        style={({ pressed }) => [styles.streamButton, pressed && styles.pressed]}
        onPress={() => void localParticipant.setCameraEnabled(!isCameraEnabled)}
      >
        <Text style={styles.streamButtonText}>
          {isCameraEnabled ? "Turn camera off" : "Turn camera on"}
        </Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={isMicrophoneEnabled ? "Mute microphone" : "Unmute microphone"}
        style={({ pressed }) => [styles.streamButton, pressed && styles.pressed]}
        onPress={() =>
          void localParticipant.setMicrophoneEnabled(!isMicrophoneEnabled)
        }
      >
        <Text style={styles.streamButtonText}>
          {isMicrophoneEnabled ? "Mute microphone" : "Unmute microphone"}
        </Text>
      </Pressable>
    </View>
  );
}

export function LiveRoomScreen({ showId }: Props) {
  const { accessToken } = useAuth();
  const authToken = accessToken ?? "";
  const [room, setRoom] = useState<RoomTokenResponse | null>(null);
  const [resolvedShowId, setResolvedShowId] = useState("");
  const [showTitle, setShowTitle] = useState("");
  const [showItems, setShowItems] = useState<ShowItem[]>([]);
  const [showCurrency, setShowCurrency] = useState("INR");
  const [showStatus, setShowStatus] = useState("");
  const [roomError, setRoomError] = useState("");
  const [chatInput, setChatInput] = useState("");
  const swipe = useRef(new Animated.ValueXY()).current;

  useEffect(() => {
    void AudioSession.startAudioSession();
    return () => {
      void AudioSession.stopAudioSession();
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setResolvedShowId("");
    setShowTitle("");
    setRoom(null);
    setRoomError("");
    const baseUrl = getApiBaseUrl();
    void fetch(
      `${baseUrl}/api/shows/${showId}`,
      { signal: controller.signal },
    )
      .then((response) => {
        if (!response.ok) throw new Error("Unable to load this show.");
        return response.json() as Promise<ShowResponse>;
      })
      .then(async (show) => {
        if (controller.signal.aborted) return;
        setResolvedShowId(show.show_id);
        setShowTitle(show.title);
        if (show.status) setShowStatus(show.status);
        setShowItems(show.items ?? []);
        if (show.currency) setShowCurrency(show.currency);
        if (!authToken) return;
        const response = await fetch(
          `${baseUrl}/api/shows/${show.show_id}/token`,
          {
            method: "POST",
            signal: controller.signal,
            headers: { Authorization: `Bearer ${authToken}` },
          },
        );
        if (!response.ok) throw new Error("Unable to join live room.");
        const value = (await response.json()) as RoomTokenResponse;
        if (!controller.signal.aborted) setRoom(value);
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) {
          setRoomError(
            reason instanceof Error ? reason.message : "Unable to load this show.",
          );
        }
      });

    return () => controller.abort();
  }, [authToken, showId]);

  const auction = useAuctionSocket(resolvedShowId, room?.role, authToken);

  useEffect(() => {
    if (!resolvedShowId) return;
    const refreshItems = () => {
      void fetch(`${getApiBaseUrl()}/api/shows/${resolvedShowId}`)
        .then((response) => (response.ok ? response.json() : null))
        .then((show: ShowResponse | null) => {
          if (show?.items) setShowItems(show.items);
          if (show?.status) setShowStatus(show.status);
        })
        .catch(() => undefined);
    };
    refreshItems();
    // Poll show status so ending the show flips this room to ENDED
    // within seconds even if the SHOW_ENDED event was missed.
    const poll = setInterval(refreshItems, 5000);
    if (!auction.isEnded) return () => clearInterval(poll);
    const timers = [1500, 4000].map((delay) => setTimeout(refreshItems, delay));
    return () => {
      clearInterval(poll);
      timers.forEach(clearTimeout);
    };
  }, [auction.isEnded, auction.pinnedItemId, auction.settlementStatus, auction.settlementEventSeq, resolvedShowId]);
  const pinnedItem = useMemo(
    () => auction.pinnedItem ?? "Waiting for pinned item",
    [auction.pinnedItem],
  );
  const showEnded = auction.showEnded || showStatus === "ended";
  const winnerName =
    auction.winnerName ??
    showItems.find((item) => item.item_id === auction.pinnedItemId)
      ?.winner_name ??
    null;

  const bidSwipeResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, gesture) => Math.abs(gesture.dx) > 8,
        onPanResponderMove: Animated.event(
          [null, { dx: swipe.x }],
          { useNativeDriver: false },
        ),
        onPanResponderRelease: (_, gesture) => {
          if (gesture.dx > 100) {
            auction.placeBid();
          }
          Animated.spring(swipe, {
            toValue: { x: 0, y: 0 },
            useNativeDriver: false,
          }).start();
        },
      }),
    [auction, swipe],
  );

  const pinnedShowItem = showItems.find(
    (item) => item.item_id === auction.pinnedItemId,
  );
  const formatMoney = (cents: number) =>
    (cents / 100).toLocaleString("en-IN", {
      style: "currency",
      currency: showCurrency || "INR",
    });
  const frozenCents =
    auction.finalBidCents ?? auction.frozenBidCents ?? auction.currentBidCents;

  const productFallback = (
    <ItemImage
      imageUrl={auction.pinnedItemImageUrl ?? pinnedShowItem?.image_url}
      title={auction.pinnedItem ?? showTitle ?? "Live show"}
      height={260}
    />
  );

  const roomContent = (
    <View style={styles.root}>
      <StatusBar hidden />
      {room ? (
        <LiveKitRoom
          serverUrl={room.server_url}
          token={room.token}
          connect
        >
          <RoomVideoView fallback={productFallback} />
          {room.role === "host" ? <HostStreamControls /> : null}
        </LiveKitRoom>
      ) : (
        <View style={styles.videoFallback}>
          {productFallback}
          <Text style={styles.fallbackText}>
            {roomError || (authToken ? "Connecting to live show..." : "Log in to join the live room.")}
          </Text>
        </View>
      )}

      <View style={styles.hud} pointerEvents="box-none">
        <View style={styles.itemCard}>
          <Text style={styles.label}>{showTitle || "Twinn show"}</Text>
          <Text style={styles.label}>
            {showEnded ? "SHOW ENDED" : auction.isEnded ? "AUCTION ENDED" : auction.pinnedItemId ? "● LIVE" : "NOT LIVE"}
          </Text>
          <Text style={styles.label}>
            {showEnded || auction.isEnded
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
            title={pinnedItem}
            height={110}
            style={styles.pinnedImage}
          />
          <Text style={styles.itemTitle}>{pinnedItem}</Text>
          {showItems.find((item) => item.item_id === auction.pinnedItemId)
            ?.description ? (
            <Text numberOfLines={3} style={styles.itemDescription}>
              {
                showItems.find(
                  (item) => item.item_id === auction.pinnedItemId,
                )?.description
              }
            </Text>
          ) : null}
          <Text style={styles.bidLabel}>
            {(
              (auction.isEnded
                ? (auction.finalBidCents ??
                  auction.frozenBidCents ??
                  auction.currentBidCents)
                : auction.currentBidCents) / 100
            ).toLocaleString("en-IN", {
              style: "currency",
              currency: showCurrency || "INR",
            })}
          </Text>
          <Text style={styles.countdown}>
            {auction.isEnded ? "Ended" : auction.countdown}
          </Text>
          <Text style={styles.nextBid}>
            {auction.isEnded
              ? auction.hasWinner
                ? winnerName
                  ? `Sold to ${winnerName} — final bid frozen with this item`
                  : "Final bid frozen with this item"
                : "No bids — unsold"
              : `Next minimum bid: ${(auction.nextMinimumBidCents / 100).toLocaleString(
                  undefined,
                  { style: "currency", currency: showCurrency || "INR" },
                )}`}
          </Text>
          {auction.bidError ? (
            <Text accessibilityRole="alert" style={styles.bidError}>
              {auction.bidError}
            </Text>
          ) : null}
        </View>

        {showItems.length > 0 ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={styles.galleryStrip}
            contentContainerStyle={styles.galleryStripContent}
          >
            {showItems.map((item) => (
              <View
                key={item.item_id}
                style={[
                  styles.galleryCard,
                  !auction.isEnded &&
                    (item.status === "active" ||
                      item.item_id === auction.pinnedItemId) &&
                    styles.galleryCardActive,
                ]}
              >
                <ItemImage imageUrl={item.image_url} title={item.title} height={72} />
                <Text numberOfLines={1} style={styles.galleryTitle}>
                  {item.title}
                </Text>
                {item.description ? (
                  <Text numberOfLines={2} style={styles.galleryDescription}>
                    {item.description}
                  </Text>
                ) : null}
                <Text style={styles.galleryMeta}>
                  {itemStatusLabel(
                    item.status !== "draft" &&
                      (item.settlement_status === "pending" ||
                        item.settlement_status === "failed")
                      ? item.settlement_status
                      : auction.isEnded &&
                          item.item_id === auction.pinnedItemId &&
                          item.status === "active"
                        ? auction.hasWinner
                          ? "sold"
                          : "unsold"
                        : item.status,
                  )}{" "}
                  ·{" "}
                  {(item.status === "sold" ||
                    (item.status !== "draft" &&
                      (item.settlement_status === "pending" ||
                        item.settlement_status === "failed"))) &&
                  (item.final_price || item.sold_price || item.highest_bid)
                    ? item.winner_name
                      ? `Sold to ${item.winner_name} for ${formatPrice(
                          item.final_price ??
                            item.sold_price ??
                            item.highest_bid ??
                            "0",
                          showCurrency,
                        )}`
                      : `Sold for ${formatPrice(
                          item.final_price ??
                            item.sold_price ??
                            item.highest_bid ??
                            "0",
                          showCurrency,
                        )}`
                    : item.status === "unsold"
                      ? "No bids — unsold"
                      : formatPrice(item.starting_price, showCurrency)}
                </Text>
              </View>
            ))}
          </ScrollView>
        ) : null}

        <View style={styles.chatCard}>
          {auction.chat.map((message) => (
            <Text key={message.id} style={styles.chatMessage}>
              <Text style={styles.chatName}>{message.name}: </Text>
              {message.text}
            </Text>
          ))}
        </View>

        {auction.role === "host" ? null : showEnded || auction.isEnded ? (
          <View style={styles.swipeTrack}>
            <View style={[styles.swipeButton, styles.swipeButtonEnded]}>
              <Text style={styles.swipeText}>
                {auction.hasWinner
                  ? `AUCTION ENDED — SOLD${winnerName ? ` TO ${winnerName.toUpperCase()}` : ""} FOR ${(
                      (auction.finalBidCents ?? auction.currentBidCents) / 100
                    ).toLocaleString("en-IN", {
                      style: "currency",
                      currency: showCurrency || "INR",
                    })}`
                  : "AUCTION ENDED — NO BIDS"}
              </Text>
            </View>
          </View>
        ) : (
          <View style={styles.swipeTrack}>
            <Animated.View
              {...bidSwipeResponder.panHandlers}
              style={[
                styles.swipeButton,
                { transform: [{ translateX: swipe.x }] },
              ]}
            >
              <Text style={styles.swipeText}>
                SWIPE TO BID{" "}
                {(auction.nextMinimumBidCents / 100).toLocaleString("en-IN", {
                  style: "currency",
                  currency: showCurrency || "INR",
                })}
              </Text>
            </Animated.View>
          </View>
        )}
      </View>

      <View style={styles.chatComposer}>
        <TextInput
          value={chatInput}
          onChangeText={setChatInput}
          onSubmitEditing={() => {
            auction.sendChat(chatInput);
            setChatInput("");
          }}
          accessibilityLabel="Chat message"
          placeholder="Chat..."
          placeholderTextColor={colors.muted}
          style={styles.chatInput}
        />
      </View>
    </View>
  );

  return roomContent;
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  video: { position: "absolute", width: "100%", height: "100%" },
  videoFallback: { flex: 1, alignItems: "center", justifyContent: "center", padding: 16, gap: 10, backgroundColor: colors.background },
  fallbackText: { color: colors.text, fontSize: 16, fontWeight: "700", textAlign: "center", paddingHorizontal: spacing.xl },
  hud: { ...StyleSheet.absoluteFillObject, padding: 16, justifyContent: "space-between" },
  itemCard: {
    alignSelf: "flex-start",
    borderRadius: radii.lg,
    backgroundColor: colors.overlay,
    padding: 12,
  },
  pinnedImage: { width: 180, marginTop: 6 },
  galleryStrip: { maxHeight: 150 },
  galleryStripContent: { gap: 10, paddingRight: 16 },
  galleryCard: {
    width: 150,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    backgroundColor: colors.overlay,
    padding: 8,
    gap: 4,
  },
  galleryCardActive: { borderColor: colors.live, borderWidth: 2 },
  galleryTitle: { color: colors.text, fontWeight: "800", fontSize: 13 },
  galleryDescription: { color: colors.muted, fontSize: 11, lineHeight: 15, marginTop: 2 },
  galleryMeta: { color: colors.muted, fontSize: 11, fontWeight: "700" },
  label: { color: colors.muted, fontSize: 11, fontWeight: "900", letterSpacing: 1.5 },
  itemTitle: { color: colors.text, fontSize: 18, fontWeight: "800", marginTop: 4 },
  itemDescription: { color: colors.muted, fontSize: 13, lineHeight: 18, marginTop: 4 },
  bidLabel: { color: colors.text, fontSize: 24, fontWeight: "900", marginTop: 8 },
  countdown: { color: colors.live, fontSize: 16, fontWeight: "800" },
  nextBid: { color: colors.muted, fontSize: 12, fontWeight: "700", marginTop: 4 },
  bidError: { color: colors.danger, fontWeight: "700", marginTop: 6, maxWidth: 260 },
  chatCard: {
    width: "72%",
    maxHeight: 150,
    borderRadius: radii.md,
    backgroundColor: colors.overlaySoft,
    padding: 8,
  },
  chatMessage: { color: colors.text, marginVertical: 2 },
  chatName: { fontWeight: "900", color: colors.text },
  swipeTrack: {
    alignSelf: "center",
    width: "72%",
    height: 58,
    borderRadius: 29,
    backgroundColor: colors.overlay,
    justifyContent: "center",
  },
  swipeButton: {
    width: 210,
    height: 50,
    marginLeft: 4,
    borderRadius: 25,
    backgroundColor: colors.yellow,
    alignItems: "center",
    justifyContent: "center",
  },
  swipeButtonEnded: { backgroundColor: colors.surfaceRaised, opacity: 0.9 },
  swipeText: { color: colors.onYellow, fontWeight: "900" },
  chatComposer: {
    position: "absolute",
    right: 16,
    bottom: 84,
    width: "42%",
  },
  streamControls: {
    position: "absolute",
    top: 24,
    right: 16,
    zIndex: 2,
    gap: 8,
  },
  streamStatus: { color: "#ffffff", fontWeight: "800", fontSize: 13 },
  streamButton: {
    borderRadius: 18,
    backgroundColor: colors.overlay,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  streamButtonText: { color: colors.text, fontWeight: "800" },
  pressed: { opacity: 0.75 },
  chatInput: {
    height: 44,
    borderRadius: 22,
    paddingHorizontal: 16,
    color: colors.text,
    backgroundColor: colors.overlay,
  },
});
