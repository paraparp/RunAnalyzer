// Importar actividades .fit de cualquier reloj (lib/fitImport): se arrastran o se
// eligen, se convierten a la forma de una actividad de Strava y la app las trata
// igual que las demás. El SDK de Garmin se carga solo al importar.
import { useEffect, useState } from 'react';
import { ArrowUpTrayIcon, DocumentArrowUpIcon, TrashIcon } from '@heroicons/react/24/outline';
import { deleteFitImport, readFitImports, saveFitImports, FIT_IMPORTS_EVENT } from '../lib/fitImportStore';
import { formatDuration } from '../lib/timeFormat';

export default function FitImport({ SectionCard }) {
  const [imports, setImports] = useState(readFitImports);
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const [report, setReport] = useState(null);

  useEffect(() => {
    const reload = () => setImports(readFitImports());
    window.addEventListener(FIT_IMPORTS_EVENT, reload);
    return () => window.removeEventListener(FIT_IMPORTS_EVENT, reload);
  }, []);

  const importFiles = async (files) => {
    const list = [...files].filter((f) => /\.fit$/i.test(f.name));
    if (!list.length) { setReport({ error: true, text: 'Elige archivos .fit.' }); return; }
    setBusy(true);
    setReport(null);
    const { parseFitActivity } = await import('../lib/fitImport');
    const ok = [];
    const failed = [];
    for (const f of list) {
      try {
        ok.push(parseFitActivity(new Uint8Array(await f.arrayBuffer())));
      } catch (e) {
        failed.push(`${f.name}: ${e.message}`);
      }
    }
    const added = ok.length ? saveFitImports(ok) : 0;
    setBusy(false);
    setReport({
      error: !ok.length,
      text: [
        ok.length ? `${ok.length} importada${ok.length === 1 ? '' : 's'}${added < ok.length ? ` (${ok.length - added} ya estaban, actualizadas)` : ''}.` : null,
        ...failed,
      ].filter(Boolean).join(' '),
    });
  };

  return (
    <SectionCard
      icon={DocumentArrowUpIcon}
      tint="bg-indigo-50 dark:bg-indigo-400/10 text-indigo-600 dark:text-indigo-300"
      title="Importar .fit"
      subtitle="Actividades de cualquier reloj (Garmin, Coros, Suunto, Polar, Wahoo…)"
    >
      <label
        onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => { e.preventDefault(); setDrag(false); importFiles(e.dataTransfer.files); }}
        className={`flex flex-col items-center justify-center gap-1.5 p-6 rounded-xl border-2 border-dashed cursor-pointer text-sm transition-colors ${drag
          ? 'border-indigo-400 bg-indigo-50 dark:bg-indigo-400/10'
          : 'border-slate-200 dark:border-white/15 hover:border-indigo-300'}`}
      >
        <ArrowUpTrayIcon className="w-6 h-6 text-slate-400" />
        <span className="font-semibold text-slate-700 dark:text-white/80">{busy ? 'Importando…' : 'Arrastra aquí tus .fit o pulsa para elegirlos'}</span>
        <span className="text-xs text-slate-500 dark:text-white/55">Si la misma salida también está en Strava, se usa la de Strava.</span>
        <input type="file" accept=".fit" multiple className="sr-only" disabled={busy} onChange={(e) => { importFiles(e.target.files); e.target.value = ''; }} />
      </label>
      {report && <p className={`text-xs ${report.error ? 'text-rose-600 dark:text-rose-300' : 'text-emerald-600 dark:text-emerald-300'}`}>{report.text}</p>}
      {imports.length > 0 && (
        <ul className="divide-y divide-slate-100 dark:divide-white/10 text-sm">
          {imports.slice(0, 20).map((a) => (
            <li key={a.id} className="flex items-center justify-between gap-3 py-2">
              <span className="min-w-0">
                <span className="font-semibold text-slate-800 dark:text-white">{a.name}</span>
                <span className="block text-xs text-slate-500 dark:text-white/55 tabular-nums">
                  {new Date(a.start_date).toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric' })} · {(a.distance / 1000).toFixed(2).replace('.', ',')} km · {formatDuration(a.moving_time)}{a.device_name ? ` · ${a.device_name}` : ''}
                </span>
              </span>
              <button type="button" onClick={() => deleteFitImport(a.id)} title="Quitar esta actividad importada"
                className="p-1.5 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-400/10 cursor-pointer">
                <TrashIcon className="w-4 h-4" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}
