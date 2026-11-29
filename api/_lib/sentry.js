// Sentry en el servidor: las funciones de Vercel (`api/`) y server.js en local.
//
// Vercel no tiene un punto de entrada común: cada función envuelve su handler con
// `withSentry`. Captura lo que se lanza sin capturar Y las respuestas 5xx que el
// handler devuelve con `res.status(500).json({ error })` desde su propio catch,
// que de otro modo no llegarían nunca. Después hace `flush`, porque la función
// se congela al responder y los eventos en cola se perderían.
//
// Sin SENTRY_DSN no se inicializa y `withSentry` deja el handler tal cual.
import * as Sentry from '@sentry/node';

const dsn = process.env.SENTRY_DSN;
const isProd = process.env.VERCEL_ENV === 'production';

// Nada de credenciales ni datos personales hacia Sentry: los endpoints de Garmin
// reciben usuario y contraseña en el cuerpo, y todos llevan el token de Supabase
// en `Authorization`. Se borra el cuerpo, las cookies, las cabeceras de
// autenticación y los parámetros de URL con pinta de secreto.
// `(^|[?&#;\s])`: también una consulta sin `?` inicial (OpenTelemetry guarda
// `url.query` como "key=…") o dentro de un texto ("POST https://…?key=…").
const SECRET_PARAM = /((?:^|[?&#;\s])(?:code|token|access_token|refresh_token|id_token|password|passwd|secret|client_secret|api_key|apikey|key|sig|signature)=)[^&#\s]*/gi;
const SECRET_HEADERS = ['authorization', 'cookie', 'set-cookie', 'x-api-key', 'x-goog-api-key', 'proxy-authorization'];

export function scrubEvent(event) {
  const r = event?.request;
  if (r) {
    delete r.data;
    delete r.cookies;
    if (r.headers) for (const h of Object.keys(r.headers)) if (SECRET_HEADERS.includes(h.toLowerCase())) delete r.headers[h];
    if (typeof r.url === 'string') r.url = scrubUrl(r.url);
    if (typeof r.query_string === 'string') r.query_string = scrubUrl(r.query_string);
    else if (r.query_string && typeof r.query_string === 'object') delete r.query_string;
  }
  if (event?.user) event.user = event.user.id ? { id: event.user.id } : undefined;
  // Las llamadas salientes (Gemini lleva la clave en `?key=`, Strava el `code`)
  // dejan la URL en migas y spans: también se filtran.
  for (const b of event?.breadcrumbs ?? []) scrubBreadcrumb(b);
  for (const s of event?.spans ?? []) scrubSpan(s);
  if (typeof event?.transaction === 'string') event.transaction = scrubUrl(event.transaction);
  if (event?.contexts?.trace?.data) scrubData(event.contexts.trace.data);
  return event;
}

const scrubUrl = (u) => (typeof u === 'string' ? u.replace(SECRET_PARAM, '$1[filtrado]') : u);
// Todos los valores de texto, no una lista de claves: las convenciones de
// atributos cambian (http.url → url.full, http.query → url.query, fragmentos…).
function scrubData(data) {
  for (const k of Object.keys(data)) {
    if (typeof data[k] === 'string') data[k] = scrubUrl(data[k]);
    else if (Array.isArray(data[k])) data[k] = data[k].map(scrubUrl);
  }
  return data;
}

export function scrubBreadcrumb(b) {
  if (b?.data) scrubData(b.data);
  if (typeof b?.message === 'string') b.message = scrubUrl(b.message);
  return b;
}

export function scrubSpan(s) {
  if (s?.data) scrubData(s.data);
  if (typeof s?.description === 'string') s.description = scrubUrl(s.description);
  return s;
}

if (dsn && !Sentry.isInitialized()) {
  Sentry.init({
    dsn,
    environment: process.env.VERCEL_ENV || 'development',
    release: process.env.VERCEL_GIT_COMMIT_SHA ? `run-analyzer@${process.env.VERCEL_GIT_COMMIT_SHA.slice(0, 7)}` : undefined,
    sendDefaultPii: false,
    integrations: [Sentry.httpIntegration({ maxIncomingRequestBodySize: 'none' })],
    beforeSend: scrubEvent,
    beforeSendTransaction: scrubEvent,
    beforeBreadcrumb: scrubBreadcrumb,
    beforeSendSpan: scrubSpan,
    enableLogs: true,
    tracesSampleRate: isProd ? 0.1 : 1.0,
  });
}

export function withSentry(handler) {
  if (!dsn) return handler;
  return async function sentryHandler(req, res, ...rest) {
    const json = res.json?.bind(res);
    if (json) {
      res.json = (body) => {
        if (res.statusCode >= 500) {
          const msg = typeof body?.error === 'string' ? body.error : `HTTP ${res.statusCode}`;
          Sentry.captureException(new Error(msg), {
            tags: { route: req.url?.split('?')[0] },
            extra: { status: res.statusCode },
          });
        }
        return json(body);
      };
    }
    try {
      return await handler(req, res, ...rest);
    } catch (err) {
      Sentry.captureException(err, { tags: { route: req.url?.split('?')[0] } });
      throw err;
    } finally {
      await Sentry.flush(2000);
    }
  };
}

export { Sentry };
