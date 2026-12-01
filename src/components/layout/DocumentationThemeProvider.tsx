'use client';

import type { ReactNode } from 'react';
import { ThemeProvider } from 'next-themes';

const CLIENT_SCRIPT_PROPS = { type: 'application/x-icv-theme-init' } as const;

/**
 * Keeps the documentation theme across locale changes without triggering React 19's
 * client-side `<script>` warning. On SSR, `next-themes` emits an executable inline
 * `<script>` to prevent theme flash; on the client, marking the element with a
 * non-JavaScript MIME type satisfies React's `isScriptDataBlock` check while
 * `next-themes`'s `suppressHydrationWarning` keeps hydration clean.
 */
export default function DocumentationThemeProvider({ children }: { children: ReactNode }) {
  return (
    <ThemeProvider
      attribute="data-fd-theme"
      storageKey="icv-fumadocs-theme"
      defaultTheme="dark"
      enableSystem
      enableColorScheme={false}
      disableTransitionOnChange
      scriptProps={typeof window === 'undefined' ? undefined : CLIENT_SCRIPT_PROPS}
    >
      {children}
    </ThemeProvider>
  );
}
