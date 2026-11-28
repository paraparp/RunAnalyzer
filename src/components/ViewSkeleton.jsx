import { useTranslation } from 'react-i18next';
import Logo from './Logo';

const BLOCK = 'skeleton-shimmer rounded-md bg-slate-900/[0.06] dark:bg-white/[0.06]';

/**
 * Esqueleto de una vista mientras baja su chunk (todas las secundarias son lazy).
 * Tiene la forma típica de una vista —título, fila de cifras, gráfico— para que el
 * contenido no "salte" al llegar. Aparece con un pequeño retardo (`skeleton-delay`)
 * para no parpadear cuando el chunk ya está en caché.
 */
export default function ViewSkeleton() {
  const { t } = useTranslation();
  return (
    <div
      role="status"
      aria-label={t('common.loading', 'Cargando…')}
      className="skeleton-delay space-y-6"
    >
      <div className="space-y-2">
        <div className={`${BLOCK} h-6 w-48`} />
        <div className={`${BLOCK} h-4 w-72 max-w-full`} />
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[0, 1, 2, 3].map((i) => <div key={i} className={`${BLOCK} h-24`} />)}
      </div>
      <div className={`${BLOCK} h-72`} />
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className={`${BLOCK} h-48`} />
        <div className={`${BLOCK} h-48`} />
      </div>
    </div>
  );
}

/** Pantalla completa de arranque: sesión resolviéndose o datos hidratándose. */
export function AppSplash({ label }) {
  return (
    <div role="status" aria-live="polite" className="splash-in min-h-screen flex items-center justify-center bg-bg">
      <div className="flex flex-col items-center">
        <Logo className="w-11 h-11 rounded-lg shadow-sm" />
        <div className="mt-6 h-[3px] w-40 overflow-hidden rounded-full bg-slate-900/[0.08] dark:bg-white/[0.08]">
          <div className="splash-bar h-full w-2/5 rounded-full bg-blue-500" />
        </div>
        {label && (
          <span className="mt-4 text-xs font-medium tracking-wide text-slate-500 dark:text-white/50">{label}</span>
        )}
      </div>
    </div>
  );
}
