import { useLocalSearchParams } from "expo-router";

import { SellerOnly } from "../../src/components/SellerOnly";
import { SellerStudioScreen } from "../../src/screens/SellerStudioScreen";

export default function SellerShowStudioRoute() {
  const { showId } = useLocalSearchParams<{ showId: string }>();
  return (
    <SellerOnly>
      <SellerStudioScreen showId={showId} />
    </SellerOnly>
  );
}
