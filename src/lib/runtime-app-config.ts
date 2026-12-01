import 'server-only';

import { resolvePlausibleScriptUrl, type AppConfig } from './app-config';

/** Reads deployment flags only on the server, at request time. */
export function getRuntimeAppConfig(): AppConfig {
  const env = process.env;
  const enabled = (value: string | undefined) => value?.trim().toLowerCase() === 'true' || value?.trim() === '1';

  return {
    demoMode: enabled(env.DEMO_MODE),
    showDisclaimer: enabled(env.SHOW_DISCLAIMER),
    showCov: enabled(env.SHOW_COV),
    showMolVis: enabled(env.SHOW_MOLVIS),
    showLegalTexts: enabled(env.SHOW_LEGAL_TEXTS),
    showLayoutTemplates: enabled(env.SHOW_LAYOUT_TEMPLATES),
    isAnalytics: enabled(env.IS_ANALYTICS ?? env.isAnalytics),
    plausibleScriptUrl: resolvePlausibleScriptUrl(env.PLAUSIBLE_SCRIPT_URL),
  };
}
