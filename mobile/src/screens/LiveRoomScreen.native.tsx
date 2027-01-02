import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  PermissionsAndroid,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
// NO static @livekit/react-native import here: loading native
// WebRTC on live-room entry crashed the app on Android 16 for
// both seller and buyer. LiveKitStage.native is dynamically
// imported only after an explicit camera/video tap.
import type { ComponentType } from "react";
type LiveKitStageProps = {
  serverUrl: string; token: string; role: "host" | "viewer";
  setupMode?: boolean; micGranted?: boolean; fallback?: ReactNode;
  onStatus: (message: string) => void;
};

import { useAuctionSocket } from "../hooks/useAuctionSocket";
import { useAuth } from "../auth";
import { useCurrency } from "../currency";
import { colors, radii, spacing, themedStyles } from "../theme";
import { apiRequest, getApiBaseUrl } from "../api";
import { useRouter } from "expo-router";
import {
  FollowPill,
  GiveawayPill,
  LiveActionRail,
  LiveBidBar,
  LiveBottomGradient,
  LiveTopGradient,
  LiveChatComposer,
  LiveChatOverlay,
  PinnedProductOverlay,
  ViewerCountPill,
  WatchToEarnChip,
  WinningLine,
  WonOverlay,
} from "../components/LiveRoomChrome";
import { LiveRoomSheets } from "../components/LiveSheets";
import type { LiveSheetKind } from "../components/LiveSheets";
import { ItemImage } from "../components/ItemImage";
import { Avatar } from "../components/Avatar";
import { AvatarCaption, AvatarSetupPanel, AvatarStage } from "../components/AvatarHost";
import { Toast } from "../components/Toast";
import { LiveErrorBoundary } from "../components/LiveErrorBoundary";
import { formatPrice, listingTypeOf } from "../components/ItemGallery";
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
  room: string;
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
  const [avatarPanelOpen, setAvatarPanelOpen] = useState(false);
  const [avatarVoiceOff, setAvatarVoiceOff] = useState(false);
  const [avatarPhotoUrl, setAvatarPhotoUrl] = useState<string | null>(null);
  const [hostBusy, setHostBusy] = useState(false);
  // Native host publishing is opt-in on explicit tap (OS permission
  // prompt then); buyers never publish / never get asked.
  const [publishEnabled, setPublishEnabled] = useState(false);
  const [micGranted, setMicGranted] = useState(true);
  const [liveKitRequested, setLiveKitRequested] = useState(false);
  const [Stage, setStage] = useState<ComponentType<LiveKitStageProps> | null>(null);
  const [liveKitStatus, setLiveKitStatus] = useState("");
  const [tokenRetry, setTokenRetry] = useState(0);
  const [giveawayBusy, setGiveawayBusy] = useState(false);
  const [buyNowBusyId, setBuyNowBusyId] = useState<string | null>(null);
  const [giveawayMessage, setGiveawayMessage] = useState("");
  const showToast = (message: string) => setLocalToast({ message, key: Date.now() });

  const requestLiveKit = async (host: boolean) => {
    console.info("[ShopOn LiveCrashGuard2] livekit requested host=", host);
    try {
      if (host && Platform.OS === "android") {
        const granted = await PermissionsAndroid.requestMultiple([
          PermissionsAndroid.PERMISSIONS.CAMERA,
          PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
        ]);
        setMicGranted(granted[PermissionsAndroid.PERMISSIONS.RECORD_AUDIO] === PermissionsAndroid.RESULTS.GRANTED);
        if (granted[PermissionsAndroid.PERMISSIONS.CAMERA] !== PermissionsAndroid.RESULTS.GRANTED) {
          setLiveKitStatus("Camera permission denied. Allow camera in Android Settings > Apps > ShopOn > Permissions, then retry.");
          return;
        }
      }
      setLiveKitStatus(host ? "Starting camera…" : "Connecting seller video…");
      // Deferred require: Metro executes the LiveKit module only
      // now, on explicit tap, never on live-room entry.
      const mod = require("../components/LiveKitStage.native") as { default: ComponentType<LiveKitStageProps> };
      setStage(() => mod.default);
      setPublishEnabled(host);
      setLiveKitRequested(true);
    } catch (e) {
      console.error("[ShopOn LiveCrashGuard2] livekit load failed", e);
      setLiveKitStatus("Live video could not start — showing the product. Bidding still works.");
    }
  };
  const allowCamera = () => void requestLiveKit(true);

  useEffect(() => {
    const controller = new AbortController();
    setResolvedShowId("");
    setShowTitle("");
    setRoom(null);
    setRoomError("");
    setPublishEnabled(false);
    setLiveKitRequested(false);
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
        if (!response.ok) {
          const body = (await response.json().catch(() => null)) as
            | { detail?: string }
            | null;
          console.warn("[ShopOn LiveKit] token request failed", response.status);
          throw new Error(body?.detail ?? "Unable to join live room. Please try again.");
        }
        const value = (await response.json()) as RoomTokenResponse;
        if (!controller.signal.aborted) {
          setRoom(value);
        }
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) {
          setRoomError(
            reason instanceof Error ? reason.message : "Unable to load this show.",
          );
        }
      });

    return () => controller.abort();
  }, [authToken, showId, tokenRetry]);

  const auction = useAuctionSocket(resolvedShowId, room?.role, authToken, user?.display_name || user?.email, user?.id);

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
    () => auction.pinnedItem ?? "Up next",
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
  // Between items / upcoming: feed page still clearly displays the
  // next queued product (image/title/price), never a blank poster.
  const nextQueuedItem = showItems.find(
    (item) => item.status === "draft" && listingTypeOf(item) === "auction",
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
  const liveNow = !showEnded && !auction.isEnded && Boolean(auction.pinnedItemId);
  const cameraSetupMode = isHost && !showLive && !showEnded && !auction.pinnedItemId;
  const avatarPresenting = Boolean(auction.avatarPresent);
  // Sample-video product card (avatar mode): white card, real
  // Buy Now for buy-now listings, real Bid for live auctions.
  const avatarCardItem = pinnedShowItem ?? nextQueuedItem ?? null;
  const avatarCardType = avatarCardItem ? listingTypeOf(avatarCardItem) : "auction";
  const avatarActionLabel = isHost
    ? "Your listing"
    : showEnded || auction.isEnded
      ? auction.hasWinner
        ? "Sold"
        : "Ended"
      : avatarCardType === "buy_now"
        ? buyNowBusyId === avatarCardItem?.item_id
          ? "Buying…"
          : "Buy Now"
        : auction.pinnedItemId
          ? `Bid ${formatMoney(auction.nextMinimumBidCents)}`
          : "Up next";
  const avatarActionDisabled =
    isHost ||
    showEnded ||
    auction.isEnded ||
    !avatarCardItem ||
    (avatarCardType === "buy_now"
      ? !showLive || buyNowBusyId === avatarCardItem.item_id
      : !auction.pinnedItemId);
  const avatarPauseAnswers =
    auction.isEnded || showEnded ||
    (liveNow && auction.countdown !== "00:00" &&
      Number(auction.countdown.split(":")[1] ?? 99) <= 5);
  const stopAvatar = async () => {
    try {
      await apiRequest(`/api/shows/${resolvedShowId}/avatar-stop`, authToken, {
        method: "POST", body: JSON.stringify({}),
      });
    } catch { /* socket stop event / local state still clears */ }
  };
  const nextGiveawayListing = showItems.find(
    (item) =>
      listingTypeOf(item) === "giveaway" &&
      item.status === "draft" &&
      (item.quantity ?? 1) > 0,
  );
  const lastAwardedGiveaway = [...showItems]
    .reverse()
    .find((item) => listingTypeOf(item) === "giveaway" && item.winner_name);
  const runGiveaway = async (listing?: ShowItem) => {
    if (!isHost || giveawayBusy || !resolvedShowId) return;
    const target = listing ?? nextGiveawayListing;
    setGiveawayBusy(true);
    setGiveawayMessage("");
    try {
      const result = target
        ? await apiRequest<{ winner_name?: string | null; title: string }>(
            `/api/shows/${resolvedShowId}/items/${target.item_id}/giveaway/run`,
            authToken,
            { method: "POST", body: JSON.stringify({}) },
          )
        : await apiRequest<{ winner_name?: string | null; title: string }>(
            `/api/shows/${resolvedShowId}/giveaway`,
            authToken,
            {
              method: "POST",
              body: JSON.stringify({ title: "Show giveaway", weight: "0" }),
            },
          );
      setGiveawayMessage(
        result.winner_name
          ? `Giveaway "${result.title}" awarded to ${result.winner_name}`
          : "Giveaway awarded to a viewer",
      );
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
  const buyNow = async (item: ShowItem) => {
    if (isHost || buyNowBusyId || !resolvedShowId) return;
    if (!authToken) {
      setSheet("paymentPrompt");
      return;
    }
    setBuyNowBusyId(item.item_id);
    try {
      const result = await apiRequest<{
        total_amount: string;
        currency: string;
        quantity_remaining: number;
        payment?: { demo?: boolean | null; note?: string | null };
      }>(`/api/shows/${resolvedShowId}/items/${item.item_id}/buy-now`, authToken, {
        method: "POST",
        body: JSON.stringify({
          quantity: 1,
          idempotency_key: `${item.item_id}-${Date.now()}`,
        }),
      });
      showToast(
        `Bought ${item.title} for ${formatPrice(result.total_amount, result.currency)}` +
          (result.payment?.demo ? " · Demo checkout, no real money moved" : "") +
          (result.quantity_remaining > 0
            ? ` · ${result.quantity_remaining} left`
            : " · sold out"),
      );
    } catch (reason) {
      showToast(
        reason instanceof Error ? reason.message : "Buy Now failed. Try again.",
      );
    } finally {
      setBuyNowBusyId(null);
    }
  };
  // Go Live tap is the only trigger (never on open/select): starts
  // the first queued auction; between items, starts the next queued.
  const goLiveNext = async () => {
    if (!isHost || hostBusy || !resolvedShowId) return;
    setHostBusy(true);
    try {
      const result = await apiRequest<{ title: string }>(
        `/api/shows/${resolvedShowId}/start-next`,
        authToken,
        { method: "POST", body: JSON.stringify({}) },
      );
      showToast(`● Live: ${result.title} — buyers can bid now`);
      setSheet(null);
    } catch (reason) {
      showToast(reason instanceof Error ? reason.message : "Unable to go live.");
    } finally {
      setHostBusy(false);
    }
  };

  const productFallback = (
    <ItemImage
      imageUrl={auction.pinnedItemImageUrl ?? pinnedShowItem?.image_url ?? nextQueuedItem?.image_url}
      title={auction.pinnedItem ?? showTitle ?? "Live show"}
      height={feedMode && pageHeight ? pageHeight : 760}
      square
    />
  );

  const roomContent = (
    <View style={[styles.root, feedMode && pageHeight ? { height: pageHeight } : null]}>
      <StatusBar hidden />
      {liveKitRequested && Stage && room && room.token && room.server_url?.startsWith("ws") ? (
        <Stage
          serverUrl={room.server_url}
          token={room.token}
          role={room.role}
          setupMode={cameraSetupMode}
          micGranted={micGranted}
          fallback={productFallback}
          onStatus={setLiveKitStatus}
        />
      ) : (
        <View style={styles.videoFallback}>
          {productFallback}
          <Text selectable style={styles.fallbackText}>
            {roomError ||
              (!authToken
                ? "Log in to join the live room."
                : isHost
                  ? "Product preview — tap Allow camera when ready, then Go Live to start bidding."
                  : "Showing the product. Tap Watch seller video for live camera. Bidding/chat work either way.")}
          </Text>
          {authToken && room ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={isHost ? "Allow camera" : "Watch seller video"}
              onPress={() => void requestLiveKit(isHost)}
              style={({ pressed }) => [styles.videoStartButton, pressed && styles.pressed]}
            >
              <Text style={styles.videoStartText}>
                {isHost ? "Allow camera" : "Watch seller video"}
              </Text>
            </Pressable>
          ) : null}
        </View>
      )}

      <LiveTopGradient />
      <LiveBottomGradient />

      {/* Top-left: seller identity + LIVE pill */}
      <View style={[styles.topLeft, feedMode && styles.topLeftFeed]}>
        <View style={styles.sellerRow}>
          <Avatar name={sellerName} avatarUrl={sellerAvatarUrl} size={36} />
          <View style={styles.sellerInfo}>
            <Text numberOfLines={1} style={styles.sellerName}>
              {sellerName || showTitle || "ShopOn show"}
            </Text>
            {/* No rating/shipping data in backend: show title, never
                an invented star score. */}
            <Text numberOfLines={1} style={styles.showTitle}>
              {showEnded
                ? "Show ended"
                : auction.isEnded
                  ? "Auction ended"
                  : auction.pinnedItemId
                    ? showTitle || "Live show"
                    : "Not live yet"}
            </Text>
          </View>
          {!isHost && room ? <FollowPill sellerName={sellerName} sellerId={sellerId} /> : null}
        </View>
        {liveNow ? <WatchToEarnChip /> : null}
        {liveKitStatus && !isHost && /could not|failed|unavailable/i.test(liveKitStatus) ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Reconnect seller video" onPress={() => { setPublishEnabled(false); setLiveKitRequested(false); setLiveKitStatus(""); setRoom(null); setTokenRetry((n) => n + 1); }} style={({ pressed }) => [styles.diagnosticButton, pressed && styles.pressed]}>
            <Text style={styles.diagnosticButtonText}>Reconnect video</Text>
          </Pressable>
        ) : null}
        {liveKitStatus && isHost ? (
          <View style={styles.diagnosticBox}>
            <Text selectable accessibilityRole="alert" style={styles.bidError}>
              {liveKitStatus}
            </Text>
            <View style={styles.diagnosticActions}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Reconnect seller video with a fresh token"
                onPress={() => {
                  // Fresh token fetch: a token minted before a key
                  // rotation stays invalid until re-fetched.
                  setPublishEnabled(false);
                  setLiveKitRequested(false);
                  setLiveKitStatus("");
                  setRoom(null);
                  setTokenRetry((n) => n + 1);
                }}
                style={({ pressed }) => [styles.diagnosticButton, pressed && styles.pressed]}
              >
                <Text style={styles.diagnosticButtonText}>Reconnect video</Text>
              </Pressable>
            </View>
          </View>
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
        prizeTitle={nextGiveawayListing?.title ?? null}
        prizeFollowersOnly={Boolean(nextGiveawayListing?.giveaway_followers_only)}
        winnerName={lastAwardedGiveaway?.winner_name ?? null}
        message={giveawayMessage}
        entriesCount={giveawayEntries}
        onRunGiveaway={() => void runGiveaway()}
      />

      {/* Chat lives in flow inside the bottom stack (below), above
          the composer — never an absolute overlay that can collide
          with bid/sold messages. */}
      {/* Right action rail: heart, Boost, Clip, Wallet, Shop */}
      <View style={styles.railWrap} pointerEvents="box-none">
        <LiveActionRail
          boosted={boosted}
          boostCount={boostCount}
          shopCount={showItems.length}
          shopThumbUrl={auction.pinnedItemImageUrl ?? pinnedShowItem?.image_url}
          shopThumbTitle={auction.pinnedItem ?? "Shop"}
          onMore={() => setSheet("more")}
          onClip={() => showToast("Clip saved")}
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
              ? "Live item highlighted"
              : "Boost sent",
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
          preBidIds,
          miniPreviewTitle: auction.pinnedItem ?? showTitle ?? "Live show",
          miniPreviewImageUrl: auction.pinnedItemImageUrl ?? pinnedShowItem?.image_url,
          miniPreviewLive: !showEnded && !auction.isEnded && Boolean(auction.pinnedItemId),
          onPreBid: (item) => {
            setPreBidIds((existing) => new Set(existing).add(item.item_id));
            showToast(`Pre-bid noted for ${item.title}`);
          },
          onBuyNow: !isHost && showLive ? (item) => void buyNow(item) : undefined,
          buyNowBusyId,
          onRunGiveaway: isHost && showLive ? (item) => void runGiveaway(item) : undefined,
          giveawayBusy,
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

      {auction.avatarPresent ? (
        <AvatarStage
          present={auction.avatarPresent}
          answer={auction.avatarAnswer}
          isHost={isHost}
          authToken={authToken}
          showId={resolvedShowId ?? ""}
          voiceOff={avatarVoiceOff}
          onStop={isHost ? () => void stopAvatar() : undefined}
        />
      ) : null}
      {isHost && avatarPanelOpen && resolvedShowId ? (
        <AvatarSetupPanel
          showId={resolvedShowId}
          authToken={authToken}
          sellerName={sellerName || user?.display_name || "Seller"}
          itemId={auction.pinnedItemId ?? nextQueuedItem?.item_id ?? null}
          itemTitle={auction.pinnedItem ?? nextQueuedItem?.title ?? ""}
          presenting={avatarPresenting}
          chat={auction.chat}
          pauseAnswers={avatarPauseAnswers}
          onClose={() => setAvatarPanelOpen(false)}
          onPresentingChange={() => undefined}
        />
      ) : null}
      <View style={styles.bottomStack}>
        <LiveChatOverlay
          chat={auction.chat}
          compact={cameraSetupMode}
          bubbles={avatarPresenting}
          highlightName={auction.avatarAnswer?.askerName ?? null}
          highlightText={auction.avatarAnswer?.question ?? null}
        />
        {auction.avatarPresent ? (
          <AvatarCaption
            present={auction.avatarPresent}
            answer={auction.avatarAnswer}
          />
        ) : (
          <LiveChatComposer
            value={chatInput}
            onChangeText={setChatInput}
            onSend={() => {
              auction.sendChat(chatInput);
              setChatInput("");
            }}
          />
        )}
        {liveNow && auction.hasWinner && winnerName ? (
          <WinningLine
            name={winnerName}
            avatarUrl={
              auction.winnerAvatarUrl ??
              showItems.find((item) => item.item_id === auction.pinnedItemId)
                ?.winner_avatar_url ??
              null
            }
          />
        ) : null}
        <PinnedProductOverlay
          title={auction.pinnedItem ?? nextQueuedItem?.title ?? pinnedItem}
          imageUrl={auction.pinnedItemImageUrl ?? pinnedShowItem?.image_url ?? nextQueuedItem?.image_url}
          priceLabel={
            avatarCardType === "buy_now" && avatarCardItem
              ? formatPrice(avatarCardItem.starting_price, showCurrency)
              : !auction.pinnedItemId && nextQueuedItem
                ? formatPrice(nextQueuedItem.starting_price, showCurrency)
                : formatMoney(auction.isEnded ? frozenCents : auction.currentBidCents)
          }
          estimateLabel={estimate((auction.isEnded ? frozenCents : auction.currentBidCents) / 100)}
          timerLabel={auction.isEnded ? "Ended" : auction.countdown}
          statusLabel={
            showEnded || auction.isEnded
              ? auction.hasWinner
                ? "SOLD ITEM"
                : "ENDED ITEM"
              : auction.pinnedItemId
                ? "LIVE ITEM"
                : "UP NEXT"
          }
          conditionLabel={
            pinnedShowItem?.description
              ? pinnedShowItem.description.split(/[.—]/)[0].trim()
              : null
          }
          boosted={boosted}
          youtubeUrl={pinnedShowItem?.youtube_url ?? nextQueuedItem?.youtube_url}
          sampleCard={avatarPresenting}
          actionLabel={avatarActionLabel}
          actionDisabled={avatarActionDisabled}
          onAction={() => {
            if (avatarCardType === "buy_now" && avatarCardItem) {
              void buyNow(avatarCardItem);
            } else if (!authToken) {
              setSheet("paymentPrompt");
            } else {
              auction.placeBid();
            }
          }}
          secondaryLabel={
            avatarPresenting && !isHost && avatarCardType !== "buy_now" && auction.pinnedItemId
              ? "Custom"
              : undefined
          }
          onSecondary={() => setSheet("custom")}
        />
        {avatarPresenting ? (
          <LiveChatComposer
            value={chatInput}
            onChangeText={setChatInput}
            onSend={() => {
              auction.sendChat(chatInput);
              setChatInput("");
            }}
            speakerMuted={avatarVoiceOff}
            onToggleSpeaker={() => setAvatarVoiceOff((v) => !v)}
          />
        ) : null}
        <View>
          {auction.bidError ? (
            <Text accessibilityRole="alert" style={styles.bidBarError}>{auction.bidError}</Text>
          ) : null}
                <View style={styles.hostControlsRow}>
            {isHost && !showEnded && !liveNow ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={showLive ? "Start next queued item" : "Go live with first queued product"}
            accessibilityState={{ disabled: hostBusy }}
            disabled={hostBusy}
            onPress={() => void goLiveNext()}
            style={({ pressed }) => [styles.goLiveButton, pressed && styles.pressed]}
          >
            <Text style={styles.videoStartText}>
              {hostBusy ? "Starting…" : showLive ? "▶ Next item" : "● Go Live"}
            </Text>
          </Pressable>
        ) : null}
        {isHost && !showEnded ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="AI Avatar host"
            onPress={() => setAvatarPanelOpen((open) => !open)}
            style={({ pressed }) => [styles.avatarButton, pressed && styles.pressed]}
          >
            <Text style={styles.avatarButtonText}>
              {avatarPresenting ? "Avatar controls" : "Real AI Avatar"}
            </Text>
          </Pressable>
        ) : null}
            </View>

        {!avatarPresenting ? (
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
        ) : null}
        </View>
      </View>

      <Toast
        message={localToast?.message ?? auction.toastEvent?.message ?? null}
        toastKey={localToast?.key ?? auction.toastEvent?.key}
      />
    </View>
  );

  return <LiveErrorBoundary label="live-room">{roomContent}</LiveErrorBoundary>;
}

