// Sentry: errores, tracing, logs y Session Replay del frontend.
// Se importa lo PRIMERO en main.jsx para que capture también los fallos de arranque.
// Sin VITE_SENTRY_DSN no se inicializa (tests, forks, entornos sin configurar).
import { useEffect } from 'react';
import {
  createRoutesFromChildren,
  matchRoutes,
  useLocation,
  useNavigationType,
} from 'react-router-dom';
import * as Sentry from '@sentry/react';
import { buildInfo } from './lib/buildInfo';

const dsn = import.meta.env.VITE_SENTRY_DSN;

// La vuelta del OAuth de Strava trae `?code=` en la URL, y las URLs llegan a los
// eventos, las trazas y las migas de navegación: se filtran los parámetros con
// pinta de secreto antes de enviar nada.
const SECRET_PARAM = /([?&#](?:code|token|access_token|refresh_token|password|secret|api_key|key)=)[^&#]*/gi;
const scrubUrl = (u) => (typeof u === 'string' ? u.replace(SECRET_PARAM, '$1[filtrado]') : u);
function scrubEvent(event) {
  if (event?.request) {
    event.request.url = scrubUrl(event.request.url);
    if (event.request.headers) {
      for (const h of Object.keys(event.request.headers)) if (/^(authorization|cookie)$/i.test(h)) delete event.request.headers[h];
    }
    delete event.request.cookies;
    delete event.request.data;
  }
  if (event?.transaction) event.transaction = scrubUrl(event.transaction);
  return event;
}
function scrubBreadcrumb(b) {
  if (b?.data) for (const k of ['url', 'to', 'from']) if (b.data[k]) b.data[k] = scrubUrl(b.data[k]);
  return b;
}

if (dsn) {
  Sentry.init({
    dsn,
    environment: import.meta.env.MODE,
    release: `run-analyzer@${buildInfo.version}+${buildInfo.sha}`,
    integrations: [
      Sentry.reactRouterBrowserTracingIntegration({
        useEffect,
        useLocation,
        useNavigationType,
        createRoutesFromChildren,
        matchRoutes,
      }),
      // Replay enmascara todo el texto y bloquea imágenes por defecto: hay datos de salud.
      Sentry.replayIntegration(),
    ],
    sendDefaultPii: false,
    beforeSend: scrubEvent,
    beforeSendTransaction: scrubEvent,
    beforeBreadcrumb: scrubBreadcrumb,
    enableLogs: true,
    // Local: todas las trazas para poder verificar. Producción: el 10 %.
    tracesSampleRate: import.meta.env.DEV ? 1.0 : 0.1,
    // Solo la API propia recibe cabeceras de trazado (no Strava, Garmin ni Supabase).
    tracePropagationTargets: [/^\/api\//],
    replaysSessionSampleRate: import.meta.env.DEV ? 0 : 0.1,
    replaysOnErrorSampleRate: 1.0,
  });
}

export { Sentry };
