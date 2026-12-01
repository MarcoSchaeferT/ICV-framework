/** Public UI flags supplied by the server for the current request. */
export interface AppConfig {
  demoMode: boolean;
  showDisclaimer: boolean;
  showCov: boolean;
  showMolVis: boolean;
  showLegalTexts: boolean;
  showLayoutTemplates: boolean;
  isAnalytics: boolean;
  plausibleScriptUrl: string | null;
}

/**
 * Validates and normalizes the configured Plausible script URL.
 *
 * Allows root-relative paths (not protocol-relative `//`) as well as `https://`
 * and `http://` URLs (needed for IP-based VPS deployments without a domain).
 */
export function resolvePlausibleScriptUrl(
  rawValue: string | undefined,
): string | null {
  const trimmed = rawValue?.trim();
  if (!trimmed) {
    return null;
  }

  if (trimmed.startsWith('/')) {
    return trimmed.startsWith('//') ? null : trimmed;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    return null;
  }

  return null;
}
