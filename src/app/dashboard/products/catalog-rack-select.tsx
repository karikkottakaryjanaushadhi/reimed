"use client";

import { useEffect, useState } from "react";

export type CatalogRackOption = { id: string; code: string };

export function CatalogRackSelect({
  value,
  onChange,
  labelCls,
  inputCls,
  wrapClassName,
  selectProps,
}: {
  value: string | null;
  onChange: (rackId: string | null) => void;
  labelCls: string;
  inputCls: string;
  wrapClassName?: string;
  selectProps?: React.SelectHTMLAttributes<HTMLSelectElement> & {
    "data-np-field"?: string;
  };
}) {
  const [racks, setRacks] = useState<CatalogRackOption[]>([]);

  useEffect(() => {
    const ac = new AbortController();
    void fetch("/api/racks", { signal: ac.signal })
      .then(async (res) => {
        if (!res.ok) return;
        const data = (await res.json()) as { racks?: CatalogRackOption[] };
        if (!ac.signal.aborted) setRacks(data.racks ?? []);
      })
      .catch(() => { /* Keep the optional rack list empty when offline. */ });
    return () => ac.abort();
  }, []);

  return (
    <label className={wrapClassName ?? "flex min-w-0 flex-1 flex-col gap-1"}>
      <span className={labelCls}>Rack</span>
      <select
        className={inputCls}
        aria-label="Product rack"
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value ? e.target.value : null)}
        {...selectProps}
      >
        <option value="">None</option>
        {racks.map((r) => (
          <option key={r.id} value={r.id}>
            {r.code}
          </option>
        ))}
      </select>
    </label>
  );
}
