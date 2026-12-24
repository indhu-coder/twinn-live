import { Link, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useState } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

import { getApiBaseUrl } from "../src/api";
import { useAuth } from "../src/auth";
import { card, colors, input, radii, spacing, typography, themedStyles } from "../src/theme";
import { ShopOnLogo, ShopOnWordmark } from "../src/components/ShopOnLogo";
import { ButtonLoader } from "../src/components/ShopOnLoader";

type AuthMode = "signup" | "login";
type AccountRole = "buyer" | "seller";
type SocialProvider = "Google" | "Facebook" | "Apple";

// Letter marks render everywhere; the Apple logo glyph (U+F8FF) only
// exists in Apple fonts and shows as a blank box on web/Windows.
const SOCIAL_PROVIDERS: { name: SocialProvider; mark: string; markColor: string }[] = [
  { name: "Google", mark: "G", markColor: "#4285f4" },
  { name: "Facebook", mark: "f", markColor: "#1877f2" },
  { name: "Apple", mark: "A", markColor: "#111111" },
];

/**
 * Join / log in (reference-video layout). The Sign up tab creates a
 * real account via POST /api/auth/register (display name + buyer/
 * seller role); the Log in tab and demo quick-fill work as before.
 * There is no real social-auth backend yet, so — prototype only —
 * the Google/Facebook/Apple buttons open an inline chooser that signs
 * in with a demo account through the email/password endpoint. After
 * sign-up or login both roles land on the home live feed; sellers tap
 * the Sell tab for Seller Studio, buyers tap a show card to join.
 */
