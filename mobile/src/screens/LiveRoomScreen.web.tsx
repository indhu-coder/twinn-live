import { useCallback, useEffect, useRef, useState } from "react";
import {
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useRouter } from "expo-router";

import { useAuctionSocket } from "../hooks/useAuctionSocket";
import { useAuth } from "../auth";
import { useCurrency } from "../currency";
import { colors, radii, spacing, themedStyles } from "../theme";
import { apiRequest, getApiBaseUrl } from "../api";
import { Avatar } from "../components/Avatar";
import { AvatarCaption, AvatarSetupPanel, AvatarStage } from "../components/AvatarHost";
import { Toast } from "../components/Toast";
import { ItemGallery, formatPrice, listingTypeOf } from "../components/ItemGallery";
import type { ShowItem } from "../components/ItemGallery";
import { ItemImage } from "../components/ItemImage";
import { LiveCamera } from "../components/LiveCamera.web";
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

type Props = {
  showId: string;
  /** Product tapped on Home: highlighted in the queue on arrival. */
  focusItemId?: string;
  /** Vertical live feed: this room is one full-height page. Store/
   * history move into a sheet so paging never fights inner scroll;
   * only the active feed page mounts this screen, so only it holds
   * the auction socket + LiveKit connection. */
  feedMode?: boolean;
  pageHeight?: number;
};

/**
 * Immersive black live room: product/camera stage with dark overlays
 * (seller + LIVE top-left, Giveaway top-right, chat bottom-left,
 * pinned product card, Boost/Clip/Wallet/Shop rail + yellow heart on
 * the right), then the dark Show Store / Bid history below and the
 * sticky bid bar. Yellow home and buyer gating are untouched.
 */
