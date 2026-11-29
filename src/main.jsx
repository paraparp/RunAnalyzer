import { Sentry } from './instrument';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from './lib/queryClient';
import App from './App.jsx';
import './index.css';
import { i18nReady } from './i18n';
import './hooks/useTheme'; // aplica el tema y sigue al sistema desde el arranque
import { buildInfo } from './lib/buildInfo';
import PWAPrompts from './components/PWAPrompts';
import './hooks/usePWAInstall'; // captura beforeinstallprompt antes de montar nada

// Útil para soporte: saber qué build está corriendo el usuario desde la consola.
window.__APP_BUILD__ = buildInfo;


// La app guarda las actividades en local: pide almacenamiento persistente para que el
// navegador no lo borre por falta de espacio (Chrome lo concede sin preguntar si está instalada).
navigator.storage?.persist?.().catch(() => {});

// Se pinta con el idioma ya cargado (su chunk se pide nada más ejecutarse este;
// tras la primera visita sale del service worker). Si falla, se pinta igual.
i18nReady.catch(() => {}).finally(() => createRoot(document.getElementById('root'), {
  // React 19: errores de render (con y sin ErrorBoundary) van a Sentry.
  onUncaughtError: Sentry.reactErrorHandler((error, errorInfo) => {
    console.warn('Uncaught error', error, errorInfo.componentStack);
  }),
  onCaughtError: Sentry.reactErrorHandler(),
  onRecoverableError: Sentry.reactErrorHandler(),
}).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <App />
        <PWAPrompts />
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
));
