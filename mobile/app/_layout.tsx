import { LogBox, Platform } from "react-native";
import { Stack } from "expo-router";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { AuthProvider } from "../src/auth";
import { colors } from "../src/theme";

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

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: colors.background }}>
      <SafeAreaProvider>
        <AuthProvider>
          <Stack
            screenOptions={{
              headerStyle: { backgroundColor: colors.background },
              headerTintColor: colors.text,
              headerTitleStyle: { fontWeight: "800" },
              headerShadowVisible: false,
              contentStyle: { backgroundColor: colors.background },
            }}
          >
            <Stack.Screen name="index" options={{ headerShown: false, title: "Twinn Live" }} />
            <Stack.Screen name="home" options={{ headerShown: false, title: "Home" }} />
            <Stack.Screen name="categories" options={{ headerShown: false, title: "Categories" }} />
            <Stack.Screen name="activity" options={{ headerShown: false, title: "Activity" }} />
            <Stack.Screen name="account" options={{ headerShown: false, title: "Account" }} />
            <Stack.Screen name="studio/index" options={{ title: "Seller Studio" }} />
            <Stack.Screen name="studio/[showId]" options={{ title: "Seller Studio" }} />
            <Stack.Screen name="live/[showId]" options={{ title: "Live Show" }} />
            <Stack.Screen name="orders/[showId]" options={{ title: "Post-Show Orders" }} />
          </Stack>
        </AuthProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
