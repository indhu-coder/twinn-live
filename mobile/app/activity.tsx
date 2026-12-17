import { useLocalSearchParams } from "expo-router";

import { ActivityScreen } from "../src/screens/ActivityScreen";

export default function ActivityRoute() {
  const { tab } = useLocalSearchParams<{ tab?: string }>();
  return <ActivityScreen initialTab={tab} />;
}
