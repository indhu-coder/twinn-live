import { useEffect, useRef, useState } from "react";
import {
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import type { NativeScrollEvent, NativeSyntheticEvent } from "react-native";
import { useRouter } from "expo-router";

import { colors } from "../theme";
import { useLiveFeed } from "../hooks/useLiveFeed";
import { LiveFeedChrome, LiveFeedState } from "../components/LiveFeedChrome";
import { LiveFeedEndCard, LiveFeedPoster } from "../components/LiveFeedPoster";
import { LiveRoomScreen } from "./LiveRoomScreen.web";

type Props = {
  showId: string;
  focusItemId?: string;
};

/**
 * Vertical full-page live feed (web): opening a live show lands on
 * its page; scrolling down snaps to the next show full-page,
 * Reels-style, via CSS scroll-snap inside the phone column.
 * Only the active page mounts LiveRoomScreen, so only it holds the
 * auction socket + LiveKit connection; other pages are posters.
 * Bottom tabs are hidden here — back button exits to products.
 */
export function LiveFeedScreen({ showId, focusItemId }: Props) {
  const router = useRouter();
  const { shows, loading, error, initialIndex, reload } = useLiveFeed(showId);
  const [pageHeight, setPageHeight] = useState(0);
  const [activeIndex, setActiveIndex] = useState(0);
  // No room mounts until the initial scroll lands on the opened
  // show, so page 1 never briefly opens a socket for another show.
  const [ready, setReady] = useState(false);
  const scrollRef = useRef<ScrollView>(null);
  const didInitialScroll = useRef(false);

  const totalPages = shows.length + 1; // + end card
  const backToProducts = () => router.replace("/home");

  // Land on the opened show's page (product tile / deep link).
  useEffect(() => {
    if (!pageHeight || loading || shows.length === 0 || didInitialScroll.current)
      return;
    didInitialScroll.current = true;
    setActiveIndex(initialIndex);
    setReady(true);
    if (initialIndex > 0) {
      scrollRef.current?.scrollTo({
        y: initialIndex * pageHeight,
        animated: false,
      });
    }
  }, [initialIndex, loading, pageHeight, shows.length]);

  const onScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (!pageHeight) return;
    const index = Math.round(event.nativeEvent.contentOffset.y / pageHeight);
    const clamped = Math.max(0, Math.min(totalPages - 1, index));
    if (clamped !== activeIndex) setActiveIndex(clamped);
  };

  const goToPage = (index: number) => {
    if (!pageHeight) return;
    scrollRef.current?.scrollTo({ y: index * pageHeight, animated: true });
  };

  if (error && shows.length === 0) {
    return (
      <LiveFeedState
        message={error}
        onRetry={() => void reload()}
        onBack={backToProducts}
      />
    );
  }
  if (loading && shows.length === 0) {
    return <LiveFeedState message="Loading live shows…" onBack={backToProducts} />;
  }

  return (
    <View
      style={styles.root}
      onLayout={(event) => setPageHeight(event.nativeEvent.layout.height)}
    >
      {pageHeight > 0 ? (
        <ScrollView
          ref={scrollRef}
          // CSS scroll-snap PROXIMITY (not mandatory + pagingEnabled:
          // that combination snapped small wheel/trackpad scrolls
          // straight back to the same page, so the feed felt stuck).
          // Explicit overflow/touch-action so wheel + swipe always
          // reach this container.
          style={[
            styles.scroll,
            {
              scrollSnapType: "y proximity",
              overflowY: "auto",
              height: "100%",
              overscrollBehavior: "contain",
              touchAction: "pan-y",
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
            } as any,
          ]}
          decelerationRate="fast"
          showsVerticalScrollIndicator={false}
          scrollEventThrottle={16}
          onScroll={onScroll}
          onMomentumScrollEnd={onScroll}
        >
          {shows.map((show, index) => (
            <View
              key={show.show_id}
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              style={[{ height: pageHeight, scrollSnapAlign: "start", scrollSnapStop: "normal" } as any]}
            >
              {ready && index === activeIndex ? (
                <LiveRoomScreen
                  showId={show.show_id}
                  focusItemId={
                    show.show_id === showId ||
                    (initialIndex === index && focusItemId)
                      ? focusItemId
                      : undefined
                  }
                  feedMode
                  pageHeight={pageHeight}
                />
              ) : (
                <LiveFeedPoster
                  show={show}
                  pageHeight={pageHeight}
                  onActivate={() => goToPage(index)}
                />
              )}
            </View>
          ))}
          <View
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            style={[{ height: pageHeight, scrollSnapAlign: "start", scrollSnapStop: "normal" } as any]}
          >
            <LiveFeedEndCard
              pageHeight={pageHeight}
              onBackToProducts={backToProducts}
            />
          </View>
        </ScrollView>
      ) : null}
      <LiveFeedChrome
        index={activeIndex}
        total={totalPages}
        onBack={backToProducts}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.liveBackground },
  scroll: { flex: 1, backgroundColor: colors.liveBackground },
});
