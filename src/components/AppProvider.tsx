"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { DICTIONARIES, translate, type TranslationKey } from "@/lib/i18n";
import { LANGS } from "@/lib/language";
import type { Lang } from "@/lib/types";

export interface WatchedItem {
  symbol: string;
  name: string;
  addedAt: string;
  addedPrice: number | null;
}

interface AppContextValue {
  lang: Lang;
  setLang: (lang: Lang) => void;
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string;
  ready: boolean;
  watched: WatchedItem[];
  isWatched: (symbol: string) => boolean;
  toggleWatch: (asset: { symbol: string; name: string; price: number | null }) => void;
  removeWatch: (symbol: string) => void;
  watchRevision: number;
}

const AppContext = createContext<AppContextValue | null>(null);
const LANG_KEY = "tradeinfo.lang";
const WATCH_KEY = "tradeinfo.watched";

function isLang(value: unknown): value is Lang {
  return typeof value === "string" && (LANGS as string[]).includes(value);
}

function parseWatched(raw: string | null): WatchedItem[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
      .map((item) => ({
        symbol: String(item.symbol ?? "").toUpperCase(),
        name: String(item.name ?? item.symbol ?? ""),
        addedAt: typeof item.addedAt === "string" ? item.addedAt : new Date().toISOString(),
        addedPrice: typeof item.addedPrice === "number" && Number.isFinite(item.addedPrice) ? item.addedPrice : null,
      }))
      .filter((item) => item.symbol.length > 0);
  } catch {
    return [];
  }
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>("en");
  const [watched, setWatched] = useState<WatchedItem[]>([]);
  const [ready, setReady] = useState(false);
  const [watchRevision, setWatchRevision] = useState(0);

  useEffect(() => {
    try {
      const savedLang = window.localStorage.getItem(LANG_KEY);
      if (isLang(savedLang) && DICTIONARIES[savedLang]) setLangState(savedLang);
      setWatched(parseWatched(window.localStorage.getItem(WATCH_KEY)));
    } catch {
      // Prywatny tryb przeglądarki może blokować localStorage.
    }
    setReady(true);
  }, []);

  useEffect(() => {
    if (!ready) return;
    document.documentElement.lang = lang;
    try {
      window.localStorage.setItem(LANG_KEY, lang);
    } catch {
      // ignorujemy
    }
  }, [lang, ready]);

  useEffect(() => {
    if (!ready) return;
    try {
      window.localStorage.setItem(WATCH_KEY, JSON.stringify(watched));
    } catch {
      // ignorujemy
    }
  }, [watched, ready]);

  // Synchronizacja między kartami przeglądarki.
  useEffect(() => {
    function onStorage(event: StorageEvent) {
      if (event.key === LANG_KEY && isLang(event.newValue)) setLangState(event.newValue);
      if (event.key === WATCH_KEY) {
        setWatched(parseWatched(event.newValue));
        setWatchRevision((r) => r + 1);
      }
    }
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const setLang = useCallback((next: Lang) => {
    if (!DICTIONARIES[next]) return;
    setLangState(next);
  }, []);

  const t = useCallback(
    (key: TranslationKey, vars?: Record<string, string | number>) => translate(lang, key, vars),
    [lang],
  );

  const isWatched = useCallback((symbol: string) => watched.some((item) => item.symbol === symbol.toUpperCase()), [watched]);

  const toggleWatch = useCallback((asset: { symbol: string; name: string; price: number | null }) => {
    setWatched((current) => {
      const symbol = asset.symbol.toUpperCase();
      if (current.some((item) => item.symbol === symbol)) return current.filter((item) => item.symbol !== symbol);
      return [
        ...current,
        {
          symbol,
          name: asset.name,
          addedAt: new Date().toISOString(),
          addedPrice: typeof asset.price === "number" && Number.isFinite(asset.price) ? asset.price : null,
        },
      ];
    });
    setWatchRevision((r) => r + 1);
  }, []);

  const removeWatch = useCallback((symbol: string) => {
    const upper = symbol.toUpperCase();
    setWatched((current) => current.filter((item) => item.symbol !== upper));
    setWatchRevision((r) => r + 1);
  }, []);

  const value = useMemo<AppContextValue>(
    () => ({ lang, setLang, t, ready, watched, isWatched, toggleWatch, removeWatch, watchRevision }),
    [lang, setLang, t, ready, watched, isWatched, toggleWatch, removeWatch, watchRevision],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const context = useContext(AppContext);
  if (!context) throw new Error("useApp must be used within AppProvider");
  return context;
}
