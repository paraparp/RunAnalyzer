// Suscripción del navegador a las notificaciones push. La suscripción se guarda
// en user_storage (`push_subscriptions`, una por dispositivo, por endpoint) y el
// servidor la usa al final de cada sync (api/_lib/push.js).
import cloudStorage, { currentUser, flush } from './cloudStorage';
import { authHeaders } from '../services/ai';

export const SUBS_KEY = 'push_subscriptions';
const PUBLIC_KEY = import.meta.env.VITE_VAPID_PUBLIC_KEY;

/** ¿Este navegador puede recibir push? (en iPhone, solo con la app instalada). */
export const pushSupported = () => typeof window !== 'undefined'
  && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && !!PUBLIC_KEY;

// Marca local "este usuario activó los avisos en este dispositivo". Sin ella no se
// suscribe en silencio: en un equipo compartido, otra cuenta no hereda el permiso.
const optInKey = () => `push_optin:${currentUser()}`;
const setOptIn = (on) => {
  try { if (on) localStorage.setItem(optInKey(), '1'); else localStorage.removeItem(optInKey()); } catch { /* sin storage */ }
};
const hasOptIn = () => {
  try { return currentUser() != null && localStorage.getItem(optInKey()) === '1'; } catch { return false; }
};

const readSubs = () => {
  try { const v = JSON.parse(cloudStorage.getItem(SUBS_KEY) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
};
const writeSubs = (subs) => cloudStorage.setItem(SUBS_KEY, JSON.stringify(subs));

const urlB64ToUint8 = (b64) => {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
};

/** Suscripción actual de este dispositivo, o null. */
export async function currentSubscription() {
  if (!pushSupported()) return null;
  const reg = await navigator.serviceWorker.ready;
  return reg.pushManager.getSubscription();
}

/** Pide permiso, suscribe este dispositivo y lo guarda. Lanza si se deniega. */
export async function enablePush() {
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Permiso de notificaciones denegado en el navegador.');
  const reg = await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription())
    ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToUint8(PUBLIC_KEY) });
  const json = sub.toJSON();
  writeSubs([...readSubs().filter((s) => s.endpoint !== json.endpoint), json]);
  setOptIn(true);
  return json;
}

/** Da de baja este dispositivo. */
export async function disablePush() {
  setOptIn(false);
  const sub = await currentSubscription();
  if (!sub) return;
  writeSubs(readSubs().filter((s) => s.endpoint !== sub.endpoint));
  await sub.unsubscribe();
}

/**
 * Al cerrar sesión: este dispositivo deja de recibir los avisos de esta cuenta
 * (se quita de sus suscripciones y se da de baja en el navegador). Se llama ANTES
 * de signOut, mientras aún se puede escribir en el almacén del usuario.
 */
export async function forgetPushDevice() {
  if (!pushSupported()) return;
  const sub = await Promise.race([currentSubscription(), new Promise((r) => setTimeout(() => r(null), 2000))]);
  if (!sub) return;
  writeSubs(readSubs().filter((s) => s.endpoint !== sub.endpoint));
  await flush();
  await sub.unsubscribe().catch(() => {});
}

/** Pide al servidor una notificación de prueba a todos los dispositivos. */
export async function sendTestPush() {
  const res = await fetch('/api/push/test', { method: 'POST', headers: await authHeaders({ 'Content-Type': 'application/json' }) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Error ${res.status}`);
  return body;
}

/**
 * Al abrir la app: si el permiso ya está concedido, suscribe (o vuelve a guardar)
 * este dispositivo sin preguntar nada. Sin permiso no hace nada: pedirlo exige un
 * toque del usuario. Devuelve el estado para pintar (o no) la invitación.
 */
export async function syncPushSubscription() {
  if (!pushSupported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  if (Notification.permission !== 'granted') return 'ask';
  // Permiso del navegador, pero no de ESTE usuario: se le invita, no se le suscribe.
  if (!hasOptIn()) return 'ask';
  const reg = await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription())
    ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToUint8(PUBLIC_KEY) });
  const json = sub.toJSON();
  const subs = readSubs();
  if (!subs.some((s) => s.endpoint === json.endpoint)) writeSubs([...subs, json]);
  return 'on';
}
