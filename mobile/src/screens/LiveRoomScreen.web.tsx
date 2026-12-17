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
import { CurrencySelector, useCurrency } from "../currency";
import { colors, radii, spacing } from "../theme";
import { apiRequest, getApiBaseUrl } from "../api";
import { Avatar } from "../components/Avatar";
import { Toast } from "../components/Toast";
import { ItemGallery } from "../components/ItemGallery";
import type { ShowItem } from "../components/ItemGallery";
import { ItemImage } from "../components/ItemImage";
import { LiveCamera } from "../components/LiveCamera.web";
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
  const [giveawayMessage, setGiveawayMessage] = useState("");
  const [sheet, setSheet] = useState<LiveSheetKind>(null);
  const [boostCount, setBoostCount] = useState(0);
  const [preBidIds, setPreBidIds] = useState<Set<string>>(new Set());
  const [viewerCount, setViewerCount] = useState<number | null>(null);
  const [giveawayEntries, setGiveawayEntries] = useState<number | null>(null);
  const [wonDismissedFor, setWonDismissedFor] = useState<string | null>(null);
  const stageHeight =
    feedMode && pageHeight ? Math.max(340, pageHeight - 150) : 520;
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
  );
  // Role-known gate: until the show payload resolves seller identity,
  // hide bid/host controls so a host never briefly sees a bid button.
  const roleKnown = Boolean(resolvedShowId && (sellerId || user?.role !== "seller"));

  const startItemInRoom = async (item: ShowItem) => {
    if (!isHost || hostBusy) return;
    setHostBusy(true);
    setHostMessage("");
    try {
      await apiRequest(`/api/shows/${resolvedShowId}/start-next`, authToken, {
        method: "POST",
        body: JSON.stringify({ item_id: item.item_id }),
      });
      setHostMessage(`Pinned ${item.title} — 60-second auction started.`);
      await refreshShow().catch(() => undefined);
    } catch (reason) {
      setHostMessage(
        reason instanceof Error ? reason.message : "Unable to start that item.",
      );
    } finally {
      setHostBusy(false);
    }
  };

  // Real backend giveaway: POST /api/shows/{id}/giveaway picks an
  // active viewer, awards a free order item, publishes GIVEAWAY.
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
  const soldText = winnerName
    ? `sold to ${winnerName} for ${formatMoney(frozenCents)}`
    : `sold for ${formatMoney(frozenCents)}`;
  const pinnedShowItem = showItems.find(
    (item) => item.item_id === auction.pinnedItemId,
  );
  const liveNow = !showEnded && !auction.isEnded && Boolean(auction.pinnedItemId);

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
                  ? "Item pinned — buyers can see it now. Pin the next lot when this auction ends."
                  : "Pin a lot from the queue below to showcase it, then its 60-second auction starts."}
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
                : `You selected ${showItems.find((item) => item.item_id === focusItemId)?.title} — highlighted in the queue below. Waiting for the seller to pin it.`}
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
                onStartItem={isHost && !showEnded ? startItemInRoom : undefined}
                startDisabled={Boolean(auction.pinnedItemId) && !auction.isEnded}
                busy={hostBusy}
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

  return (
    <View style={[styles.root, feedMode && pageHeight ? { height: pageHeight } : null]}>
      <ScrollView
        ref={scrollRef}
        style={styles.scroll}
        contentContainerStyle={styles.rootContent}
        scrollEnabled={!feedMode}
        showsVerticalScrollIndicator={!feedMode}
      >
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
              height={stageHeight}
              fallback={
                <ItemImage
                  imageUrl={auction.pinnedItemImageUrl ?? pinnedShowItem?.image_url}
                  title={auction.pinnedItem ?? showTitle ?? "Live show"}
                  height={stageHeight}
                />
              }
            />
          ) : (
            <ItemImage
              imageUrl={auction.pinnedItemImageUrl ?? pinnedShowItem?.image_url}
              title={auction.pinnedItem ?? showTitle ?? "Live show"}
              height={stageHeight}
            />
          )}
          {/* Overlays anchor to the 520px stage image, not the
              camera-controls strip below it. */}
          <View style={[styles.stageOverlay, { height: stageHeight }]} pointerEvents="box-none">
          <LiveBottomGradient />

          {/* Top-left: LIVE pill + seller identity */}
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
                style={[styles.livePill, !liveNow && styles.endedPill]}
              >
                <View style={[styles.liveDot, !liveNow && styles.endedDot]} />
                <Text
                  style={[
                    styles.livePillText,
                    !liveNow && styles.endedPillText,
                  ]}
                >
                  {showEnded || auction.isEnded
                    ? endedLabel
                    : auction.pinnedItemId
                      ? "LIVE"
                      : "NOT LIVE"}
                </Text>
              </View>
            </View>
            <View style={styles.chipRow}>
              {!isHost && roleKnown ? (
                <FollowPill sellerName={sellerName} sellerId={sellerId} />
              ) : null}
              <WatchToEarnChip />
            </View>
            <Text style={styles.timerChip}>
              60s · Sudden death — timer never extends
            </Text>
            {showError || showEnded || auction.isEnded || !auction.pinnedItemId ? (
            <Text style={[styles.stageMessage, showError ? styles.stageError : null]}>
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
              message={giveawayMessage}
              entriesCount={giveawayEntries}
            onRunGiveaway={() => void runGiveaway()}
          />

          {/* Left chat overlay + pinned product card */}
          <LiveChatOverlay chat={auction.chat} />
          <PinnedProductOverlay
            title={auction.pinnedItem ?? "Waiting for pinned item"}
            imageUrl={auction.pinnedItemImageUrl ?? pinnedShowItem?.image_url}
            priceLabel={formatMoney(
              auction.isEnded ? frozenCents : auction.currentBidCents,
            )}
            estimateLabel={estimate((auction.isEnded ? frozenCents : auction.currentBidCents) / 100)}
          timerLabel={auction.isEnded ? endedLabel : auction.countdown}
            statusLabel={
              auction.isEnded
                ? auction.hasWinner
                  ? "SOLD ITEM"
                  : "ENDED ITEM"
                : auction.pinnedItemId
                  ? "PINNED ITEM"
                  : "UP NEXT"
            }
            conditionLabel={
              pinnedShowItem?.description
                ? pinnedShowItem.description.split(/[.—]/)[0].trim()
                : null
            }
            boosted={boosted}
          />

          {/* Right rail: More, Clip, Boost, Share, Wallet, Shop */}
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
            onShop={openShop}
          />
          </View>
        </View>

        {/* Chat composer sits above the sticky bid bar */}
        <LiveChatComposer
          value={chatInput}
          onChangeText={setChatInput}
          onSend={submitChat}
        />

        {!feedMode ? storeContent : null}
      </ScrollView>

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
              ? "Pinned item highlighted (prototype boost)"
              : "Boost sent 🚀 (prototype)",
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
          startDisabled: Boolean(auction.pinnedItemId) && !auction.isEnded,
          hostBusy,
          preBidIds,
          miniPreviewTitle: auction.pinnedItem ?? showTitle ?? "Live show",
          miniPreviewImageUrl: auction.pinnedItemImageUrl ?? pinnedShowItem?.image_url,
          miniPreviewLive: liveNow,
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

      {/* Won celebration overlay */}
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

      {/* Sticky bid bar: winning line + Custom + big yellow Bid */}
      <View style={styles.bidBar}>
        {auction.bidError ? (
          <Text accessibilityRole="alert" style={styles.bidBarError}>{auction.bidError}</Text>
        ) : null}
        <View style={{ flexDirection: "row", justifyContent: "flex-end", marginBottom: 4 }}><CurrencySelector dark /></View>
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
          winningLine={
            liveNow && auction.hasWinner && winnerName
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
          onBid={handleBid}
          onCustom={() => setSheet("custom")}
        />
      </View>
      <Toast
        message={localToast?.message ?? auction.toastEvent?.message ?? null}
        toastKey={localToast?.key ?? auction.toastEvent?.key}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.liveBackground },
  scroll: { flex: 1, backgroundColor: colors.liveBackground },
  rootContent: { paddingBottom: 120, backgroundColor: colors.liveBackground },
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
  topLeftFeed: { left: 56 },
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
  topLeft: {
    position: "absolute",
    top: spacing.md,
    left: spacing.md,
    right: 132,
    gap: 6,
    zIndex: 20,
  },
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
  sellerName: {
    color: colors.liveText,
    fontWeight: "700",
    fontSize: 12,
    textShadowColor: "rgba(0,0,0,.8)",
    textShadowRadius: 6,
  },
  showTitle: {
    color: colors.liveMuted,
    fontWeight: "700",
    fontSize: 11,
    textShadowColor: "rgba(0,0,0,.8)",
    textShadowRadius: 6,
  },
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
  bidBarError: { color: "#fca5a5", fontSize: 11, fontWeight: "700", textAlign: "center", paddingBottom: 4 },
  bidBar: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: "rgba(8,8,10,.96)",
    borderTopWidth: 1,
    borderTopColor: colors.liveBorder,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    zIndex: 40,
  },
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
  pressed: { opacity: 0.72 },
});
