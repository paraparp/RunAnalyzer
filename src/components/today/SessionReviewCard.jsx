// Revisión de la sesión de hoy (lib/sessionReview): planificado → hecho, con su
// veredicto, la FC frente a lo esperado y el efecto en la semana.
import { DetailLink } from '../TodayVisuals';
import { fmtDec } from './todayTheme';

const VERDICTS = {
  done:  { label: 'Cumplida', icon: 'task_alt', cls: 'bg-emerald-50 border-emerald-200 text-emerald-900 dark:bg-emerald-950/40 dark:border-emerald-900 dark:text-emerald-200', pill: 'bg-emerald-600 text-white' },
  over:  { label: 'Te pasaste', icon: 'trending_up', cls: 'bg-amber-50 border-amber-200 text-amber-900 dark:bg-amber-950/40 dark:border-amber-900 dark:text-amber-200', pill: 'bg-amber-500 text-white' },
  short: { label: 'Corta', icon: 'trending_down', cls: 'bg-sky-50 border-sky-200 text-sky-900 dark:bg-sky-950/40 dark:border-sky-900 dark:text-sky-200', pill: 'bg-sky-600 text-white' },
};

const rangeText = (r) => (r.lo != null && r.hi != null ? `${r.lo}–${r.hi}` : r.hi != null ? `< ${r.hi}` : `> ${r.lo}`);

function plannedText(p) {
  const vol = p.distanceKm ? `${fmtDec(p.distanceKm)} km` : p.durationMin ? `${Math.round(p.durationMin)} min` : null;
  return [p.type, vol].filter(Boolean).join(' · ');
}

function hrText(review) {
  const { hrRange, hrDelta, actual } = review;
  if (!hrRange || hrDelta == null) return actual.avgHr != null ? `FC media ${actual.avgHr} ppm` : null;
  if (hrDelta === 0) return `FC ${actual.avgHr} ppm, en el rango esperado (${rangeText(hrRange)})`;
  // Por debajo del rango en una sesión continua no es un fallo: se dice sin alarma.
  if (hrDelta < 0) return `FC ${actual.avgHr} ppm, ${Math.abs(hrDelta)} por debajo del rango (${rangeText(hrRange)}): suave de verdad`;
  return `FC +${hrDelta} ppm sobre lo esperado (${rangeText(hrRange)})`;
}

export default function SessionReviewCard({ review, effect, advice, onNavigate }) {
  if (!review) return null;
  const v = VERDICTS[review.verdict];
  const done = review.basis === 'time' ? `${review.actual.movingMin} min` : `${fmtDec(review.actual.distanceKm)} km`;
  const hr = hrText(review);
  return (
    <div className={`p-3 rounded border text-xs flex flex-col gap-2 ${v.cls}`}>
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 font-medium text-sm">
          <span className="material-symbols-outlined text-[18px]">{v.icon}</span>
          Revisión de hoy
        </span>
        <span className={`px-2 py-0.5 rounded text-[11px] font-medium ${v.pill}`}>{v.label}</span>
      </div>

      <p className="text-sm">
        <span className="opacity-70">Planificado</span> <span className="font-semibold">{plannedText(review.planned) || 'sesión'}</span>
        {' → '}<span className="opacity-70">hecho</span> <span className="font-medium tabular-nums">{done}</span>
        {review.ratio != null && <span className="opacity-70 tabular-nums"> ({Math.round(review.ratio * 100)} %)</span>}
      </p>

      <ul className="space-y-0.5 tabular-nums">
        {hr && <li>{hr}</li>}
        {review.kmAbove > 0 && <li>{fmtDec(review.kmAbove)} de {fmtDec(review.splitKm)} km por encima del rango</li>}
        {effect && (
          <li>
            Semana: {fmtDec(effect.actualKm)} de {fmtDec(effect.plannedKm)} km
            {effect.plannedToDateKm > 0 && ` (${effect.deltaKm >= 0 ? '+' : '−'}${fmtDec(Math.abs(effect.deltaKm))} km frente a lo previsto hasta hoy)`}
            {effect.remainingSessions > 0 && (effect.remainingSessions === 1
              ? `. Queda 1 sesión, ${fmtDec(effect.remainingKm)} km.`
              : `. Quedan ${effect.remainingSessions} sesiones, ${fmtDec(effect.remainingKm)} km.`)}
          </li>
        )}
      </ul>

      {advice && <p className="font-semibold">{advice}</p>}

      {review.actual.activityId && (
        <div className="flex justify-end">
          <DetailLink onClick={() => onNavigate(`activity/${review.actual.activityId}`)}>Ver la sesión</DetailLink>
        </div>
      )}
    </div>
  );
}
