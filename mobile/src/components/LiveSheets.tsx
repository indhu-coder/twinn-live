import { useMemo, useState } from "react";
import {
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import type { ReactNode } from "react";

import { colors, radii, spacing } from "../theme";
import { ItemImage } from "./ItemImage";
import { conditionLabel, formatPrice, itemStatusLabel, listingTypeLabel, listingTypeOf, shippingLabel } from "./ItemGallery";
import type { ShowItem } from "./ItemGallery";
import { CurrencySelector, EstimateText, useCurrency } from "../currency";
import {
  customBidToInrCents,
  formatInCurrency,
  minimumInCurrency,
  quantizeAmount,
} from "../currencyCore";

/**
 * Bottom sheets for the immersive live room (web + native parity):
 * Boost Seller, Payments & Shipping, Shop, Share, More, Custom bid,
 * and the payment-info prompt. Copy is ShopOn's own; prototype
 * actions (tips, coupons, referrals, pre-bids) say so honestly and
 * never fake a payment.
 */

export type LiveSheetKind =
  | "boost"
  | "payments"
  | "shop"
  | "share"
  | "more"
  | "custom"
  | "paymentPrompt"
  | null;

export function SheetShell({
  title,
  headerYellow = false,
  onClose,
  children,
}: {
  title: string;
  headerYellow?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <View style={styles.wrap}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Close sheet"
        style={styles.backdrop}
        onPress={onClose}
      />
      <View style={styles.sheet}>
        <View style={[styles.header, headerYellow && styles.headerYellow]}>
          <Text style={[styles.title, headerYellow && styles.titleOnYellow]}>
            {title}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Close ${title}`}
            onPress={onClose}
            style={({ pressed }) => [styles.close, pressed && styles.pressed]}
          >
            <Text style={[styles.closeText, headerYellow && styles.titleOnYellow]}>
              ✕
            </Text>
          </Pressable>
        </View>
        <ScrollView
          style={styles.body}
          contentContainerStyle={styles.bodyContent}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          {children}
        </ScrollView>
      </View>
    </View>
  );
}

function SheetRow({
  icon,
  label,
  sub,
  onPress,
}: {
  icon: string;
  label: string;
  sub?: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <Text style={styles.rowIcon}>{icon}</Text>
      <View style={styles.rowText}>
        <Text style={styles.rowLabel}>{label}</Text>
        {sub ? <Text style={styles.rowSub}>{sub}</Text> : null}
      </View>
      <Text style={styles.rowChevron}>›</Text>
    </Pressable>
  );
}

export function BoostSheet({
  sellerName,
  boostCount,
  onCommunityBoost,
  onSendTip,
  onClose,
}: {
  sellerName: string;
  boostCount: number;
  onCommunityBoost: () => void;
  onSendTip: () => void;
  onClose: () => void;
}) {
  return (
    <SheetShell title="Boost Seller" headerYellow onClose={onClose}>
      <Text style={styles.intro}>
        Cheer on {sellerName || "this seller"} while they are live.
        {boostCount > 0 ? ` You have boosted ${boostCount}× in this room.` : ""}
      </Text>
      <SheetRow
        icon="🚀"
        label="Community Boost"
        sub="Highlight the pinned item for the room (prototype, free)"
        onPress={onCommunityBoost}
      />
      <SheetRow
        icon="💛"
        label="Send a Tip"
        sub="Tips open with live payments — no charge in this prototype"
        onPress={onSendTip}
      />
    </SheetShell>
  );
}

export function PaymentsShippingSheet({
  onCoupons,
  onDelivery,
  onPayment,
  onReferrals,
  onClose,
}: {
  onCoupons: () => void;
  onDelivery: () => void;
  onPayment: () => void;
  onReferrals: () => void;
  onClose: () => void;
}) {
  return (
    <SheetShell title="Payments & Shipping" onClose={onClose}>
      <SheetRow icon="🎟️" label="Coupons" sub="Offers for your next win" onPress={onCoupons} />
      <SheetRow icon="🚚" label="Delivery" sub="Addresses and shipping choices" onPress={onDelivery} />
      <SheetRow icon="👛" label="Payment" sub="Saved payment methods" onPress={onPayment} />
      <SheetRow icon="🎁" label="Referrals" sub="Invite friends to ShopOn" onPress={onReferrals} />
    </SheetShell>
  );
}

export function ShareSheet({
  showTitle,
  sellerName,
  onCopyLink,
  onMoreApps,
  onClose,
}: {
  showTitle: string;
  sellerName: string;
  onCopyLink: () => void;
  onMoreApps: () => void;
  onClose: () => void;
}) {
  return (
    <SheetShell title="Share this show" onClose={onClose}>
      <View style={styles.shareCard}>
        <Text style={styles.shareCardEyebrow}>● LIVE ON SHOPON</Text>
        <Text numberOfLines={2} style={styles.shareCardTitle}>
          {showTitle || "Live show"}
        </Text>
        <Text style={styles.rowSub}>
          {sellerName || "ShopOn seller"} · Every Win Matters
        </Text>
      </View>
      <SheetRow icon="🔗" label="Copy link" sub="Share the room link anywhere" onPress={onCopyLink} />
      <SheetRow icon="↗️" label="More Apps" sub="Send with your favourite app" onPress={onMoreApps} />
    </SheetShell>
  );
}

export function MoreSheet({
  onPayments,
  onShare,
  onBidHistory,
  onReport,
  onClose,
}: {
  onPayments: () => void;
  onShare: () => void;
  onBidHistory: () => void;
  onReport: () => void;
  onClose: () => void;
}) {
  return (
    <SheetShell title="More" onClose={onClose}>
      <SheetRow icon="👛" label="Payments & Shipping" onPress={onPayments} />
      <SheetRow icon="↗️" label="Share this show" onPress={onShare} />
      <SheetRow icon="◷" label="Bid history" onPress={onBidHistory} />
      <SheetRow icon="⚑" label="Report this show" sub="Tell us if something looks wrong" onPress={onReport} />
    </SheetShell>
  );
}

export function PaymentPromptSheet({
  onAddPayment,
  onClose,
}: {
  onAddPayment: () => void;
  onClose: () => void;
}) {
  return (
    <SheetShell title="Before you bid" onClose={onClose}>
      <Text style={styles.intro}>
        Add a payment method so a winning bid can be charged without
        delay. In this prototype the demo payment method is already set
        up for signed-in buyers.
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Add payment info"
        onPress={onAddPayment}
        style={({ pressed }) => [styles.primary, pressed && styles.pressed]}
      >
        <Text style={styles.primaryText}>Add payment info</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Keep watching"
        onPress={onClose}
        style={({ pressed }) => [styles.secondary, pressed && styles.pressed]}
      >
        <Text style={styles.secondaryText}>Keep watching</Text>
      </Pressable>
    </SheetShell>
  );
}

export function CustomBidSheet({
  nextMinimumCents,
  incrementCents,
  currency,
  onConfirm,
  onClose,
}: {
  nextMinimumCents: number;
  incrementCents: number;
  currency: string;
  onConfirm: (amountCents: number) => boolean;
  onClose: () => void;
}) {
  const { currency: displayCurrency, estimate } = useCurrency();
  const [value, setValue] = useState("");
  const [error, setError] = useState("");
  const money = (cents: number) => formatPrice(String(cents / 100), currency);
  const entered = Number(value);
  const convertedCents =
    value && Number.isFinite(entered) && entered > 0
      ? customBidToInrCents(entered, displayCurrency, nextMinimumCents, incrementCents)
      : NaN;

  const confirm = (amountCents: number) => {
    if (!Number.isFinite(amountCents) || amountCents < nextMinimumCents) {
      setError(`Enter at least ${money(nextMinimumCents)} to take the lead.`);
      return;
    }
    if (onConfirm(Math.round(amountCents))) onClose();
  };

  return (
    <SheetShell title="Custom bid" onClose={onClose}>
      <Text style={styles.intro}>
        Next minimum bid is {money(nextMinimumCents)}
        {estimate(nextMinimumCents / 100)
          ? ` (${estimate(nextMinimumCents / 100)} est.)`
          : ""}
        . Enter your own amount to jump ahead. Estimate only — auction
        settles in ₹ INR.
      </Text>
      <View style={styles.currencyRow}>
        <Text style={styles.intro}>Enter in</Text>
        <CurrencySelector dark />
      </View>
      <View style={styles.quickRow}>
        {[1, 2, 5].map((steps) => {
          const amount = nextMinimumCents + incrementCents * (steps - 1);
          return (
            <Pressable
              key={steps}
              accessibilityRole="button"
              accessibilityLabel={`Bid ${money(amount)}`}
              onPress={() => confirm(amount)}
              style={({ pressed }) => [styles.quickChip, pressed && styles.pressed]}
            >
              <Text style={styles.quickChipText}>{money(amount)}</Text>
              {estimate(amount / 100) ? (
                <Text style={styles.quickChipEstimate}>{estimate(amount / 100)} est.</Text>
              ) : null}
            </Pressable>
          );
        })}
      </View>
      <TextInput
        accessibilityLabel={`Custom bid amount in ${displayCurrency}`}
        value={value}
        onChangeText={(text) => {
          // Digits with at most one decimal point ("1.2.3" is NaN).
          const cleaned = text.replace(/[^0-9.]/g, "");
          const [whole, ...rest] = cleaned.split(".");
          setValue(rest.length ? `${whole}.${rest.join("")}` : whole);
          setError("");
        }}
        placeholder={
          displayCurrency === "INR"
            ? `₹${(nextMinimumCents / 100).toLocaleString("en-IN")} or more`
            : `${formatInCurrency(minimumInCurrency(nextMinimumCents, displayCurrency), displayCurrency)} or more`
        }
        placeholderTextColor={colors.liveMuted}
        keyboardType="decimal-pad"
        style={styles.amountInput}
      />
      {Number.isFinite(convertedCents) && convertedCents >= nextMinimumCents ? (
        <Text style={styles.intro}>
          You will bid {money(convertedCents)} (converted from{" "}
          {formatInCurrency(quantizeAmount(entered, displayCurrency), displayCurrency)},
          rounded up to a valid increment).
        </Text>
      ) : Number.isFinite(convertedCents) ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {formatInCurrency(quantizeAmount(entered, displayCurrency), displayCurrency)}{" "}
          is below the {money(nextMinimumCents)} minimum — enter at least{" "}
          {formatInCurrency(minimumInCurrency(nextMinimumCents, displayCurrency), displayCurrency)}.
        </Text>
      ) : null}
      {error ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Place custom bid"
        accessibilityState={{
          disabled: Number.isFinite(convertedCents) && convertedCents < nextMinimumCents,
        }}
        disabled={Number.isFinite(convertedCents) && convertedCents < nextMinimumCents}
        onPress={() =>
          confirm(Number.isFinite(convertedCents) ? convertedCents : nextMinimumCents)
        }
        style={({ pressed }) => [
          styles.primary,
          Number.isFinite(convertedCents) &&
            convertedCents < nextMinimumCents &&
            styles.primaryDisabled,
          pressed && styles.pressed,
        ]}
      >
        <Text style={styles.primaryText}>
          {Number.isFinite(convertedCents) && convertedCents < nextMinimumCents
            ? `Minimum bid ${money(nextMinimumCents)}`
            : `Bid ${Number.isFinite(convertedCents) ? money(convertedCents) : money(nextMinimumCents)} »`}
        </Text>
      </Pressable>
    </SheetShell>
  );
}

type ShopFilter = "all" | "auction" | "buy_now" | "giveaway" | "sold";
type ShopSort = "queue" | "priceAsc" | "priceDesc";

export function ShopSheet({
  items,
  currency,
  activeItemId,
  focusItemId,
  isHost,
  startDisabled,
  hostBusy,
  preBidIds,
  miniPreviewTitle,
  miniPreviewImageUrl,
  miniPreviewLive,
  onPreBid,
  onStartItem,
  onBuyNow,
  buyNowBusyId,
  onRunGiveaway,
  giveawayBusy = false,
  onClose,
}: {
  items: ShowItem[];
  currency: string;
  activeItemId: string | null;
  focusItemId?: string | null;
  isHost: boolean;
  startDisabled: boolean;
  hostBusy: boolean;
  preBidIds: Set<string>;
  miniPreviewTitle: string;
  miniPreviewImageUrl?: string | null;
  miniPreviewLive: boolean;
  onPreBid: (item: ShowItem) => void;
  onStartItem?: (item: ShowItem) => void;
  /** Buyer Buy Now purchase; absent for the host. */
  onBuyNow?: (item: ShowItem) => void;
  buyNowBusyId?: string | null;
  /** Host: run a prepared giveaway listing from the shop. */
  onRunGiveaway?: (item: ShowItem) => void;
  giveawayBusy?: boolean;
  onClose: () => void;
}) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<ShopFilter>("all");
  const [sort, setSort] = useState<ShopSort>("queue");
  const [sortOpen, setSortOpen] = useState(false);

  const visible = useMemo(() => {
    let result = items;
    if (filter === "sold")
      result = result.filter(
        (item) => item.status === "sold" || item.status === "unsold",
      );
    else if (filter !== "all")
      result = result.filter((item) => listingTypeOf(item) === filter);
    const query = search.trim().toLowerCase();
    if (query)
      result = result.filter((item) =>
        `${item.title} ${item.description ?? ""}`
          .toLowerCase()
          .includes(query),
      );
    if (sort !== "queue") {
      result = [...result].sort((a, b) => {
        const delta = Number(a.starting_price) - Number(b.starting_price);
        return sort === "priceAsc" ? delta : -delta;
      });
    }
    return result;
  }, [items, filter, search, sort]);

  const chips: { key: ShopFilter | "sort"; label: string }[] = [
    { key: "all", label: "Filter" },
    { key: "sort", label: "Sort" },
    { key: "auction", label: "Auction" },
    { key: "buy_now", label: "Buy Now" },
    { key: "giveaway", label: "Giveaway" },
    { key: "sold", label: "Sold" },
  ];

  return (
    <SheetShell title="Shop" onClose={onClose}>
      <TextInput
        accessibilityLabel="Search shop"
        value={search}
        onChangeText={setSearch}
        placeholder="Search shop"
        placeholderTextColor={colors.liveMuted}
        autoCapitalize="none"
        style={styles.shopSearch}
      />
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.chipRow}
      >
        {chips.map((chip) => {
          const selected =
            chip.key === "sort" ? sortOpen : filter === chip.key;
          return (
            <Pressable
              key={chip.key}
              accessibilityRole="button"
              accessibilityLabel={chip.label}
              accessibilityState={{ selected }}
              onPress={() => {
                if (chip.key === "sort") setSortOpen((open) => !open);
                else setFilter(chip.key);
              }}
              style={({ pressed }) => [
                styles.chip,
                selected && styles.chipSelected,
                pressed && styles.pressed,
              ]}
            >
              <Text style={[styles.chipText, selected && styles.chipTextSelected]}>
                {chip.label}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
      {sortOpen ? (
        <View style={styles.sortRow}>
          {(
            [
              { key: "queue", label: "Queue order" },
              { key: "priceAsc", label: "Price: low to high" },
              { key: "priceDesc", label: "Price: high to low" },
            ] as { key: ShopSort; label: string }[]
          ).map((option) => (
            <Pressable
              key={option.key}
              accessibilityRole="button"
              accessibilityLabel={option.label}
              accessibilityState={{ selected: sort === option.key }}
              onPress={() => setSort(option.key)}
              style={({ pressed }) => [
                styles.chip,
                sort === option.key && styles.chipSelected,
                pressed && styles.pressed,
              ]}
            >
              <Text
                style={[
                  styles.chipText,
                  sort === option.key && styles.chipTextSelected,
                ]}
              >
                {option.label}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}

      <Text style={styles.productsHeading}>Products ({visible.length})</Text>
      {visible.length === 0 ? (
        <Text style={styles.intro}>
          {filter === "giveaway"
            ? "No giveaway listings in this shop yet — watch the room for the next one."
            : filter === "buy_now"
              ? "No Buy Now listings in this shop yet."
              : "Nothing matches. Try another search or filter."}
        </Text>
      ) : (
        visible.map((item) => {
          const isActive = item.item_id === activeItemId;
          const type = listingTypeOf(item);
          const price =
            item.final_price ?? item.sold_price ?? item.highest_bid ??
            (type === "buy_now" ? item.buy_now_price ?? item.starting_price : item.starting_price);
          const condition =
            conditionLabel(item.condition) ??
            (item.description
              ? item.description.split(/[.—]/)[0].trim()
              : itemStatusLabel(item.status));
          const ship = shippingLabel(item, currency);
          const qty = item.quantity ?? 1;
          return (
            <View
              key={item.item_id}
              style={[
                styles.productRow,
                isActive && styles.productRowActive,
                item.item_id === focusItemId && styles.productRowFocused,
              ]}
            >
              <View style={styles.productThumb}>
                <ItemImage imageUrl={item.image_url} title={item.title} height={52} />
              </View>
              <View style={styles.productInfo}>
                <Text numberOfLines={1} style={styles.productTitle}>
                  {item.title}
                </Text>
                <Text numberOfLines={1} style={styles.rowSub}>
                  {listingTypeLabel(type)} · Qty {qty} · {condition}
                  {item.category ? ` · ${item.category}` : ""}
                  {type === "giveaway" && item.giveaway_followers_only
                    ? " · Followers only"
                    : ""}
                </Text>
                <Text style={styles.productMeta}>
                  {type === "giveaway"
                    ? item.status === "sold"
                      ? `🎁 Awarded${item.winner_name ? ` to ${item.winner_name}` : ""}`
                      : "🎁 Free giveaway prize"
                    : type === "buy_now"
                      ? qty > 0 && item.status === "draft"
                        ? formatPrice(price, currency)
                        : `Sold out · ${formatPrice(price, currency)}`
                      : `${formatPrice(price, currency)}${item.highest_bid ? " · bids in" : " · no bids yet"}`}
                  {isActive ? " · LIVE" : ` · ${itemStatusLabel(item.status)}`}
                </Text>
                {ship ? <Text style={styles.rowSub}>{ship}</Text> : null}
                {Number(price) > 0 ? (
                  <EstimateText inrAmount={Number(price)} style={styles.estimateDark} />
                ) : null}
              </View>
              {isHost && type === "giveaway" && item.status === "draft" && qty > 0 && onRunGiveaway ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Run giveaway for ${item.title}`}
                  accessibilityState={{ disabled: giveawayBusy }}
                  disabled={giveawayBusy}
                  onPress={() => onRunGiveaway(item)}
                  style={({ pressed }) => [
                    styles.preBid,
                    giveawayBusy && styles.preBidDone,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={styles.preBidText}>
                    {giveawayBusy ? "Picking…" : "Run giveaway"}
                  </Text>
                </Pressable>
              ) : !isHost && type === "buy_now" && item.status === "draft" && qty > 0 && onBuyNow ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Buy now ${item.title} for ${formatPrice(price, currency)}`}
                  accessibilityState={{ disabled: buyNowBusyId === item.item_id }}
                  disabled={buyNowBusyId === item.item_id}
                  onPress={() => onBuyNow(item)}
                  style={({ pressed }) => [
                    styles.preBid,
                    buyNowBusyId === item.item_id && styles.preBidDone,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={styles.preBidText}>
                    {buyNowBusyId === item.item_id ? "Buying…" : "Buy Now"}
                  </Text>
                </Pressable>
              ) : isHost && type === "auction" && item.status === "draft" && onStartItem ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Pin and start ${item.title}`}
                  accessibilityState={{ disabled: hostBusy || startDisabled }}
                  disabled={hostBusy || startDisabled}
                  onPress={() => onStartItem(item)}
                  style={({ pressed }) => [
                    styles.preBid,
                    (hostBusy || startDisabled) && styles.preBidDone,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={styles.preBidText}>Pin & start</Text>
                </Pressable>
              ) : type === "auction" && item.status === "draft" ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Pre-bid on ${item.title}`}
                  onPress={() => onPreBid(item)}
                  style={({ pressed }) => [
                    styles.preBid,
                    preBidIds.has(item.item_id) && styles.preBidDone,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={styles.preBidText}>
                    {preBidIds.has(item.item_id) ? "Pre-bid ✓" : "Pre-bid"}
                  </Text>
                </Pressable>
              ) : null}
            </View>
          );
        })
      )}

      {/* Mini live preview, bottom-right of the sheet */}
      <View style={styles.miniPreview} pointerEvents="none">
        <ItemImage
          imageUrl={miniPreviewImageUrl}
          title={miniPreviewTitle}
          height={72}
        />
        <View style={styles.miniPreviewPill}>
          <Text style={styles.miniPreviewText}>
            {miniPreviewLive ? "● LIVE" : "SHOP"}
          </Text>
        </View>
      </View>
    </SheetShell>
  );
}

/**
 * One wiring point for every live-room sheet so web and native rooms
 * behave identically. Screens own only the open-sheet state plus
 * room-specific callbacks (boost, pre-bid, pin, custom bid).
 */
export function LiveRoomSheets(props: {
  kind: LiveSheetKind;
  onClose: () => void;
  openSheet: (kind: LiveSheetKind) => void;
  sellerName: string;
  showTitle: string;
  showId: string;
  boostCount: number;
  onBoost: () => void;
  onToast: (message: string) => void;
  onOpenAccount: () => void;
  onBidHistory: () => void;
  shop: {
    items: ShowItem[];
    currency: string;
    activeItemId: string | null;
    focusItemId?: string | null;
    isHost: boolean;
    startDisabled: boolean;
    hostBusy: boolean;
    preBidIds: Set<string>;
    miniPreviewTitle: string;
    miniPreviewImageUrl?: string | null;
    miniPreviewLive: boolean;
    onPreBid: (item: ShowItem) => void;
    onStartItem?: (item: ShowItem) => void;
    onBuyNow?: (item: ShowItem) => void;
    buyNowBusyId?: string | null;
    onRunGiveaway?: (item: ShowItem) => void;
    giveawayBusy?: boolean;
  };
  customBid: {
    nextMinimumCents: number;
    incrementCents: number;
    currency: string;
    onConfirm: (amountCents: number) => boolean;
  };
}) {
  const { kind, onClose, openSheet, onToast } = props;
  if (!kind) return null;

  const roomLink =
    Platform.OS === "web" && typeof window !== "undefined"
      ? window.location.href
      : `shopon://live/${props.showId}`;
  const copyLink = async () => {
    try {
      const clipboard = (
        globalThis as { navigator?: { clipboard?: { writeText: (t: string) => Promise<void> } } }
      ).navigator?.clipboard;
      if (clipboard) {
        await clipboard.writeText(roomLink);
        onToast("Room link copied");
      } else {
        await Share.share({ message: `Watch ${props.showTitle} live on ShopOn: ${roomLink}` });
      }
    } catch {
      onToast("Copy failed — long-press the address bar instead");
    }
    onClose();
  };
  const moreApps = async () => {
    try {
      await Share.share({
        message: `Watch ${props.showTitle} live on ShopOn: ${roomLink}`,
      });
    } catch {
      onToast("Sharing is not available here");
    }
    onClose();
  };

  switch (kind) {
    case "boost":
      return (
        <BoostSheet
          sellerName={props.sellerName}
          boostCount={props.boostCount}
          onCommunityBoost={() => {
            props.onBoost();
            onClose();
          }}
          onSendTip={() => {
            onToast("Tips open with live payments (prototype)");
            onClose();
          }}
          onClose={onClose}
        />
      );
    case "payments":
      return (
        <PaymentsShippingSheet
          onCoupons={() => { onToast("Coupons arrive with live payments (prototype)"); onClose(); }}
          onDelivery={() => { onToast("Delivery addresses open with live payments (prototype)"); onClose(); }}
          onPayment={() => { onClose(); props.onOpenAccount(); }}
          onReferrals={() => { onToast("Referrals open soon (prototype)"); onClose(); }}
          onClose={onClose}
        />
      );
    case "share":
      return (
        <ShareSheet
          showTitle={props.showTitle}
          sellerName={props.sellerName}
          onCopyLink={() => void copyLink()}
          onMoreApps={() => void moreApps()}
          onClose={onClose}
        />
      );
    case "more":
      return (
        <MoreSheet
          onPayments={() => openSheet("payments")}
          onShare={() => openSheet("share")}
          onBidHistory={() => { onClose(); props.onBidHistory(); }}
          onReport={() => { onToast("Thanks — our team will review this show"); onClose(); }}
          onClose={onClose}
        />
      );
    case "paymentPrompt":
      return (
        <PaymentPromptSheet
          onAddPayment={() => { onClose(); props.onOpenAccount(); }}
          onClose={onClose}
        />
      );
    case "custom":
      return (
        <CustomBidSheet
          nextMinimumCents={props.customBid.nextMinimumCents}
          incrementCents={props.customBid.incrementCents}
          currency={props.customBid.currency}
          onConfirm={props.customBid.onConfirm}
          onClose={onClose}
        />
      );
    case "shop":
      return <ShopSheet {...props.shop} onClose={onClose} />;
    default:
      return null;
  }
}

const styles = StyleSheet.create({
  estimateDark: { color: colors.liveMuted },
  currencyRow: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 10 },
  quickChipEstimate: { color: colors.liveMuted, fontSize: 10 },
  pressed: { opacity: 0.72 },
  wrap: {
    position: "absolute",
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    zIndex: 70,
    justifyContent: "flex-end",
  },
  backdrop: {
    position: "absolute",
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    backgroundColor: "rgba(0,0,0,.55)",
  },
  sheet: {
    maxHeight: "82%",
    backgroundColor: colors.liveSurface,
    borderTopLeftRadius: radii.xl,
    borderTopRightRadius: radii.xl,
    borderWidth: 1,
    borderColor: colors.liveBorder,
    overflow: "hidden",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  headerYellow: { backgroundColor: colors.brandYellow },
  title: { color: colors.liveText, fontSize: 13, fontWeight: "700" },
  titleOnYellow: { color: colors.onYellow },
  close: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
  },
  closeText: { color: colors.liveText, fontSize: 13, fontWeight: "700" },
  body: { flexGrow: 0 },
  bodyContent: { padding: spacing.lg, paddingTop: spacing.sm, gap: spacing.sm },
  intro: { color: colors.liveMuted, fontSize: 12, lineHeight: 18 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    minHeight: 56,
    borderWidth: 1,
    borderColor: colors.liveBorder,
    borderRadius: radii.lg,
    backgroundColor: colors.liveBackground,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  rowIcon: { fontSize: 15 },
  rowText: { flex: 1, minWidth: 0, gap: 1 },
  rowLabel: { color: colors.liveText, fontSize: 12, fontWeight: "700" },
  rowSub: { color: colors.liveMuted, fontSize: 11, lineHeight: 15 },
  rowChevron: { color: colors.liveMuted, fontSize: 15, fontWeight: "700" },
  shareCard: {
    borderWidth: 1,
    borderColor: colors.liveBorder,
    borderRadius: radii.lg,
    backgroundColor: colors.liveBackground,
    padding: spacing.lg,
    gap: 4,
  },
  shareCardEyebrow: {
    color: colors.live,
    fontSize: 10,
    fontWeight: "700",
    letterSpacing: 1.4,
  },
  shareCardTitle: { color: colors.liveText, fontSize: 13, fontWeight: "700", lineHeight: 21 },
  primary: {
    minHeight: 50,
    borderRadius: radii.pill,
    backgroundColor: colors.yellow,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.lg,
  },
  primaryText: { color: colors.onYellow, fontSize: 12, fontWeight: "700" },
  primaryDisabled: { opacity: 0.45 },
  secondary: {
    minHeight: 48,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.liveBorder,
    alignItems: "center",
    justifyContent: "center",
  },
  secondaryText: { color: colors.liveText, fontSize: 12, fontWeight: "700" },
  quickRow: { flexDirection: "row", gap: spacing.sm },
  quickChip: {
    flex: 1,
    minHeight: 44,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.brandYellow,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.sm,
  },
  quickChipText: { color: colors.brandYellow, fontSize: 11, fontWeight: "700" },
  amountInput: {
    minHeight: 52,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.liveBorder,
    backgroundColor: colors.liveBackground,
    color: colors.liveText,
    fontSize: 13,
    fontWeight: "700",
    paddingHorizontal: spacing.md,
  },
  error: { color: "#fca5a5", fontSize: 11, fontWeight: "700" },
  shopSearch: {
    minHeight: 46,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.liveBorder,
    backgroundColor: colors.liveBackground,
    color: colors.liveText,
    fontSize: 12,
    paddingHorizontal: spacing.md,
  },
  chipRow: { gap: spacing.sm, paddingVertical: 2 },
  chip: {
    minHeight: 44,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.liveBorder,
    backgroundColor: colors.liveBackground,
    justifyContent: "center",
    paddingHorizontal: 14,
  },
  chipSelected: { backgroundColor: colors.brandYellow, borderColor: colors.brandYellow },
  chipText: { color: colors.liveMuted, fontSize: 11, fontWeight: "700" },
  chipTextSelected: { color: colors.onYellow, fontWeight: "700" },
  sortRow: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  productsHeading: { color: colors.liveText, fontSize: 12, fontWeight: "700", marginTop: spacing.xs },
  productRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm + 2,
    borderWidth: 1,
    borderColor: colors.liveBorder,
    borderRadius: radii.lg,
    backgroundColor: colors.liveBackground,
    padding: spacing.sm,
  },
  productRowActive: { borderColor: colors.live, borderWidth: 2 },
  productRowFocused: { borderColor: colors.brandYellow, borderWidth: 2 },
  productThumb: { width: 52, height: 52, borderRadius: radii.md, overflow: "hidden" },
  productInfo: { flex: 1, minWidth: 0, gap: 1 },
  productTitle: { color: colors.liveText, fontSize: 12, fontWeight: "700" },
  productMeta: { color: colors.brandYellow, fontSize: 11, fontWeight: "700" },
  preBid: {
    minHeight: 44,
    borderRadius: radii.pill,
    backgroundColor: colors.yellow,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 12,
  },
  preBidDone: { backgroundColor: colors.liveSurface, borderWidth: 1, borderColor: colors.brandYellow },
  preBidText: { color: colors.onYellow, fontSize: 11, fontWeight: "700" },
  miniPreview: {
    alignSelf: "flex-end",
    width: 96,
    borderRadius: radii.md,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: colors.liveBorder,
    marginTop: spacing.sm,
  },
  miniPreviewPill: {
    position: "absolute",
    top: 6,
    left: 6,
    backgroundColor: colors.live,
    borderRadius: radii.pill,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  miniPreviewText: { color: colors.onAccent, fontSize: 9, fontWeight: "700" },
});
