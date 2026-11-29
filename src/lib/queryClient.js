// TanStack Query: cache y reintentos de las llamadas EN VIVO (Garmin, Open-Meteo,
// Supabase RPC). Los datos de entrenamiento NO pasan por aquí: son local-first
// (cloudStorage / garminHealthStore / IndexedDB) con su propio sync y eventos.
import { QueryClient } from '@tanstack/react-query';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Garmin y el tiempo no cambian de un minuto a otro: 5 min sin repetir la llamada.
      staleTime: 5 * 60 * 1000,
      gcTime: 30 * 60 * 1000,
      // Un reintento: Garmin falla a ratos, pero tres reintentos con backoff alargan
      // demasiado un error de verdad (sin báscula, sin sesión).
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

/** Claves de query centralizadas: así se invalidan sin repetir strings. */
export const qk = {
  isAdmin: () => ['is-admin'],
  weight: (days) => ['garmin', 'weight', days],
  lactate: () => ['garmin', 'lactate'],
  admin: () => ['admin'],
  forecast: (locKey) => ['forecast', locKey],
  placeName: (locKey) => ['place-name', locKey],
};
