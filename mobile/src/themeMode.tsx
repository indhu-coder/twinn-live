import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";

import {
  colors,
  palettes,
  radii,
  setCurrentThemeMode,
  themedStyles,
  type ThemeMode,
} from "./theme";

export type { ThemeMode };

const STORAGE_KEY = "shopon.theme.v1";

type ThemeContextValue = {
  mode: ThemeMode;
  setMode: (mode: ThemeMode) => void;
  palette: (typeof palettes)[ThemeMode];
};

const ThemeContext = createContext<ThemeContextValue>({
  mode: "dark",
  setMode: () => {},
  palette: palettes.dark,
});

function initialMode(): ThemeMode {
  if (Platform.OS === "web") {
    try {
      const saved = globalThis.localStorage?.getItem(STORAGE_KEY);
      if (saved === "light" || saved === "dark") return saved;
    } catch {
      // storage blocked: default dark
    }
  }
  return "dark";
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<ThemeMode>(initialMode);

  // Native: restore persisted choice after mount.
  useEffect(() => {
    if (Platform.OS === "web") return;
    let cancelled = false;
    AsyncStorage.getItem(STORAGE_KEY)
      .then((saved) => {
        if (!cancelled && (saved === "light" || saved === "dark")) {
          setModeState(saved);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const setMode = (next: ThemeMode) => {
    setModeState(next);
    if (Platform.OS === "web") {
      try {
        globalThis.localStorage?.setItem(STORAGE_KEY, next);
      } catch {
        // keep in-memory choice
      }
    } else {
      AsyncStorage.setItem(STORAGE_KEY, next).catch(() => {});
    }
  };

  // Publish before children render so themed styles resolve correctly.
  setCurrentThemeMode(mode);

  return (
    <ThemeContext.Provider value={{ mode, setMode, palette: palettes[mode] }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}

/** Dark / Light segmented selector for Account → Preferences. */
export function ThemeSelector() {
  const { mode, setMode } = useTheme();
  return (
    <View style={styles.row} accessibilityRole="radiogroup" aria-label="Theme">
      {(["dark", "light"] as ThemeMode[]).map((option) => {
        const selected = mode === option;
        return (
          <Pressable
            key={option}
            accessibilityRole="radio"
            accessibilityLabel={`${option === "dark" ? "Dark" : "Light"} theme`}
            accessibilityState={{ selected }}
            onPress={() => setMode(option)}
            style={({ pressed }) => [
              styles.option,
              selected && styles.optionSelected,
              pressed && styles.pressed,
            ]}
          >
            <Text style={[styles.optionText, selected && styles.optionTextSelected]}>
              {option === "dark" ? "Dark" : "Light"}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = themedStyles(() =>
  StyleSheet.create({
    row: {
      flexDirection: "row",
      borderRadius: radii.pill,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surfaceRaised,
      padding: 3,
      gap: 3,
    },
    option: {
      minHeight: 44,
      minWidth: 72,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: radii.pill,
      paddingHorizontal: 14,
    },
    optionSelected: { backgroundColor: colors.brandYellow },
    optionText: { color: colors.muted, fontSize: 12, fontWeight: "700" },
    optionTextSelected: { color: colors.onYellow, fontWeight: "800" },
    pressed: { opacity: 0.72 },
  }),
);
