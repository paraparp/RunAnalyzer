// ============================================================================
// Notificaciones push (web-push + VAPID).
//
// Las suscripciones del navegador las guarda el cliente en user_storage
// (`push_subscriptions`, array). Aquí se leen con la service role, se envía y se
// podan las que el servicio de push da por muertas (404/410: el usuario revocó el
// permiso o desinstaló la app). `notifyUser` lo llama /api/sync tras cada usuario.
// ============================================================================
import * as webpush from 'web-push';
import { readKey, readKeyFresh, writeKey, getActivities } from './mcp-store.js';
import { pendingPushes } from '../../src/lib/pushDigest.js';

export const SUBS_KEY = 'push_subscriptions';
export const SENT_KEY = 'push_sent';

// Las suscripciones las escribe el cliente en su user_storage: sin filtrar, un
// usuario podría apuntar `endpoint` a cualquier URL y el servidor le haría un POST
// (SSRF). Solo se aceptan HTTPS hacia los servicios de push de los navegadores.
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^android\.googleapis\.com$/,
  /(^|\.)push\.services\.mozilla\.com$/,
  /(^|\.)notify\.windows\.com$/,
  /(^|\.)push\.apple\.com$/,
];

/** ¿Es una suscripción válida hacia un servicio de push conocido? */
export function isValidSubscription(sub) {
  if (!sub?.keys?.p256dh || !sub?.keys?.auth || typeof sub.endpoint !== 'string') return false;
  try {
    const u = new URL(sub.endpoint);
    return u.protocol === 'https:' && !u.port && PUSH_HOSTS.some((re) => re.test(u.hostname));
  } catch {
    return false;
  }
}

let configured = null;
function configure() {
  if (configured != null) return configured;
  const pub = process.env.VITE_VAPID_PUBLIC_KEY || process.env.VAPID_PUBLIC_KEY;
  const priv = process.env.VAPID_PRIVATE_KEY;
  configured = !!(pub && priv);
  if (configured) webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:admin@example.com', pub, priv);
  return configured;
}

/** Envía `payload` a todas las suscripciones del usuario. Devuelve cuántas llegaron. */
export async function sendToUser(userId, payload) {
  if (!configure()) return { sent: 0, error: 'VAPID no configurado' };
  const subs = await readKeyFresh(userId, SUBS_KEY);
  if (!Array.isArray(subs) || !subs.length) return { sent: 0 };
  const alive = [];
  let sent = 0;
  for (const sub of subs) {
    if (!isValidSubscription(sub)) continue; // fuera de la lista: se poda sin enviar
    try {
      await webpush.sendNotification(sub, JSON.stringify(payload), { TTL: 6 * 3600 });
      alive.push(sub);
      sent += 1;
    } catch (e) {
      // 404/410: suscripción muerta, fuera. Otro error (red, 5xx): se conserva.
      if (e?.statusCode !== 404 && e?.statusCode !== 410) alive.push(sub);
    }
  }
  if (alive.length !== subs.length) await writeKey(userId, SUBS_KEY, alive);
  return { sent };
}

/** Calcula y envía los avisos pendientes del usuario (mañana y revisión). */
export async function notifyUser(userId, { now = new Date() } = {}) {
  if (!configure()) return { skipped: 'vapid' };
  const subs = await readKey(userId, SUBS_KEY);
  if (!Array.isArray(subs) || !subs.length) return { skipped: 'sin suscripción' };
  const [plans, activities, sent] = await Promise.all([
    readKey(userId, 'training_plans'),
    getActivities(userId),
    readKey(userId, SENT_KEY),
  ]);
  const { messages, sent: next } = pendingPushes({
    plans: Array.isArray(plans) ? plans : [],
    activities,
    sent,
    now,
    tz: process.env.PUSH_TZ || 'Europe/Madrid',
    morningHour: Number(process.env.PUSH_MORNING_HOUR) || 7,
  });
  let delivered = 0;
  for (const m of messages) delivered += (await sendToUser(userId, m)).sent;
  if (JSON.stringify(next) !== JSON.stringify(sent)) await writeKey(userId, SENT_KEY, next);
  return { messages: messages.length, delivered };
}
