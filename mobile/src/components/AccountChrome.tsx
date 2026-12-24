import { getThemeMode, themedStyles } from "../theme";
import { useTheme } from "../themeMode";
import { useState } from "react";
import type { ReactNode } from "react";
import { Modal, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { AuthUser } from "../auth";
import { BottomTabBar } from "./BottomTabBar";

/**
 * Shared chrome for the black Account section (reference-video
 * frames): #111 background, #161616 cards, compact 11-13px type,
 * yellow accents, phone-width column, dark bottom tabs.
 */
const acctDark = {
  bg: "#111111",
  card: "#161616",
  cardRaised: "#1e1e1e",
  border: "rgba(255,255,255,.09)",
  text: "#ffffff",
  muted: "rgba(255,255,255,.62)",
  faint: "rgba(255,255,255,.42)",
  yellow: "#ffd400",
  onYellow: "#111111",
  greyPill: "#2a2a2a",
  danger: "#ff6b5e",
} as const;
const acctLight: Record<keyof typeof acctDark, string> = {
  bg: "#ffffff",
  card: "#ffffff",
  cardRaised: "#f6f6f3",
  border: "#e8e8e3",
  text: "#111111",
  muted: "#666666",
  faint: "#8a8a8a",
  yellow: "#ffd400",
  onYellow: "#111111",
  greyPill: "#eeeeea",
  danger: "#dc2626",
};
export const acct = new Proxy(acctDark, {
  get(_target, prop: string) {
    return (getThemeMode() === "dark" ? acctDark : acctLight)[
      prop as keyof typeof acctDark
    ];
  },
}) as typeof acctDark;

/** Public handle shown in the header/profile: stored username, else
 * the email prefix (matches the backend fallback), else display name. */
export function usernameOf(user: AuthUser | null): string {
  if (!user) return "guest";
  if (user.username?.trim()) return user.username.trim().replace(/^@/, "");
  const prefix = user.email?.split("@")[0]?.trim();
  if (prefix) return prefix;
  return (user.display_name || "shopon").trim().replace(/\s+/g, "").toLowerCase();
}

export function formatRupees(value: string | number | null | undefined): string {
  const amount = Number(value ?? 0);
  if (!Number.isFinite(amount)) return "₹0";
  return `₹${amount.toLocaleString("en-IN", { maximumFractionDigits: amount % 1 === 0 ? 0 : 2 })}`;
}

/** Saved address from GET /api/account/addresses. */
export type AccountAddress = {
  id: string;
  full_name: string;
  country: string;
  line1: string;
  line2?: string | null;
  city: string;
  state: string;
  postal_code: string;
  is_default_shipping?: boolean;
  is_return?: boolean;
};

/** Parse the addresses payload tolerantly ({addresses:[…]} or a bare list). */
export function parseAddresses(raw: unknown): AccountAddress[] {
  const list = Array.isArray(raw)
    ? raw
    : ((raw as { addresses?: unknown; items?: unknown } | null)?.addresses ??
      (raw as { items?: unknown } | null)?.items);
  if (!Array.isArray(list)) return [];
  return list
    .filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === "object")
    .map((entry) => ({
      id: String(entry.id ?? ""),
      full_name: String(entry.full_name ?? entry.name ?? ""),
      country: String(entry.country ?? ""),
      line1: String(entry.line1 ?? entry.address_line1 ?? entry.address ?? ""),
      line2: entry.line2 ? String(entry.line2) : entry.address_line2 ? String(entry.address_line2) : null,
      city: String(entry.city ?? ""),
      state: String(entry.state ?? ""),
      postal_code: String(entry.postal_code ?? entry.zip_code ?? ""),
      is_default_shipping: entry.is_default_shipping === true || entry.default_shipping === true,
      is_return: entry.is_return === true || entry.is_default_return === true || entry.default_return === true,
    }))
    .filter((address) => address.id);
}

export function addressSummary(address: AccountAddress): string {
  return [address.line1, address.city, address.postal_code].filter(Boolean).join(", ");
}

export type ToastState = { message: string; key: number } | null;

export function useAccountToast(): [ToastState, (message: string) => void] {
  const [toast, setToast] = useState<ToastState>(null);
  return [toast, (message: string) => setToast({ message, key: Date.now() })];
}

/** Screen shell: black bg, safe-area top padding, dark bottom tabs. */
export function AccountShell({ children }: { children: ReactNode }) {
  const insets = useSafeAreaInsets();
  useTheme();
  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      {children}
      <BottomTabBar active="account" />
    </View>
  );
}

