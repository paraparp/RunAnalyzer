// Invitación de un toque a activar los avisos, en la portada. Al montar, si el
// permiso ya está concedido, suscribe en silencio (lib/pushClient) y no pinta nada.
// "Ahora no" la esconde 30 días en este dispositivo.
import { useEffect, useState } from 'react';
import { BellAlertIcon } from '@heroicons/react/24/outline';
import { enablePush, syncPushSubscription } from '../../lib/pushClient';

const SNOOZE_KEY = 'push_invite_snoozed_until';
const snoozed = () => {
  try { return Number(localStorage.getItem(SNOOZE_KEY)) > Date.now(); } catch { return false; }
};

export default function PushInvite() {
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    syncPushSubscription().then(setState).catch(() => setState(null));
  }, []);

  if (state !== 'ask' || snoozed()) return null;

  const activate = async () => {
    setBusy(true);
    setError(null);
    try { await enablePush(); setState('on'); } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  const later = () => {
    try { localStorage.setItem(SNOOZE_KEY, String(Date.now() + 30 * 86400000)); } catch { /* sin storage */ }
    setState('snoozed');
  };

  return (
    <div className="flex flex-wrap items-center gap-3 p-3 rounded border border-teal-200 bg-teal-50 text-sm text-teal-900 dark:border-teal-900 dark:bg-teal-950/40 dark:text-teal-100">
      <BellAlertIcon className="w-5 h-5 shrink-0" />
      <p className="flex-1 min-w-[12rem]">
        <span className="font-semibold">¿Te aviso con la sesión de cada día?</span>{' '}
        Por la mañana, lo que toca; al correr, cómo te ha ido.
        {error && <span className="block text-xs text-rose-600 dark:text-rose-300">{error}</span>}
      </p>
      <div className="flex gap-2">
        <button type="button" onClick={activate} disabled={busy} className="h-8 px-3 rounded bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer">
          {busy ? 'Activando…' : 'Activar'}
        </button>
        <button type="button" onClick={later} className="h-8 px-3 rounded text-xs font-semibold text-teal-800 hover:underline dark:text-teal-200 cursor-pointer">
          Ahora no
        </button>
      </div>
    </div>
  );
}
