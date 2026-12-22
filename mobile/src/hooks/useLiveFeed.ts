import { useCallback, useEffect, useMemo, useState } from "react";

import { getApiBaseUrl } from "../api";
import { fetchShows, isShowLive } from "../shows";
import type { ShowSummary } from "../shows";

/**
 * Vertical live feed data: every show from GET /api/shows ordered
 * live-first (auction running), then live-between-items, then
 * upcoming, ended last. The show the user opened (product tile tap
 * or /live/[showId] deep link) keeps its place in that order — the
 * feed simply starts scrolled to its page, so scrolling down moves
 * to the next show full-page, Reels-style.
 */
export function orderShowsForFeed(shows: ShowSummary[]): ShowSummary[] {
  const rank = (show: ShowSummary) =>
    isShowLive(show)
      ? 0
      : show.status === "live"
        ? 1
        : show.status === "ended"
          ? 3
          : 2;
  return [...shows].sort((a, b) => {
    const delta = rank(a) - rank(b);
    if (delta !== 0) return delta;
    return (a.starts_at ?? a.created_at ?? "").localeCompare(
      b.starts_at ?? b.created_at ?? "",
    );
  });
}

export type FeedProduct = NonNullable<ShowSummary["products"]>[number];

export type FeedPage =
  | { kind: "room"; key: string; show: ShowSummary; roomIndex: number }
  | {
      kind: "product";
      key: string;
      show: ShowSummary;
      product: FeedProduct;
      roomIndex: number;
    }
  | { kind: "end"; key: string };

/**
 * Feed pages: each show (live first, then upcoming, ended last)
 * contributes its room page followed by full-length pages for its
 * upcoming products in queue order, so the buyer can scroll the
 * vertical feed through the next items, not just the next show.
 * The room page poster already shows the live/cover product, so
 * product pages start from the following queued items. Sold/ended
 * items never get a page. Tapping a product page jumps back to
 * that show's room page to watch and bid.
 */
export function buildFeedPages(shows: ShowSummary[]): FeedPage[] {
  const pages: FeedPage[] = [];
  for (const show of shows) {
    const roomIndex = pages.length;
    pages.push({ kind: "room", key: `room-${show.show_id}`, show, roomIndex });
    if (show.status === "ended") continue;
    const shownId = show.live_item?.item_id;
    let skippedCover = Boolean(shownId);
    for (const product of show.products ?? []) {
      if (product.status !== "draft") continue;
      if (product.item_id === shownId) continue;
      if (!skippedCover) {
        // Room poster already displays the first queued product.
        skippedCover = true;
        continue;
      }
      pages.push({
        kind: "product",
        key: `product-${product.item_id}`,
        show,
        product,
        roomIndex,
      });
    }
  }
  pages.push({ kind: "end", key: "end" });
  return pages;
}

export function useLiveFeed(initialShowId: string) {
  const [shows, setShows] = useState<ShowSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const fetched = orderShowsForFeed(await fetchShows());
      if (fetched.some((show) => show.show_id === initialShowId)) {
        setShows(fetched);
        return;
      }
      // Deep link / demo slug: resolve it so its page exists in the
      // feed even if the list endpoint omitted it.
      const response = await fetch(
        `${getApiBaseUrl()}/api/shows/${initialShowId}`,
      );
      if (!response.ok) throw new Error("Unable to load this show.");
      const detail = (await response.json()) as {
        show_id: string;
        title: string;
        status?: string;
        currency?: string;
        seller_id?: string;
        seller_name?: string;
        items?: {
          item_id: string;
          title: string;
          image_url?: string | null;
          starting_price: string;
          status: string;
        }[];
      };
      const existing = fetched.find(
        (show) => show.show_id === detail.show_id,
      );
      if (existing) {
        setShows(fetched);
        return;
      }
      const cover = detail.items?.find((item) => item.status === "draft" && item.image_url) ?? detail.items?.find((item) => item.image_url) ?? detail.items?.[0];
      const summary: ShowSummary = {
        show_id: detail.show_id,
        title: detail.title,
        status: detail.status ?? "scheduled",
        currency: detail.currency ?? "INR",
        seller_id: detail.seller_id ?? "",
        seller_name: detail.seller_name ?? "ShopOn seller",
        item_count: detail.items?.length ?? 0,
        item_titles: detail.items?.map((item) => item.title),
        is_live: false,
        cover_image_url: cover?.image_url ?? null,
        cover_item_title: cover?.title ?? null,
        products: (detail.items ?? []).slice(0, 24).map((item) => ({
          item_id: item.item_id,
          title: item.title,
          image_url: item.image_url ?? null,
          starting_price: item.starting_price,
          status: item.status,
          listing_type: "auction",
        })),
        starting_price: cover?.starting_price ?? null,
        live_item: null,
      };
      setShows(orderShowsForFeed([summary, ...fetched]));
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Unable to load live shows.",
      );
    } finally {
      setLoading(false);
    }
  }, [initialShowId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Silent refresh so a show that ended flips its poster/page from
  // LIVE to ENDED without leaving the feed. Page order is preserved
  // (merge by id) so the scroll position never jumps.
  useEffect(() => {
    const timer = setInterval(() => {
      void fetchShows()
        .then((fetched) => {
          setShows((current) => {
            if (current.length === 0) return current;
            const byId = new Map(fetched.map((show) => [show.show_id, show]));
            const merged = current.map((show) => byId.get(show.show_id) ?? show);
            const known = new Set(current.map((show) => show.show_id));
            const extra = fetched.filter((show) => !known.has(show.show_id));
            return [...merged, ...extra];
          });
        })
        .catch(() => undefined);
    }, 5000);
    return () => clearInterval(timer);
  }, []);

  const pages = useMemo(() => buildFeedPages(shows), [shows]);
  const initialIndex = useMemo(() => {
    const direct = pages.findIndex(
      (page) => page.kind === "room" && page.show.show_id === initialShowId,
    );
    return direct >= 0 ? direct : 0;
  }, [initialShowId, pages]);

  return { shows, pages, loading, error, initialIndex, reload: load };
}