/** Back chevron + centred title + optional right action (e.g. Save). */
export function ScreenHeader({
  title,
  right,
  onBack,
}: {
  title: string;
  right?: ReactNode;
  onBack?: () => void;
}) {
  const router = useRouter();
  const goBack = () => {
    if (onBack) return onBack();
    if (router.canGoBack()) router.back();
    else router.replace("/account" as never);
  };
  return (
    <View style={styles.header}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Go back"
        onPress={goBack}
        style={({ pressed }) => [styles.headerSide, pressed && styles.pressed]}
      >
        <Text style={styles.backChevron}>‹</Text>
      </Pressable>
      <Text numberOfLines={1} style={styles.headerTitle}>
        {title}
      </Text>
      <View style={[styles.headerSide, styles.headerRight]}>{right}</View>
    </View>
  );
}

export function SectionTitle({ children }: { children: string }) {
  return <Text style={styles.sectionTitle}>{children}</Text>;
}

/** Menu row: icon in a dark circle, label (+ optional sub-line), chevron. */
export function MenuRow({
  icon,
  label,
  sub,
  onPress,
  last = false,
  expanded,
}: {
  icon: string;
  label: string;
  sub?: string;
  onPress: () => void;
  last?: boolean;
  expanded?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={sub ? `${label}. ${sub}` : label}
      accessibilityState={expanded === undefined ? undefined : { expanded }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.menuRow,
        !last && styles.menuRowBorder,
        pressed && styles.pressed,
      ]}
    >
      <View style={styles.iconCircle}>
        <Text style={styles.iconGlyph}>{icon}</Text>
      </View>
      <View style={styles.menuText}>
        <Text numberOfLines={1} style={styles.menuLabel}>
          {label}
        </Text>
        {sub ? (
          <Text numberOfLines={1} style={styles.menuSub}>
            {sub}
          </Text>
        ) : null}
      </View>
      <Text style={styles.chevron}>{expanded === undefined ? "›" : expanded ? "▾" : "›"}</Text>
    </Pressable>
  );
}

/** Yellow-on toggle switch used by the notification rows. */
export function Toggle({
  value,
  onChange,
  label,
}: {
  value: boolean;
  onChange: (next: boolean) => void;
  label: string;
}) {
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: value }}
      onPress={() => onChange(!value)}
      style={({ pressed }) => [styles.toggleHit, pressed && styles.pressed]}
    >
      <View style={[styles.toggleTrack, value && styles.toggleTrackOn]}>
        <View style={[styles.toggleThumb, value && styles.toggleThumbOn]} />
      </View>
    </Pressable>
  );
}

export function ToggleRow({
  label,
  sub,
  value,
  onChange,
  last = false,
}: {
  label: string;
  sub?: string;
  value: boolean;
  onChange: (next: boolean) => void;
  last?: boolean;
}) {
  return (
    <View style={[styles.toggleRow, !last && styles.menuRowBorder]}>
      <View style={styles.menuText}>
        <Text style={styles.menuLabel}>{label}</Text>
        {sub ? <Text style={styles.menuSub}>{sub}</Text> : null}
      </View>
      <Toggle label={label} value={value} onChange={onChange} />
    </View>
  );
}

/** Labelled dark text field with optional character count. */
export function Field({
  label,
  value,
  onChangeText,
  placeholder,
  maxLength,
  multiline = false,
  keyboardType,
  autoCapitalize,
  editable = true,
}: {
  label: string;
  value: string;
  onChangeText: (next: string) => void;
  placeholder?: string;
  maxLength?: number;
  multiline?: boolean;
  keyboardType?: "default" | "phone-pad" | "email-address" | "number-pad";
  autoCapitalize?: "none" | "words" | "sentences";
  editable?: boolean;
}) {
  return (
    <View style={styles.fieldWrap}>
      <View style={styles.fieldLabelRow}>
        <Text style={styles.fieldLabel}>{label}</Text>
        {maxLength ? (
          <Text style={styles.fieldCount}>
            {value.length}/{maxLength}
          </Text>
        ) : null}
      </View>
      <TextInput
        accessibilityLabel={label}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={acct.faint}
        maxLength={maxLength}
        multiline={multiline}
        keyboardType={keyboardType}
        autoCapitalize={autoCapitalize}
        editable={editable}
        style={[styles.fieldInput, multiline && styles.fieldInputMultiline]}
      />
    </View>
  );
}

/** Honest prototype sheet for rows with no real backend behind them
 * yet — every menu row does something, nothing pretends to work. */
