import {
  createContext,
  useContext,
  useState,
  type ReactNode,
} from "react";
import {
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type TextStyle,
} from "react-native";

import {
  CURRENCIES,
  RATES_DATE,
  currencyForLocale,
  estimateLabel,
  isCurrencyCode,
  type CurrencyCode,
} from "./currencyCore";
import { colors, themedStyles } from "./theme";
import { useTheme } from "./themeMode";

export { estimateLabel, RATES_DATE };
export type { CurrencyCode };

const STORAGE_KEY = "shopon.currency.v1";

function initialCurrency(): CurrencyCode {
  if (Platform.OS === "web") {
    try {
      const saved = globalThis.localStorage?.getItem(STORAGE_KEY);
      if (saved && isCurrencyCode(saved)) return saved;
    } catch {
      // storage blocked: fall through to locale suggestion
    }
  }
  try {
    return currencyForLocale(Intl.DateTimeFormat().resolvedOptions().locale);
  } catch {
    return "INR";
  }
}

type CurrencyContextValue = {
  currency: CurrencyCode;
  setCurrency: (code: CurrencyCode) => void;
  /** "≈ $12.36" for a ₹ amount, or null when INR is selected. */
  estimate: (inrAmount: number) => string | null;
};

const CurrencyContext = createContext<CurrencyContextValue>({
  currency: "INR",
  setCurrency: () => {},
  estimate: () => null,
});

export function CurrencyProvider({ children }: { children: ReactNode }) {
  const [currency, setCurrencyState] = useState<CurrencyCode>(initialCurrency);
  const setCurrency = (code: CurrencyCode) => {
    setCurrencyState(code);
    if (Platform.OS === "web") {
      try {
        globalThis.localStorage?.setItem(STORAGE_KEY, code);
      } catch {
        // keep in-memory choice for the session
      }
    }
  };
  return (
    <CurrencyContext.Provider
      value={{
        currency,
        setCurrency,
        estimate: (inrAmount) => estimateLabel(inrAmount, currency),
      }}
    >
      {children}
    </CurrencyContext.Provider>
  );
}

export function useCurrency(): CurrencyContextValue {
  return useContext(CurrencyContext);
}

/** Estimate line under a ₹ amount; renders nothing for INR. */
export function EstimateText({
  inrAmount,
  style,
}: {
  inrAmount: number;
  style?: StyleProp<TextStyle>;
}) {
  const { estimate } = useCurrency();
  const label = estimate(inrAmount);
  if (!label) return null;
  return (
    <Text numberOfLines={1} style={[styles.estimate, style]}>
      {label} est.
    </Text>
  );
}

/** Currency picker button + sheet, used in live room and Account. */
export function CurrencySelector({ dark: darkProp = false }: { dark?: boolean }) {
  const { currency, setCurrency } = useCurrency();
  const { mode } = useTheme();
  const dark = mode === "dark" && darkProp;
  const [open, setOpen] = useState(false);
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Display currency ${currency}. Change currency`}
        onPress={() => setOpen(true)}
        style={({ pressed }) => [
          styles.selector,
          dark && styles.selectorDark,
          pressed && styles.pressed,
        ]}
      >
        <Text style={[styles.selectorText, dark && styles.selectorTextDark]}>
          {currency} ▾
        </Text>
      </Pressable>
      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
        <Pressable style={styles.backdrop} onPress={() => setOpen(false)}>
          <Pressable style={styles.sheet} onPress={() => {}}>
            <Text style={styles.sheetTitle}>Display currency</Text>
            <Text style={styles.sheetNote}>
              Estimate only — auction settles in ₹ INR. Rates approx. as of {RATES_DATE}.
            </Text>
            {CURRENCIES.map((info) => (
              <Pressable
                key={info.code}
                accessibilityRole="button"
                accessibilityState={{ selected: info.code === currency }}
                accessibilityLabel={`${info.label} ${info.code}`}
                onPress={() => {
                  setCurrency(info.code);
                  setOpen(false);
                }}
                style={({ pressed }) => [
                  styles.row,
                  info.code === currency && styles.rowSelected,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={styles.rowCode}>{info.code}</Text>
                <Text style={styles.rowLabel}>{info.label}</Text>
                {info.code === currency ? <Text style={styles.check}>✓</Text> : null}
              </Pressable>
            ))}
          </Pressable>
        </Pressable>
      </Modal>
    </>
  );
}

const styles = themedStyles(() => StyleSheet.create({
  pressed: { opacity: 0.72 },
  estimate: { color: colors.textSecondary, fontSize: 11, lineHeight: 14 },
  selector: {
    minHeight: 44,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 12,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.surface,
  },
  selectorDark: {
    backgroundColor: "rgba(0,0,0,.78)",
    borderColor: "rgba(255,212,0,.55)",
  },
  selectorText: { color: colors.text, fontSize: 12, fontWeight: "700" },
  selectorTextDark: { color: colors.brandYellow },
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,.55)",
    justifyContent: "flex-end",
  },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    padding: 16,
    paddingBottom: 28,
  },
  sheetTitle: { color: colors.text, fontSize: 16, fontWeight: "700" },
  sheetNote: { color: colors.textSecondary, fontSize: 11, marginTop: 4, marginBottom: 10 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 44,
    borderRadius: 10,
    paddingHorizontal: 12,
    gap: 10,
  },
  rowSelected: { backgroundColor: colors.brandYellow },
  rowCode: { color: colors.text, fontSize: 13, fontWeight: "700", width: 44 },
  rowLabel: { color: colors.text, fontSize: 13, flex: 1 },
  check: { color: colors.text, fontSize: 14, fontWeight: "700" },
}));
