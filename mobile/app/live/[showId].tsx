import { useLocalSearchParams } from "expo-router";

import { LiveRoomScreen } from "../../src/screens/LiveRoomScreen";

export default function LiveShowScreen() {
  const { showId } = useLocalSearchParams<{ showId: string }>();
  return <LiveRoomScreen showId={showId ?? "demo-show"} />;
}
