import { useQuery } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { qk } from '../lib/queryClient';

// ============================================================================
// ¿El usuario actual es admin?
//
// La respuesta la da el servidor (RPC `is_admin()`, que solo mira auth.uid()):
// ni el email ni una lista de admins viajan en el bundle. Y aunque alguien
// forzase este hook a `true` desde la consola, solo vería el enlace: /api/admin
// revalida el rol en cada request.
//
// El rol no cambia en una sesión: se pregunta una vez y queda en la cache de
// queries hasta el logout (App hace `queryClient.clear()`).
// ============================================================================
export default function useIsAdmin() {
  const { data } = useQuery({
    queryKey: qk.isAdmin(),
    queryFn: async () => {
      const { data: isAdmin, error } = await supabase.rpc('is_admin');
      if (error) throw error;
      return isAdmin === true;
    },
    staleTime: Infinity,
    retry: false,
  });
  return data === true;
}
