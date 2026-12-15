/**
 * Shared Twinn Live theme — light, mobile-first.
 *
 * White background, black pill primary buttons, bright yellow accent
 * CTAs, red LIVE pills, rounded cards/inputs (reference-video design
 * language, Twinn branding). Screens import tokens from here instead
 * of hard-coding hex values.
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
} as const;

export const radii = {
  sm: 10,
  md: 14,
  lg: 18,
  xl: 24,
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
    fontSize: 12,
    fontWeight: "900",
    letterSpacing: 2,
  },
  heading: {
    color: colors.text,
    fontSize: 32,
    fontWeight: "900",
    lineHeight: 38,
  },
  subheading: {
    color: colors.muted,
    fontSize: 15,
    lineHeight: 22,
  },
  sectionTitle: {
    color: colors.text,
    fontSize: 20,
    fontWeight: "800",
  },
  label: {
    color: colors.textSecondary,
    fontSize: 13,
    fontWeight: "700",
  },
  caption: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 18,
  },
} as const;

/** Card surface shared by login, home, studio, live, and orders. */
export const card = {
  backgroundColor: colors.surface,
  borderColor: colors.border,
  borderWidth: 1,
  borderRadius: radii.xl,
  padding: spacing.lg,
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
  paddingVertical: 12,
  fontSize: 16,
  color: colors.text,
  backgroundColor: colors.surfaceRaised,
} as const;