export default function IndexScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { setSession } = useAuth();
  const [authMode, setAuthMode] = useState<AuthMode>("login");
  const [socialProvider, setSocialProvider] = useState<SocialProvider | null>(null);
  const [displayName, setDisplayName] = useState("");
  const [accountRole, setAccountRole] = useState<AccountRole>("buyer");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [forgotNote, setForgotNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [busyKind, setBusyKind] = useState<"login" | "register" | null>(null);
  const [busyLabel, setBusyLabel] = useState("");

  const fillDemoCredentials = (demoEmail: string) => {
    const demoPassword = "Pass1234!";
    setEmail(demoEmail);
    setPassword(demoPassword);
    return { email: demoEmail, password: demoPassword };
  };

  // Login and register return the same {access_token, user} shape and
  // both land on /home, so they share this request/session handling.
  const authenticate = async (
    kind: "login" | "register",
    payload: Record<string, string>,
    fallbackEmail: string,
  ) => {
    setBusy(true);
    setBusyKind(kind);
    setError("");
    try {
      const baseUrl = getApiBaseUrl();
      const response = await fetch(`${baseUrl}/api/auth/${kind}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const result: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        const detail =
          result && typeof result === "object" && "detail" in result
            ? result.detail
            : undefined;
        const message =
          typeof detail === "string"
            ? detail
            : Array.isArray(detail)
              ? detail
                  .map((item) =>
                    item && typeof item === "object" && "msg" in item
                      ? item.msg
                      : "",
                  )
                  .filter((item): item is string => typeof item === "string")
                  .join(", ")
            : "";
        if (kind === "register" && response.status === 409) {
          throw new Error(
            message ||
              "An account with this email already exists. Try the Log in tab instead.",
          );
        }
        throw new Error(
          message ||
            (kind === "register"
              ? "Sign up failed. Check your details and try again."
              : "Login failed. Check your email and password."),
        );
      }
      if (
        !result ||
        typeof result !== "object" ||
        !("access_token" in result) ||
        typeof result.access_token !== "string" ||
        !result.access_token ||
        !("user" in result) ||
        !result.user ||
        typeof result.user !== "object" ||
        !("role" in result.user) ||
        (result.user.role !== "seller" && result.user.role !== "buyer" && result.user.role !== "admin")
      ) {
        throw new Error(
          kind === "register"
            ? "Sign up response did not include a valid token and profile."
            : "Login response did not include a valid token and profile.",
        );
      }
      const profile = result.user as {
        id?: unknown;
        email?: unknown;
        display_name?: unknown;
        role: "seller" | "buyer" | "admin";
        avatar_url?: unknown;
        is_admin?: unknown;
      };
      setSession(result.access_token, {
        id: typeof profile.id === "string" ? profile.id : "",
        email: typeof profile.email === "string" ? profile.email : fallbackEmail,
        display_name:
          typeof profile.display_name === "string" ? profile.display_name : "",
        role: profile.role,
        avatar_url:
          typeof profile.avatar_url === "string" ? profile.avatar_url : null,
        is_admin: profile.is_admin === true || profile.role === "admin",
      });
      router.replace("/home" as never);
    } catch (err) {
      console.error(kind === "register" ? "Sign up failed:" : "Login failed:", err);
      setError(
        err instanceof Error &&
          /failed to fetch|network|load failed/i.test(err.message)
          ? "Cannot reach the ShopOn backend. Check your connection, then try again."
          : err instanceof Error
            ? err.message
          : err && typeof err === "object" && "message" in err &&
              typeof err.message === "string"
            ? err.message
            : String(err),
      );
    } finally {
      setBusy(false);
      setBusyKind(null);
      setBusyLabel("");
    }
  };

  const login = async (credentials?: { email: string; password: string }) => {
    const loginEmail = (credentials?.email ?? email).trim();
    const loginPassword = credentials?.password ?? password;
    await authenticate(
      "login",
      { email: loginEmail, password: loginPassword },
      loginEmail,
    );
  };

  const register = async () => {
    const signupEmail = email.trim();
    if (!displayName.trim()) {
      setError("Enter your display name.");
      return;
    }
    if (!signupEmail) {
      setError("Enter your email address.");
      return;
    }
    if (password.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }
    await authenticate(
      "register",
      {
        email: signupEmail,
        password,
        display_name: displayName.trim(),
        role: accountRole,
      },
      signupEmail,
    );
  };

  const submitEmailForm = () => {
    if (busy) return;
    if (authMode === "signup") {
      void register();
    } else {
      void login();
    }
  };

  // Prototype social login: no provider backend yet, so the chooser
  // signs in with a demo account via the existing login endpoint.
  const prototypeSocialLogin = async (demoEmail: string, roleLabel: string) => {
    if (busy || !socialProvider) return;
    setBusyLabel(`Signing in with ${socialProvider} as ${roleLabel}...`);
    const credentials = fillDemoCredentials(demoEmail);
    await login(credentials);
  };

  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={[styles.root, { paddingTop: Math.max(insets.top, spacing.xxl), paddingBottom: Math.max(insets.bottom, spacing.xxl) }]}
      keyboardShouldPersistTaps="handled"
    >
      <View style={styles.shell}>
        <View style={styles.hero}>
          <View style={styles.brandRow}>
            <ShopOnLogo size={44} />
            <View>
              <ShopOnWordmark size={26} />
              <Text style={styles.brandName}>Every Win Matters</Text>
            </View>
            <View style={styles.livePill}>
              <Text style={styles.livePillText}>DEMO</Text>
            </View>
          </View>
          <Text style={styles.heading}>Watch on ShopOn. Bid live, win live.</Text>
          <Text style={styles.subheading}>
            Scroll live products, tap one to enter its show, and bid before
            the 60-second timer runs out.
          </Text>
        </View>

        <View style={styles.login}>
          <View style={styles.authTabs} accessibilityRole="tablist">
            {(["signup", "login"] as AuthMode[]).map((mode) => (
              <Pressable
                key={mode}
                accessibilityRole="tab"
                accessibilityLabel={mode === "signup" ? "Sign up" : "Log in"}
                accessibilityState={{ selected: authMode === mode, disabled: busy }}
                disabled={busy}
                onPress={() => {
                  setAuthMode(mode);
                  setError("");
                }}
                style={({ pressed }) => [
                  styles.authTab,
                  authMode === mode && styles.authTabSelected,
                  pressed && styles.pressed,
                ]}
              >
                <Text
                  style={[
                    styles.authTabText,
                    authMode === mode && styles.authTabTextSelected,
                  ]}
                >
                  {mode === "signup" ? "Sign up" : "Log in"}
                </Text>
              </Pressable>
            ))}
          </View>

          <Text style={styles.sectionTitle}>
            {authMode === "signup" ? "Join ShopOn" : "Log in"}
          </Text>
          <Text style={styles.caption}>
            {authMode === "signup"
              ? "Create a buyer account to join live rooms and bid, or a seller account to run shows from Seller Studio. Both start on the home feed."
              : "Sellers run shows from Seller Studio; buyers join live rooms and bid. Both start on the home feed."}
          </Text>

          <View style={styles.socialButtons}>
            {SOCIAL_PROVIDERS.map((provider) => (
              <Pressable
                key={provider.name}
                accessibilityRole="button"
                accessibilityLabel={`Continue with ${provider.name}`}
                accessibilityState={{
                  disabled: busy,
                  selected: socialProvider === provider.name,
                }}
                disabled={busy}
                onPress={() =>
                  setSocialProvider((current) =>
                    current === provider.name ? null : provider.name,
                  )
                }
                style={({ pressed }) => [
                  styles.socialButton,
                  socialProvider === provider.name && styles.socialButtonSelected,
                  pressed && styles.pressed,
                  busy && styles.disabled,
                ]}
              >
                <Text style={[styles.socialMark, { color: provider.markColor }]}>
                  {provider.mark}
                </Text>
                <Text style={styles.socialButtonText}>
                  Continue with {provider.name}
                </Text>
              </Pressable>
            ))}
          </View>
          <Text style={styles.note}>
            Prototype social login — signs in with a demo account.
          </Text>

          {socialProvider ? (
            <View style={styles.socialChooser}>
              <Text style={styles.socialChooserTitle}>
                Prototype sign-in with {socialProvider} as:
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Sign in with ${socialProvider} as Demo Buyer`}
                accessibilityState={{ disabled: busy, busy }}
                disabled={busy}
                onPress={() =>
                  void prototypeSocialLogin("buyer@twinn.live", "Demo Buyer")
                }
                style={({ pressed }) => [
                  styles.socialChoice,
                  pressed && styles.pressed,
                  busy && styles.disabled,
                ]}
              >
                <Text style={styles.socialChoiceTitle}>Demo Buyer</Text>
                <Text style={styles.socialChoiceSub}>buyer@twinn.live</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Sign in with ${socialProvider} as Demo Seller`}
                accessibilityState={{ disabled: busy, busy }}
                disabled={busy}
                onPress={() =>
                  void prototypeSocialLogin("seller@twinn.live", "Demo Seller")
                }
                style={({ pressed }) => [
                  styles.socialChoice,
                  pressed && styles.pressed,
                  busy && styles.disabled,
                ]}
              >
                <Text style={styles.socialChoiceTitle}>Demo Seller</Text>
                <Text style={styles.socialChoiceSub}>seller@twinn.live</Text>
              </Pressable>
              {busy && busyLabel ? (
                <View style={styles.busyRow}>
                  <ButtonLoader color={colors.shopPink} />
                  <Text style={styles.note}>{busyLabel}</Text>
                </View>
              ) : null}
            </View>
          ) : null}

          <View style={styles.dividerRow}>
            <View style={styles.dividerLine} />
            <Text style={styles.dividerText}>or continue with email</Text>
            <View style={styles.dividerLine} />
          </View>

          {error ? (
            <View style={styles.errorBox}>
              <Text accessibilityRole="alert" style={styles.error}>
                {error}
              </Text>
            </View>
          ) : null}

          {authMode === "signup" ? (
            <View style={styles.field}>
              <Text style={styles.label}>Display name</Text>
              <TextInput
                accessibilityLabel="Display name"
                value={displayName}
                onChangeText={setDisplayName}
                placeholder="Your name or store name"
                placeholderTextColor={colors.muted}
                autoCapitalize="words"
                autoComplete="name"
                returnKeyType="next"
                editable={!busy}
                style={styles.input}
              />
            </View>
          ) : null}
          <View style={styles.field}>
            <Text style={styles.label}>Email</Text>
            <TextInput
              accessibilityLabel="Email"
              value={email}
              onChangeText={setEmail}
              placeholder="you@example.com"
              placeholderTextColor={colors.muted}
              autoCapitalize="none"
              autoComplete="email"
              keyboardType="email-address"
              returnKeyType="next"
              editable={!busy}
              style={styles.input}
            />
          </View>
          <View style={styles.field}>
            <View style={styles.passwordLabelRow}>
              <Text style={styles.label}>Password</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={showPassword ? "Hide password" : "Show password"}
                onPress={() => setShowPassword((value) => !value)}
                style={({ pressed }) => [styles.showPassword, pressed && styles.pressed]}
              >
                <Text style={styles.showPasswordText}>{showPassword ? "Hide" : "Show"}</Text>
              </Pressable>
            </View>
            <TextInput
              accessibilityLabel="Password"
              value={password}
              onChangeText={setPassword}
              placeholder={
                authMode === "signup" ? "At least 8 characters" : "Your password"
              }
              placeholderTextColor={colors.muted}
              autoComplete={authMode === "signup" ? "new-password" : "password"}
              returnKeyType="go"
              onSubmitEditing={submitEmailForm}
              secureTextEntry={!showPassword}
              editable={!busy}
              style={styles.input}
            />
          </View>

          {authMode === "login" ? (
            <>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Forgot password"
                onPress={() =>
                  setForgotNote(
                    "Password reset is not switched on in this prototype yet. Use a demo account below, or sign up with a new email.",
                  )
                }
                style={({ pressed }) => [styles.forgotButton, pressed && styles.pressed]}
              >
                <Text style={styles.forgotText}>Forgot password?</Text>
              </Pressable>
              {forgotNote ? <Text style={styles.forgotNote}>{forgotNote}</Text> : null}
            </>
          ) : null}

          {authMode === "signup" ? (
            <View style={styles.field}>
              <Text style={styles.label}>I want to</Text>
              <View
                style={styles.roleRow}
                accessibilityRole="radiogroup"
                accessibilityLabel="Account type"
              >
                {(
                  [
                    {
                      role: "buyer",
                      title: "Buyer",
                      sub: "Join shows and bid",
                    },
                    {
                      role: "seller",
                      title: "Seller",
                      sub: "Run shows and sell",
                    },
                  ] as { role: AccountRole; title: string; sub: string }[]
                ).map((option) => (
                  <Pressable
                    key={option.role}
                    accessibilityRole="radio"
                    accessibilityLabel={`Sign up as ${option.title}`}
                    accessibilityState={{
                      selected: accountRole === option.role,
                      disabled: busy,
                    }}
                    disabled={busy}
                    onPress={() => setAccountRole(option.role)}
                    style={({ pressed }) => [
                      styles.roleButton,
                      accountRole === option.role && styles.roleButtonSelected,
                      pressed && styles.pressed,
                      busy && styles.disabled,
                    ]}
                  >
                    <Text
                      style={[
                        styles.roleTitle,
                        accountRole === option.role && styles.roleTitleSelected,
                      ]}
                    >
                      {option.title}
                    </Text>
                    <Text
                      style={[
                        styles.roleSub,
                        accountRole === option.role && styles.roleSubSelected,
                      ]}
                    >
                      {option.sub}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>
          ) : (
            <>
              <Text style={styles.demoLabel}>Try the demo</Text>
              <View style={styles.quickFillRow}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Quick fill demo seller credentials"
                  accessibilityState={{ selected: email === "seller@twinn.live", disabled: busy }}
                  disabled={busy}
                  style={({ pressed }) => [
                    styles.quickFillButton,
                    email === "seller@twinn.live" && styles.quickFillSelected,
                    pressed && styles.pressed,
                  ]}
                  onPress={() => fillDemoCredentials("seller@twinn.live")}
                >
                  <Text style={styles.quickFillTitle}>Demo Seller</Text>
                  <Text style={styles.quickFillSub}>seller@twinn.live</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Quick fill demo buyer credentials"
                  accessibilityState={{ selected: email === "buyer@twinn.live", disabled: busy }}
                  disabled={busy}
                  style={({ pressed }) => [
                    styles.quickFillButton,
                    email === "buyer@twinn.live" && styles.quickFillSelected,
                    pressed && styles.pressed,
                  ]}
                  onPress={() => fillDemoCredentials("buyer@twinn.live")}
                >
                  <Text style={styles.quickFillTitle}>Demo Buyer</Text>
                  <Text style={styles.quickFillSub}>buyer@twinn.live</Text>
                </Pressable>
              </View>
              <Text style={styles.note}>
                Demo choices only fill the fields above — then tap Log in.
              </Text>
            </>
          )}

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              busy
                ? busyKind === "register"
                  ? "Creating account"
                  : "Logging in"
                : authMode === "signup"
                  ? "Sign up"
                  : "Log in"
            }
            accessibilityState={{ disabled: busy, busy }}
            disabled={busy}
            onPress={submitEmailForm}
            style={({ pressed }) => [
              styles.button,
              pressed && styles.pressed,
              busy && styles.disabled,
            ]}
          >
            {busy ? <ButtonLoader color={colors.onAccent} /> : null}
            <Text style={styles.buttonText}>
              {busy
                ? busyKind === "register"
                  ? "Creating account..."
                  : "Logging in..."
                : authMode === "signup"
                  ? "Sign up"
                  : "Log in"}
            </Text>
          </Pressable>
        </View>

        <Link href="/live/demo-show" asChild>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Watch live show"
            style={({ pressed }) => [styles.secondary, pressed && styles.pressed]}
          >
            <Text style={styles.secondaryText}>Watch live show</Text>
          </Pressable>
        </Link>
        <Text style={styles.footer}>Watch on ShopOn — Every Win Matters.</Text>
      </View>
    </ScrollView>
  );
}

const styles = themedStyles(() => StyleSheet.create({
  scroll: { flex: 1, backgroundColor: colors.backgroundOpening },
  root: {
    flexGrow: 1,
    justifyContent: "center",
    alignItems: "center",
    padding: spacing.xxl,
    backgroundColor: colors.backgroundOpening,
  },
  shell: { width: "100%", maxWidth: 430, gap: spacing.lg },
  hero: { gap: spacing.md },
  brandRow: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  brandMark: {
    width: 48,
    height: 48,
    borderRadius: radii.md,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.text,
  },
  brandMarkText: { color: colors.brandYellow, fontSize: 16, fontWeight: "700" },
  wordmark: { color: colors.text, fontSize: 16, fontWeight: "700", letterSpacing: -0.5 },
  brandName: { color: colors.textSecondary, fontSize: 12, marginTop: 2 },
  livePill: {
    marginLeft: "auto",
    backgroundColor: colors.text,
    borderRadius: radii.pill,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  livePillText: { color: colors.onAccent, fontSize: 11, fontWeight: "700", letterSpacing: 1.5 },
  heading: { ...typography.heading, fontSize: 17, lineHeight: 22 },
  subheading: { ...typography.subheading, color: colors.textSecondary },
  login: { ...card, padding: spacing.xl, gap: spacing.md },
  sectionTitle: { ...typography.sectionTitle, fontSize: 15 },
  caption: { ...typography.caption, fontSize: 12, lineHeight: 19 },
  authTabs: {
    flexDirection: "row",
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surfaceRaised,
    padding: 4,
    gap: 4,
  },
  authTab: {
    flex: 1,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radii.pill,
  },
  authTabSelected: { backgroundColor: colors.text },
  authTabText: { color: colors.text, fontSize: 13, fontWeight: "700" },
  authTabTextSelected: { color: colors.onAccent },
  socialButtons: { gap: spacing.sm },
  socialButton: {
    minHeight: 52,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.sm,
    borderRadius: radii.pill,
    borderWidth: 2,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.lg,
  },
  socialButtonSelected: {
    borderColor: colors.text,
    borderWidth: 2,
    backgroundColor: colors.yellowSoft,
  },
  socialMark: { fontSize: 13, fontWeight: "700", minWidth: 24, textAlign: "center" },
  socialButtonText: { color: colors.text, fontSize: 13, fontWeight: "700" },
  socialChooser: {
    gap: spacing.sm,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.yellow,
    backgroundColor: colors.yellowSoft,
    padding: spacing.md,
  },
  socialChooserTitle: { color: colors.text, fontSize: 12, fontWeight: "700" },
  socialChoice: {
    minHeight: 52,
    justifyContent: "center",
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  socialChoiceTitle: { color: colors.text, fontWeight: "700" },
  socialChoiceSub: { color: colors.muted, fontSize: 11, marginTop: 2 },
  busyRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  dividerRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  dividerLine: { flex: 1, height: 1, backgroundColor: colors.border },
  dividerText: { color: colors.muted, fontSize: 11, fontWeight: "700" },
  field: { gap: 6 },
  label: { ...typography.label },
  input: { ...input, borderRadius: radii.md },
  roleRow: { flexDirection: "row", gap: spacing.sm },
  roleButton: {
    flex: 1,
    minHeight: 56,
    justifyContent: "center",
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    backgroundColor: colors.surface,
  },
  roleButtonSelected: {
    borderColor: colors.text,
    backgroundColor: colors.text,
  },
  roleTitle: { color: colors.text, fontWeight: "700" },
  roleTitleSelected: { color: colors.yellow },
  roleSub: { color: colors.muted, fontSize: 11, marginTop: 2 },
  roleSubSelected: { color: colors.onAccent },
  demoLabel: {
    color: colors.muted,
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 1.5,
    textTransform: "uppercase",
    marginTop: spacing.xs,
  },
  quickFillRow: { flexDirection: "row", gap: spacing.sm },
  quickFillButton: {
    flex: 1,
    minHeight: 56,
    justifyContent: "center",
    borderRadius: radii.md,
    borderWidth: 2,
    borderColor: colors.borderStrong,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    backgroundColor: colors.surface,
  },
  quickFillSelected: { borderColor: colors.text, backgroundColor: colors.yellowSoft, borderWidth: 2 },
  quickFillTitle: { color: colors.text, fontWeight: "700" },
  quickFillSub: { color: colors.muted, fontSize: 11, marginTop: 2 },
  note: { ...typography.caption },
  errorBox: {
    borderWidth: 1,
    borderColor: colors.danger,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    backgroundColor: "#fef2f2",
  },
  error: { color: colors.danger, fontWeight: "700", lineHeight: 20 },
  button: {
    minHeight: 54,
    flexDirection: "row",
    gap: spacing.sm,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radii.pill,
    backgroundColor: colors.text,
  },
  buttonText: { color: colors.onAccent, fontSize: 13, fontWeight: "700" },
  pressed: { opacity: 0.75 },
  disabled: { opacity: 0.55 },
  secondary: {
    minHeight: 50,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radii.pill,
  },
  secondaryText: { color: colors.text, fontWeight: "700" },
  footer: { ...typography.caption, color: colors.textSecondary, textAlign: "center" },
  passwordLabelRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  showPassword: { minHeight: 44, justifyContent: "center", paddingHorizontal: 8 },
  showPasswordText: { color: colors.text, fontWeight: "700", fontSize: 12 },
  forgotButton: { minHeight: 44, alignSelf: "flex-end", justifyContent: "center", paddingHorizontal: 8 },
  forgotText: { color: colors.text, fontWeight: "700", fontSize: 12, textDecorationLine: "underline" },
  forgotNote: { color: colors.muted, fontSize: 12, lineHeight: 18 },
}));
