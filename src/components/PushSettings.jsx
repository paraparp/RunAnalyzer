// Tarjeta "Avisos" de Conexiones: activar las notificaciones push en este
// dispositivo y mandar una de prueba (lib/pushClient).
import { useEffect, useState } from 'react';
import { BellAlertIcon, CheckCircleIcon } from '@heroicons/react/24/outline';
import { currentSubscription, disablePush, enablePush, pushSupported, sendTestPush } from '../lib/pushClient';

export default function PushSettings({ SectionCard }) {
  const supported = pushSupported();
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);

  useEffect(() => {
    if (!supported) return;
    currentSubscription().then((s) => setOn(!!s)).catch(() => {});
  }, [supported]);

  const run = (fn) => async () => {
    setBusy(true);
    setMsg(null);
    try { await fn(); } catch (e) { setMsg({ error: true, text: e.message }); } finally { setBusy(false); }
  };
  const toggle = run(async () => {
    if (on) { await disablePush(); setOn(false); return; }
    await enablePush();
    setOn(true);
    setMsg({ text: 'Activados en este dispositivo.' });
  });
  const test = run(async () => {
    const r = await sendTestPush();
    setMsg({ text: r.sent ? `Enviada a ${r.sent} ${r.sent === 1 ? 'dispositivo' : 'dispositivos'}.` : 'No hay dispositivos suscritos.' });
  });

  return (
    <SectionCard
      icon={BellAlertIcon}
      tint="bg-teal-50 dark:bg-teal-400/10 text-teal-600 dark:text-teal-300"
      title="Avisos"
      subtitle="La sesión de hoy por la mañana y su revisión en cuanto la corres"
      right={on ? (
        <span className="flex items-center gap-1.5 text-xs font-semibold text-emerald-600 dark:text-emerald-300">
          <CheckCircleIcon className="w-4 h-4" /> Activados
        </span>
      ) : null}
    >
      {!supported ? (
        <p className="text-sm text-slate-500 dark:text-white/55">
          Este navegador no admite notificaciones. En iPhone, instala la app en la pantalla de inicio
          (Compartir → Añadir a pantalla de inicio) y actívalas desde ahí.
        </p>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-slate-500 dark:text-white/55">
            Se comprueban con cada sincronización automática (cada 30 min): un aviso por la mañana con
            lo que toca según tu plan y otro con el veredicto cuando aparece la carrera del día.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button" onClick={toggle} disabled={busy}
              className={`h-8 px-3 rounded-lg text-xs font-semibold transition-colors disabled:opacity-50 ${on
                ? 'border border-slate-200 dark:border-white/15 text-slate-700 dark:text-white/80 hover:bg-slate-50 dark:hover:bg-white/10'
                : 'bg-teal-600 hover:bg-teal-700 text-white'}`}
            >
              {on ? 'Desactivar en este dispositivo' : 'Activar avisos'}
            </button>
            {on && (
              <button
                type="button" onClick={test} disabled={busy}
                className="h-8 px-3 rounded-lg border border-slate-200 dark:border-white/15 text-xs font-semibold text-slate-700 dark:text-white/80 hover:bg-slate-50 dark:hover:bg-white/10 disabled:opacity-50"
              >
                Enviar una de prueba
              </button>
            )}
          </div>
          {msg && <p className={`text-xs ${msg.error ? 'text-rose-600 dark:text-rose-300' : 'text-emerald-600 dark:text-emerald-300'}`}>{msg.text}</p>}
        </div>
      )}
    </SectionCard>
  );
}
