"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useSyncExternalStore } from "react";

/** Set while user is unlocked on /dashboard/margins; cleared when they leave that path. */
export const MARGIN_PATH_ACTIVE_KEY = "reimed_margin_path_active";
const MARGIN_PASSWORD_KEY = "reimed_margin_pw";
const LEGACY_MARGIN_PASSWORD_STORAGE_KEY = "reimed_margin_password";

export function clearMarginPathSession() {
  try {
    sessionStorage.removeItem(MARGIN_PATH_ACTIVE_KEY);
    sessionStorage.removeItem(MARGIN_PASSWORD_KEY);
    sessionStorage.removeItem(LEGACY_MARGIN_PASSWORD_STORAGE_KEY);
    window.dispatchEvent(new Event(changeEvent));
  } catch {
    /* ignore */
  }
}

function readMarginPasswordFromSession(): string | null {
  try {
    if (sessionStorage.getItem(MARGIN_PATH_ACTIVE_KEY) !== "1") return null;
    return sessionStorage.getItem(MARGIN_PASSWORD_KEY);
  } catch {
    return null;
  }
}

function writeMarginPasswordToSession(password: string) {
  try {
    sessionStorage.setItem(MARGIN_PATH_ACTIVE_KEY, "1");
    sessionStorage.setItem(MARGIN_PASSWORD_KEY, password);
    sessionStorage.removeItem(LEGACY_MARGIN_PASSWORD_STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

type MarginAccessContextValue = {
  ready: boolean;
  marginPassword: string | null;
  unlock: (password: string) => void;
  lock: () => void;
};

const MarginAccessContext = createContext<MarginAccessContextValue | null>(null);

const changeEvent = "reimed:margin-access";

function subscribe(onChange: () => void) {
  window.addEventListener(changeEvent, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(changeEvent, onChange);
    window.removeEventListener("storage", onChange);
  };
}

export function MarginAccessProvider({ children }: { children: React.ReactNode }) {
  const stored = useSyncExternalStore(subscribe, readMarginPasswordFromSession, () => undefined);
  const ready = stored !== undefined;
  const marginPassword = stored ?? null;
  const lock = clearMarginPathSession;
  const unlock = useCallback((password: string) => {
    writeMarginPasswordToSession(password);
    window.dispatchEvent(new Event(changeEvent));
  }, []);

  useEffect(() => {
    try {
      sessionStorage.removeItem(LEGACY_MARGIN_PASSWORD_STORAGE_KEY);
    } catch {
      /* ignore */
    }
  }, []);

  const value = useMemo(
    () => ({ ready, marginPassword, unlock, lock }),
    [ready, marginPassword, unlock, lock],
  );

  return <MarginAccessContext.Provider value={value}>{children}</MarginAccessContext.Provider>;
}

export function useMarginAccess() {
  const ctx = useContext(MarginAccessContext);
  if (!ctx) {
    throw new Error("useMarginAccess must be used within MarginAccessProvider");
  }
  return ctx;
}
