import { useRef, useState } from "react";
import { FlatList, StyleSheet, View } from "react-native";
import type {
  ListRenderItemInfo,
  NativeScrollEvent,
  NativeSyntheticEvent,
} from "react-native";
import { useRouter } from "expo-router";

import { colors } from "../theme";
import { useLiveFeed } from "../hooks/useLiveFeed";
import type { ShowSummary } from "../shows";
import { LiveFeedChrome, LiveFeedState } from "../components/LiveFeedChrome";
import { LiveFeedEndCard, LiveFeedPoster } from "../components/LiveFeedPoster";
import { LiveRoomScreen } from "./LiveRoomScreen.native";
import { LiveErrorBoundary } from "../components/LiveErrorBoundary";

type Props = {
  showId: string;
  focusItemId?: string;
};

type FeedPage =
  | { kind: "show"; show: ShowSummary }
  | { kind: "end" };

/**
 * Vertical full-page live feed (native): swipe down for the next
 * live show, full page, Reels-style (FlatList paging). Only the
 * active page mounts LiveRoomScreen, so only it holds the auction
 * socket + LiveKit connection; other pages are posters. Bottom
 * tabs are hidden here — back button exits to products.
 */
export function LiveFeedScreen({ showId, focusItemId }: Props) {
  const router = useRouter();
  const { shows, loading, error, initialIndex, reload } = useLiveFeed(showId);
  const [pageHeight, setPageHeight] = useState(0);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const listRef = useRef<FlatList<FeedPage>>(null);

  const pages: FeedPage[] = [
    ...shows.map((show) => ({ kind: "show" as const, show })),
    { kind: "end" as const },
  ];
  const currentIndex = activeIndex ?? initialIndex;
  const backToProducts = () => router.replace("/home");

  const onMomentumScrollEnd = (
    event: NativeSyntheticEvent<NativeScrollEvent>,
  ) => {
    if (!pageHeight) return;
    const index = Math.round(event.nativeEvent.contentOffset.y / pageHeight);
    setActiveIndex(Math.max(0, Math.min(pages.length - 1, index)));
  };

  const goToPage = (index: number) => {
    listRef.current?.scrollToIndex({ index, animated: true });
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

  const renderPage = ({ item, index }: ListRenderItemInfo<FeedPage>) => {
    if (item.kind === "end") {
      return (
        <LiveFeedEndCard
          pageHeight={pageHeight}
          onBackToProducts={backToProducts}
        />
      );
    }
    if (index === currentIndex) {
      return (
        <LiveErrorBoundary label="live-feed">
        <LiveRoomScreen
          showId={item.show.show_id}
          focusItemId={
            item.show.show_id === showId ||
            (initialIndex === index && focusItemId)
              ? focusItemId
              : undefined
          }
          feedMode
          pageHeight={pageHeight}
        />
        </LiveErrorBoundary>
      );
    }
    return (
      <LiveFeedPoster
        show={item.show}
        pageHeight={pageHeight}
        onActivate={() => goToPage(index)}
      />
    );
  };

  return (
    <View
      style={styles.root}
      onLayout={(event) => setPageHeight(event.nativeEvent.layout.height)}
    >
      {pageHeight > 0 ? (
        <FlatList
          ref={listRef}
          data={pages}
          keyExtractor={(page, index) =>
            page.kind === "show" ? page.show.show_id : `end-${index}`
          }
          renderItem={renderPage}
          pagingEnabled
          snapToInterval={pageHeight}
          decelerationRate="fast"
          showsVerticalScrollIndicator={false}
          initialScrollIndex={initialIndex}
          getItemLayout={(_, index) => ({
            length: pageHeight,
            offset: pageHeight * index,
            index,
          })}
          onMomentumScrollEnd={onMomentumScrollEnd}
          onScrollToIndexFailed={(info) => {
            listRef.current?.scrollToOffset({
              offset: info.averageItemLength * info.index,
              animated: false,
            });
          }}
          extraData={currentIndex}
          windowSize={3}
          maxToRenderPerBatch={2}
          initialNumToRender={2}
        />
      ) : null}
      <LiveFeedChrome
        index={currentIndex}
        total={pages.length}
        onBack={backToProducts}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.liveBackground },
});
