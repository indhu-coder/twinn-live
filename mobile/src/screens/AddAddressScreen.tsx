import { themedStyles } from "../theme";
import { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";

import { apiRequest } from "../api";
import { useAuth } from "../auth";
import {
  AccountShell,
  Field,
  ScreenHeader,
  acct,
  acctStyles,
  useAccountToast,
} from "../components/AccountChrome";
import { Toast } from "../components/Toast";
import { AddressSuggestionList } from "../components/Recommendations";
import {
  fetchOsmAddressSuggestions,
  localAddressSuggestions,
  type AddressSuggestion,
} from "../recommendations";

function Checkbox({
  label,
  value,
  onChange,
}: {
  label: string;
  value: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={label}
      accessibilityState={{ checked: value }}
      onPress={() => onChange(!value)}
      style={({ pressed }) => [styles.checkboxRow, pressed && acctStyles.pressed]}
    >
      <View style={[styles.checkbox, value && styles.checkboxOn]}>
        {value ? <Text style={styles.checkboxMark}>✓</Text> : null}
      </View>
      <Text style={styles.checkboxLabel}>{label}</Text>
    </Pressable>
  );
}

/**
 * Add address (reference-video layout): recommendation search field,
 * manual entry fields, State/Postal side by side, Default Shipping /
 * Return checkboxes, Cancel grey / Save yellow pills.
 * Saves via POST /api/account/addresses.
 */
export function AddAddressScreen() {
  const router = useRouter();
  const { accessToken } = useAuth();
  const [toast, showToast] = useAccountToast();
  const [search, setSearch] = useState("");
  const [country, setCountry] = useState("India");
  const [fullName, setFullName] = useState("");
  const [line1, setLine1] = useState("");
  const [line2, setLine2] = useState("");
  const [city, setCity] = useState("");
  const [state, setState] = useState("");
  const [postalCode, setPostalCode] = useState("");
  const [defaultShipping, setDefaultShipping] = useState(true);
  const [isReturn, setIsReturn] = useState(false);
  const [saving, setSaving] = useState(false);
  const [suggestions, setSuggestions] = useState<AddressSuggestion[]>([]);
  const [searching, setSearching] = useState(false);
  const searchSeq = useRef(0);
  const appliedLabel = useRef("");

  // Recommendation type-ahead: local India list instantly, then
  // optional OpenStreetMap street results (free, no key). Failures
  // are silent; manual entry below always works.
  useEffect(() => {
    const query = search.trim();
    const seq = ++searchSeq.current;
    if (query && query === appliedLabel.current) {
      setSuggestions([]);
      setSearching(false);
      return;
    }
    if (query.length < 2) {
      setSuggestions([]);
      setSearching(false);
      return;
    }
    const local = localAddressSuggestions(query);
    setSuggestions(local);
    if (query.length < 4 || local.length >= 5) {
      setSearching(false);
      return;
    }
    setSearching(true);
    const controller = new AbortController();
    const timer = setTimeout(() => {
      fetchOsmAddressSuggestions(query, controller.signal)
        .then((osm) => {
          if (searchSeq.current !== seq) return;
          const seen = new Set(local.map((entry) => entry.label.toLowerCase()));
          setSuggestions([
            ...local,
            ...osm.filter((entry) => !seen.has(entry.label.toLowerCase())),
          ].slice(0, 7));
        })
        .catch(() => undefined)
        .finally(() => {
          if (searchSeq.current === seq) setSearching(false);
        });
    }, 650);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [search]);

  const applySuggestion = (suggestion: AddressSuggestion) => {
    setCity(suggestion.city || city);
    setState(suggestion.state || state);
    if (suggestion.postalCode) setPostalCode(suggestion.postalCode);
    setCountry(suggestion.country || "India");
    if (suggestion.line1 && !line1.trim()) setLine1(suggestion.line1);
    appliedLabel.current = suggestion.label;
    setSearch(suggestion.label);
    setSuggestions([]);
    setSearching(false);
    showToast("Address filled from suggestion — check PIN, then Save.");
  };

  const goBack = () => {
    if (router.canGoBack()) router.back();
    else router.replace("/addresses" as never);
  };

  const save = async () => {
    if (!accessToken || saving) return;
    const required: [string, string][] = [
      [country, "Country"],
      [fullName, "Full Name"],
      [line1, "Address"],
      [city, "City"],
      [state, "State"],
      [postalCode, "Postal Code"],
    ];
    const missing = required.find(([value]) => !value.trim());
    if (missing) {
      showToast(`${missing[1]} is required.`);
      return;
    }
    setSaving(true);
    try {
      await apiRequest("/api/account/addresses", accessToken, {
        method: "POST",
        body: JSON.stringify({
          country: country.trim(),
          full_name: fullName.trim(),
          line1: line1.trim(),
          line2: line2.trim() || null,
          city: city.trim(),
          state: state.trim(),
          postal_code: postalCode.trim(),
          is_default_shipping: defaultShipping,
          is_return: isReturn,
        }),
      });
      showToast("Address saved.");
      goBack();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not save address.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <AccountShell>
      <ScreenHeader title="Add address" />
      <ScrollView style={acctStyles.scroll} contentContainerStyle={acctStyles.container}>
        <Field
          label="Search address"
          value={search}
          onChangeText={setSearch}
          placeholder="Area, city or PIN — e.g. Peelamedu, 641004…"
          autoCapitalize="words"
        />
        <AddressSuggestionList
          suggestions={suggestions}
          searching={searching}
          onSelect={applySuggestion}
        />
        {search.trim().length >= 2 && suggestions.length === 0 && !searching ? (
          <Text style={acctStyles.note}>
            No suggestion found — enter it manually below.
          </Text>
        ) : null}

        <View style={styles.dividerRow}>
          <View style={styles.dividerLine} />
          <Text style={styles.dividerText}>Or enter manually</Text>
          <View style={styles.dividerLine} />
        </View>

        <Field label="Country" value={country} onChangeText={setCountry} autoCapitalize="words" />
        <Field
          label="Full Name"
          value={fullName}
          onChangeText={setFullName}
          placeholder="Who should receive it?"
          autoCapitalize="words"
        />
        <Field
          label="Address"
          value={line1}
          onChangeText={setLine1}
          placeholder="House / flat, street, area"
          autoCapitalize="words"
        />
        <Field
          label="Address 2 (optional)"
          value={line2}
          onChangeText={setLine2}
          placeholder="Landmark, building, floor…"
          autoCapitalize="words"
        />
        <Field label="City" value={city} onChangeText={setCity} autoCapitalize="words" />
        <AddressSuggestionList
          suggestions={
            city.trim().length >= 2 &&
            !suggestions.length
              ? localAddressSuggestions(city).filter(
                  (entry) =>
                    entry.city.toLowerCase() !== city.trim().toLowerCase() ||
                    entry.state.toLowerCase() !== state.trim().toLowerCase(),
                ).slice(0, 4)
              : []
          }
          searching={false}
          onSelect={applySuggestion}
        />
        <View style={styles.sideBySide}>
          <View style={styles.sideField}>
            <Field label="State" value={state} onChangeText={setState} autoCapitalize="words" />
          </View>
          <View style={styles.sideField}>
            <Field
              label="Postal Code"
              value={postalCode}
              onChangeText={setPostalCode}
              placeholder="PIN code"
              keyboardType="number-pad"
            />
          </View>
        </View>

        <View style={styles.checkboxCard}>
          <Checkbox
            label="Default Shipping Address"
            value={defaultShipping}
            onChange={setDefaultShipping}
          />
          <Checkbox label="Return Address" value={isReturn} onChange={setIsReturn} />
        </View>

        <View style={styles.actionRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Cancel adding address"
            onPress={goBack}
            style={({ pressed }) => [styles.cancelPill, pressed && acctStyles.pressed]}
          >
            <Text style={styles.cancelText}>Cancel</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Save address"
            disabled={saving}
            onPress={() => void save()}
            style={({ pressed }) => [styles.savePill, pressed && acctStyles.pressed]}
          >
            <Text style={styles.saveText}>{saving ? "Saving…" : "Save"}</Text>
          </Pressable>
        </View>
      </ScrollView>
      <Toast message={toast?.message ?? null} toastKey={toast?.key} />
    </AccountShell>
  );
}

const styles = themedStyles(() => StyleSheet.create({
  dividerRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  dividerLine: { flex: 1, height: 1, backgroundColor: acct.border },
  dividerText: { color: acct.muted, fontSize: 11, fontWeight: "700" },
  sideBySide: { flexDirection: "row", gap: 12 },
  sideField: { flex: 1 },
  checkboxCard: {
    backgroundColor: acct.card,
    borderWidth: 1,
    borderColor: acct.border,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  checkboxRow: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 48 },
  checkbox: {
    width: 24,
    height: 24,
    borderRadius: 7,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,.35)",
    alignItems: "center",
    justifyContent: "center",
  },
  checkboxOn: { backgroundColor: acct.yellow, borderColor: acct.yellow },
  checkboxMark: { color: acct.onYellow, fontSize: 13, fontWeight: "900" },
  checkboxLabel: { color: acct.text, fontSize: 12, fontWeight: "600" },
  actionRow: { flexDirection: "row", gap: 12, marginTop: 4 },
  cancelPill: {
    flex: 1,
    minHeight: 48,
    borderRadius: 999,
    backgroundColor: acct.greyPill,
    alignItems: "center",
    justifyContent: "center",
  },
  cancelText: { color: acct.text, fontSize: 13, fontWeight: "800" },
  savePill: {
    flex: 1,
    minHeight: 48,
    borderRadius: 999,
    backgroundColor: acct.yellow,
    alignItems: "center",
    justifyContent: "center",
  },
  saveText: { color: acct.onYellow, fontSize: 13, fontWeight: "800" },
}));