export function LiveRoomScreen({ showId, focusItemId, feedMode = false, pageHeight }: Props) {
  const router = useRouter();
  const { accessToken, user } = useAuth();
  const authToken = accessToken ?? "";
  const [resolvedShowId, setResolvedShowId] = useState("");
  const [showTitle, setShowTitle] = useState("");
  const [sellerId, setSellerId] = useState("");
  const [sellerName, setSellerName] = useState("");
  const [sellerAvatarUrl, setSellerAvatarUrl] = useState<string | null>(null);
  const [roomTab, setRoomTab] = useState<"store" | "history">("store");
  const [hostBusy, setHostBusy] = useState(false);
  const [hostMessage, setHostMessage] = useState("");
  const [showError, setShowError] = useState("");
  const [chatInput, setChatInput] = useState("");
  const [showItems, setShowItems] = useState<ShowItem[]>([]);
  const [showCurrency, setShowCurrency] = useState("INR");
  const { estimate } = useCurrency();
  const [showStatus, setShowStatus] = useState("");
  const [localToast, setLocalToast] = useState<{ message: string; key: number } | null>(null);
  const [boosted, setBoosted] = useState(false);
  const [giveawayBusy, setGiveawayBusy] = useState(false);
  const [buyNowBusyId, setBuyNowBusyId] = useState<string | null>(null);
  const [giveawayMessage, setGiveawayMessage] = useState("");
  const [sheet, setSheet] = useState<LiveSheetKind>(null);
  const [boostCount, setBoostCount] = useState(0);
  const [preBidIds, setPreBidIds] = useState<Set<string>>(new Set());
  const [viewerCount, setViewerCount] = useState<number | null>(null);
  const [giveawayEntries, setGiveawayEntries] = useState<number | null>(null);
  const [wonDismissedFor, setWonDismissedFor] = useState<string | null>(null);
  const [avatarPanelOpen, setAvatarPanelOpen] = useState(false);
  const [avatarVoiceOff, setAvatarVoiceOff] = useState(false);
  const [avatarPhotoUrl, setAvatarPhotoUrl] = useState<string | null>(null);
  // Reference layout: stage is full-bleed edge to edge; in feed
  // mode it fills the whole page and every control overlays it.
  const stageHeight = feedMode && pageHeight ? pageHeight : 660;
  const scrollRef = useRef<ScrollView>(null);
  const storeY = useRef(0);

  const showToast = (message: string) =>
    setLocalToast({ message, key: Date.now() });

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
        seller_name?: string;
        seller_avatar_url?: string | null;
        currency?: string;
        viewer_count?: number | null;
        giveaway_entries?: number | null;
        items?: ShowItem[];
      };
      setResolvedShowId(show.show_id);
      setShowTitle(show.title);
      if (show.status) setShowStatus(show.status);
      if (show.seller_id) setSellerId(show.seller_id);
      if (show.seller_name) setSellerName(show.seller_name);
      setSellerAvatarUrl(show.seller_avatar_url ?? null);
      setShowItems(show.items ?? []);
      if (show.currency) setShowCurrency(show.currency);
      setViewerCount(show.viewer_count ?? null);
      setGiveawayEntries(show.giveaway_entries ?? show.viewer_count ?? null);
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
    void refreshShow(controller.signal).catch((reason: unknown) => {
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
    user?.display_name || user?.email,
    user?.id,
  );
  // Role-known gate: until the show payload resolves seller identity,
  // hide bid/host controls so a host never briefly sees a bid button.
  const roleKnown = Boolean(resolvedShowId && (sellerId || user?.role !== "seller"));

  // Go Live tap is the only trigger (never on open/select): starts
  // the first queued auction; between items, starts the next queued.
  const goLiveNext = async () => {
    if (!isHost || hostBusy || !resolvedShowId) return;
    setHostBusy(true);
    setHostMessage("");
    try {
      const result = await apiRequest<{ title: string }>(
        `/api/shows/${resolvedShowId}/start-next`,
        authToken,
        { method: "POST", body: JSON.stringify({}) },
      );
      setHostMessage(`● Live: ${result.title} — buyers can bid now.`);
      await refreshShow().catch(() => undefined);
    } catch (reason) {
      setHostMessage(
        reason instanceof Error ? reason.message : "Unable to go live.",
      );
    } finally {
      setHostBusy(false);
    }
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

  // Real backend giveaway: run the prepared giveaway listing when one
  // exists (POST .../items/{id}/giveaway/run); otherwise the legacy
  // ad-hoc giveaway. Either picks an active viewer and publishes
  // GIVEAWAY.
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
      await refreshShow().catch(() => undefined);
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

  // Buyer Buy Now: POST .../items/{id}/buy-now (live show only,
  // verified payment method required by backend; demo capture is
  // labelled in the response and surfaced honestly).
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
      await refreshShow().catch(() => undefined);
    } catch (reason) {
      showToast(
        reason instanceof Error ? reason.message : "Buy Now failed. Try again.",
      );
      await refreshShow().catch(() => undefined);
    } finally {
      setBuyNowBusyId(null);
    }
  };

  useEffect(() => {
    if (!resolvedShowId) return;
    void refreshShow().catch(() => undefined);
  }, [auction.pinnedItemId, refreshShow, resolvedShowId]);

  useEffect(() => {
    if (!resolvedShowId) return;
    const timer = setInterval(() => {
      void refreshShow().catch(() => undefined);
    }, 3000);
    return () => clearInterval(timer);
  }, [refreshShow, resolvedShowId]);

  useEffect(() => {
    if (!resolvedShowId || !auction.isEnded) return;
    void refreshShow().catch(() => undefined);
    const timers = [1500, 4000].map((delay) =>
      setTimeout(() => void refreshShow().catch(() => undefined), delay),
    );
    return () => timers.forEach(clearTimeout);
  }, [auction.isEnded, auction.settlementStatus, refreshShow, resolvedShowId]);

  useEffect(() => {
    if (!resolvedShowId || auction.settlementEventSeq === 0) return;
    void refreshShow().catch(() => undefined);
  }, [auction.settlementEventSeq, refreshShow, resolvedShowId]);

  const openShop = () => setSheet("shop");

  const handleBid = () => {
    // Payment-info prompt only when we can tell it is missing:
    // signed-in buyers already have the demo payment method set up.
    if (!authToken) {
      setSheet("paymentPrompt");
      return;
    }
    if (!auction.placeBid() && auction.bidError) showToast(auction.bidError);
  };

  const formatMoney = (cents: number) =>
    (cents / 100).toLocaleString("en-IN", {
      style: "currency",
      currency: showCurrency || "INR",
    });
  const showEnded = auction.showEnded || showStatus === "ended";
  const showLive = !showEnded && showStatus === "live";
  const endedLabel = showEnded ? "ENDED" : auction.hasWinner ? "SOLD" : "ENDED";
  const frozenCents =
    auction.finalBidCents ?? auction.frozenBidCents ?? auction.currentBidCents;
  const winnerName =
    auction.winnerName ??
    showItems.find((item) => item.item_id === auction.pinnedItemId)
      ?.winner_name ??
    null;
  // No accumulative Winners list in the room (user correction
  // 2026-12-21): the winner is one sold chat line + Won overlay;
  // history lives in Activity/Orders only.
  const pinnedShowItem = showItems.find(
    (item) => item.item_id === auction.pinnedItemId,
  );
  // Between items / upcoming: feed page still clearly displays the
  // next queued product (image/title/price), never a blank poster.
  const nextQueuedItem = showItems.find(
    (item) => item.status === "draft" && listingTypeOf(item) === "auction",
  );
  const liveNow = !showEnded && !auction.isEnded && Boolean(auction.pinnedItemId);
  // Camera setup panel: seller only, before go-live only. Once the
  // show is live (incl. between items / sold) it never returns.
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

  const submitChat = () => {
    auction.sendChat(chatInput);
    setChatInput("");
  };

  const storeContent = (
        <View
          style={styles.content}
          onLayout={(event) => {
            storeY.current = event.nativeEvent.layout.y;
          }}
        >
          {isHost ? (
            <View style={styles.hintBanner}>
              <Text style={styles.hintText}>
                {auction.pinnedItemId && !auction.isEnded
                  ? "● Live — buyers can bid now. Tap Next item when this auction ends."
                  : "Tap Go Live — the first queued product goes live for buyers. No pinning needed."}
              </Text>
            </View>
          ) : null}
          {hostMessage ? <Text style={styles.hostMessage}>{hostMessage}</Text> : null}
          {auction.bidError ? (
            <Text accessibilityRole="alert" style={styles.bidError}>
              {auction.bidError}
            </Text>
          ) : null}

          {focusItemId && showItems.some((item) => item.item_id === focusItemId) ? (
            <Text style={styles.hostMessage}>
              {auction.pinnedItemId === focusItemId && !auction.isEnded
                ? `You selected ${showItems.find((item) => item.item_id === focusItemId)?.title} — it is live, bid below.`
                : `You selected ${showItems.find((item) => item.item_id === focusItemId)?.title} — in the queue below. It goes live in queue order.`}
            </Text>
          ) : null}
          <View style={styles.roomTabs}>
            {(
              [
                { key: "store", label: "Show Store / Queue" },
                { key: "history", label: `Bid history (${auction.bidHistory.length})` },
              ] as const
            ).map((entry) => (
              <Pressable
                key={entry.key}
                accessibilityRole="tab"
                accessibilityLabel={entry.label}
                accessibilityState={{ selected: roomTab === entry.key }}
                onPress={() => setRoomTab(entry.key)}
                style={({ pressed }) => [
                  styles.roomTab,
                  roomTab === entry.key && styles.roomTabSelected,
                  pressed && styles.pressed,
                ]}
              >
                <Text
                  style={[
                    styles.roomTabText,
                    roomTab === entry.key && styles.roomTabTextSelected,
                  ]}
                >
                  {entry.label}
                </Text>
              </Pressable>
            ))}
          </View>

          {roomTab === "history" ? (
            <View style={styles.darkCard}>
              <Text style={styles.label}>BID HISTORY</Text>
              {auction.bidHistory.length === 0 ? (
                <Text style={styles.mutedText}>No bids yet in this room session.</Text>
              ) : (
                auction.bidHistory.map((entry) => (
                  <View key={entry.id} style={styles.historyRow}>
                    <Text style={styles.historyBidder}>{entry.bidderName}</Text>
                    <Text numberOfLines={1} style={styles.historyItem}>
                      {entry.itemTitle ?? ""}
                    </Text>
                    <Text style={styles.historyAmount}>
                      {formatMoney(entry.amountCents)}
                    </Text>
                  </View>
                ))
              )}
            </View>
          ) : (
            <View style={styles.galleryCard}>
              <ItemGallery
                items={showItems}
                currency={showCurrency}
                heading="Products in this show"
                subheading="All products with images and descriptions. Tap Join auction on the live item to jump straight to bidding."
                activeItemId={showEnded || auction.isEnded ? null : auction.pinnedItemId}
                selectedItemId={focusItemId ?? null}
                endedItemId={auction.isEnded ? auction.pinnedItemId : null}
                endedFinalPriceCents={frozenCents}
                endedHasWinner={auction.hasWinner}
                endedWinnerName={winnerName}
                onJoinItem={
                  isHost
                    ? undefined
                    : () =>
                        scrollRef.current?.scrollTo({ y: 0, animated: true })
                }
                busy={hostBusy}
                onBuyNow={!isHost && showLive ? (item) => void buyNow(item) : undefined}
                buyNowBusyId={buyNowBusyId}
              />
            </View>
          )}

          {pinnedShowItem?.description ? (
            <View style={styles.darkCard}>
              <Text style={styles.label}>ABOUT THIS ITEM</Text>
              <Text style={styles.itemTitle}>
                {auction.pinnedItem ?? pinnedShowItem.title}
              </Text>
              <Text style={styles.mutedText}>{pinnedShowItem.description}</Text>
              <Text style={styles.nextBid}>
                {auction.isEnded
                  ? auction.hasWinner
                    ? winnerName
                      ? `Sold to ${winnerName} for ${formatMoney(frozenCents)} — amount frozen with this item`
                      : `Final bid ${formatMoney(frozenCents)} — amount frozen with this item`
                    : "No bids — unsold"
                  : `Next minimum bid: ${formatMoney(auction.nextMinimumBidCents)}`}
              </Text>
            </View>
          ) : null}
        </View>
  );

  const stageContent = (
    <>

        <StatusBar hidden />

        {/* Black immersive stage */}
        <View style={styles.stage}>
          {roleKnown && resolvedShowId ? (
            <LiveCamera
              // Remount cleanly per show+role: mounting as viewer
              // before seller identity resolves would connect
              // subscribe-only and the host could never publish.
              key={`${resolvedShowId}-${isHost ? "host" : "viewer"}`}
              showId={resolvedShowId}
              authToken={authToken}
              isHost={isHost}
              setupMode={cameraSetupMode}
              onAvatarMode={() => setAvatarPanelOpen(true)}
              height={stageHeight}
              fallback={
                <ItemImage
                  imageUrl={auction.pinnedItemImageUrl ?? pinnedShowItem?.image_url ?? nextQueuedItem?.image_url}
                  title={auction.pinnedItem ?? showTitle ?? "Live show"}
                  height={stageHeight}
                  square
                />
              }
            />
          ) : (
            <ItemImage
              imageUrl={auction.pinnedItemImageUrl ?? pinnedShowItem?.image_url ?? nextQueuedItem?.image_url}
              title={auction.pinnedItem ?? showTitle ?? "Live show"}
              height={stageHeight}
              square
            />
          )}
          {/* Overlays anchor to the 520px stage image, not the
              camera-controls strip below it. */}
          <View style={[styles.stageOverlay, { height: stageHeight }]} pointerEvents="box-none">
          <LiveTopGradient />
          <LiveBottomGradient />

          {/* Top-left: LIVE pill + seller identity */}
          <View style={[styles.topLeft, feedMode && styles.topLeftFeed]}>
            <View style={styles.sellerRow}>
              <Avatar name={sellerName} avatarUrl={sellerAvatarUrl} size={36} />
              <View style={styles.sellerInfo}>
                <Text numberOfLines={1} style={styles.sellerName}>
                  {sellerName || showTitle || "ShopOn show"}
                </Text>
                {/* No rating/shipping data in backend: show the show
                    title instead of inventing a star score. */}
                <Text numberOfLines={1} style={styles.showTitle}>
                  {showEnded || auction.isEnded
                    ? endedLabel
                    : auction.pinnedItemId
                      ? showTitle || "Live show"
                      : "Not live yet"}
                </Text>
              </View>
              {!isHost && roleKnown ? (
                <FollowPill sellerName={sellerName} sellerId={sellerId} />
              ) : null}
            </View>
            {liveNow ? <WatchToEarnChip /> : null}
            {showError || (!showEnded && !auction.isEnded && !auction.pinnedItemId) ? (
            <Text style={[styles.stageMessage, showError ? styles.stageError : null]}>
              {showError ||
                (showTitle
                  ? "Waiting for the seller to go live."
                  : "Loading show...")}
            </Text>
            ) : null}
          </View>

          {/* Top-right: viewer count, then Giveaway card below it */}
          <ViewerCountPill
            count={viewerCount}
            live={liveNow}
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

          {/* Left chat overlay (hidden while seller camera setup
              panel occupies that zone) + pinned product card */}
          {/* Right rail: More, Clip, Boost, Share, Wallet, Shop */}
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
            onShop={openShop}
          />
          {/* Bottom overlay stack over the stage: composer, winning
              line, pinned row, Custom/Bid — no black bars. */}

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
          <View style={styles.bottomStack} pointerEvents="box-none">
            {!auction.connected ? (
              <Text style={styles.reconnectText}>Reconnecting live chat & bids…</Text>
            ) : null}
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
                onSend={submitChat}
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
            title={auction.pinnedItem ?? nextQueuedItem?.title ?? "Up next"}
            imageUrl={auction.pinnedItemImageUrl ?? pinnedShowItem?.image_url ?? nextQueuedItem?.image_url}
            priceLabel={
              avatarCardType === "buy_now" && avatarCardItem
                ? formatPrice(avatarCardItem.starting_price, showCurrency)
                : !auction.pinnedItemId && nextQueuedItem
                  ? formatPrice(nextQueuedItem.starting_price, showCurrency)
                  : formatMoney(auction.isEnded ? frozenCents : auction.currentBidCents)
            }
            estimateLabel={estimate((auction.isEnded ? frozenCents : auction.currentBidCents) / 100)}
          timerLabel={auction.isEnded ? endedLabel : auction.countdown}
            statusLabel={
              auction.isEnded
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
              } else {
                handleBid();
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
                onSend={submitChat}
                speakerMuted={avatarVoiceOff}
                onToggleSpeaker={() => setAvatarVoiceOff((v) => !v)}
              />
            ) : null}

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
                style={({ pressed }) => [styles.goLiveButton, pressed && styles.pressed, hostBusy && styles.disabled]}
              >
                <Text style={styles.goLiveButtonText}>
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
                !roleKnown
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
              onBid={handleBid}
              onCustom={() => setSheet("custom")}
            />
            ) : null}
          </View>
          </View>
        </View>

        {!feedMode ? storeContent : null}
    </>
  );

  return (
    <View style={[styles.root, feedMode && pageHeight ? { height: pageHeight } : null]}>
      {feedMode ? (
        // No nested ScrollView in feed mode: a disabled nested
        // scroller still captured mouse wheel/touch and blocked
        // the vertical feed from scrolling to the next show.
        <View style={styles.scroll}>{stageContent}</View>
      ) : (
        <ScrollView
          ref={scrollRef}
          style={styles.scroll}
          contentContainerStyle={styles.rootContent}
          showsVerticalScrollIndicator
        >
          {stageContent}
        </ScrollView>
      )}

      {/* Sheets: Boost / Payments / Shop / Share / More / Custom */}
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
        onBidHistory={() => {
          setRoomTab("history");
          if (!feedMode) {
            scrollRef.current?.scrollTo({ y: Math.max(0, storeY.current - 8), animated: true });
          } else {
            showToast(
              auction.bidHistory.length
                ? `Latest bid: ${auction.bidHistory[0].bidderName} · ${formatMoney(auction.bidHistory[0].amountCents)}`
                : "No bids yet in this room session",
            );
          }
        }}
        shop={{
          items: showItems,
          currency: showCurrency,
          activeItemId: showEnded || auction.isEnded ? null : auction.pinnedItemId,
          focusItemId: focusItemId ?? null,
          isHost,
          preBidIds,
          miniPreviewTitle: auction.pinnedItem ?? showTitle ?? "Live show",
          miniPreviewImageUrl: auction.pinnedItemImageUrl ?? pinnedShowItem?.image_url,
          miniPreviewLive: liveNow,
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

      {/* Won celebration overlay */}
      {auction.isEnded &&
      auction.hasWinner &&
      wonDismissedFor !== auction.pinnedItemId ? (
        <WonOverlay
          winnerName={winnerName ?? "Winning buyer"}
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

      <Toast
        message={localToast?.message ?? auction.toastEvent?.message ?? null}
        toastKey={localToast?.key ?? auction.toastEvent?.key}
      />
    </View>
  );
}

const styles = themedStyles(() => StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.liveBackground },
  scroll: { flex: 1, backgroundColor: colors.liveBackground },
  rootContent: { paddingBottom: 24, backgroundColor: colors.liveBackground },
  stage: {
    position: "relative",
    width: "100%",
    maxWidth: 430,
    alignSelf: "center",
    backgroundColor: colors.liveBackground,
    overflow: "hidden",
  },
  stageOverlay: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    zIndex: 10,
  },
  topLeftFeed: { top: 12, left: 12 },
  shopSheet: {
    position: "absolute", left: 0, right: 0, bottom: 0, maxHeight: "78%",
    zIndex: 45, backgroundColor: colors.liveBackground,
    borderTopLeftRadius: radii.xl, borderTopRightRadius: radii.xl,
    borderWidth: 1, borderColor: colors.liveBorder, paddingTop: spacing.sm,
  },
  shopSheetHeader: {
    flexDirection: "row", alignItems: "center", justifyContent: "space-between",
    paddingHorizontal: spacing.lg, paddingVertical: spacing.sm,
  },
  shopSheetTitle: { color: colors.liveText, fontSize: 12, fontWeight: "700" },
  shopClose: {
    minHeight: 44, borderRadius: radii.pill, borderWidth: 1,
    borderColor: colors.liveBorder, alignItems: "center", justifyContent: "center",
    paddingHorizontal: spacing.md,
  },
  shopCloseText: { color: colors.liveText, fontWeight: "700", fontSize: 12 },
  topLeft: { position: "absolute", top: 12, left: 12, right: 138, gap: 4, zIndex: 20 },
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
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: colors.live,
    borderRadius: radii.pill,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  liveDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.onAccent },
  livePillText: { color: colors.onAccent, fontSize: 11, fontWeight: "700", letterSpacing: 1.5 },
  endedPill: { backgroundColor: colors.liveOverlay },
  endedDot: { backgroundColor: colors.liveMuted },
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
  stageMessage: {
    color: colors.liveText,
    fontSize: 12,
    fontWeight: "700",
    lineHeight: 18,
    textShadowColor: "rgba(0,0,0,.85)",
    textShadowRadius: 6,
  },
  stageError: { color: "#fca5a5" },
  content: {
    width: "100%",
    maxWidth: 430,
    alignSelf: "center",
    gap: 12,
    padding: spacing.md,
    paddingBottom: 20,
    backgroundColor: colors.liveBackground,
  },
  galleryCard: {
    backgroundColor: colors.surface,
    borderRadius: radii.xl,
    padding: spacing.lg,
  },
  darkCard: {
    backgroundColor: colors.liveSurface,
    borderWidth: 1,
    borderColor: colors.liveBorder,
    borderRadius: radii.xl,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  label: { color: colors.liveMuted, fontSize: 11, fontWeight: "700", letterSpacing: 1.5 },
  itemTitle: { color: colors.liveText, fontSize: 13, fontWeight: "700" },
  mutedText: { color: colors.liveMuted, fontSize: 12, lineHeight: 20 },
  nextBid: { color: colors.heartYellow, fontSize: 12, fontWeight: "700" },
  bidError: { color: "#fca5a5", fontWeight: "700" },
  hintBanner: { backgroundColor: colors.yellow, borderRadius: radii.md, padding: spacing.md },
  hostControlsRow: { flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" },
  goLiveButton: { alignSelf: "flex-start", minHeight: 42, justifyContent: "center", backgroundColor: "#e53935", borderRadius: 999, paddingHorizontal: 18, paddingVertical: 10, pointerEvents: "auto" } as never,
  goLiveButtonText: { color: "#fff", fontSize: 14, fontWeight: "800" },
  disabled: { opacity: 0.5 },
  hintText: { color: colors.onYellow, fontWeight: "700", lineHeight: 19 },
  hostMessage: { color: colors.liveMuted, fontWeight: "700", lineHeight: 19 },
  roomTabs: {
    flexDirection: "row",
    backgroundColor: colors.liveSurface,
    borderWidth: 1,
    borderColor: colors.liveBorder,
    borderRadius: radii.pill,
    padding: 4,
    gap: 4,
  },
  roomTab: {
    flex: 1,
    minHeight: 44,
    borderRadius: radii.pill,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.sm,
  },
  roomTabSelected: { backgroundColor: colors.yellow },
  roomTabText: { color: colors.liveMuted, fontWeight: "700", fontSize: 12 },
  roomTabTextSelected: { color: colors.onYellow, fontWeight: "700" },
  historyRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: colors.liveBorder,
  },
  historyBidder: { color: colors.liveText, fontWeight: "700", fontSize: 12 },
  historyItem: { flex: 1, color: colors.liveMuted, fontSize: 11 },
  historyAmount: { color: colors.heartYellow, fontWeight: "700" },
  reconnectText: { color: colors.heartYellow, fontSize: 11, fontWeight: "700", textShadowColor: "rgba(0,0,0,.9)", textShadowRadius: 4 },
  bidBarError: { color: "#fca5a5", fontSize: 11, fontWeight: "700", textAlign: "center", paddingBottom: 4 },
  bidBar: { position: "absolute", left: 0, right: 0, bottom: 0, zIndex: 40 },
  chipRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm, flexWrap: "wrap" },
  bidBarInfo: { flex: 1, minWidth: 0 },
  bidBarTitle: { color: colors.liveMuted, fontSize: 11, fontWeight: "700" },
  bidBarAmount: { color: colors.liveText, fontSize: 13, fontWeight: "700" },
  hostNote: { color: colors.liveMuted, fontWeight: "700", fontSize: 12 },
  bidButton: {
    minHeight: 54,
    minWidth: 150,
    maxWidth: "62%",
    flexShrink: 1,
    borderRadius: radii.pill,
    backgroundColor: colors.yellow,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.lg,
  },
  bidButtonEnded: { backgroundColor: colors.liveSurface, opacity: 0.95 },
  bidButtonText: { color: colors.onYellow, fontSize: 12, fontWeight: "700", textAlign: "center" },
  bottomStack: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 12,
    paddingBottom: 12,
    gap: 6,
    zIndex: 30,
  },
  currencyRow: { flexDirection: "row", justifyContent: "flex-end", marginBottom: -4 },
  avatarButton: { alignSelf: "flex-start", minHeight: 42, justifyContent: "center", backgroundColor: colors.heartYellow, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8, pointerEvents: "auto" } as never,
  avatarButtonText: { color: colors.onYellow, fontSize: 12, fontWeight: "800" },
  pressed: { opacity: 0.72 },
}));
