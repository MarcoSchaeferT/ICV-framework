"use client";

import Script from "next/script";
import { useUIContext } from "./contexts/UIContext";

/**
 * Loads the Plausible web analytics script when enabled by the runtime `isAnalytics` deployment flag.
 *
 * @returns Plausible script elements when `isAnalytics` is active, or `null` otherwise.
 */
export default function PlausibleAnalytics() {
  const { isAnalytics, plausibleScriptUrl } = useUIContext();

  if (!isAnalytics || !plausibleScriptUrl) {
    return null;
  }

  return (
    <>
      {/* Privacy-friendly analytics by Plausible */}
      <Script
        src={plausibleScriptUrl}
        strategy="afterInteractive"
      />
      <Script id="plausible-init" strategy="afterInteractive">
        {`window.plausible=window.plausible||function(){(plausible.q=plausible.q||[]).push(arguments)},plausible.init=plausible.init||function(i){plausible.o=i||{}};plausible.init()`}
      </Script>
    </>
  );
}
