import { useEffect, useState } from "react";
import { Platform } from "react-native";

/**
 * Saved shows/products — local-only for the prototype.
 *
 * There is no saved/watchlist endpoint yet, so saves live on this
 * device: localStorage on web, in-memory for the session on native.
 * The UI labels this honestly ("Saved on this device"). When a
 * backend endpoint lands, swap the store internals only.
 */
export type SavedEntry = {
  kind: "show" | "product";
  id: string;
  title: string;
  subtitle: string;
  imageUrl?: string | null;
  showId: string;
  savedAt: number;
};

const STORAGE_KEY = "twinn.saved.v1";
let entries: SavedEntry[] = load();
const listeners = new Set<() => void>();

function load(): SavedEntry[] {
  if (Platform.OS !== "web") return [];
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as SavedEntry[]) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function persist() {
  if (Platform.OS === "web") {
    try {
      globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(entries));
    } catch {
      // Storage full/blocked: keep the in-memory copy.
    }
  }
  listeners.forEach((listener) => listener());
}

export function isSaved(kind: SavedEntry["kind"], id: string): boolean {
  return entries.some((entry) => entry.kind === kind && entry.id === id);
}

export function toggleSaved(entry: Omit<SavedEntry, "savedAt">): boolean {
  if (isSaved(entry.kind, entry.id)) {
    entries = entries.filter(
      (existing) => !(existing.kind === entry.kind && existing.id === entry.id),
    );
    persist();
    return false;
  }
  entries = [{ ...entry, savedAt: Date.now() }, ...entries];
  persist();
  return true;
}

export function removeSaved(kind: SavedEntry["kind"], id: string) {
  entries = entries.filter(
    (existing) => !(existing.kind === kind && existing.id === id),
  );
  persist();
}

/** Reactive view of the saved list for screens and save buttons. */
export function useSaved(): SavedEntry[] {
  const [, setTick] = useState(0);
  useEffect(() => {
    const listener = () => setTick((tick) => tick + 1);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);
  return entries;
}
