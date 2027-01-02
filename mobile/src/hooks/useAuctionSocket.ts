import { useEffect, useRef, useState } from "react";

import { getApiBaseUrl, getWsBaseUrl } from "../api";
import type { AvatarAnswer, AvatarPresent } from "../avatarHost";

export type ChatMessage = {
  id: string;
  name: string;
  text: string;
  avatarUrl?: string | null;
  system?: boolean;
};

export type BidHistoryEntry = {
  id: string;
  itemId: string | null;
  itemTitle: string | null;
  bidderName: string;
  amountCents: number;
  at: number;
};

type AuctionSocketState = {
  pinnedItem: string | null;
  pinnedItemId: string | null;
  pinnedItemImageUrl: string | null;
  currentBidCents: number;
  minIncrementCents: number;
  nextMinimumBidCents: number;
  bidError: string | null;
  countdown: string;
  /** True once timer expiry / AUCTION_ENDED freezes this item. */
  isEnded: boolean;
  /** True once the seller ended the whole show (SHOW_ENDED event). */
  showEnded: boolean;
  /** Winning amount in cents once ended with a winner, else null. */
  finalBidCents: number | null;
  /** Amount locked to the item at expiry (last price, win or not). */
  frozenBidCents: number | null;
  winnerId: string | null;
  /** Public winner label once known (sold event / gallery refresh). */
  winnerName: string | null;
  winnerAvatarUrl: string | null;
  hasWinner: boolean;
  settlementStatus: string | null;
  /** Increments on every AUCTION_ENDED, including a late settlement
   * event for a previous item; gallery screens refresh on it. */
  settlementEventSeq: number;
  /** Item named by the most recent AUCTION_ENDED event. */
  lastEndedItemId: string | null;
  chat: ChatMessage[];
  /** Client-side bid history derived from live events (no endpoint yet). */
  bidHistory: BidHistoryEntry[];
  /** Latest toast-worthy event (pinned/bid/sold), for Toast UI. */
  toastEvent: { message: string; key: number } | null;
  /** Latest real giveaway awarded in this show (backend GIVEAWAY
      event / seller run), or null when none has run yet. */
  lastGiveaway: { title: string; winnerId: string | null; winnerName: string | null; at: number } | null;
  role: "host" | "viewer";
  connected: boolean;
  /** AI Avatar presenting state (seller photo + script), or null. */
  avatarPresent: AvatarPresent | null;
  /** Latest avatar chat Q&A, or null. */
  avatarAnswer: AvatarAnswer | null;
  placeBid: () => boolean;
  /** Custom bid: amount in cents, must be >= nextMinimumBidCents. */
  placeBidAmount: (amountCents: number) => boolean;
  sendChat: (text: string) => void;
};

const BID_ERROR_MESSAGES: Record<string, string> = {
  auction_not_live: "This auction is not live yet.",
  auction_expired: "This auction has ended.",
  bid_too_low: "Your bid was too low. The price may have just changed.",
  seller_cannot_bid: "Sellers cannot bid on their own item.",
  verified_payment_method_required:
    "Payment verification needed to bid — chat and video still work. Add payment in Account → Payments, or re-login in demo mode.",
  invalid_auction_state: "This auction is not ready for bids yet.",
  invalid_bid_amount: "That bid amount was not valid.",
  authentication_required: "Log in to place a bid.",
  invalid_action: "That action was not recognized.",
};

function describeBidError(reason: unknown): string {
  if (typeof reason === "string" && BID_ERROR_MESSAGES[reason]) {
    return BID_ERROR_MESSAGES[reason];
  }
  return "Your bid was not accepted. Please try again.";
}

