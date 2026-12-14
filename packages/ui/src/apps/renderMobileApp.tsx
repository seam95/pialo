import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@/styles/fonts';
import '@/styles/katex-css';
import '@/index.css';
import '@/lib/debug';
import { DiffWorkerProvider } from '@/contexts/DiffWorkerProvider';
import { ThemeProvider } from '@/components/providers/ThemeProvider';
import { ThemeSystemProvider } from '@/contexts/ThemeSystemContext';
import type { RuntimeAPIs } from '@/lib/api/types';
import { getDeviceInfo } from '@/lib/device';
import { markAppBootReady } from './appBootReady';
import { initializeSharedPreferences } from './initializeSharedPreferences';
import { I18nProvider } from '@/lib/i18n';
import { preloadMarkdownRenderer } from '@/components/chat/markdownRendererLoader';
import { SessionAuthGate } from '@/components/auth/SessionAuthGate';
import { MobileApp } from './MobileApp';
import { installPenDragRelay } from '@/lib/penDragRelay';

export function renderMobileApp(apis: RuntimeAPIs) {
  window.__PIALO_SURFACE__ = 'mobile';
  installPenDragRelay();
  preloadMarkdownRenderer();
  initializeSharedPreferences({
    logLabel: '[mobile-main]',
    onAppearanceSettled: markAppBootReady,
  });

  getDeviceInfo();

  const rootElement = document.getElementById('root');
  if (!rootElement) {
    throw new Error('Root element not found');
  }

  const app = <MobileApp apis={apis} />;

  createRoot(rootElement).render(
    <StrictMode>
      <I18nProvider>
        <ThemeSystemProvider>
          <ThemeProvider>
            <DiffWorkerProvider>
              <SessionAuthGate>{app}</SessionAuthGate>
            </DiffWorkerProvider>
          </ThemeProvider>
        </ThemeSystemProvider>
      </I18nProvider>
    </StrictMode>,
  );
}
