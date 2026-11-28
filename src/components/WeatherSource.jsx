// Procedencia de la previsión: "Ortigueira · tu ubicación actual · Open-Meteo".
import { sourceText } from '../lib/forecast';

export default function WeatherSource({ source, className = '' }) {
  if (!source) return null;
  return <p className={`text-[10px] text-slate-400 dark:text-white/35 ${className}`}>{sourceText(source)}</p>;
}
