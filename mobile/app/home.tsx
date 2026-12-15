import { useLocalSearchParams } from "expo-router";

import { HomeFeedScreen } from "../src/screens/HomeFeedScreen";

export default function HomeRoute() {
  const { category } = useLocalSearchParams<{ category?: string }>();
  return <HomeFeedScreen initialCategory={category} />;
}
