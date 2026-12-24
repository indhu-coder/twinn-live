import { useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";

import {
  recommendCategories,
  searchCategories,
  type AddressSuggestion,
} from "../recommendations";
import { PRODUCT_CATEGORIES } from "../shows";
import { colors, input, radii, themedStyles } from "../theme";
import { useTheme } from "../themeMode";

/**
 * Dropdown of address recommendations under the search field.
 * Tapping one fills city/state/PIN/country (and area into Address
 * when empty). Manual fields below always stay editable.
 */
export function AddressSuggestionList({
  suggestions,
  searching,
  onSelect,
}: {
  suggestions: AddressSuggestion[];
  searching: boolean;
  onSelect: (suggestion: AddressSuggestion) => void;
}) {
  useTheme();
  if (suggestions.length === 0 && !searching) return null;
  return (
    <View style={styles.dropdown} accessibilityLabel="Address suggestions">
      {suggestions.map((suggestion) => (
        <Pressable
          key={suggestion.id}
          accessibilityRole="button"
          accessibilityLabel={`Use address ${suggestion.label}, ${suggestion.detail}`}
          onPress={() => onSelect(suggestion)}
          style={({ pressed }) => [styles.row, pressed && styles.pressed]}
        >
          <Text style={styles.pin} aria-hidden>
            ⌖
          </Text>
          <View style={styles.rowText}>
            <Text style={styles.label} numberOfLines={1}>
              {suggestion.label}
            </Text>
            <Text style={styles.detail} numberOfLines={1}>
              {suggestion.detail}
            </Text>
          </View>
        </Pressable>
      ))}
      <Text style={styles.attribution}>
        {searching
          ? "Searching more places…"
          : "Suggestions from India list + OpenStreetMap — check PIN before saving."}
      </Text>
    </View>
  );
}

/**
 * Seller Studio category picker: type-ahead input, recommended
 * chips from title/description keywords, then all canonical
 * category chips. Typing a custom category is allowed (backend
 * accepts free text); tapping a suggestion sets the canonical
 * name so Home/Categories filtering works.
 */
export function CategoryPicker({
  value,
  onChange,
  title,
  description = "",
  existingCategories = [],
  allowNotSet = false,
}: {
  value: string;
  onChange: (category: string) => void;
  title: string;
  description?: string;
  existingCategories?: string[];
  allowNotSet?: boolean;
}) {
  useTheme();
  const [focused, setFocused] = useState(false);
  const recommendations = useMemo(
    () => recommendCategories(title, description, existingCategories),
    [title, description, existingCategories],
  );
  const typeAhead = useMemo(() => {
    if (!focused) return [];
    const query = value.trim();
    // Once a canonical category is chosen exactly, hide the list.
    if (
      (PRODUCT_CATEGORIES as readonly string[]).some(
        (category) => category.toLowerCase() === query.toLowerCase(),
      )
    ) {
      return [];
    }
    return query ? searchCategories(query).slice(0, 4) : [];
  }, [focused, value]);
  const recommendedNames = new Set(recommendations.map((entry) => entry.category));

  return (
    <View style={styles.picker}>
      <TextInput
        value={value}
        onChangeText={onChange}
        onFocus={() => setFocused(true)}
        onBlur={() => setTimeout(() => setFocused(false), 150)}
        accessibilityLabel="Category, type to search recommendations"
        placeholder="Type category — e.g. shoe, mobile, sofa…"
        placeholderTextColor={colors.muted}
        autoCapitalize="words"
        style={styles.categoryInput}
      />
      {typeAhead.length > 0 ? (
        <View style={styles.dropdown} accessibilityLabel="Category suggestions">
          {typeAhead.map((entry) => (
            <Pressable
              key={entry.category}
              accessibilityRole="button"
              accessibilityLabel={`Use category ${entry.category}`}
              onPress={() => onChange(entry.category)}
              style={({ pressed }) => [styles.row, pressed && styles.pressed]}
            >
              <View style={styles.rowText}>
                <Text style={styles.label}>{entry.category}</Text>
                {entry.reason ? (
                  <Text style={styles.detail}>matches {entry.reason}</Text>
                ) : null}
              </View>
            </Pressable>
          ))}
        </View>
      ) : null}

      {recommendations.length > 0 ? (
        <>
          <Text style={styles.recommendedLabel}>Recommended for this listing</Text>
          <View style={styles.chipRow}>
            {recommendations.map((entry) => (
              <Pressable
                key={entry.category}
                accessibilityRole="button"
                accessibilityLabel={`Recommended category ${entry.category}, ${entry.reason}`}
                accessibilityState={{ selected: value === entry.category }}
                onPress={() => onChange(entry.category)}
                style={({ pressed }) => [
                  styles.chip,
                  styles.chipRecommended,
                  value === entry.category && styles.chipSelected,
                  pressed && styles.pressed,
                ]}
              >
                <Text
                  style={[
                    styles.chipText,
                    value === entry.category && styles.chipTextSelected,
                  ]}
                >
                  ★ {entry.category}
                </Text>
              </Pressable>
            ))}
          </View>
          <Text style={styles.detail}>
            {recommendations[0].category} {recommendations[0].reason} in your
            title/description.
          </Text>
        </>
      ) : null}

      <View style={styles.chipRow}>
        {allowNotSet ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Category not set"
            accessibilityState={{ selected: !value }}
            onPress={() => onChange("")}
            style={({ pressed }) => [
              styles.chip,
              !value && styles.chipSelected,
              pressed && styles.pressed,
            ]}
          >
            <Text style={[styles.chipText, !value && styles.chipTextSelected]}>
              Not set
            </Text>
          </Pressable>
        ) : null}
        {PRODUCT_CATEGORIES.filter(
          (category) => !recommendedNames.has(category),
        ).map((category) => (
          <Pressable
            key={category}
            accessibilityRole="button"
            accessibilityLabel={`Category ${category}`}
            accessibilityState={{ selected: value === category }}
            onPress={() => onChange(category)}
            style={({ pressed }) => [
              styles.chip,
              value === category && styles.chipSelected,
              pressed && styles.pressed,
            ]}
          >
            <Text
              style={[
                styles.chipText,
                value === category && styles.chipTextSelected,
              ]}
            >
              {category}
            </Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

const styles = themedStyles(() =>
  StyleSheet.create({
    picker: { gap: 6 },
    categoryInput: { ...input, paddingVertical: 8 },
    dropdown: {
      borderWidth: 1,
      borderColor: colors.borderStrong,
      borderRadius: radii.md,
      backgroundColor: colors.surface,
      overflow: "hidden",
    },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      minHeight: 48,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    pin: { color: colors.shopPink, fontSize: 16, fontWeight: "800" },
    rowText: { flex: 1, minWidth: 0, gap: 1 },
    label: { color: colors.text, fontSize: 13, fontWeight: "700" },
    detail: { color: colors.muted, fontSize: 11, lineHeight: 15 },
    attribution: {
      color: colors.muted,
      fontSize: 10,
      paddingHorizontal: 12,
      paddingVertical: 7,
    },
    recommendedLabel: {
      color: colors.muted,
      fontSize: 11,
      fontWeight: "700",
    },
    chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
    chip: {
      borderRadius: radii.pill,
      borderWidth: 1,
      borderColor: colors.borderStrong,
      paddingHorizontal: 11,
      paddingVertical: 7,
      minHeight: 36,
      justifyContent: "center",
      backgroundColor: colors.surface,
    },
    chipRecommended: { borderColor: colors.yellow, backgroundColor: colors.yellowSoft },
    chipSelected: { backgroundColor: colors.text, borderColor: colors.text },
    chipText: { color: colors.textSecondary, fontWeight: "700", fontSize: 11 },
    chipTextSelected: { color: colors.onAccent },
    pressed: { opacity: 0.72 },
  }),
);
