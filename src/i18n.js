import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';

// Cada idioma es un chunk propio (src/locales/) y solo se descarga el activo:
// meter los dos en el arranque costaba ~56 kB gzip para usar la mitad. Los dos
// tienen las mismas claves (lo vigila locales.test.js), así que no hace falta
// cargar el inglés como respaldo cuando se usa español.
const LOADERS = {
  en: () => import('./locales/en.js'),
  es: () => import('./locales/es.js'),
};
export const LANGUAGES = Object.keys(LOADERS);

// Backend mínimo de i18next: lee el idioma pedido de su chunk.
const lazyLocales = {
  type: 'backend',
  init() {},
  read(lng, _ns, callback) {
    (LOADERS[lng] ?? LOADERS.en)()
      .then((m) => callback(null, m.default.translation))
      .catch((err) => callback(err, null));
  },
};

const saved = localStorage.getItem('app_language');
// Sin elección guardada, español: buena parte del contenido (análisis, coach,
// textos de Garmin) solo existe en español. Inglés solo si el navegador lo pide.
const browserLang = typeof navigator !== 'undefined' && navigator.language?.toLowerCase().startsWith('en') ? 'en' : 'es';

/** Se resuelve con el idioma activo ya cargado: main.jsx espera a esto para pintar. */
export const i18nReady = i18n
  .use(lazyLocales)
  .use(initReactI18next)
  .init({
    lng: LOADERS[saved] ? saved : browserLang,
    fallbackLng: false,
    interpolation: {
      escapeValue: false // react already safes from xss
    },
  });

export default i18n;
