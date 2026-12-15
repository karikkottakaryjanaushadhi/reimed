"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { clearFormDraft, readFormDraft, writeFormDraft } from "@/lib/form-draft-storage";

type UseFormDraftOptions<T> = {
  storageKey: string;
  value: T;
  isEmpty: (value: T) => boolean;
  debounceMs?: number;
  /** When false (e.g. edit mode), skip read/write. */
  enabled?: boolean;
};

// Only expose browser drafts after hydration. Each form reads its own snapshot once.
const subscribe = () => () => {};
const clientReady = () => true;
const serverReady = () => false;

export function useFormDraft<T>({
  storageKey,
  value,
  isEmpty,
  debounceMs = 1500,
  enabled = true,
}: UseFormDraftOptions<T>) {
  const hydrated = useSyncExternalStore(subscribe, clientReady, serverReady);
  const key = enabled && hydrated ? storageKey : null;
  const [draft, setDraft] = useState<{ key: string | null; value: T | null }>({ key: null, value: null });
  if (draft.key !== key) {
    const stored = key ? readFormDraft<T>(key) : null;
    setDraft({ key, value: stored && !isEmpty(stored) ? stored : null });
  }
  const pendingRestore = draft.value;
  const persistEnabled = key !== null && pendingRestore === null;

  useEffect(() => {
    if (!enabled || !persistEnabled) return;
    if (isEmpty(value)) {
      clearFormDraft(storageKey);
      return;
    }
    const timer = window.setTimeout(() => {
      writeFormDraft(storageKey, value);
    }, debounceMs);
    return () => window.clearTimeout(timer);
  }, [value, enabled, persistEnabled, storageKey, debounceMs, isEmpty]);

  useEffect(() => {
    if (!enabled || !persistEnabled || isEmpty(value)) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [value, enabled, persistEnabled, isEmpty]);

  const restoreDraft = useCallback((): T | null => {
    if (!pendingRestore) return null;
    const data = pendingRestore;
    setDraft({ key, value: null });
    return data;
  }, [pendingRestore, key]);

  const discardDraft = useCallback(() => {
    clearFormDraft(storageKey);
    setDraft({ key, value: null });
  }, [storageKey, key]);

  const clearSavedDraft = useCallback(() => {
    clearFormDraft(storageKey);
  }, [storageKey]);

  return {
    pendingRestore,
    hasPendingRestore: pendingRestore != null,
    restoreDraft,
    discardDraft,
    clearSavedDraft,
  };
}
