import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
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
import { CurrencySelector, useCurrency } from "../currency";
import { colors, radii, spacing } from "../theme";
import { apiRequest, getApiBaseUrl } from "../api";
import { useRouter } from "expo-router";
import {
  FollowPill,
  GiveawayPill,
  LiveActionRail,
  LiveBidBar,
  LiveBottomGradient,
  LiveChatComposer,
  LiveChatOverlay,
  PinnedProductOverlay,
  ViewerCountPill,
  WatchToEarnChip,
  WonOverlay,
} from "../components/LiveRoomChrome";
import { LiveRoomSheets } from "../components/LiveSheets";
import type { LiveSheetKind } from "../components/LiveSheets";
import { ItemImage } from "../components/ItemImage";
import { Avatar } from "../components/Avatar";
import { Toast } from "../components/Toast";
import { formatPrice } from "../components/ItemGallery";
import type { ShowItem } from "../components/ItemGallery";

type Props = {
  showId: string;
  focusItemId?: string;
  /** Vertical live feed page: full-height, immersive. Only the
   * active feed page mounts this screen (socket + LiveKit). */
  feedMode?: boolean;
  pageHeight?: number;
};

type RoomTokenResponse = {
  server_url: string;
  token: string;
  role: "host" | "viewer";
};

type ShowResponse = {
  show_id: string;
  title: string;
  seller_id?: string;
  seller_name?: string;
  seller_avatar_url?: string | null;
  status?: string;
  currency?: string;
  viewer_count?: number | null;
  giveaway_entries?: number | null;
  items?: ShowItem[];
};

registerGlobals();

function RoomVideoView({ fallback, isHost }: { fallback?: ReactNode; isHost: boolean }) {
  const tracks = useTracks([Track.Source.Camera]);
  const refs = tracks.filter(isTrackReference);
  // Buyer must see the SELLER (remote) track; host sees own preview.
  // Picking the first ref could show the wrong participant.
  const cameraTrack =
    refs.find((ref) => ref.participant.isLocal === isHost) ??
    refs.find((ref) => !ref.participant.isLocal) ??
    refs[0];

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
        {isHost
          ? "Tap Allow camera & go live — buyers see you only after that."
          : "Seller camera isn't live yet — showing the product. It appears here automatically when the seller goes live with camera."}
      </Text>
    </View>
  );
}