const styles = themedStyles(() => StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.liveBackground },
  video: { position: "absolute", width: "100%", height: "100%" },
  videoFallback: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: colors.liveBackground },
  fallbackText: { position: "absolute", top: 210, left: 24, right: 76, color: colors.liveText, fontSize: 12, fontWeight: "700", textShadowColor: "rgba(0,0,0,.85)", textShadowRadius: 4 },
  topLeft: { position: "absolute", top: 12, left: 12, right: 138, gap: 4, zIndex: 20 },
  topLeftFeed: { top: 12, left: 12 },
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
  sellerName: { color: colors.liveText, fontWeight: "800", fontSize: 13, textShadowColor: "rgba(0,0,0,.85)", textShadowRadius: 5 },
  showTitle: { color: "rgba(255,255,255,.85)", fontWeight: "600", fontSize: 10, textShadowColor: "rgba(0,0,0,.85)", textShadowRadius: 5 },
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
  bidError: { color: "#fca5a5", fontWeight: "700", fontSize: 12, lineHeight: 16 },
  diagnosticBox: { gap: 5, maxWidth: 340, backgroundColor: "rgba(8,8,10,.78)", borderRadius: radii.md, padding: 8 },
  diagnosticText: { color: "#fde68a", fontWeight: "600", fontSize: 10, lineHeight: 14 },
  diagnosticActions: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  diagnosticButton: { minHeight: 32, borderRadius: radii.pill, backgroundColor: colors.yellow, alignItems: "center", justifyContent: "center", paddingHorizontal: 10 },
  diagnosticButtonText: { color: colors.onYellow, fontWeight: "700", fontSize: 10 },
  pinnedWrap: {
    position: "absolute",
    left: 0,
    right: 0,
    top: 0,
    bottom: 150,
    zIndex: 16,
  },
  railWrap: { position: "absolute", left: 0, right: 0, top: 0, bottom: 0, zIndex: 20 },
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
  bottomStack: { position: "absolute", left: 0, right: 0, bottom: 0, zIndex: 40, paddingHorizontal: 12, paddingBottom: 12, gap: 6, backgroundColor: "transparent" },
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
  streamControls: { position: "absolute", bottom: 258, left: spacing.md, right: 76, zIndex: 25, gap: 8, maxWidth: 320, backgroundColor: "rgba(8,8,10,.72)", borderWidth: 1, borderColor: colors.liveBorder, borderRadius: radii.md, padding: 8 },
  compactControls: { position: "absolute", top: 204, left: spacing.md, zIndex: 25, flexDirection: "row", alignItems: "center", gap: 6 },
  iconButton: {
    width: 36, height: 36, borderRadius: 18,
    backgroundColor: "rgba(8,8,10,.72)",
    borderWidth: 1, borderColor: colors.liveBorder,
    alignItems: "center", justifyContent: "center",
  },
  iconText: { fontSize: 15 },
  compactStart: {
    minHeight: 36, borderRadius: radii.pill, backgroundColor: colors.live,
    alignItems: "center", justifyContent: "center", paddingHorizontal: 12,
  },
  compactStartText: { color: colors.onAccent, fontWeight: "700", fontSize: 11 },
  compactLive: { color: "#4ade80", fontWeight: "700", fontSize: 11 }, 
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
  hostControlsRow: { flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" },
  goLiveButton: { alignSelf: "flex-start", minHeight: 50, borderRadius: radii.pill, backgroundColor: colors.live, alignItems: "center", justifyContent: "center", paddingHorizontal: 20, marginVertical: 6 },
  videoStartButton: { position: "absolute", top: 250, left: 24, minHeight: 44, borderRadius: radii.pill, backgroundColor: colors.live, alignItems: "center", justifyContent: "center", paddingHorizontal: 16, zIndex: 30 },
  videoStartText: { color: colors.onAccent, fontWeight: "800", fontSize: 12 },
  avatarButton: { alignSelf: "flex-start", minHeight: 42, justifyContent: "center", backgroundColor: colors.heartYellow, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8, pointerEvents: "auto" } as never,
  avatarButtonText: { color: colors.onYellow, fontSize: 12, fontWeight: "800" },
  pressed: { opacity: 0.72 },
  chipRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm, flexWrap: "wrap" },
  currencyRow: { flexDirection: "row", justifyContent: "flex-end", marginBottom: -4 },
  loadingNote: {
    color: colors.liveMuted,
    fontWeight: "700",
    textAlign: "center",
    paddingVertical: 12,
  },
}));
