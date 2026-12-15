import { createContext, useContext, useMemo, useState } from "react";
import type { ReactNode } from "react";

/** Profile returned by POST /api/auth/login. */
export type AuthUser = {
  id: string;
  email: string;
  display_name: string;
  role: "seller" | "buyer";
};

type AuthContextValue = {
  accessToken: string | null;
  user: AuthUser | null;
  setAccessToken: (token: string | null) => void;
  setSession: (token: string, user: AuthUser) => void;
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
