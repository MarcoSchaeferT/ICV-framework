"use client";

import { useEffect, useState, type RefObject } from "react";

/**
 * Observes an element's rounded `clientWidth` via `ResizeObserver` and updates
 * state only when width changes by at least `thresholdPx` pixels.
 *
 * @param ref - React ref pointing to the observed DOM element.
 * @param thresholdPx - Minimum pixel delta required to trigger a React state update. @defaultValue 4
 * @returns Measured element width in pixels (`0` before initial measurement).
 */
export function useObservedWidth(
  ref: RefObject<HTMLElement | null>,
  thresholdPx: number = 4,
): number {
  const [width, setWidth] = useState<number>(0);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    const updateWidth = () => {
      const next = Math.round(el.clientWidth);
      setWidth((prev) => (Math.abs(prev - next) >= thresholdPx ? next : prev));
    };

    updateWidth();
    if (typeof ResizeObserver === "undefined") return;

    const observer = new ResizeObserver(updateWidth);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref, thresholdPx]);

  return width;
}
