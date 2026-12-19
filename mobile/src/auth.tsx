import { createContext, useContext, useMemo, useState } from "react";
import type { ReactNode } from "react";

/** Profile returned by POST /api/auth/login. */
export type AuthUser = {
  id: string;
  email: string;
  display_name: string;
  role: "seller" | "buyer" | "admin";
  avatar_url?: string | null;
  /** Public handle; null until picked (API falls back to email prefix). */
  username?: string | null;
  bio?: string | null;
  cover_url?: string | null;
  /** Notification toggle map (snake_case keys, bool values). */
  notification_prefs?: Record<string, boolean> | null;
  is_admin?: boolean;
  phone?: string | null;
  notify_email_live?: boolean;
  notify_sms_live?: boolean;
  email_notifications_configured?: boolean;
  sms_notifications_configured?: boolean;
};

type AuthContextValue = {
  accessToken: string | null;
  user: AuthUser | null;
  setAccessToken: (token: string | null) => void;
  setSession: (token: string, user: AuthUser) => void;
  updateUser: (user: AuthUser) => void;
  signOut: () => void;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const value = useMemo<AuthContextValue>(
    () => ({
      accessToken,
      user,
      setAccessToken,
      setSession: (token, nextUser) => {
        setAccessToken(token);
        setUser(nextUser);
      },
      updateUser: (nextUser) => setUser(nextUser),
      signOut: () => {
        setAccessToken(null);
        setUser(null);
      },
    }),
    [accessToken, user],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within AuthProvider");
  }
  return context;
}