export function useAuctionSocket(
  showId: string,
  initialRole?: "host" | "viewer",
  accessToken?: string,
  displayName?: string,
  currentUserId?: string,
): AuctionSocketState {
  const socketRef = useRef<WebSocket | null>(null);
  const [pinnedItem, setPinnedItem] = useState<string | null>(null);
  const [pinnedItemId, setPinnedItemId] = useState<string | null>(null);
  const [pinnedItemImageUrl, setPinnedItemImageUrl] = useState<string | null>(null);
  const [currentBidCents, setCurrentBidCents] = useState(0);
  const [minIncrementCents, setMinIncrementCents] = useState(100);
  const [bidError, setBidError] = useState<string | null>(null);
  const [endTimeMs, setEndTimeMs] = useState<number | null>(null);
  const [countdown, setCountdown] = useState("00:00");
  const [isEnded, setIsEnded] = useState(false);
  const [showEnded, setShowEnded] = useState(false);
  const showEndedRef = useRef(false);
  const [finalBidCents, setFinalBidCents] = useState<number | null>(null);
  const [frozenBidCents, setFrozenBidCents] = useState<number | null>(null);
  const [winnerId, setWinnerId] = useState<string | null>(null);
  const [winnerName, setWinnerName] = useState<string | null>(null);
  const [winnerAvatarUrl, setWinnerAvatarUrl] = useState<string | null>(null);
  const [hasWinner, setHasWinner] = useState(false);
  const [settlementStatus, setSettlementStatus] = useState<string | null>(null);
  const [settlementEventSeq, setSettlementEventSeq] = useState(0);
  const [lastEndedItemId, setLastEndedItemId] = useState<string | null>(null);
  // Refs mirror ended/frozen state for socket + timer closures, which must
  // never let a late message move the frozen amount.
  const endedRef = useRef(false);
  const frozenRef = useRef<{ itemId: string | null; amountCents: number } | null>(null);
  const pinnedItemIdRef = useRef<string | null>(null);
  const currentBidRef = useRef(0);
  const hasWinnerRef = useRef(false);
  const winnerIdRef = useRef<string | null>(null);
  const [role, setRole] = useState<"host" | "viewer">("viewer");
  const [avatarPresent, setAvatarPresent] = useState<AvatarPresent | null>(null);
  const [avatarAnswer, setAvatarAnswer] = useState<AvatarAnswer | null>(null);
  const [connected, setConnected] = useState(false);
  const bidPendingRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [chat, setChat] = useState<ChatMessage[]>([]);
  const viewerName =
    displayName?.trim() ||
    process.env.EXPO_PUBLIC_VIEWER_NAME ||
    "Viewer";
  const [bidHistory, setBidHistory] = useState<BidHistoryEntry[]>([]);
  const [toastEvent, setToastEvent] = useState<{ message: string; key: number } | null>(null);
  const [lastGiveaway, setLastGiveaway] = useState<{ title: string; winnerId: string | null; winnerName: string | null; at: number } | null>(null);
  const pinnedItemTitleRef = useRef<string | null>(null);
  const systemChatKeysRef = useRef<Set<string>>(new Set());
  const pushSystemChat = (text: string, dedupeKey?: string) => {
    if (dedupeKey) {
      if (systemChatKeysRef.current.has(dedupeKey)) return;
      systemChatKeysRef.current.add(dedupeKey);
    }
    setChat((existing) =>
      existing.some((m) => m.system && m.text === text)
        ? existing
        : [
            ...existing.slice(-59),
            { id: `system-${Date.now()}-${Math.random()}`, name: "System", text, system: true },
          ],
    );
  };
  const pushToast = (message: string) =>
    setToastEvent({ message, key: Date.now() });

  const resetEndedState = () => {
    endedRef.current = false;
    showEndedRef.current = false;
    setShowEnded(false);
    frozenRef.current = null;
    setIsEnded(false);
    setFinalBidCents(null);
    setFrozenBidCents(null);
    setWinnerId(null);
    setWinnerName(null);
    setWinnerAvatarUrl(null);
    hasWinnerRef.current = false;
    setHasWinner(false);
    setSettlementStatus(null);
  };

  const freezeEndedState = (state: Record<string, unknown>) => {
    const itemId =
      typeof (state.pinned_item_id ?? state.item_id) === "string"
        ? ((state.pinned_item_id ?? state.item_id) as string)
        : pinnedItemIdRef.current;
    const winner =
      typeof (state.winner_id ?? state.highest_bidder_id) === "string" &&
      (state.winner_id ?? state.highest_bidder_id)
        ? ((state.winner_id ?? state.highest_bidder_id) as string)
        : null;
    const amount =
      typeof state.final_price_cents === "number"
        ? state.final_price_cents
        : typeof state.frozen_price_cents === "number"
          ? state.frozen_price_cents
          : typeof state.current_price_cents === "number"
            ? state.current_price_cents
            : currentBidRef.current;
    // First freeze wins for this item: later/duplicate AUCTION_ENDED or
    // stale bid messages update settlement status only, never the amount.
    if (!frozenRef.current || frozenRef.current.itemId !== itemId) {
      frozenRef.current = { itemId, amountCents: amount };
    }
    const frozenAmount = frozenRef.current.amountCents;
    endedRef.current = true;
    setIsEnded(true);
    setFrozenBidCents(frozenAmount);
    currentBidRef.current = frozenAmount;
    setCurrentBidCents(frozenAmount);
    const winnerLabel =
      typeof (state.winner_name ?? state.highest_bidder_name) === "string" &&
      (state.winner_name ?? state.highest_bidder_name)
        ? ((state.winner_name ?? state.highest_bidder_name) as string)
        : null;
    if (winnerLabel) setWinnerName(winnerLabel);
    const winnerAvatar =
      typeof (state.winner_avatar_url ?? state.highest_bidder_avatar_url) ===
        "string" &&
      (state.winner_avatar_url ?? state.highest_bidder_avatar_url)
        ? ((state.winner_avatar_url ??
            state.highest_bidder_avatar_url) as string)
        : null;
    if (winnerAvatar) setWinnerAvatarUrl(winnerAvatar);
    if (winner) {
      setWinnerId(winner);
      hasWinnerRef.current = true;
      setHasWinner(true);
      setFinalBidCents(frozenAmount);
    } else if (state.has_winner === true || hasWinnerRef.current) {
      // A bid was accepted earlier; winner identity may still be in
      // flight, but the frozen amount is the final bid either way.
      hasWinnerRef.current = true;
      setHasWinner(true);
      setFinalBidCents(frozenAmount);
    } else if (typeof state.has_winner === "boolean" && !state.has_winner) {
      setWinnerId(null);
      setWinnerName(null);
      setWinnerAvatarUrl(null);
      hasWinnerRef.current = false;
      setHasWinner(false);
      setFinalBidCents(null);
    }
    if (typeof state.settlement_status === "string") {
      setSettlementStatus(state.settlement_status);
      if (state.settlement_status === "unsold") {
        setWinnerId(null);
        setWinnerName(null);
        hasWinnerRef.current = false;
        setHasWinner(false);
        setFinalBidCents(null);
      }
    }
    setCountdown("00:00");
  };

  const applyAuctionState = (
    state: Record<string, unknown>,
    options?: { newPin?: boolean },
  ) => {
    const pinnedId = state.pinned_item_id ?? state.item_id;
    // Stale event for a previous item: settlement of item 1 can land
    // after item 2 is pinned. It must update item 1's gallery card
    // only — never freeze/end or overwrite the live item 2.
    if (
      !options?.newPin &&
      typeof pinnedId === "string" &&
      pinnedId &&
      pinnedItemIdRef.current &&
      pinnedId !== pinnedItemIdRef.current &&
      !endedRef.current
    ) {
      if (state.type === "AUCTION_ENDED") {
        setLastEndedItemId(pinnedId);
        setSettlementEventSeq((seq) => seq + 1);
      }
      return;
    }
    if (state.type === "AUCTION_ENDED") {
      setLastEndedItemId(
        typeof pinnedId === "string" && pinnedId
          ? pinnedId
          : pinnedItemIdRef.current,
      );
      setSettlementEventSeq((seq) => seq + 1);
    }
    if (options?.newPin) {
      resetEndedState();
    } else if (endedRef.current) {
      const sameItem =
        typeof pinnedId !== "string" ||
        !frozenRef.current?.itemId ||
        pinnedId === frozenRef.current.itemId;
      if (sameItem) {
        // Frozen: only settlement/winner metadata may still arrive.
        if (
          state.type === "AUCTION_ENDED" ||
          state.is_ended === true ||
          state.status === "ENDED" ||
          typeof state.settlement_status === "string"
        ) {
          freezeEndedState(state);
        }
        return;
      }
      resetEndedState();
    }
    if (typeof state.pinned_item === "string" || state.pinned_item === null) {
      pinnedItemTitleRef.current = state.pinned_item ?? null;
      setPinnedItem(state.pinned_item ?? null);
    }
    if (typeof pinnedId === "string" || pinnedId === null) {
      pinnedItemIdRef.current = pinnedId ?? null;
      setPinnedItemId(pinnedId ?? null);
    }
    const pinnedImage = state.pinned_item_image_url ?? state.image_url;
    if (typeof pinnedImage === "string" || pinnedImage === null) {
      setPinnedItemImageUrl(pinnedImage || null);
    }
    if (typeof state.current_price_cents === "number") {
      currentBidRef.current = state.current_price_cents;
      setCurrentBidCents(state.current_price_cents);
    }
    if (
      typeof state.min_increment_cents === "number" &&
      state.min_increment_cents > 0
    ) {
      setMinIncrementCents(state.min_increment_cents);
    }
    if (typeof state.end_time_ms === "number") {
      setEndTimeMs(state.end_time_ms);
    }
    if (
      state.type === "bid_accepted" ||
      (state.type === "bid_result" && state.accepted === true) ||
      (typeof state.highest_bidder_id === "string" && state.highest_bidder_id) ||
      state.has_winner === true
    ) {
      hasWinnerRef.current = true;
      setHasWinner(true);
      if (typeof state.highest_bidder_id === "string" && state.highest_bidder_id) {
        winnerIdRef.current = state.highest_bidder_id;
        setWinnerId(state.highest_bidder_id);
      }
      const leaderName =
        typeof state.winner_name === "string" && state.winner_name
          ? state.winner_name
          : typeof state.highest_bidder_name === "string" &&
              state.highest_bidder_name
            ? state.highest_bidder_name
            : null;
      if (leaderName) setWinnerName(leaderName);
      const leaderAvatar =
        typeof state.winner_avatar_url === "string" && state.winner_avatar_url
          ? state.winner_avatar_url
          : typeof state.highest_bidder_avatar_url === "string" &&
              state.highest_bidder_avatar_url
            ? state.highest_bidder_avatar_url
            : null;
      if (leaderAvatar) setWinnerAvatarUrl(leaderAvatar);
    }
    const endedByState =
      state.is_ended === true ||
      state.status === "ENDED" ||
      state.type === "AUCTION_ENDED" ||
      (typeof state.end_time_ms === "number" &&
        state.end_time_ms <= Date.now() &&
        Boolean(pinnedItemIdRef.current) &&
        state.status !== "LIVE");
    if (endedByState && !options?.newPin) {
      freezeEndedState(state);
    }
  };

  useEffect(() => {
    if (initialRole) setRole(initialRole);
  }, [initialRole]);

  useEffect(() => {
    if (!showId) return;
    const apiUrl = getApiBaseUrl();
    const controller = new AbortController();
    void fetch(`${apiUrl}/auctions/${showId}`, { signal: controller.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((state) => {
        if (controller.signal.aborted || !state) return;
        applyAuctionState(state);
      })
      .catch(() => undefined);

    return () => controller.abort();
    // applyAuctionState only calls state setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showId]);

  useEffect(() => {
    if (!showId) return;
    const tokenQuery = accessToken ? `?token=${encodeURIComponent(accessToken)}` : "";
    const socketUrl = `${getWsBaseUrl()}/ws/auctions/${showId}${tokenQuery}`;
    let active = true;
    let socket: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;
    const connect = () => {
      if (!active) return;
      socket = new WebSocket(socketUrl);
      socketRef.current = socket;
      socket.onopen = () => { attempt = 0; setConnected(true); };
      socket.onclose = () => {
        setConnected(false);
        if (!active) return;
        attempt += 1;
        reconnectTimer = setTimeout(connect, Math.min(5000, 600 * attempt));
      };
      socket.onerror = () => { try { socket?.close(); } catch { /* noop */ } };
      wireSocket(socket);
    };
    const wireSocket = (socket: WebSocket) => {

    socket.onmessage = (event) => {
      if (!active) return;
      const message = JSON.parse(event.data);
      if (message.type === "bid_accepted") {
        const previousLeaderId = winnerIdRef.current;
        const newLeaderId =
          typeof (message.highest_bidder_id ?? message.bidder_id) === "string"
            ? (message.highest_bidder_id ?? message.bidder_id)
            : null;
        applyAuctionState(message);
        if (newLeaderId) winnerIdRef.current = newLeaderId;
        if (
          currentUserId &&
          previousLeaderId === currentUserId &&
          newLeaderId &&
          newLeaderId !== currentUserId
        ) {
          pushToast("You've been outbid — bid again to retake the lead");
        }
        setBidError(null);
        const amount =
          typeof message.current_price_cents === "number"
            ? message.current_price_cents
            : currentBidRef.current;
        const bidder =
          typeof message.highest_bidder_name === "string" && message.highest_bidder_name
            ? message.highest_bidder_name
            : typeof message.winner_name === "string" && message.winner_name
              ? message.winner_name
              : "A buyer";
        setBidHistory((existing) =>
          [
            {
              id: `bid-${Date.now()}-${Math.random()}`,
              itemId:
                typeof (message.pinned_item_id ?? message.item_id) === "string"
                  ? (message.pinned_item_id ?? message.item_id)
                  : pinnedItemIdRef.current,
              itemTitle: pinnedItemTitleRef.current,
              bidderName: bidder,
              amountCents: amount,
              at: Date.now(),
            },
            ...existing,
          ].slice(0, 50),
        );
        pushSystemChat(`${bidder} bid ₹${(amount / 100).toLocaleString("en-IN")}`);
      }
      if (message.type === "bid_result") {
        if (bidPendingRef.current) { clearTimeout(bidPendingRef.current); bidPendingRef.current = null; }
        applyAuctionState(message);
        if (message.accepted) {
          setBidError(null);
          pushToast("Bid placed — you're in the lead");
        } else {
          setBidError(describeBidError(message.reason));
        }
      }
      if (message.type === "error") {
        if (bidPendingRef.current) { clearTimeout(bidPendingRef.current); bidPendingRef.current = null; }
        setBidError(describeBidError(message.reason));
      }
      if (message.type === "auction_state") {
        applyAuctionState(message);
        setBidError(null);
      }
      if (message.type === "ITEM_PINNED") {
        // A newly pinned item starts a fresh, unfrozen auction.
        applyAuctionState(message, { newPin: true });
        setBidError(null);
        const title =
          typeof message.pinned_item === "string" ? message.pinned_item : "Item";
        pushSystemChat(`${title} pinned — 60-second auction started. Timer never extends.`, `pinned-${String(message.pinned_item_id ?? title)}-${String(message.end_time_ms ?? "")}`);
        pushToast("Item pinned — buyers can see it now");
      }
      if (message.type === "AUCTION_ENDED") {
        const endedId = message.pinned_item_id ?? message.item_id;
        const isCurrentItem =
          typeof endedId !== "string" ||
          !pinnedItemIdRef.current ||
          endedId === pinnedItemIdRef.current;
        applyAuctionState(message);
        if (isCurrentItem) {
          const winner =
            typeof message.winner_name === "string" && message.winner_name
              ? message.winner_name
              : null;
          const amount =
            typeof message.final_price_cents === "number"
              ? message.final_price_cents
              : typeof message.frozen_price_cents === "number"
                ? message.frozen_price_cents
                : null;
          // Single sold announcement: one chat line. Won overlay +
          // pinned card are the primary visuals; no duplicate toast.
          pushSystemChat(
            amount != null && (winner || message.has_winner === true)
              ? `Sold to ${winner ?? "the winning buyer"} for ₹${(amount / 100).toLocaleString("en-IN")}`
              : "Auction ended — no bids",
            `sold-${String(endedId ?? "current")}`,
          );
        }
        if (isCurrentItem) {
          setEndTimeMs(
            typeof message.end_time_ms === "number" ? message.end_time_ms : Date.now(),
          );
        }
      }
      if (message.type === "SHOW_ENDED") {
        // Seller ended the whole show (possibly between items, when
        // no AUCTION_ENDED fires): flip to ended immediately so no
        // tab/room keeps claiming live. Freeze any current item.
        showEndedRef.current = true;
        setShowEnded(true);
        if (pinnedItemIdRef.current && !endedRef.current) {
          freezeEndedState({});
        } else {
          endedRef.current = true;
          setIsEnded(true);
          setCountdown("00:00");
        }
        setSettlementEventSeq((seq) => seq + 1);
        setAvatarPresent(null);
        setAvatarAnswer(null);
        pushSystemChat("Show ended by the seller", "show-ended");
      }
      if (message.type === "DEMO_RESET") {
        // Seller refreshed the demo: drop any frozen/sold state so
        // the room shows the upcoming items again, and bump
        // the gallery-refresh sequence.
        resetEndedState();
        systemChatKeysRef.current.clear();
        pinnedItemIdRef.current = null;
        setPinnedItem(null);
        setPinnedItemId(null);
        setPinnedItemImageUrl(null);
        currentBidRef.current = 0;
        setCurrentBidCents(0);
        setEndTimeMs(null);
        setCountdown("00:00");
        setBidError(null);
        setLastEndedItemId(null);
        setSettlementEventSeq((seq) => seq + 1);
      }
      if (message.type === "GIVEAWAY") {
        // Real backend giveaway: seller ran POST /giveaway, a viewer
        // was picked from presence and awarded a free order item.
        const title =
          typeof message.title === "string" && message.title
            ? message.title
            : "Show giveaway";
        const giveawayWinnerName =
          typeof message.winner_name === "string" && message.winner_name
            ? message.winner_name
            : null;
        setLastGiveaway({
          title,
          winnerId:
            typeof message.winner_id === "string" ? message.winner_id : null,
          winnerName: giveawayWinnerName,
          at: Date.now(),
        });
        pushSystemChat(
          giveawayWinnerName
            ? `Giveaway "${title}" awarded to ${giveawayWinnerName}!`
            : `Giveaway "${title}" awarded to a viewer!`,
          `giveaway-${title}-${String(message.winner_id ?? "")}-${String(message.id ?? message.giveaway_id ?? "")}`,
        );
        setSettlementEventSeq((seq) => seq + 1);
      }
      if (message.type === "BUY_NOW") {
        const title =
          typeof message.title === "string" && message.title
            ? message.title
            : "a Buy Now listing";
        pushSystemChat(
          `"${title}" bought${typeof message.quantity_remaining === "number" ? ` — ${message.quantity_remaining} left` : ""}`,
          `buy-now-${String(message.item_id ?? title)}-${String(message.quantity_remaining ?? "")}-${Date.now()}`,
        );
        setSettlementEventSeq((seq) => seq + 1);
      }
      if (message.type === "AVATAR_PRESENT") {
        setAvatarPresent({
          photoUrl: typeof message.photo_url === "string" ? message.photo_url : null,
          script: typeof message.script === "string" ? message.script : "",
          voiceLang: typeof message.voice_lang === "string" ? message.voice_lang : "en-IN",
          itemId: typeof message.item_id === "string" ? message.item_id : null,
          sellerName: typeof message.seller_name === "string" ? message.seller_name : "",
          avatarId: (["maya", "arjun", "zoya"].includes(String(message.avatar_id)) ? message.avatar_id : "maya") as AvatarPresent["avatarId"],
          avatarName: typeof message.avatar_name === "string" ? message.avatar_name : "",
          avatarConfig: (message.avatar_config && typeof message.avatar_config === "object" ? message.avatar_config : null) as AvatarPresent["avatarConfig"],
          startedAt: typeof message.started_at === "number" ? message.started_at : Date.now(),
        });
        setAvatarAnswer(null);
      }
      if (message.type === "AVATAR_ANSWER") {
        const answer: AvatarAnswer = {
          askerName: typeof message.asker_name === "string" ? message.asker_name : "A buyer",
          question: typeof message.question === "string" ? message.question : "",
          answer: typeof message.answer === "string" ? message.answer : "",
          voiceLang: typeof message.voice_lang === "string" ? message.voice_lang : "en-IN",
          startedAt: typeof message.started_at === "number" ? message.started_at : Date.now(),
          replay: message.replay === true,
        };
        setAvatarAnswer(answer);
        if (!answer.replay && answer.answer) {
          pushSystemChat(
            `AI host: ${answer.answer}`,
            `avatar-answer-${answer.startedAt}`,
          );
        }
      }
      if (message.type === "AVATAR_STOP") {
        setAvatarPresent(null);
        setAvatarAnswer(null);
      }
      if (message.type === "chat") {
        const incomingId = String(message.id ?? `${Date.now()}`);
        setChat((existing) =>
          existing.some((m) => m.id === incomingId)
            ? existing.map((m) =>
                m.id === incomingId
                  ? { ...m, name: message.name ?? m.name, avatarUrl: typeof message.avatar_url === "string" ? message.avatar_url : m.avatarUrl }
                  : m,
              )
            : [
                ...existing.slice(-59),
                {
                  id: incomingId,
                  name: message.name ?? "User",
                  avatarUrl:
                    typeof message.avatar_url === "string" ? message.avatar_url : null,
                  text: message.text ?? "",
                },
              ],
        );
      }
      if (message.role === "host" || message.role === "viewer") {
        setRole(message.role);
      }
    };

    };
    connect();
    return () => {
      active = false;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (bidPendingRef.current) clearTimeout(bidPendingRef.current);
      if (socket) { socket.onmessage = null; socket.onclose = null; socket.close(); }
      socketRef.current = null;
      setConnected(false);
    };
    // applyAuctionState only calls state setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accessToken, showId]);

  useEffect(() => {
    if (endTimeMs === null) return;
    const timer = setInterval(() => {
      const remaining = Math.max(0, endTimeMs - Date.now());
      const seconds = Math.ceil(remaining / 1000);
      setCountdown(
        `${Math.floor(seconds / 60).toString().padStart(2, "0")}:${(seconds % 60)
          .toString()
          .padStart(2, "0")}`,
      );
      if (remaining <= 0 && pinnedItemIdRef.current && !endedRef.current) {
        // Timer hit zero locally: freeze even if AUCTION_ENDED is still
        // in flight from Celery settlement.
        freezeEndedState({});
      }
    }, 250);
    return () => clearInterval(timer);
  }, [endTimeMs]);

  const nextMinimumBidCents = currentBidCents + minIncrementCents;

  const placeBidAmount = (amountCents: number): boolean => {
    if (endedRef.current || showEndedRef.current) {
      setBidError("This auction has ended.");
      return false;
    }
    if (!pinnedItemIdRef.current) {
      setBidError("Waiting for the seller to pin an item.");
      return false;
    }
    if (!Number.isFinite(amountCents) || amountCents < nextMinimumBidCents) {
      setBidError(
        `Bid at least ₹${(nextMinimumBidCents / 100).toLocaleString("en-IN")} to take the lead.`,
      );
      return false;
    }
    const socket = socketRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      setBidError("Not connected to the live auction yet. Please wait a moment.");
      return false;
    }
    setBidError(null);
    if (bidPendingRef.current) clearTimeout(bidPendingRef.current);
    bidPendingRef.current = setTimeout(() => {
      bidPendingRef.current = null;
      setBidError("Bid sent but no confirmation yet — check your connection and try again.");
    }, 5000);
    pushToast("Sending your bid…");
    // No bidder_id: the backend derives the bidder from the JWT subject.
    socket.send(
      JSON.stringify({
        action: "bid",
        bid_amount: (Math.round(amountCents) / 100).toFixed(2),
      }),
    );
    return true;
  };

  const placeBid = (): boolean => placeBidAmount(nextMinimumBidCents);

  const sendChat = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    if (!socketRef.current || socketRef.current.readyState !== WebSocket.OPEN) {
      setBidError("Not connected to the live room yet. Please wait a moment.");
      return;
    }
    const clientId = `chat-${Date.now()}-${Math.random()}`;
    // Optimistic echo: sender sees their message instantly even if
    // the pub/sub round-trip lags; server echo dedupes by this id.
    setChat((existing) => [
      ...existing.slice(-59),
      { id: clientId, name: viewerName, text: trimmed },
    ]);
    socketRef.current.send(
      JSON.stringify({
        action: "chat",
        id: clientId,
        name: viewerName,
        text: trimmed,
      }),
    );
  };

  return {
    pinnedItem,
    pinnedItemId,
    pinnedItemImageUrl,
    currentBidCents,
    minIncrementCents,
    nextMinimumBidCents,
    bidError,
    countdown,
    isEnded,
    showEnded,
    finalBidCents,
    frozenBidCents,
    winnerId,
    winnerName,
    winnerAvatarUrl,
    hasWinner,
    settlementStatus,
    settlementEventSeq,
    lastEndedItemId,
    chat,
    bidHistory,
    toastEvent,
    lastGiveaway,
    role,
    connected,
    avatarPresent,
    avatarAnswer,
    placeBid,
    placeBidAmount,
    sendChat,
  };
}
