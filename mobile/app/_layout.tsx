import { useState } from "react";
import { LogBox, Platform } from "react-native";
import { Stack } from "expo-router";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { AuthProvider } from "../src/auth";
import { CurrencyProvider } from "../src/currency";
import { ThemeProvider, useTheme } from "../src/themeMode";
import { appLayout, colors, themedStyles } from "../src/theme";
import { ShopOnSplash } from "../src/components/ShopOnSplash";
import { StyleSheet, View } from "react-native";

LogBox.ignoreLogs([
  "Can't perform a React state update on a component that hasn't mounted yet",
]);

if (Platform.OS === "web") {
  const originalConsoleError = console.error;
  console.error = (...args: unknown[]) => {
    if (
      typeof args[0] === "string" &&
      args[0].includes("Can't perform a React state update on a component that hasn't mounted yet")
    ) {
      return;
    }
    originalConsoleError(...args);
  };
}

function ThemedShell() {
  const { mode } = useTheme();
  // Opening splash on cold open only: this layout mounts once per
  // app launch, so navigation never replays it.
  const [splashDone, setSplashDone] = useState(false);
  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: colors.appBackdrop }}>
      <SafeAreaProvider>
        <AuthProvider>
        <CurrencyProvider>
          {/* Mobile-app shell: phone-width column centered on desktop
              web, full-bleed on phones/native. Screens scroll inside
              the column; bottom tabs/bid bar stay within it. */}
          <View style={styles.backdrop}>
            {/* Neutral charcoal backdrop (not yellow) outside the
                phone column; layered bands fake a soft gradient. */}
            <View pointerEvents="none" style={styles.backdropGlow} />
            <View pointerEvents="none" style={styles.backdropShade} />
            <View style={styles.column}>
          <Stack
            key={mode}
            screenOptions={{
              headerStyle: { backgroundColor: colors.brandYellow },
              headerTintColor: colors.text,
              headerTitleStyle: { fontWeight: "700" },
              headerShadowVisible: false,
              contentStyle: { backgroundColor: colors.background },
            }}
          >
            <Stack.Screen name="index" options={{ headerShown: false, title: "ShopOn" }} />
            <Stack.Screen name="home" options={{ headerShown: false, title: "Home" }} />
            <Stack.Screen name="categories" options={{ headerShown: false, title: "Categories" }} />
            <Stack.Screen name="activity" options={{ headerShown: false, title: "Activity" }} />
            <Stack.Screen name="account" options={{ headerShown: false, title: "Account" }} />
            <Stack.Screen name="profile" options={{ headerShown: false, title: "Profile" }} />
            <Stack.Screen name="edit-profile" options={{ headerShown: false, title: "Edit profile" }} />
            <Stack.Screen name="payments-shipping" options={{ headerShown: false, title: "Payments & Shipping" }} />
            <Stack.Screen name="add-payment" options={{ headerShown: false, title: "Add payment method" }} />
            <Stack.Screen name="addresses" options={{ headerShown: false, title: "Addresses" }} />
            <Stack.Screen name="add-address" options={{ headerShown: false, title: "Add address" }} />
            <Stack.Screen name="notification-settings" options={{ headerShown: false, title: "Notifications" }} />
            <Stack.Screen name="admin" options={{ headerShown: false, title: "Admin panel" }} />
            <Stack.Screen name="studio/index" options={{ title: "Seller Studio" }} />
            <Stack.Screen name="studio/[showId]" options={{ title: "Seller Studio" }} />
            <Stack.Screen name="live/[showId]" options={{ title: "Live Show", headerShown: false, contentStyle: { backgroundColor: colors.liveBackground } }} />
            <Stack.Screen name="orders/[showId]" options={{ title: "Post-Show Orders" }} />
          </Stack>
              {!splashDone ? (
                <ShopOnSplash onDone={() => setSplashDone(true)} />
              ) : null}
            </View>
          </View>
        </CurrencyProvider>
        </AuthProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

export default function RootLayout() {
  return (
    <ThemeProvider>
      <ThemedShell />
    </ThemeProvider>
  );
}

const styles = themedStyles(() => StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: colors.appBackdrop,
    alignItems: "center",
  },
  backdropGlow: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    height: "42%",
    backgroundColor: colors.appBackdropSoft,
    opacity: 0.55,
  },
  backdropShade: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    height: "30%",
    backgroundColor: "#17171a",
    opacity: 0.7,
  },
  column: {
    flex: 1,
    width: "100%",
    maxWidth: appLayout.maxWidth,
    backgroundColor: colors.background,
    shadowColor: "#111111",
    shadowOpacity: 0.12,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 0 },
    elevation: 4,
    overflow: "hidden",
  },
}));
