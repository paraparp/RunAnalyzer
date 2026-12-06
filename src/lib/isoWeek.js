// ── Semana ISO-8601 ─────────────────────────────────────────────────────────
// Cinco componentes agrupaban por semana con su propia copia del cálculo. Todas
// arrancaban la semana en lunes —el `(day + 6) % 7` se repetía literal en las
// cinco—, así que lo que divergía no era la convención sino la FORMA del
// resultado: unas devolvían la clave "2026-W12", otra el Date del lunes, otra el
// string "YYYY-MM-DD" y otra el par {year, week}. Aquí el cálculo se hace una
// vez y se expone en las cuatro formas.
//
// ISO-8601: la semana empieza en lunes y la semana 1 es la que contiene el 4 de
// enero. Todo se calcula en hora LOCAL, que es el calendario que ve el atleta.
// El cálculo lo hace date-fns (getISOWeek, startOfISOWeek…), también en local.
import { format, getISOWeek, getISOWeekYear, setISOWeek, startOfISOWeek } from 'date-fns';

/**
 * Parseo LOCAL de la entrada. Un string "YYYY-MM-DD" —la forma que devuelven
 * `dayKey` y `activityDayKey`, que es como llegan aquí las claves de día— lo
 * interpreta `new Date()` como medianoche UTC, así que al oeste de Greenwich la
 * semana se calculaba sobre el día ANTERIOR. Se construye a mano en local.
 */
function toLocalDate(value) {
  if (value instanceof Date) return new Date(value);
  const m = typeof value === 'string' && value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(value);
}

/** Lunes 00:00 (hora local) de la semana que contiene `date`. */
export function weekStartDate(date) {
  return startOfISOWeek(toLocalDate(date));
}

/** { year, week } ISO de una fecha. */
export function isoWeek(date) {
  const d = toLocalDate(date);
  return { year: getISOWeekYear(d), week: getISOWeek(d) };
}

/** Clave ordenable "YYYY-Www" (p. ej. "2026-W12"). */
export function isoWeekKey(date) {
  const { year, week } = isoWeek(date);
  return `${year}-W${String(week).padStart(2, '0')}`;
}

/** Lunes de una semana ISO dada, a partir de { year, week }. */
export function weekStartFromIso(year, week) {
  // El 4 de enero siempre cae en la semana 1 de su año ISO.
  return startOfISOWeek(setISOWeek(new Date(year, 0, 4), week));
}

/**
 * Lunes de la semana como "YYYY-MM-DD" en hora LOCAL.
 *
 * Deliberadamente NO usa toISOString(): esa convierte a UTC, y para husos al este
 * de Greenwich (España incluida) la medianoche local del lunes cae el domingo en
 * UTC, así que la clave salía fechada un día antes.
 */
export function weekStartKey(date) {
  return format(weekStartDate(date), 'yyyy-MM-dd');
}
