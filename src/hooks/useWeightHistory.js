import { useQuery } from '@tanstack/react-query';
import { fetchWeightHistory } from '../services/garminWorkouts';
import { qk } from '../lib/queryClient';

/**
 * Historial de peso de la báscula de Garmin (llamada en vivo). Cacheado por rango
 * de días: volver a la pestaña o cambiar a un rango ya visto no repite la llamada.
 *
 * @param {number}  days
 * @param {object}  [opts]
 * @param {boolean} [opts.enabled=true]
 * @returns {{ weights: Array|undefined, error: Error|null, isPending: boolean }}
 *   `weights` es `undefined` mientras no hay respuesta para ESTE rango.
 */
export default function useWeightHistory(days, { enabled = true } = {}) {
  const { data, error, isPending } = useQuery({
    queryKey: qk.weight(days),
    queryFn: ({ signal }) => fetchWeightHistory({ days, signal }).then((d) => d.weights || []),
    enabled,
  });
  return { weights: data, error, isPending: enabled && isPending };
}
