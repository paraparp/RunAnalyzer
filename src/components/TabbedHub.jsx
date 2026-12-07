import { useState } from 'react';
import { useTranslation } from 'react-i18next';

const readTab = (key) => {
  try { return key ? localStorage.getItem(`hubTab:${key}`) : null; } catch { return null; }
};
const writeTab = (key, id) => {
  try { if (key) localStorage.setItem(`hubTab:${key}`, id); } catch { /* sin storage: no se recuerda */ }
};

/**
 * Shell de tabs compartido por los hubs de secciones (motor aeróbico, salud
 * cardiaca). Antes FitnessHub y HealthHub eran el mismo componente copiado, con
 * las etiquetas hardcodeadas en español pese a que el resto de la navegación sí
 * estaba traducida.
 *
 * @param {{id: string, labelKey: string, label: string, icon?: React.ComponentType, render: () => JSX.Element}[]} tabs
 *   `labelKey` es la clave i18n y `label` el texto español de respaldo. `render`
 *   es una función para que solo se monte el panel activo, como antes.
 * @param {string} [initial] id de la pestaña con la que abrir (p. ej. desde un
 *   enlace profundo); si es válido manda sobre la recordada. Si no, la recordada
 *   o la primera.
 * @param {string} [storageKey] si se da, recuerda la última pestaña abierta.
 */
const TabbedHub = ({ tabs, initial, storageKey }) => {
  const { t } = useTranslation();
  const [tab, setTab] = useState(() => {
    if (tabs.some((x) => x.id === initial)) return initial;
    const saved = readTab(storageKey);
    return tabs.some((x) => x.id === saved) ? saved : tabs[0]?.id;
  });
  const active = tabs.find((x) => x.id === tab) ?? tabs[0];
  const select = (id) => { setTab(id); writeTab(storageKey, id); };

  return (
    <div className="space-y-4">
      <div
        role="tablist"
        className="flex gap-0.5 p-0.5 rounded-md border border-[#e6e7ea] dark:border-[#23252a] bg-[#f7f8f8] dark:bg-[#0f1011] overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {tabs.map(({ id, labelKey, label, icon: Icon }) => {
          const on = tab === id;
          return (
            <button
              key={id}
              role="tab"
              aria-selected={on}
              onClick={() => select(id)}
              className={`flex-1 min-w-max flex items-center justify-center gap-1.5 h-7 px-3 text-[13px] font-medium rounded-[5px] whitespace-nowrap transition-colors ${
                on ? 'bg-white text-[#1b1c1f] shadow-[0_1px_2px_rgba(0,0,0,0.06)] dark:bg-[#232427] dark:text-[#f7f8f8] dark:shadow-none' : 'text-[#8a8f98] hover:text-[#1b1c1f] dark:hover:text-[#f7f8f8]'
              }`}
            >
              {Icon && <Icon className={`w-4 h-4 shrink-0 ${on ? 'text-[#62666d] dark:text-[#8a8f98]' : 'text-[#8a8f98]'}`} />}
              {t(labelKey, label)}
            </button>
          );
        })}
      </div>
      <div role="tabpanel" key={active?.id}>
        {active?.render()}
      </div>
    </div>
  );
};

export default TabbedHub;
