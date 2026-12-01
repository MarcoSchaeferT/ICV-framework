"use client";

import { useTranslations } from "next-intl";

/** Lightweight accessible placeholder rendered while a dynamic map chunk loads. */
export function MapLoadingFallback() {
  const t = useTranslations("component_map");
  return (
    <div
      className="flex size-full items-center justify-center text-sm text-slate-500"
      role="status"
      aria-live="polite"
    >
      {t("loadingMap")}
    </div>
  );
}
