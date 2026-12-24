import { themedStyles } from "../theme";
import { Component } from "react";
import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

type Props = { children: ReactNode; label?: string };
type State = { error: string | null };

/** Crash guard: a live-room render/native-bridge error shows a
 * visible retry screen instead of closing the app screen. */
export class LiveErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: unknown): State {
    return { error: error instanceof Error ? error.message : String(error) };
  }

  componentDidCatch(error: unknown) {
    console.error("[ShopOn LiveCrashGuard]", this.props.label ?? "live", error);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <View style={styles.root}>
        <Text style={styles.title}>Live stream hit a problem</Text>
        <Text selectable style={styles.body}>{this.state.error}</Text>
        <Text style={styles.body}>Bidding data is safe. Tap retry to reopen the live room.</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Retry live stream"
          style={({ pressed }) => [styles.button, pressed && styles.pressed]}
          onPress={() => this.setState({ error: null })}
        >
          <Text style={styles.buttonText}>Retry live stream</Text>
        </Pressable>
      </View>
    );
  }
}

const styles = themedStyles(() => StyleSheet.create({
  root: { flex: 1, backgroundColor: "#0a0a0c", alignItems: "center", justifyContent: "center", padding: 24, gap: 12 },
  title: { color: "#fff", fontSize: 16, fontWeight: "800", textAlign: "center" },
  body: { color: "rgba(255,255,255,.85)", fontSize: 12, lineHeight: 17, textAlign: "center" },
  button: { minHeight: 44, borderRadius: 999, backgroundColor: "#ffd400", alignItems: "center", justifyContent: "center", paddingHorizontal: 18 },
  buttonText: { color: "#111", fontWeight: "800", fontSize: 12 },
  pressed: { opacity: 0.72 },
}));
