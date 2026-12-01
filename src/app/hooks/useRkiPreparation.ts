"use client";

import { useEffect, useState } from "react";
import { aggregateRKI } from "@/app/api_commands";
import { clearDataCache } from "@/app/hooks/useFetchAndCache";

type PreparationStatus = "loading" | "ready" | "error";

// Share concurrent preparation requests across both COVID Vis. Interfaces and
// React development effect replays. Once prepared in this session, subsequent
// navigations reuse the ready state without blocking or flushing unrelated caches.
let pendingPreparation: Promise<void> | null = null;
let rkiPrepared = false;

function prepareInitialRkiData(force = false): Promise<void> {
  if (rkiPrepared && !force) {
    return Promise.resolve();
  }
  if (!pendingPreparation) {
    pendingPreparation = aggregateRKI()
      .then(() => {
        rkiPrepared = true;
        clearDataCache();
      })
      .finally(() => { pendingPreparation = null; });
  }
  return pendingPreparation;
}

/**
 * Prepare the derived RKI relation before mounting views that read it.
 *
 * @param enabled - Whether the preparation should execute (defaults to true).
 */
export function useRkiPreparation(enabled: boolean = true): {
  status: PreparationStatus;
  error: string;
  retry: () => void;
} {
  const [status, setStatus] = useState<PreparationStatus>(!enabled || rkiPrepared ? "ready" : "loading");
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!enabled || (rkiPrepared && attempt === 0)) return;
    let active = true;
    prepareInitialRkiData(attempt > 0).then(
      () => { if (active) setStatus("ready"); },
      (reason: unknown) => {
        if (active) {
          setError(reason instanceof Error ? reason.message : String(reason));
          setStatus("error");
        }
      },
    );
    return () => { active = false; };
  }, [attempt, enabled]);

  const retry = () => {
    if (!enabled) return;
    rkiPrepared = false;
    setError("");
    setStatus("loading");
    setAttempt((current) => current + 1);
  };

  return { status, error, retry };
}
