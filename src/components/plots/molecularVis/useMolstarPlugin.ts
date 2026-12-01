"use client";

import { useEffect, useState, type RefObject } from "react";
import { PluginUIContext } from "molstar/lib/mol-plugin-ui/context";
import { createMolstarPluginSpec } from "./molstarHelpers";

/**
 * Owns one headless {@link PluginUIContext} lifecycle, throttled `ResizeObserver`
 * resizes, and clean disposal on unmount.
 */
export function useMolstarPlugin(
  containerRef: RefObject<HTMLDivElement | null>,
  label: string = "Mol*",
): PluginUIContext | null {
  const [plugin, setPlugin] = useState<PluginUIContext | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const instance = new PluginUIContext(createMolstarPluginSpec());
    let cancelled = false;
    let resizeObserver: ResizeObserver | undefined;
    let resizeFrame = 0;

    const ready = instance
      .init()
      .then(() => {
        if (cancelled) return;

        resizeObserver = new ResizeObserver(([entry]) => {
          if (!entry || !entry.contentRect.width || !entry.contentRect.height) {
            return;
          }
          cancelAnimationFrame(resizeFrame);
          resizeFrame = requestAnimationFrame(() => instance.handleResize());
        });
        resizeObserver.observe(container);
        setPlugin(instance);
      })
      .catch((error) => {
        if (!cancelled) console.error(`Failed to initialize ${label}:`, error);
      });

    return () => {
      cancelled = true;
      resizeObserver?.disconnect();
      cancelAnimationFrame(resizeFrame);
      setPlugin(null);
      void ready.then(() => instance.dispose());
    };
  }, [containerRef, label]);

  return plugin;
}