export function InfoSheet({
  title,
  body,
  onClose,
}: {
  title: string | null;
  body: string;
  onClose: () => void;
}) {
  return (
    <Modal visible={title !== null} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.sheetBackdrop} onPress={onClose}>
        <Pressable style={styles.sheet} onPress={() => {}}>
          <View style={styles.sheetHandle} />
          <Text style={styles.sheetTitle}>{title}</Text>
          <Text style={styles.sheetBody}>{body}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close"
            onPress={onClose}
            style={({ pressed }) => [styles.sheetButton, pressed && styles.pressed]}
          >
            <Text style={styles.sheetButtonText}>Got it</Text>
          </Pressable>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

export const acctStyles = themedStyles(() => StyleSheet.create({
  scroll: { flex: 1 },
  container: {
    width: "100%",
    maxWidth: 430,
    alignSelf: "center",
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 24,
    gap: 14,
  },
  card: {
    backgroundColor: acct.card,
    borderWidth: 1,
    borderColor: acct.border,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  note: { color: acct.muted, fontSize: 11, lineHeight: 16 },
  empty: {
    alignItems: "center",
    gap: 6,
    paddingVertical: 36,
    paddingHorizontal: 20,
  },
  emptyTitle: { color: acct.text, fontSize: 13, fontWeight: "700" },
  emptyBody: { color: acct.muted, fontSize: 11, lineHeight: 16, textAlign: "center" },
  pressed: { opacity: 0.72 },
}));

const styles = themedStyles(() => StyleSheet.create({
  root: { flex: 1, backgroundColor: acct.bg },
  pressed: { opacity: 0.72 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    width: "100%",
    maxWidth: 430,
    alignSelf: "center",
    paddingHorizontal: 8,
    minHeight: 48,
  },
  headerSide: { width: 64, minHeight: 44, justifyContent: "center", paddingHorizontal: 8 },
  headerRight: { alignItems: "flex-end" },
  backChevron: { color: acct.text, fontSize: 26, fontWeight: "600", lineHeight: 28 },
  headerTitle: {
    flex: 1,
    color: acct.text,
    fontSize: 14,
    fontWeight: "800",
    textAlign: "center",
  },
  sectionTitle: { color: acct.text, fontSize: 13, fontWeight: "800", marginTop: 6 },
  menuRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 54,
    paddingVertical: 8,
  },
  menuRowBorder: { borderBottomWidth: 1, borderBottomColor: acct.border },
  iconCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: acct.cardRaised,
    borderWidth: 1,
    borderColor: acct.border,
    alignItems: "center",
    justifyContent: "center",
  },
  iconGlyph: { color: acct.yellow, fontSize: 14, fontWeight: "700" },
  menuText: { flex: 1, gap: 2 },
  menuLabel: { color: acct.text, fontSize: 13, fontWeight: "600" },
  menuSub: { color: acct.muted, fontSize: 11, lineHeight: 15 },
  chevron: { color: acct.faint, fontSize: 16, fontWeight: "700" },
  toggleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 52,
    paddingVertical: 8,
  },
  toggleHit: { minWidth: 52, minHeight: 44, alignItems: "center", justifyContent: "center" },
  toggleTrack: {
    width: 46,
    height: 27,
    borderRadius: 999,
    backgroundColor: "#333333",
    justifyContent: "center",
    paddingHorizontal: 3,
  },
  toggleTrackOn: { backgroundColor: acct.yellow },
  toggleThumb: { width: 21, height: 21, borderRadius: 11, backgroundColor: "#8a8a8a" },
  toggleThumbOn: { alignSelf: "flex-end", backgroundColor: acct.onYellow },
  fieldWrap: { gap: 6 },
  fieldLabelRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  fieldLabel: { color: acct.muted, fontSize: 11, fontWeight: "700" },
  fieldCount: { color: acct.faint, fontSize: 11 },
  fieldInput: {
    minHeight: 46,
    borderWidth: 1,
    borderColor: acct.border,
    borderRadius: 12,
    backgroundColor: acct.card,
    color: acct.text,
    fontSize: 13,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  fieldInputMultiline: { minHeight: 84, textAlignVertical: "top" },
  sheetBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,.6)", justifyContent: "flex-end" },
  sheet: {
    backgroundColor: "#1a1a1a",
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 28,
    gap: 10,
    width: "100%",
    maxWidth: 430,
    alignSelf: "center",
  },
  sheetHandle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: "rgba(255,255,255,.25)",
    alignSelf: "center",
    marginBottom: 4,
  },
  sheetTitle: { color: acct.text, fontSize: 14, fontWeight: "800" },
  sheetBody: { color: acct.muted, fontSize: 12, lineHeight: 18 },
  sheetButton: {
    minHeight: 46,
    borderRadius: 999,
    backgroundColor: acct.yellow,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 4,
  },
  sheetButtonText: { color: acct.onYellow, fontSize: 13, fontWeight: "800" },
}));
