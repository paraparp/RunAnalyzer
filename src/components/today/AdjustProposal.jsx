// Propuesta de reajuste de hoy (lib/sessionAdjust): motivos y acciones. No toca
// nada hasta que el atleta pulsa una; "Mantener" la descarta por hoy.
const WEEKDAY = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const dayName = (iso) => WEEKDAY[new Date(iso + 'T12:00:00').getDay()];

const REASON_ICON = { pain: 'healing', readiness: 'battery_alert', heat: 'device_thermostat' };

function optionLabel(o) {
  if (o.action === 'move') {
    return `Mover al ${dayName(o.date)}${o.swapWith ? ` y traer «${o.swapWith.type}» a hoy` : ''}`;
  }
  if (o.action === 'rest') return 'Descansar hoy';
  return 'Cambiar por regenerativo';
}

export function AdjustNotice({ notice }) {
  if (!notice) return null;
  return (
    <p className="p-3 rounded bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 dark:bg-emerald-950/40 dark:border-emerald-900 dark:text-emerald-200">
      {notice.action === 'move'
        ? `Sesión movida al ${dayName(notice.date)}${notice.swapped ? ', y su rodaje suave pasa a hoy' : ''}.`
        : 'Hoy queda como descanso en tu plan.'}
      {notice.onWatch && ' Ya estaba en el reloj: vuelve a enviarla desde el plan.'}
    </p>
  );
}

export default function AdjustProposal({ proposal, onAccept, onDismiss }) {
  if (!proposal) return null;
  const [primary, ...rest] = proposal.options;
  return (
    <div className="p-3 rounded bg-amber-50 border border-amber-200 text-xs text-amber-900 dark:bg-amber-950/40 dark:border-amber-900 dark:text-amber-200 flex flex-col gap-2">
      <p className="font-medium text-sm">Propuesta para hoy</p>
      <ul className="space-y-1">
        {proposal.reasons.map((r) => (
          <li key={r.key} className="flex items-start gap-1.5">
            <span className="material-symbols-outlined text-[16px] leading-none mt-px">{REASON_ICON[r.key]}</span>
            <span><span className="font-semibold">{r.label}</span>{r.detail ? `: ${r.detail}` : ''}.</span>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2 pt-1">
        <button
          type="button"
          onClick={() => onAccept(primary)}
          className="px-2.5 py-1 rounded bg-amber-600 text-white font-semibold hover:bg-amber-700 cursor-pointer"
        >
          {optionLabel(primary)}
        </button>
        {rest.map((o) => (
          <button
            key={o.action}
            type="button"
            onClick={() => onAccept(o)}
            className="px-2.5 py-1 rounded border border-amber-300 bg-white font-semibold hover:bg-amber-100 dark:bg-transparent dark:hover:bg-amber-900/40 cursor-pointer"
          >
            {optionLabel(o)}
          </button>
        ))}
        <button
          type="button"
          onClick={onDismiss}
          className="px-2.5 py-1 rounded font-semibold text-amber-800 hover:underline dark:text-amber-300 cursor-pointer"
        >
          Mantener la sesión
        </button>
      </div>
    </div>
  );
}
