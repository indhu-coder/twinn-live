import { useEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  Animated,
  Easing,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { answerHelp, HELP_CHIPS } from "../helpBot";
import { fetchDemoShow } from "../shows";
import type { ShowItem } from "./ItemGallery";
import { formatPrice } from "./ItemGallery";
import { ItemImage } from "./ItemImage";
import { ShopOnLogo } from "./ShopOnLogo";
import { colors, radii, spacing, themedStyles } from "../theme";

/**
 * ShopOn Assistant (v1.0.10): floating help button + chat sheet.
 * Rule-based local answers (see helpBot.ts) — free, no API key,
 * labelled honestly as automated help, not a human / general AI.
 * Product cards come from the current demo catalog.
 */

type Message = {
  id: number;
  from: "bot" | "user";
  text: string;
  products?: ShowItem[];
};

const GREETING =
  "Hello! I'm the ShopOn Assistant — instant automated help for bidding, selling, giveaways, shipping and your account. I can also recommend products from the current catalog.";

function TypingDots() {
  const [reduced, setReduced] = useState(false);
  const pulse = useRef(new Animated.Value(0.35)).current;
  useEffect(() => {
    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((value) => mounted && setReduced(value))
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, []);
  useEffect(() => {
    if (reduced) {
      pulse.setValue(0.7);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 1,
          duration: 450,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 0.35,
          duration: 450,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse, reduced]);
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel="ShopOn Assistant is typing"
      style={[styles.bubble, styles.botBubble, styles.typingBubble]}
    >
      {[0, 1, 2].map((i) => (
        <Animated.View key={i} style={[styles.dot, { opacity: pulse }]} />
      ))}
    </View>
  );
}

export function HelpChat() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");
  const [typing, setTyping] = useState(false);
  const [messages, setMessages] = useState<Message[]>([
    { id: 0, from: "bot", text: GREETING },
  ]);
  const catalogRef = useRef<{ showId: string; items: ShowItem[] } | null>(null);
  const scrollRef = useRef<ScrollView>(null);
  const nextId = useRef(1);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    },
    [],
  );

  const loadCatalog = async () => {
    if (catalogRef.current) return catalogRef.current;
    try {
      const show = await fetchDemoShow();
      catalogRef.current = { showId: show.show_id, items: show.items };
    } catch {
      catalogRef.current = { showId: "", items: [] };
    }
    return catalogRef.current;
  };

  const send = (raw: string) => {
    const text = raw.trim();
    if (!text || typing) return;
    setInput("");
    setMessages((current) => [
      ...current,
      { id: nextId.current++, from: "user", text },
    ]);
    setTyping(true);
    void loadCatalog().then((catalog) => {
      const answer = answerHelp(text, catalog.items);
      timerRef.current = setTimeout(() => {
        setTyping(false);
        setMessages((current) => [
          ...current,
          {
            id: nextId.current++,
            from: "bot",
            text: answer.text,
            products: answer.products,
          },
        ]);
      }, 550);
    });
  };

  const openProduct = (item: ShowItem) => {
    const showId = catalogRef.current?.showId;
    if (!showId) return;
    setOpen(false);
    router.push({
      pathname: "/live/[showId]",
      params: { showId, itemId: item.item_id },
    });
  };

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Open ShopOn Assistant help chat"
        onPress={() => setOpen(true)}
        style={({ pressed }) => [
          styles.fab,
          { bottom: Math.max(insets.bottom, spacing.sm) + 76 },
          pressed && styles.pressed,
        ]}
      >
        <Text style={styles.fabIcon}>?</Text>
        <Text style={styles.fabLabel}>Help</Text>
      </Pressable>

      <Modal
        visible={open}
        animationType="slide"
        transparent
        onRequestClose={() => setOpen(false)}
      >
        <View style={styles.backdrop}>
          <KeyboardAvoidingView
            behavior={Platform.OS === "ios" ? "padding" : undefined}
            style={styles.sheetWrap}
          >
            <View
              style={[
                styles.sheet,
                { paddingBottom: Math.max(insets.bottom, spacing.md) },
              ]}
            >
              <View style={styles.header}>
                <ShopOnLogo size={34} />
                <View style={styles.headerText}>
                  <Text style={styles.title}>ShopOn Assistant</Text>
                  <Text style={styles.subtitle}>
                    Instant automated help · not a human
                  </Text>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Close help chat"
                  onPress={() => setOpen(false)}
                  style={({ pressed }) => [styles.close, pressed && styles.pressed]}
                >
                  <Text style={styles.closeText}>✕</Text>
                </Pressable>
              </View>

              <ScrollView
                ref={scrollRef}
                style={styles.messages}
                contentContainerStyle={styles.messagesContent}
                keyboardShouldPersistTaps="handled"
                onContentSizeChange={() =>
                  scrollRef.current?.scrollToEnd({ animated: true })
                }
              >
                {messages.map((message) => (
                  <View key={message.id} style={styles.messageGroup}>
                    <View
                      style={[
                        styles.bubble,
                        message.from === "user"
                          ? styles.userBubble
                          : styles.botBubble,
                      ]}
                    >
                      <Text
                        style={
                          message.from === "user"
                            ? styles.userText
                            : styles.botText
                        }
                      >
                        {message.text}
                      </Text>
                    </View>
                    {message.products?.map((item) => (
                      <Pressable
                        key={item.item_id}
                        accessibilityRole="button"
                        accessibilityLabel={`${item.title}, tap to open live show`}
                        onPress={() => openProduct(item)}
                        style={({ pressed }) => [
                          styles.productCard,
                          pressed && styles.pressed,
                        ]}
                      >
                        <View style={styles.productThumb}>
                          <ItemImage
                            imageUrl={item.image_url}
                            title={item.title}
                            height={52}
                          />
                        </View>
                        <View style={styles.productText}>
                          <Text numberOfLines={2} style={styles.productTitle}>
                            {item.title}
                          </Text>
                          <Text style={styles.productPrice}>
                            {formatPrice(
                              item.highest_bid ?? item.starting_price,
                              "INR",
                            )}
                            {item.status === "active" ? " · live" : " · upcoming"}
                          </Text>
                        </View>
                        <Text style={styles.chevron}>›</Text>
                      </Pressable>
                    ))}
                  </View>
                ))}
                {typing ? <TypingDots /> : null}
              </ScrollView>

              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.chipRow}
                keyboardShouldPersistTaps="handled"
              >
                {HELP_CHIPS.map((chip) => (
                  <Pressable
                    key={chip}
                    accessibilityRole="button"
                    accessibilityLabel={`Ask: ${chip}`}
                    disabled={typing}
                    onPress={() => send(chip)}
                    style={({ pressed }) => [
                      styles.chip,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text style={styles.chipText}>{chip}</Text>
                  </Pressable>
                ))}
              </ScrollView>

              <View style={styles.composer}>
                <TextInput
                  value={input}
                  onChangeText={setInput}
                  accessibilityLabel="Type your question for ShopOn Assistant"
                  placeholder="Ask about bidding, selling, products…"
                  placeholderTextColor={colors.muted}
                  returnKeyType="send"
                  onSubmitEditing={() => send(input)}
                  style={styles.input}
                />
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Send message"
                  disabled={!input.trim() || typing}
                  onPress={() => send(input)}
                  style={({ pressed }) => [
                    styles.send,
                    (!input.trim() || typing) && styles.sendDisabled,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={styles.sendText}>Send</Text>
                </Pressable>
              </View>
            </View>
          </KeyboardAvoidingView>
        </View>
      </Modal>
    </>
  );
}

const styles = themedStyles(() =>
  StyleSheet.create({
    fab: {
      position: "absolute",
      right: spacing.lg,
      zIndex: 40,
      minHeight: 48,
      borderRadius: radii.pill,
      backgroundColor: colors.brandYellow,
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingHorizontal: 16,
      shadowColor: "#111111",
      shadowOpacity: 0.25,
      shadowRadius: 10,
      shadowOffset: { width: 0, height: 4 },
      elevation: 6,
    },
    fabIcon: { color: colors.onYellow, fontSize: 15, fontWeight: "900" },
    fabLabel: { color: colors.onYellow, fontSize: 12, fontWeight: "800" },
    pressed: { opacity: 0.72 },
    backdrop: {
      flex: 1,
      backgroundColor: "rgba(0,0,0,.55)",
      justifyContent: "flex-end",
    },
    sheetWrap: { width: "100%", maxWidth: 430, alignSelf: "center" },
    sheet: {
      height: "82%",
      backgroundColor: colors.background,
      borderTopLeftRadius: radii.xl,
      borderTopRightRadius: radii.xl,
      borderWidth: 1,
      borderColor: colors.border,
      paddingHorizontal: spacing.lg,
      paddingTop: spacing.md,
      gap: spacing.sm,
    },
    header: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
    headerText: { flex: 1, gap: 1 },
    title: { color: colors.text, fontSize: 14, fontWeight: "800" },
    subtitle: { color: colors.muted, fontSize: 11 },
    close: {
      width: 44,
      height: 44,
      borderRadius: radii.pill,
      backgroundColor: colors.surfaceRaised,
      alignItems: "center",
      justifyContent: "center",
    },
    closeText: { color: colors.text, fontSize: 13, fontWeight: "800" },
    messages: { flex: 1 },
    messagesContent: { gap: spacing.sm, paddingVertical: spacing.sm },
    messageGroup: { gap: 6 },
    bubble: {
      maxWidth: "86%",
      borderRadius: radii.lg,
      paddingHorizontal: 12,
      paddingVertical: 9,
    },
    botBubble: {
      alignSelf: "flex-start",
      backgroundColor: colors.surfaceRaised,
      borderWidth: 1,
      borderColor: colors.border,
    },
    userBubble: { alignSelf: "flex-end", backgroundColor: colors.brandYellow },
    botText: { color: colors.text, fontSize: 12, lineHeight: 17 },
    userText: { color: colors.onYellow, fontSize: 12, lineHeight: 17, fontWeight: "600" },
    typingBubble: {
      flexDirection: "row",
      gap: 5,
      alignItems: "center",
      minHeight: 36,
    },
    dot: {
      width: 7,
      height: 7,
      borderRadius: 4,
      backgroundColor: colors.muted,
    },
    productCard: {
      flexDirection: "row",
      alignItems: "center",
      gap: spacing.sm,
      maxWidth: "86%",
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: radii.lg,
      backgroundColor: colors.surface,
      padding: spacing.sm,
    },
    productThumb: { width: 52, borderRadius: radii.md, overflow: "hidden" },
    productText: { flex: 1, gap: 2 },
    productTitle: { color: colors.text, fontSize: 12, fontWeight: "700", lineHeight: 16 },
    productPrice: { color: colors.brandYellow, fontSize: 12, fontWeight: "800" },
    chevron: { color: colors.muted, fontSize: 16, fontWeight: "700" },
    chipRow: { gap: spacing.sm, paddingVertical: 2 },
    chip: {
      minHeight: 40,
      borderRadius: radii.pill,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surfaceRaised,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 14,
    },
    chipText: { color: colors.text, fontSize: 12, fontWeight: "700" },
    composer: { flexDirection: "row", gap: spacing.sm, alignItems: "center" },
    input: {
      flex: 1,
      minHeight: 48,
      borderWidth: 1,
      borderColor: colors.borderStrong,
      borderRadius: radii.pill,
      backgroundColor: colors.surfaceRaised,
      color: colors.text,
      fontSize: 16,
      paddingHorizontal: 16,
    },
    send: {
      minHeight: 48,
      borderRadius: radii.pill,
      backgroundColor: colors.brandYellow,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 18,
    },
    sendDisabled: { opacity: 0.45 },
    sendText: { color: colors.onYellow, fontSize: 12, fontWeight: "800" },
  }),
);
