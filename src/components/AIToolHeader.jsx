import { SparklesIcon } from '@heroicons/react/24/outline';

// Cabecera común de las herramientas IA (Coach, Predictor, Q&A) — mismo
// lenguaje visual que el módulo Coach IA del dashboard: banda kinetic-gradient,
// tile azul con icono y controles alineados a la derecha.
const AIToolHeader = ({ icon: Icon = SparklesIcon, title, subtitle, children }) => (
  <div className="card rounded-lg relative overflow-hidden shrink-0">
        <div className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
      <div className="flex items-center gap-2.5 min-w-0">
        <div className="bg-[#f4f5f8] dark:bg-white/[0.05] text-[#62666d] dark:text-[#8a8f98] flex items-center justify-center w-9 h-9 rounded-md shrink-0">
          <Icon className="w-5 h-5" />
        </div>
        <div className="min-w-0">
          <p className="text-sm font-semibold tracking-tight text-slate-800 dark:text-white leading-tight truncate">{title}</p>
          {subtitle && <p className="text-xs text-slate-500 dark:text-white/55 font-semibold mt-0.5 truncate">{subtitle}</p>}
        </div>
      </div>
      {children && <div className="flex flex-wrap items-center gap-2 shrink-0">{children}</div>}
    </div>
  </div>
);

export default AIToolHeader;
