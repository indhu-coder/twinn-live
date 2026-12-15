import { useEffect, useRef, useState } from "react";

import { getApiBaseUrl } from "../api";

type ChatMessage = {
  id: string;
  name: string;
  text: string;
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
  hasWinner: boolean;
  settlementStatus: string | null;
  /** Increments on every AUCTION_ENDED, including a late settlement
   * event for a previous item; gallery screens refresh on it. */
  settlementEventSeq: number;
  /** Item named by the most recent AUCTION_ENDED event. */
  lastEndedItemId: string | null;
  chat: ChatMessage[];
  role: "host" | "viewer";
  placeBid: () => void;
  sendChat: (text: string) => void;
};

const BID_ERROR_MESSAGES: Record<string, string> = {
  auction_not_live: "This auction is not live yet.",
  auction_expired: "This auction has ended.",
  bid_too_low: "Your bid was too low. The price may have just changed.",
  seller_cannot_bid: "Sellers cannot bid on their own item.",
  verified_payment_method_required:
    "Add a verified payment method before bidding.",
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
  const [role, setRole] = useState<"host" | "viewer">("viewer");
  const [chat, setChat] = useState<ChatMessage[]>([]);
  const viewerName = process.env.EXPO_PUBLIC_VIEWER_NAME ?? "Viewer";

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
        setWinnerId(state.highest_bidder_id);
      }
      if (typeof state.winner_name === "string" && state.winner_name) {
        setWinnerName(state.winner_name);
      }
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
    const socketUrl = `${(process.env.EXPO_PUBLIC_WS_URL ?? "ws://localhost:8000").replace(/\/+$/, "")}/ws/auctions/${showId}${tokenQuery}`;
    const socket = new WebSocket(socketUrl);
    let active = true;
    socketRef.current = socket;

    socket.onmessage = (event) => {
      if (!active) return;
      const message = JSON.parse(event.data);
      if (message.type === "bid_accepted") {
        applyAuctionState(message);
        setBidError(null);
      }
      if (message.type === "bid_result") {
        applyAuctionState(message);
        if (message.accepted) {
          setBidError(null);
        } else {
          setBidError(describeBidError(message.reason));
        }
      }
      if (message.type === "error") {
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
      }
      if (message.type === "AUCTION_ENDED") {
        const endedId = message.pinned_item_id ?? message.item_id;
        const isCurrentItem =
          typeof endedId !== "string" ||
          !pinnedItemIdRef.current ||
          endedId === pinnedItemIdRef.current;
        applyAuctionState(message);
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
      }
      if (message.type === "DEMO_RESET") {
        // Seller refreshed the demo: drop any frozen/sold state so
        // the room shows the upcoming items again, and bump
        // the gallery-refresh sequence.
        resetEndedState();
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
      if (message.type === "chat") {
        setChat((existing) => [
          ...existing.slice(-39),
          {
            id: message.id ?? `${Date.now()}`,
            name: message.name ?? "User",
            text: message.text ?? "",
          },
        ]);
      }
      if (message.role === "host" || message.role === "viewer") {
        setRole(message.role);
      }
    };

    return () => {
      active = false;
      socket.onmessage = null;
      socket.close();
      if (socketRef.current === socket) socketRef.current = null;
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

  const placeBid = () => {
    if (endedRef.current || showEndedRef.current) {
      setBidError("This auction has ended.");
      return;
    }
    const socket = socketRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      setBidError("Not connected to the live auction yet. Please wait a moment.");
      return;
    }
    setBidError(null);
    // No bidder_id: the backend derives the bidder from the JWT subject.
    socket.send(
      JSON.stringify({
        action: "bid",
        bid_amount: (nextMinimumBidCents / 100).toFixed(2),
      }),
    );
  };

  const sendChat = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    socketRef.current?.send(
      JSON.stringify({
        action: "chat",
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
    hasWinner,
    settlementStatus,
    settlementEventSeq,
    lastEndedItemId,
    chat,
    role,
    placeBid,
    sendChat,
  };
}
