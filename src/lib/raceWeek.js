// ============================================================================
// raceWeek — la semana de la carrera objetivo.
//
// Desde 7 días antes de la carrera principal, la portada pasa a modo carrera:
// cuenta atrás, el tiempo previsto a la hora de salida, el plan de ritmo, la
// puesta a punto de lo que queda y una lista de comprobación. Aquí va lo puro:
// en qué fase se está, qué toca hacer cada día que queda y qué hay que llevar.
// El tiempo y el ritmo los calcula lib/raceStrategy (los mismos que la vista de
// estrategia de la carrera).
// ============================================================================

/** Días de calendario local de `now` a 'YYYY-MM-DD' (negativo si ya pasó). */
export function daysTo(dateStr, now = new Date()) {
  const d = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(d.getTime())) return null;
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  return Math.round((d.getTime() - today.getTime()) / 86400000);
}

/** Días antes de la carrera desde los que se enseña el modo carrera. */
export const RACE_WEEK_DAYS = 7;

/** Fase de la semana de carrera, o null si no toca: 'week' | 'eve' | 'day'. */
export function raceWeekPhase(race, now = new Date()) {
  if (!race?.date) return null;
  const d = daysTo(race.date, now);
  if (d == null || d < 0 || d > RACE_WEEK_DAYS) return null;
  return { daysLeft: d, phase: d === 0 ? 'day' : d === 1 ? 'eve' : 'week' };
}

const LONG = new Set(['21k', '42k']);

/**
 * Qué hacer con lo que queda: pautas de puesta a punto según los días que faltan
 * y la distancia. Criterio estándar de taper: se mantiene la intensidad con poco
 * volumen y no se mete nada nuevo.
 */
export function taperAdvice(daysLeft, distance) {
  const long = LONG.has(distance);
  if (daysLeft === 0) {
    return [
      'Desayuno ya probado 2-4 h antes de la salida.',
      'Calienta 10-15 min suaves con 3-4 progresiones cortas.',
      'Sal a tu ritmo objetivo, no al del grupo: los primeros km mandan en el final.',
    ];
  }
  if (daysLeft === 1) {
    return [
      'Descanso o 15-20 min muy suaves con 3-4 progresiones de 20 s.',
      long ? 'Carga de hidratos: 8-10 g por kg repartidos en el día, sin probar nada nuevo.' : 'Cena normal, rica en hidratos, sin experimentos.',
      'Deja preparado todo lo de la lista y mira la hora de salida y cómo llegar.',
    ];
  }
  const out = [
    'Baja el volumen un 40-60 % respecto a tu semana normal, pero mantén algo de ritmo de carrera.',
    `Un último toque a ritmo objetivo: ${long ? '3-5 km' : '2-3 km'} dentro de un rodaje suave, a ${daysLeft >= 4 ? 'mitad de semana' : 'no más tarde de 3 días antes'}.`,
    'Duerme más que de costumbre: el sueño de las dos noches anteriores es el que cuenta.',
  ];
  if (long && daysLeft <= 3) out.push('Empieza a subir los hidratos (2-3 días antes) y bebe con regularidad.');
  return out;
}

/** Lista de comprobación para el día de la carrera: `[{ id, label }]`. */
export function raceChecklist({ distance, hot = false, gels = 0 } = {}) {
  return [
    { id: 'bib', label: 'Dorsal e imperdibles (o chip)' },
    { id: 'shoes', label: 'Zapatillas probadas en una tirada larga' },
    { id: 'kit', label: 'Ropa ya usada en entrenamiento, sin estrenar nada' },
    { id: 'watch', label: 'Reloj cargado y entreno de carrera enviado' },
    gels > 0 || LONG.has(distance) ? { id: 'gels', label: gels > 0 ? `${gels} geles y su pauta de tomas` : 'Geles y su pauta de tomas' } : null,
    { id: 'breakfast', label: 'Desayuno de siempre preparado' },
    hot ? { id: 'heat', label: 'Gorra, crema solar y agua extra para el calor' } : { id: 'layer', label: 'Una capa para la espera de la salida' },
    { id: 'route', label: 'Hora de salida, cómo llegar y dónde dejar la bolsa' },
  ].filter(Boolean);
}

/**
 * Resumen del plan de ritmo para la portada: primera y segunda mitad y el km más
 * duro. `plan` es el de lib/raceStrategy.pacePlan.
 */
export function pacingSummary(plan) {
  if (!plan?.kms?.length) return null;
  const half = Math.ceil(plan.kms.length / 2);
  const pace = (ks) => {
    const d = ks.reduce((s, k) => s + k.length_m, 0);
    const t = ks.reduce((s, k) => s + k.split_s, 0);
    return d > 0 ? Math.round(t / (d / 1000)) : null;
  };
  const hardest = plan.kms.reduce((a, k) => (k.pace_s > a.pace_s ? k : a), plan.kms[0]);
  return {
    firstHalfPace: pace(plan.kms.slice(0, half)),
    secondHalfPace: pace(plan.kms.slice(half)),
    hardest: { km: hardest.km, pace_s: hardest.pace_s, grade_pct: hardest.grade_pct },
  };
}
