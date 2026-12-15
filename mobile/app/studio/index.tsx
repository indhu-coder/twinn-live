import { SellerOnly } from "../../src/components/SellerOnly";
import { SellerStudioScreen } from "../../src/screens/SellerStudioScreen";

export default function SellerStudioRoute() {
  return (
    <SellerOnly>
      <SellerStudioScreen />
    </SellerOnly>
  );
}
