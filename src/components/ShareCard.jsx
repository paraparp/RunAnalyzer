// Tarjeta para compartir una sesión: recorrido, cifras y la lectura de la sesión
// en una imagen PNG (html-to-image), lista para Instagram o WhatsApp. En el móvil
// usa el menú nativo de compartir; en escritorio, la descarga.
import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ShareIcon, XMarkIcon, ArrowDownTrayIcon } from '@heroicons/react/24/outline';
import { RouteShape } from './TodayVisuals';
import { formatDuration, formatPaceFromSpeed } from '../lib/timeFormat';

const FONT = "'Plus Jakarta Sans', Inter, system-ui, -apple-system, 'Segoe UI', sans-serif";

function Card({ cardRef, activity, polyline, dateLabel, verdict }) {
  const stats = [
    ['Distancia', `${(activity.distance / 1000).toFixed(2).replace('.', ',')}`, 'km'],
    ['Tiempo', formatDuration(activity.moving_time), ''],
    ['Ritmo', formatPaceFromSpeed(activity.average_speed), '/km'],
    ['FC media', activity.average_heartrate ? Math.round(activity.average_heartrate) : '—', activity.average_heartrate ? 'ppm' : ''],
    ['Desnivel', `+${Math.round(activity.total_elevation_gain || 0)}`, 'm'],
  ];
  return (
    <div
      ref={cardRef}
      style={{ fontFamily: FONT, width: 540, height: 675 }}
      className="relative overflow-hidden flex flex-col p-8 text-white bg-[#07090d] bg-gradient-to-br from-teal-400/25 via-[#07090d] to-orange-400/20"
    >
      <p className="text-xs font-bold uppercase tracking-widest text-teal-300 first-letter:uppercase">{dateLabel}</p>
      <h2 className="mt-1 text-3xl font-black leading-tight line-clamp-2">{activity.name}</h2>
      <div className="flex-1 flex items-center justify-center py-4">
        <RouteShape encoded={polyline} className="w-72 h-72 !bg-white/[0.04]" />
      </div>
      <div className="grid grid-cols-3 gap-x-4 gap-y-3">
        {stats.map(([label, value, unit]) => (
          <div key={label}>
            <p className="text-[11px] font-bold uppercase text-white/50">{label}</p>
            <p className="text-2xl font-black tabular-nums leading-tight">{value}<span className="text-sm font-semibold text-white/60 ml-1">{unit}</span></p>
          </div>
        ))}
      </div>
      {verdict && <p className="mt-4 text-sm leading-snug text-white/80 line-clamp-3">{verdict}</p>}
      <p className="mt-4 text-xs font-bold text-white/40">RunAnalyzer</p>
    </div>
  );
}

export default function ShareCardButton({ activity, polyline, dateLabel, verdict, className = '' }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const cardRef = useRef(null);

  const share = async () => {
    setBusy(true);
    setError(null);
    try {
      // html-to-image solo hace falta al compartir: fuera del bundle de la sesión.
      const { toBlob } = await import('html-to-image');
      // Las fuentes de Google no se pueden incrustar (CORS): se usa la del sistema.
      const blob = await toBlob(cardRef.current, { pixelRatio: 2, skipFonts: true, cacheBust: true });
      if (!blob) throw new Error('No se pudo generar la imagen.');
      const file = new File([blob], `${activity.name.replace(/[^\w\d-]+/g, '_').slice(0, 40) || 'sesion'}.png`, { type: 'image/png' });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: activity.name });
      } else {
        const url = URL.createObjectURL(blob);
        const a = Object.assign(document.createElement('a'), { href: url, download: file.name });
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
      }
    } catch (e) {
      if (e?.name !== 'AbortError') setError(e.message || 'No se pudo compartir.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`inline-flex items-center gap-1.5 h-8 px-3 rounded border border-slate-200 dark:border-white/10 text-xs font-semibold text-slate-600 dark:text-white/75 hover:border-teal-500 hover:text-teal-600 dark:hover:text-teal-300 transition-colors shrink-0 cursor-pointer ${className}`}
      >
        <ShareIcon className="w-3.5 h-3.5" aria-hidden="true" /> Compartir
      </button>
      {open && createPortal(
        <div role="dialog" aria-modal="true" aria-label="Compartir sesión" className="fixed inset-0 z-[2000] bg-black/70 flex items-center justify-center p-4" onClick={() => setOpen(false)}>
          <div className="flex flex-col items-center gap-3 max-h-full overflow-auto" onClick={(e) => e.stopPropagation()}>
            <div className="origin-top scale-[0.62] sm:scale-75 -mb-[256px] sm:-mb-[169px] rounded-lg overflow-hidden shadow-2xl">
              <Card cardRef={cardRef} activity={activity} polyline={polyline} dateLabel={dateLabel} verdict={verdict} />
            </div>
            <div className="flex gap-2">
              <button type="button" onClick={share} disabled={busy} className="inline-flex items-center gap-1.5 h-9 px-4 rounded bg-teal-500 hover:bg-teal-400 text-slate-950 text-sm font-bold disabled:opacity-50 cursor-pointer">
                {navigator.canShare ? <ShareIcon className="w-4 h-4" /> : <ArrowDownTrayIcon className="w-4 h-4" />}
                {busy ? 'Generando…' : navigator.canShare ? 'Compartir imagen' : 'Descargar imagen'}
              </button>
              <button type="button" onClick={() => setOpen(false)} className="inline-flex items-center gap-1 h-9 px-3 rounded bg-white/10 text-white text-sm font-semibold hover:bg-white/20 cursor-pointer">
                <XMarkIcon className="w-4 h-4" /> Cerrar
              </button>
            </div>
            {error && <p className="text-xs text-rose-300">{error}</p>}
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
