"use client";

import { useEffectEvent, useLayoutEffect, useMemo, useState, type RefObject } from "react";

const ESTIMATE = 64;
const BUFFER = 4;

/** Measure wrapped names and optional details as rows enter the stock picker. */
export function useStockWindow(
  listRef: RefObject<HTMLUListElement | null>,
  rows: readonly { productId: string }[],
  active: number,
) {
  const [top, setTop] = useState(0);
  const [height, setHeight] = useState(192);
  const [sizes, setSizes] = useState<Map<string, number>>(() => new Map());
  const offsets = useMemo(() => {
    const result = [0];
    for (const row of rows) {
      result.push(result[result.length - 1] + (sizes.get(row.productId) ?? ESTIMATE));
    }
    return result;
  }, [rows, sizes]);

  let start = 0;
  while (start < rows.length && offsets[start + 1] <= top) start++;
  let end = start;
  while (end < rows.length && offsets[end] < top + height) end++;
  start = Math.max(0, start - BUFFER);
  end = Math.min(rows.length, end + BUFFER);

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const observer = new ResizeObserver((entries) => {
      const measured = new Map<string, number>();
      for (const { target, contentRect } of entries) {
        if (target === list) setHeight(list.clientHeight);
        const id = target.getAttribute("data-product-id");
        if (id && contentRect.height > 0) measured.set(id, contentRect.height);
      }
      if (measured.size) setSizes((old) => {
        let next = old;
        for (const [id, size] of measured) {
          if (old.get(id) === size) continue;
          if (next === old) next = new Map(old);
          next.set(id, size);
        }
        return next;
      });
    });
    observer.observe(list);
    list.querySelectorAll("[data-product-id]").forEach((node) => observer.observe(node));
    return () => observer.disconnect();
  }, [listRef, start, end, rows]);

  // Move only on selection changes. Wheel and touch scrolling must stay independent.
  const reveal = useEffectEvent((index: number) => {
    const list = listRef.current;
    if (!list || index < 0) return;
    const top = offsets[index];
    const bottom = offsets[index + 1];
    if (top < list.scrollTop) list.scrollTop = top;
    else if (bottom > list.scrollTop + list.clientHeight) {
      list.scrollTop = Math.max(top, bottom - list.clientHeight + 8);
    }
  });
  const activeHeight = offsets[active + 1] - offsets[active];
  useLayoutEffect(() => {
    reveal(active);
  }, [active, activeHeight]);

  return { start, end, before: offsets[start], after: offsets[rows.length] - offsets[end], setTop };
}
