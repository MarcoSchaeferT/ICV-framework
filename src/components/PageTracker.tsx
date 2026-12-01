"use client";

import { useEffect } from "react";
// Tracking stores the actual locale-prefixed URL; the i18n wrapper removes the prefix.
// eslint-disable-next-line no-restricted-imports
import { usePathname } from "next/navigation";
import { apiRoutes } from "@/app/api_routes";
import { useUIContext } from "./contexts/UIContext";

/**
 * Records one anonymized route visit per navigation when runtime analytics are enabled.
 *
 * @returns No visible output.
 *
 * @remarks
 * Tracking failures are non-blocking. The generated identifier is stored in `sessionStorage`, not a persistent cookie.
 */
export default function PageTracker() {
  const pathname = usePathname();
  const { isAnalytics, configReady } = useUIContext();

  useEffect(() => {
    if (!configReady || !isAnalytics) {
      return;
    }

    // Generate a session ID if one doesn't exist
    let sessionId = sessionStorage.getItem("page_visit_session_id");
    if (!sessionId) {
      sessionId = typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID()
          : Math.random().toString(36).substring(2, 15);
      sessionStorage.setItem("page_visit_session_id", sessionId);
    }

    const controller = new AbortController();

    const trackVisit = async () => {
      try {
        const formData = new FormData();
        formData.append("relationName", "page_visits");
        formData.append("page_path", pathname || "/");
        formData.append("session_id", sessionId);

        await fetch(apiRoutes.SET_ENTRY_TO_TABLE, {
          method: "POST",
          body: formData,
          signal: controller.signal,
        });
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") {
          return;
        }
        console.error("Failed to track page visit:", error);
      }
    };

    void trackVisit();
    return () => controller.abort();
  }, [pathname, configReady, isAnalytics]);

  return null; // This component doesn't render anything
}
