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
    <div className="card rounded-lg flex flex-wrap items-center gap-3 px-4 py-2.5 text-[13px]">
      <BellAlertIcon className="w-4 h-4 shrink-0 text-brand-600 dark:text-brand-300" />
      <p className="flex-1 min-w-[12rem] text-[#62666d] dark:text-[#8a8f98]">
        <span className="font-medium text-[#1b1c1f] dark:text-[#f7f8f8]">¿Te aviso con la sesión de cada día?</span>{' '}
        Por la mañana, lo que toca; al correr, cómo te ha ido.
        {error && <span className="block text-xs text-rose-600 dark:text-rose-300">{error}</span>}
      </p>
      <div className="flex gap-1">
        <button type="button" onClick={later} className="btn-ghost">
          Ahora no
        </button>
        <button type="button" onClick={activate} disabled={busy} className="btn">
          {busy ? 'Activando…' : 'Activar'}
        </button>
      </div>
    </div>
  );
}
