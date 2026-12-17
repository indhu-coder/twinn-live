import { useLocalSearchParams } from "expo-router";

import { LiveFeedScreen } from "../../src/screens/LiveFeedScreen";

export default function LiveShowScreen() {
  const { showId, itemId } = useLocalSearchParams<{ showId: string; itemId?: string }>();
  return <LiveFeedScreen showId={showId ?? "demo-show"} focusItemId={itemId} />;
}
