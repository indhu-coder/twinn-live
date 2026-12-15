import { SellerOnly } from "../../src/components/SellerOnly";
import { PostShowOrdersScreen } from "../../src/screens/PostShowOrdersScreen";

export default function PostShowOrdersRoute() {
  return (
    <SellerOnly>
      <PostShowOrdersScreen />
    </SellerOnly>
  );
}
