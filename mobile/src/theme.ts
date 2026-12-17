/**
 * Shared ShopOn theme — light, mobile-first.
 *
 * Vibrant yellow opening/home background, white cards, black pill
 * primary buttons, red LIVE pills, rounded cards/inputs
 * (reference-video design language, ShopOn branding). Inner screens
 * keep a light background with a yellow header band for readability.
 * Screens import tokens from here instead of hard-coding hex values.
 */
export const colors = {
  background: "#ffffff",
  surface: "#ffffff",
  surfaceRaised: "#f6f6f3",
  border: "#e8e8e3",
  borderStrong: "#d4d4ce",
  text: "#111111",
  textSecondary: "#3d3d3d",
  muted: "#737373",
  /** Primary action fill: black pill buttons. */
  accent: "#111111",
  /** Accent text/links on light surfaces. */
  accentBright: "#111111",
  /** Text on top of a filled accent (black) surface. */
  onAccent: "#ffffff",
  /** Brand yellow: opening/home background and header bands. */
  brandYellow: "#ffd400",
  /** Home screen background (vibrant yellow, black text on top). */
  backgroundHome: "#000000",
  /** Opening/login screen background. */
  backgroundOpening: "#ffd400",
  /** Bright yellow accent CTA (bid / start auction / sell). */
  yellow: "#ffd60a",
  /** Soft yellow wash for hint banners and selected states. */
  yellowSoft: "#fff6cc",
  onYellow: "#111111",
  success: "#15803d",
  warning: "#b45309",
  danger: "#dc2626",
  /** LIVE pill / live indicator. */
  live: "#e62117",
  /** Translucent panels over video (native live room HUD). */
  overlay: "rgba(255,255,255,.94)",
  overlaySoft: "rgba(255,255,255,.82)",
  /** Neutral backdrop outside the phone column on desktop web.
      Yellow stays inside the opening/home screens only. */
  appBackdrop: "#26262a",
  appBackdropSoft: "#34343a",
  /** Immersive live room: black stage, translucent dark overlays. */
  liveBackground: "#000000",
  liveSurface: "#141416",
  liveOverlay: "rgba(10,10,12,.62)",
  liveOverlaySoft: "rgba(10,10,12,.45)",
  liveBorder: "rgba(255,255,255,.16)",
  liveText: "#ffffff",
  liveMuted: "rgba(255,255,255,.76)",
  heartYellow: "#ffd400",
  /** ShopOn brand: pink accent + navy wordmark (user logo). */
  shopPink: "#ff0f7b",
  shopNavy: "#14102e",
  /** Black home: product tiles scroll on black after the splash. */
  homeBackground: "#000000",
  homeSurface: "#161618",
  homeSurfaceRaised: "#202024",
  homeBorder: "rgba(255,255,255,.14)",
  homeText: "#ffffff",
  homeMuted: "rgba(255,255,255,.68)",
} as const;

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

export const typography = {
  eyebrow: {
    color: colors.muted,
    fontSize: 10,
    fontWeight: "700",
    letterSpacing: 2,
  },
  heading: {
    color: colors.text,
    fontSize: 13,
    fontWeight: "900",
    lineHeight: 20,
  },
  subheading: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 16,
  },
  sectionTitle: {
    color: colors.text,
    fontSize: 13,
    fontWeight: "800",
  },
  label: {
    color: colors.textSecondary,
    fontSize: 13,
    fontWeight: "700",
  },
  caption: {
    color: colors.muted,
    fontSize: 11,
    lineHeight: 15,
  },
} as const;

/** Card surface shared by login, home, studio, live, and orders. */
export const card = {
  backgroundColor: colors.surface,
  borderColor: colors.border,
  borderWidth: 1,
  borderRadius: radii.xl,
  padding: spacing.md,
  shadowColor: "#111111",
  shadowOpacity: 0.06,
  shadowRadius: 12,
  shadowOffset: { width: 0, height: 4 },
  elevation: 2,
} as const;

/** Text input surface shared across forms. */
export const input = {
  borderWidth: 1,
  borderColor: colors.borderStrong,
  borderRadius: radii.md,
  paddingHorizontal: 14,
  paddingVertical: 10,
  fontSize: 12,
  color: colors.text,
  backgroundColor: colors.surfaceRaised,
} as const;

/** Mobile-app layout: every screen lives in a phone-width column. */
export const appLayout = {
  /** Max width of the app column on desktop web; full-bleed on phones. */
  maxWidth: 430,
  /** Minimum touch target height. */
  touchTarget: 44,
} as const;
