/**
 * ShopOn theme tokens with dark (default) and light palettes.
 * StyleSheets are created through themedStyles() so a mode change
 * recomputes them on the next render without restarting the app.
 */
export type ThemeMode = "dark" | "light";

const darkPalette = {
  background: "#000000",
  surface: "#161618",
  surfaceRaised: "#202024",
  border: "rgba(255,255,255,.14)",
  borderStrong: "rgba(255,255,255,.28)",
  text: "#ffffff",
  textSecondary: "rgba(255,255,255,.82)",
  muted: "rgba(255,255,255,.62)",
  accent: "#ffd400",
  accentBright: "#ffd400",
  onAccent: "#111111",
  brandYellow: "#ffd400",
  backgroundHome: "#000000",
  backgroundOpening: "#000000",
  yellow: "#ffd60a",
  yellowSoft: "#2a2408",
  onYellow: "#111111",
  success: "#4ade80",
  warning: "#fbbf24",
  danger: "#ff6b5e",
  live: "#e62117",
  overlay: "rgba(20,20,22,.94)",
  overlaySoft: "rgba(20,20,22,.82)",
  appBackdrop: "#26262a",
  appBackdropSoft: "#34343a",
  liveBackground: "#000000",
  liveSurface: "#141416",
  liveOverlay: "rgba(10,10,12,.62)",
  liveOverlaySoft: "rgba(10,10,12,.45)",
  liveBorder: "rgba(255,255,255,.16)",
  liveText: "#ffffff",
  liveMuted: "rgba(255,255,255,.76)",
  heartYellow: "#ffd400",
  shopPink: "#ff0f7b",
  shopNavy: "#14102e",
  homeBackground: "#000000",
  homeSurface: "#161618",
  homeSurfaceRaised: "#202024",
  homeBorder: "rgba(255,255,255,.14)",
  homeText: "#ffffff",
  homeMuted: "rgba(255,255,255,.68)",
  skeleton: "#26262b",
  skeletonHighlight: "#34343a",
} as const;

const lightPalette: Record<keyof typeof darkPalette, string> = {
  background: "#ffffff",
  surface: "#ffffff",
  surfaceRaised: "#f6f6f3",
  border: "#e8e8e3",
  borderStrong: "#cfcfc8",
  text: "#111111",
  textSecondary: "#3d3d3d",
  muted: "#666666",
  accent: "#111111",
  accentBright: "#111111",
  onAccent: "#ffffff",
  brandYellow: "#ffd400",
  backgroundHome: "#ffffff",
  backgroundOpening: "#ffd400",
  yellow: "#ffd60a",
  yellowSoft: "#fff6cc",
  onYellow: "#111111",
  success: "#15803d",
  warning: "#b45309",
  danger: "#dc2626",
  live: "#e62117",
  overlay: "rgba(255,255,255,.94)",
  overlaySoft: "rgba(255,255,255,.82)",
  appBackdrop: "#e9e9e4",
  appBackdropSoft: "#f4f4ef",
  liveBackground: "#000000",
  liveSurface: "#141416",
  liveOverlay: "rgba(10,10,12,.62)",
  liveOverlaySoft: "rgba(10,10,12,.45)",
  liveBorder: "rgba(255,255,255,.16)",
  liveText: "#ffffff",
  liveMuted: "rgba(255,255,255,.76)",
  heartYellow: "#ffd400",
  shopPink: "#ff0f7b",
  shopNavy: "#14102e",
  homeBackground: "#ffffff",
  homeSurface: "#ffffff",
  homeSurfaceRaised: "#f6f6f3",
  homeBorder: "#e8e8e3",
  homeText: "#111111",
  homeMuted: "#666666",
  skeleton: "#e9e9e4",
  skeletonHighlight: "#f4f4ef",
};

export const palettes = { dark: darkPalette, light: lightPalette } as const;

let currentMode: ThemeMode = "dark";
export function getThemeMode(): ThemeMode {
  return currentMode;
}
export function setCurrentThemeMode(mode: ThemeMode) {
  currentMode = mode;
}

export const colors = new Proxy(darkPalette, {
  get(_target, prop: string) {
    return palettes[currentMode][prop as keyof typeof darkPalette];
  },
}) as typeof darkPalette;

export function themedStyles<T extends Record<string, unknown>>(
  factory: () => T,
): T {
  let cachedMode: ThemeMode | null = null;
  let cached: T | null = null;
  const resolve = () => {
    if (cached === null || cachedMode !== currentMode) {
      cached = factory();
      cachedMode = currentMode;
    }
    return cached;
  };
  return new Proxy({} as T, {
    get(_target, prop: string) {
      return resolve()[prop as keyof T];
    },
    ownKeys() {
      return Object.keys(resolve());
    },
    getOwnPropertyDescriptor(_target, prop: string) {
      const value = resolve()[prop as keyof T];
      return value === undefined
        ? undefined
        : { enumerable: true, configurable: true, value };
    },
  });
}

export const radii = {
  sm: 8,
  md: 11,
  lg: 14,
  xl: 18,
  pill: 999,
} as const;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
} as const;

/** Sleek professional scale: headings 15, body 12-13, secondary 11. */
export const typography = {
  eyebrow: {
    get color() { return colors.muted; },
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 1.4,
  },
  heading: {
    get color() { return colors.text; },
    fontSize: 15,
    fontWeight: "800",
    lineHeight: 19,
  },
  subheading: {
    get color() { return colors.muted; },
    fontSize: 12,
    lineHeight: 17,
  },
  sectionTitle: {
    get color() { return colors.text; },
    fontSize: 14,
    fontWeight: "800",
    lineHeight: 18,
  },
  label: {
    get color() { return colors.textSecondary; },
    fontSize: 12,
    fontWeight: "700",
  },
  caption: {
    get color() { return colors.muted; },
    fontSize: 11,
    lineHeight: 16,
  },
} as const;

export const card = {
  get backgroundColor() { return colors.surface; },
  get borderColor() { return colors.border; },
  borderWidth: 1,
  borderRadius: radii.xl,
  padding: spacing.md,
  shadowColor: "#111111",
  shadowOpacity: 0.06,
  shadowRadius: 12,
  shadowOffset: { width: 0, height: 4 },
  elevation: 2,
} as const;

/** 16px input prevents iOS Safari focus zoom. */
export const input = {
  borderWidth: 1,
  get borderColor() { return colors.borderStrong; },
  borderRadius: radii.md,
  paddingHorizontal: 14,
  paddingVertical: 12,
  minHeight: 52,
  fontSize: 16,
  get color() { return colors.text; },
  get backgroundColor() { return colors.surfaceRaised; },
} as const;

export const appLayout = {
  maxWidth: 430,
  touchTarget: 44,
} as const;
