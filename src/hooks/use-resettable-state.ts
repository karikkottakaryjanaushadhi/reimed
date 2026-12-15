"use client";

import { useState } from "react";

/** Keep local edits until the source value or record changes. Use stable keys. */
export function useResettableState<T>(initial: T, key: unknown, record?: unknown) {
  const [source, setSource] = useState({ key, record });
  const [value, setValue] = useState(initial);
  if (!Object.is(source.key, key) || !Object.is(source.record, record)) {
    setSource({ key, record });
    setValue(initial);
  }
  return [value, setValue] as const;
}