function HostStreamControls({
  publishEnabled,
  onAllowCamera,
}: {
  publishEnabled: boolean;
  onAllowCamera: () => void;
}) {
  const { localParticipant, isCameraEnabled, isMicrophoneEnabled } =
    useLocalParticipant();

  return (
    <View style={styles.streamControls}>
      <Text style={styles.streamStatus}>
        {isCameraEnabled
          ? "● Live to buyers — camera publishing"
          : publishEnabled
            ? "Asking camera permission / publishing…"
            : "Preview off — buyers see the product image"}
        {isMicrophoneEnabled ? " · Mic on" : " · Mic muted"}
      </Text>
      {!publishEnabled ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Allow camera and go live to buyers"
          style={({ pressed }) => [styles.streamButton, pressed && styles.pressed]}
          onPress={onAllowCamera}
        >
          <Text style={styles.streamButtonText}>● Allow camera & go live</Text>
        </Pressable>
      ) : null}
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

export function LiveRoomScreen({ showId, focusItemId, feedMode = false, pageHeight }: Props) {
  const router = useRouter();
  const { accessToken, user } = useAuth();
  const authToken = accessToken ?? "";
  const [room, setRoom] = useState<RoomTokenResponse | null>(null);
  const [resolvedShowId, setResolvedShowId] = useState("");
  const [showTitle, setShowTitle] = useState("");
  const [showItems, setShowItems] = useState<ShowItem[]>([]);
  const [showCurrency, setShowCurrency] = useState("INR");
  const { estimate } = useCurrency();
  const [showStatus, setShowStatus] = useState("");
  const [roomError, setRoomError] = useState("");
  const [chatInput, setChatInput] = useState("");
  const [sellerId, setSellerId] = useState("");
  const [sellerName, setSellerName] = useState("");
  const [sellerAvatarUrl, setSellerAvatarUrl] = useState<string | null>(null);
  const [localToast, setLocalToast] = useState<{ message: string; key: number } | null>(null);
  const [boosted, setBoosted] = useState(false);
  const [sheet, setSheet] = useState<LiveSheetKind>(focusItemId ? "shop" : null);
  const [boostCount, setBoostCount] = useState(0);
  const [preBidIds, setPreBidIds] = useState<Set<string>>(new Set());
  const [viewerCount, setViewerCount] = useState<number | null>(null);
  const [giveawayEntries, setGiveawayEntries] = useState<number | null>(null);
  const [wonDismissedFor, setWonDismissedFor] = useState<string | null>(null);
  const [hostBusy, setHostBusy] = useState(false);
  // Native host publishing is opt-in on explicit tap (OS permission
  // prompt then); buyers never publish / never get asked.
  const [publishEnabled, setPublishEnabled] = useState(false);
  const [liveKitStatus, setLiveKitStatus] = useState("");
  const [giveawayBusy, setGiveawayBusy] = useState(false);
  const [giveawayMessage, setGiveawayMessage] = useState("");
  const showToast = (message: string) => setLocalToast({ message, key: Date.now() });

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
    setPublishEnabled(false);
    setLiveKitStatus("");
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
        if (show.seller_id) setSellerId(show.seller_id);
        if (show.seller_name) setSellerName(show.seller_name);
      setSellerAvatarUrl(show.seller_avatar_url ?? null);
        if (show.status) setShowStatus(show.status);
        setViewerCount(show.viewer_count ?? null);
        setGiveawayEntries(show.giveaway_entries ?? show.viewer_count ?? null);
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

  const auction = useAuctionSocket(resolvedShowId, room?.role, authToken, user?.display_name || user?.email);

  useEffect(() => {
    if (!resolvedShowId) return;
    const refreshItems = () => {
      void fetch(`${getApiBaseUrl()}/api/shows/${resolvedShowId}`)
        .then((response) => (response.ok ? response.json() : null))
        .then((show: ShowResponse | null) => {
          if (show?.items) setShowItems(show.items);
          if (show?.status) setShowStatus(show.status);
          if (show) {
            setViewerCount(show.viewer_count ?? null);
            setGiveawayEntries(show.giveaway_entries ?? show.viewer_count ?? null);
          }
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

  const isHost =
    room?.role === "host" ||
    (user?.role === "seller" && Boolean(sellerId) && user.id === sellerId);
  const showLive = !showEnded && showStatus === "live";
  const runGiveaway = async () => {
    if (!isHost || giveawayBusy || !resolvedShowId) return;
    setGiveawayBusy(true);
    setGiveawayMessage("");
    try {
      await apiRequest(`/api/shows/${resolvedShowId}/giveaway`, authToken, {
        method: "POST",
        body: JSON.stringify({ title: "Show giveaway", weight: "0" }),
      });
      setGiveawayMessage("Giveaway awarded to a viewer 🎁");
      showToast("Giveaway awarded 🎁");
    } catch (reason) {
      setGiveawayMessage(
        reason instanceof Error
          ? reason.message
          : "Giveaway could not run. Viewers must be watching live.",
      );
    } finally {
      setGiveawayBusy(false);
    }
  };
  const startItemInRoom = async (item: ShowItem) => {
    if (!isHost || hostBusy || !resolvedShowId) return;
    setHostBusy(true);
    try {
      await apiRequest(`/api/shows/${resolvedShowId}/start-next`, authToken, {
        method: "POST",
        body: JSON.stringify({ item_id: item.item_id }),
      });
      showToast(`Pinned ${item.title} — 60-second auction started`);
      setSheet(null);
    } catch (reason) {
      showToast(reason instanceof Error ? reason.message : "Unable to start that item.");
    } finally {
      setHostBusy(false);
    }
  };

  const productFallback = (
    <ItemImage
      imageUrl={auction.pinnedItemImageUrl ?? pinnedShowItem?.image_url}
      title={auction.pinnedItem ?? showTitle ?? "Live show"}
      height={640}
    />
  );

  const roomContent = (
    <View style={[styles.root, feedMode && pageHeight ? { height: pageHeight } : null]}>
      <StatusBar hidden />
      {room ? (
        <LiveKitRoom
          serverUrl={room.server_url}
          token={room.token}
          connect
          audio={room.role === "host" && publishEnabled}
          video={room.role === "host" && publishEnabled}
          onConnected={() => setLiveKitStatus("")}
          onDisconnected={() =>
            setLiveKitStatus(
              "Live video disconnected — showing the product. Bidding still works.",
            )
          }
          onError={(error) =>
            setLiveKitStatus(
              `Live video unavailable: ${error.message}. Check LiveKit is running; bidding still works.`,
            )
          }
          onMediaDeviceFailure={() =>
            setLiveKitStatus(
              "Camera/microphone permission denied or no device. Allow access in system Settings for ShopOn, then tap Allow camera & go live again.",
            )
          }
        >
          <RoomVideoView fallback={productFallback} isHost={room.role === "host"} />
          {room.role === "host" ? (
            <HostStreamControls
              publishEnabled={publishEnabled}
              onAllowCamera={() => setPublishEnabled(true)}
            />
          ) : null}
        </LiveKitRoom>
      ) : (
        <View style={styles.videoFallback}>
          {productFallback}
          <Text style={styles.fallbackText}>
            {roomError ||
              (authToken
                ? "Connecting to live show..."
                : "Log in to join the live room.")}
          </Text>
        </View>
      )}

      <LiveBottomGradient />

      {/* Top-left: seller identity + LIVE pill */}
      <View style={[styles.topLeft, feedMode && styles.topLeftFeed]}>
        <View style={styles.sellerRow}>
          <Avatar name={sellerName} avatarUrl={sellerAvatarUrl} size={34} />
          <View style={styles.sellerInfo}>
            <Text numberOfLines={1} style={styles.sellerName}>
              {sellerName || showTitle || "ShopOn show"}
            </Text>
            <Text numberOfLines={1} style={styles.showTitle}>
              {showTitle || "Live show"}
            </Text>
          </View>
          <View
            style={[
              styles.livePill,
              (showEnded || auction.isEnded || !auction.pinnedItemId) &&
                styles.endedPill,
            ]}
          >
            <Text
              style={[
                styles.livePillText,
                (showEnded || auction.isEnded || !auction.pinnedItemId) &&
                  styles.endedPillText,
              ]}
            >
              {showEnded
                ? "SHOW ENDED"
                : auction.isEnded
                  ? "AUCTION ENDED"
                  : auction.pinnedItemId
                    ? "● LIVE"
                    : "NOT LIVE"}
            </Text>
          </View>
        </View>
        <View style={styles.chipRow}>
          {!isHost && room ? <FollowPill sellerName={sellerName} sellerId={sellerId} /> : null}
          <WatchToEarnChip />
        </View>
        <Text style={styles.timerChip}>
          60s · Sudden death — timer never extends
        </Text>
        {auction.bidHistory.length > 0 ? (
          <Text style={styles.historyLine}>
            Latest bid: {auction.bidHistory[0].bidderName} ·{" "}
            {formatMoney(auction.bidHistory[0].amountCents)}
          </Text>
        ) : null}
        {auction.bidError ? (
          <Text accessibilityRole="alert" style={styles.bidError}>
            {auction.bidError}
          </Text>
        ) : null}
        {liveKitStatus ? (
          <Text accessibilityRole="alert" style={styles.bidError}>
            {liveKitStatus}
          </Text>
        ) : null}
      </View>

      {/* Top-right: viewer count, then Giveaway card */}
      <ViewerCountPill
        count={viewerCount}
        live={!showEnded && !auction.isEnded && Boolean(auction.pinnedItemId)}
        onPress={() =>
          showToast(
            viewerCount != null
              ? `${viewerCount} watching this show`
              : "Viewer count unavailable right now",
          )
        }
      />
      <GiveawayPill
        isHost={isHost}
        showLive={showLive}
        busy={giveawayBusy}
        lastGiveaway={auction.lastGiveaway}
        message={giveawayMessage}
        entriesCount={giveawayEntries}
        onRunGiveaway={() => void runGiveaway()}
      />

      {/* Left chat overlay + pinned product card */}
      <View style={styles.chatWrap} pointerEvents="box-none">
        <LiveChatOverlay chat={auction.chat} />
      </View>
      <View style={styles.pinnedWrap} pointerEvents="box-none">
        <PinnedProductOverlay
          title={pinnedItem}
          imageUrl={auction.pinnedItemImageUrl ?? pinnedShowItem?.image_url}
          priceLabel={formatMoney(
            auction.isEnded ? frozenCents : auction.currentBidCents,
          )}
          estimateLabel={estimate((auction.isEnded ? frozenCents : auction.currentBidCents) / 100)}
          timerLabel={auction.isEnded ? "Ended" : auction.countdown}
          statusLabel={
            showEnded || auction.isEnded
              ? auction.hasWinner
                ? "SOLD ITEM"
                : "ENDED ITEM"
              : auction.pinnedItemId
                ? "PINNED ITEM"
                : "UP NEXT"
          }
          boosted={boosted}
        />
      </View>

      {/* Right action rail: heart, Boost, Clip, Wallet, Shop */}
      <View style={styles.railWrap} pointerEvents="box-none">
        <LiveActionRail
          boosted={boosted}
          boostCount={boostCount}
          shopCount={showItems.length}
          shopThumbUrl={auction.pinnedItemImageUrl ?? pinnedShowItem?.image_url}
          shopThumbTitle={auction.pinnedItem ?? "Shop"}
          onMore={() => setSheet("more")}
          onClip={() => showToast("Clip saved (prototype)")}
          onBoost={() => setSheet("boost")}
          onShare={() => setSheet("share")}
          onWallet={() => setSheet("payments")}
          onShop={() => setSheet("shop")}
        />
      </View>

      {/* Sheets + won overlay */}
      <LiveRoomSheets
        kind={sheet}
        onClose={() => setSheet(null)}
        openSheet={setSheet}
        sellerName={sellerName}
        showTitle={showTitle}
        showId={resolvedShowId || showId}
        boostCount={boostCount}
        onBoost={() => {
          setBoosted(true);
          setBoostCount((count) => count + 1);
          showToast(
            isHost
              ? "Pinned item highlighted (prototype boost)"
              : "Boost sent 🚀 (prototype)",
          );
        }}
        onToast={showToast}
        onOpenAccount={() => router.push("/account")}
        onBidHistory={() =>
          showToast(
            auction.bidHistory.length
              ? `Latest bid: ${auction.bidHistory[0].bidderName} · ${formatMoney(auction.bidHistory[0].amountCents)}`
              : "No bids yet in this room session",
          )
        }
        shop={{
          items: showItems,
          currency: showCurrency,
          activeItemId: showEnded || auction.isEnded ? null : auction.pinnedItemId,
          focusItemId: focusItemId ?? null,
          isHost,
          startDisabled: Boolean(auction.pinnedItemId) && !auction.isEnded,
          hostBusy,
          preBidIds,
          miniPreviewTitle: auction.pinnedItem ?? showTitle ?? "Live show",
          miniPreviewImageUrl: auction.pinnedItemImageUrl ?? pinnedShowItem?.image_url,
          miniPreviewLive: !showEnded && !auction.isEnded && Boolean(auction.pinnedItemId),
          onPreBid: (item) => {
            setPreBidIds((existing) => new Set(existing).add(item.item_id));
            showToast(`Pre-bid noted for ${item.title} (prototype)`);
          },
          onStartItem: isHost && !showEnded ? (item) => void startItemInRoom(item) : undefined,
        }}
        customBid={{
          nextMinimumCents: auction.nextMinimumBidCents,
          incrementCents: auction.minIncrementCents,
          currency: showCurrency,
          onConfirm: (amountCents) => {
            if (!authToken) {
              setSheet("paymentPrompt");
              return false;
            }
            return auction.placeBidAmount(amountCents);
          },
        }}
      />
      {auction.isEnded &&
      auction.hasWinner &&
      winnerName &&
      wonDismissedFor !== auction.pinnedItemId ? (
        <WonOverlay
          winnerName={winnerName}
          winnerAvatarUrl={
            auction.winnerAvatarUrl ??
            showItems.find((item) => item.item_id === auction.pinnedItemId)
              ?.winner_avatar_url ??
            null
          }
          amountLabel={formatMoney(frozenCents)}
          estimateLabel={estimate(frozenCents / 100)}
          onClose={() => setWonDismissedFor(auction.pinnedItemId)}
        />
      ) : null}

      {/* Chat composer + Custom/Bid row above the bottom edge */}
      <View style={styles.bottomStack}>
        <LiveChatComposer
          value={chatInput}
          onChangeText={setChatInput}
          onSend={() => {
            auction.sendChat(chatInput);
            setChatInput("");
          }}
        />
        <View style={styles.bidBarPad}>
          {auction.bidError ? (
            <Text accessibilityRole="alert" style={styles.bidBarError}>{auction.bidError}</Text>
          ) : null}
          <View style={{ flexDirection: "row", justifyContent: "flex-end", marginBottom: 4 }}><CurrencySelector dark /></View>
        <LiveBidBar
            state={
              !resolvedShowId
                ? "loading"
                : isHost
                  ? "host"
                  : showEnded
                    ? "showEnded"
                    : auction.isEnded
                      ? "ended"
                      : auction.pinnedItemId
                        ? "live"
                        : "awaiting"
            }
            winningLine={
              !showEnded &&
              !auction.isEnded &&
              auction.pinnedItemId &&
              auction.hasWinner &&
              winnerName
                ? `${winnerName} is winning! ${formatMoney(auction.currentBidCents)}${estimate(auction.currentBidCents / 100) ? ` (${estimate(auction.currentBidCents / 100)} est.)` : ""}`
                : null
            }
            bidLabel={`Bid ${formatMoney(auction.nextMinimumBidCents)}`}
          estimateLabel={estimate(auction.nextMinimumBidCents / 100)}
            endedLabel={
              showEnded
                ? "Show ended"
                : auction.hasWinner
                  ? `Sold to ${winnerName ?? "buyer"} · ${formatMoney(frozenCents)}`
                  : "Auction ended — no bids"
            }
            onBid={() => {
              if (!authToken) setSheet("paymentPrompt");
              else auction.placeBid();
            }}
            onCustom={() => setSheet("custom")}
          />
        </View>
      </View>

      <Toast
        message={localToast?.message ?? auction.toastEvent?.message ?? null}
        toastKey={localToast?.key ?? auction.toastEvent?.key}
      />
    </View>
  );

  return roomContent;
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.liveBackground },
  video: { position: "absolute", width: "100%", height: "100%" },
  videoFallback: {
    flex: 1,
    alignItems: "stretch",
    justifyContent: "flex-start",
    backgroundColor: colors.liveBackground,
  },
  fallbackText: {
    color: colors.liveText,
    fontSize: 12,
    fontWeight: "700",
    textAlign: "center",
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.md,
  },
  topLeft: {
    position: "absolute",
    top: spacing.md,
    left: spacing.md,
    right: 132,
    gap: 6,
    zIndex: 20,
  },
  topLeftFeed: { left: 56 },
  sellerRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  sellerAvatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.yellow,
    alignItems: "center",
    justifyContent: "center",
  },
  sellerAvatarText: { color: colors.onYellow, fontWeight: "700", fontSize: 12 },
  sellerInfo: { flexShrink: 1, minWidth: 0 },
  sellerName: { color: colors.liveText, fontWeight: "700", fontSize: 12 },
  showTitle: { color: colors.liveMuted, fontWeight: "700", fontSize: 11 },
  livePill: {
    backgroundColor: colors.live,
    borderRadius: radii.pill,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  endedPill: { backgroundColor: colors.liveOverlay },
  livePillText: {
    color: colors.onAccent,
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 1.5,
  },
  endedPillText: { color: colors.liveMuted },
  timerChip: {
    alignSelf: "flex-start",
    backgroundColor: colors.liveOverlay,
    color: colors.heartYellow,
    borderRadius: radii.pill,
    paddingHorizontal: 9,
    paddingVertical: 4,
    fontSize: 11,
    fontWeight: "700",
    overflow: "hidden",
  },
  historyLine: { color: colors.liveText, fontSize: 11, fontWeight: "700" },
  bidBarError: { color: "#fca5a5", fontSize: 11, fontWeight: "700", textAlign: "center", paddingBottom: 4 },
  bidError: { color: "#fca5a5", fontWeight: "700", fontSize: 12 },
  chatWrap: {
    position: "absolute",
    left: 0,
    right: 0,
    top: 0,
    bottom: 150,
    zIndex: 15,
  },
  pinnedWrap: {
    position: "absolute",
    left: 0,
    right: 0,
    top: 0,
    bottom: 150,
    zIndex: 16,
  },
  railWrap: {
    position: "absolute",
    left: 0,
    right: 0,
    top: 0,
    bottom: 150,
    zIndex: 20,
  },
  shopSheet: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 150,
    zIndex: 45,
    backgroundColor: colors.liveSurface,
    borderTopLeftRadius: radii.xl,
    borderTopRightRadius: radii.xl,
    borderWidth: 1,
    borderColor: colors.liveBorder,
    padding: spacing.md,
    gap: spacing.sm,
  },
  shopHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  shopTitle: { color: colors.liveText, fontSize: 12, fontWeight: "700" },
  shopClose: {
    minHeight: 44,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.liveBorder,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.md,
  },
  shopCloseText: { color: colors.liveText, fontWeight: "700" },
  galleryStripContent: { gap: 10, paddingRight: 16 },
  galleryCard: {
    width: 150,
    borderWidth: 1,
    borderColor: colors.liveBorder,
    borderRadius: radii.md,
    backgroundColor: colors.liveBackground,
    padding: 8,
    gap: 4,
  },
  galleryCardActive: { borderColor: colors.live, borderWidth: 2 },
  galleryCardFocused: { borderColor: colors.brandYellow, borderWidth: 2 },
  galleryTitle: { color: colors.liveText, fontWeight: "700", fontSize: 12 },
  galleryDescription: { color: colors.liveMuted, fontSize: 11, lineHeight: 15 },
  galleryMeta: { color: colors.heartYellow, fontSize: 11, fontWeight: "700" },
  pinButton: {
    minHeight: 44,
    borderRadius: radii.pill,
    backgroundColor: colors.yellow,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.sm,
  },
  pinButtonText: { color: colors.onYellow, fontWeight: "700", fontSize: 12 },
  bottomStack: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 40,
    backgroundColor: "rgba(8,8,10,.96)",
    borderTopWidth: 1,
    borderTopColor: colors.liveBorder,
    paddingBottom: spacing.md,
    gap: spacing.sm,
  },
  swipeTrack: {
    alignSelf: "center",
    width: "92%",
    height: 58,
    borderRadius: 29,
    backgroundColor: colors.liveSurface,
    borderWidth: 1,
    borderColor: colors.liveBorder,
    justifyContent: "center",
  },
  swipeButton: {
    width: "92%",
    maxWidth: 240,
    height: 50,
    marginLeft: 4,
    borderRadius: 25,
    backgroundColor: colors.yellow,
    alignItems: "center",
    justifyContent: "center",
  },
  swipeButtonEnded: { backgroundColor: colors.liveSurface, opacity: 0.95 },
  swipeText: {
    color: colors.onYellow,
    fontWeight: "700",
    textAlign: "center",
    paddingHorizontal: 8,
    fontSize: 12,
  },
  streamControls: {
    position: "absolute",
    top: 118,
    left: spacing.md,
    zIndex: 25,
    gap: 8,
    maxWidth: 230,
  },
  streamStatus: {
    color: colors.liveText,
    fontWeight: "700",
    fontSize: 11,
    backgroundColor: colors.liveOverlay,
    borderRadius: radii.sm,
    paddingHorizontal: 8,
    paddingVertical: 5,
    overflow: "hidden",
  },
  streamButton: {
    minHeight: 44,
    borderRadius: radii.pill,
    backgroundColor: colors.liveOverlay,
    borderWidth: 1,
    borderColor: colors.liveBorder,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.md,
  },
  streamButtonText: { color: colors.liveText, fontWeight: "700", fontSize: 12 },
  pressed: { opacity: 0.72 },
  chipRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm, flexWrap: "wrap" },
  bidBarPad: { paddingHorizontal: spacing.md },
  loadingNote: {
    color: colors.liveMuted,
    fontWeight: "700",
    textAlign: "center",
    paddingVertical: 12,
  },
});
