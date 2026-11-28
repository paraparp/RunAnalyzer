import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Card, Title, Text } from '@tremor/react';
import {
  Line, XAxis, YAxis, CartesianGrid,
  Tooltip as RechartsTooltip, ResponsiveContainer, ReferenceArea, ComposedChart, Bar
} from 'recharts';
import { 
  ShieldExclamationIcon, 
  ShieldCheckIcon,
  ExclamationCircleIcon,
  ArrowPathIcon,
  ExclamationTriangleIcon
} from '@heroicons/react/24/outline';
import { activityDayKey, dayKey } from '../lib/trainingLoad';
import useCalibratedPMC from '../hooks/useCalibratedPMC';
import { isoWeekKey } from '../lib/isoWeek';
import { weeklyVolumeRamp } from '../lib/weeklyVolume';
import { COLORS, AXIS_TICK } from '../lib/palette';
import cloudStorage from '../lib/cloudStorage';
import { DIARY_EVENT, readDiary, subjectiveRisk, diaryRecommendations } from '../lib/wellnessDiary';
import WellnessDiary from './WellnessDiary';
import InjuryLog from './InjuryLog';
import { INJURY_EVENT, readInjuries, priorInjuryRisk, injuryLabel } from '../lib/injuryLog';

function getRiskLevel(score, t) {
  if (score < 35) return { label: t('injury.risk_levels.low'), color: COLORS.good, bg: 'bg-emerald-50 dark:bg-emerald-400/10', border: 'border-emerald-200 dark:border-emerald-300/25', text: 'text-emerald-700 dark:text-emerald-300' };
  if (score < 55) return { label: t('injury.risk_levels.moderate'), color: COLORS.caution, bg: 'bg-amber-50 dark:bg-amber-400/10', border: 'border-amber-200 dark:border-amber-300/25', text: 'text-amber-700 dark:text-amber-300' };
  if (score < 75) return { label: t('injury.risk_levels.high'), color: COLORS.elevated, bg: 'bg-orange-50 dark:bg-orange-400/10', border: 'border-orange-200 dark:border-orange-300/25', text: 'text-orange-700 dark:text-orange-300' };
  return { label: t('injury.risk_levels.very_high'), color: COLORS.risk, bg: 'bg-rose-50 dark:bg-rose-400/10', border: 'border-rose-200 dark:border-rose-300/25', text: 'text-rose-700 dark:text-rose-300' };
}

export default function InjuryRisk({ activities }) {
  const { t } = useTranslation();
  // Desestructurado fuera del useMemo: el compilador de React confunde
  // `pmc.current` con el `.current` de una ref y deja de optimizar el componente.
  const { pmc } = useCalibratedPMC(activities);
  const pmcSeries = pmc?.series ?? null;
  const pmcCurrent = pmc?.current ?? null;

  // Diario subjetivo (molestias, ánimo, estrés): la mitad de la señal que la
  // carga no ve. Se relee cuando el diario guarda.
  const [diary, setDiary] = useState(() => readDiary(cloudStorage));
  useEffect(() => {
    const reload = () => setDiary(readDiary(cloudStorage));
    window.addEventListener(DIARY_EVENT, reload);
    return () => window.removeEventListener(DIARY_EVENT, reload);
  }, []);
  const subjective = useMemo(() => subjectiveRisk(diary, dayKey(new Date())), [diary]);
  // Histórico de lesiones: la lesión previa es el predictor con más evidencia.
  const [injuries, setInjuries] = useState(() => readInjuries(cloudStorage));
  useEffect(() => {
    const reload = () => setInjuries(readInjuries(cloudStorage));
    window.addEventListener(INJURY_EVENT, reload);
    return () => window.removeEventListener(INJURY_EVENT, reload);
  }, []);
  const prior = useMemo(() => priorInjuryRisk(injuries, dayKey(new Date())), [injuries]);
  const { riskScore, factors, context, historyData, recommendations } = useMemo(() => {
    if (!activities || activities.length === 0) return { riskScore: 0, factors: [], context: [], historyData: [], recommendations: [] };

    const sorted = [...activities].sort((a, b) => new Date(a.start_date) - new Date(b.start_date));

    // --- Carga diaria y ACWR desde lib/trainingLoad (fuente única) ---
    // Antes esta vista tenía su propio bucle CTL/ATL con una carga distinta a la
    // del resto de la app, y calculaba el ACWR como ATL/CTL(42). Ahora usa el
    // modelo compartido y el ACWR por EWMA 7:28 (Williams 2017). El PMC llega ya
    // calibrado desde useCalibratedPMC: la misma FCmax/FCreposo/LTHR que el resto.
    if (!pmcSeries || !pmcCurrent) return { riskScore: 0, factors: [], context: [], historyData: [], recommendations: [] };

    const dailyLoad = {};
    const allDates = [];
    for (const p of pmcSeries) {
      allDates.push(p.date);
      if (p.load > 0) dailyLoad[p.date] = p.load;
    }
    // --- ACWR: SEÑAL DE CONTEXTO, NO FACTOR DE RIESGO ---
    // Esta vista le daba el 30 % del índice y disparaba recomendaciones en
    // imperativo ("reduce la intensidad esta semana"), contradiciendo la
    // advertencia del propio modelo (cabecera de lib/trainingLoad.js): desde
    // Impellizzeri et al. (2020) el ACWR arrastra acoplamiento matemático entre
    // numerador y denominador y una sensibilidad enorme a la ventana elegida, y
    // los estudios que lo validaban como predictor de lesión no replican. Se
    // sigue mostrando —dice algo real sobre el reparto agudo/crónico— pero fuera
    // del índice y sin lenguaje prescriptivo. Su 30 % pasa a la rampa de CTL,
    // que mide la misma progresión de carga sin dividir una media por otra que
    // la contiene.
    const latestACWR = pmcCurrent.acwr ?? 0;

    // --- Rampa de CTL (puntos TSS por semana) ---
    // Umbrales de Coggan/Friel: hasta +5/sem se asimila, +5..+8 es agresivo y
    // solo sostenible en bloques cortos, >+10 es sobrecarga.
    const ctlRamp = pmcCurrent.ramp ?? 0;
    let rampRisk = 0;
    if (ctlRamp > 10) rampRisk = 85;
    else if (ctlRamp > 8) rampRisk = 60;
    else if (ctlRamp > 5) rampRisk = 30;
    else if (ctlRamp > 3) rampRisk = 10;

    // --- Weekly volume progression ---
    const weeklyKm = {};
    sorted.forEach(a => {
      const key = isoWeekKey(activityDayKey(a));
      weeklyKm[key] = (weeklyKm[key] || 0) + (a.distance || 0) / 1000;
    });
    // Se comparan las dos últimas semanas CERRADAS. Antes se cogía la semana en
    // curso, casi siempre incompleta: un martes con 12 km contra 50 km de la anterior
    // daba -76 % y la vista lo publicaba como "bajada brusca". El indicador solo era
    // legible los domingos por la noche.
    const currentWeekKey = isoWeekKey(dayKey(new Date()));
    const weekKeys = Object.keys(weeklyKm).sort().filter(k => k < currentWeekKey);
    const lastWeekKey = weekKeys[weekKeys.length - 1];
    const prevWeekKey = weekKeys.length > 1 ? weekKeys[weekKeys.length - 2] : null;

    const lastWeekKm = lastWeekKey ? weeklyKm[lastWeekKey] || 0 : 0;
    const prevWeekKm = prevWeekKey ? weeklyKm[prevWeekKey] || 0 : 0;

    // La regla del 10 % leída solo en porcentaje miente en los dos extremos: un
    // +40 % sobre 10 km/sem son 4 km más (nada), y un +15 % sobre 90 km/sem son
    // 13 km más (mucho). El criterio —las dos escalas, manda la peor— vive en
    // lib/weeklyVolume.js y lo comparte con WeeklyProgression.
    const {
      changePct: weeklyChange, absDeltaKm, risk: volumeRisk,
    } = weeklyVolumeRamp(lastWeekKm, prevWeekKm);

    // --- Rest days ---
    const last14 = allDates.slice(-14);
    const last7 = allDates.slice(-7);
    const restDays7 = last7.filter(d => !dailyLoad[d]).length;
    const restDays14 = last14.filter(d => !dailyLoad[d]).length;

    let restRisk = 0;
    if (restDays7 === 0) restRisk = 70; // no rest in a week
    else if (restDays7 === 1) restRisk = 30;
    else if (restDays14 <= 2) restRisk = 40;
    else restRisk = Math.max(0, 20 - restDays7 * 8);

    // --- Monotony (std dev of daily load in last 7 days) ---
    const last7Loads = last7.map(d => dailyLoad[d] || 0);
    const meanLoad7 = last7Loads.reduce((s, v) => s + v, 0) / 7;
    const variance = last7Loads.reduce((s, v) => s + Math.pow(v - meanLoad7, 2), 0) / 7;
    const stdDev = Math.sqrt(variance);
    const monotony = stdDev > 0 ? meanLoad7 / stdDev : 0;

    let monotonyRisk = 0;
    if (monotony > 2.0) monotonyRisk = 60;
    else if (monotony > 1.5) monotonyRisk = 35;
    else if (monotony > 1.0) monotonyRisk = 15;

    // --- Strain ---
    // Umbrales RECALIBRADOS a la escala TSS. Los de Foster (1000/2000/3000) están
    // definidos sobre carga session-RPE (RPE 1-10 x minutos), donde una semana vale
    // 1.500-4.000 UA. Aquí `weeklyLoadTotal` es TSS (100 = 1 h a umbral): una semana
    // seria son 300-700 y, con monotonía 1,0-2,0, el strain sale 300-1.400 — el tramo
    // >3000 era inalcanzable y el factor no disparaba nunca (peso muerto en el índice).
    const weeklyLoadTotal = last7Loads.reduce((s, v) => s + v, 0);
    const strain = weeklyLoadTotal * monotony;
    let strainRisk = 0;
    if (strain > 2200) strainRisk = 70;
    else if (strain > 1500) strainRisk = 40;
    else if (strain > 1000) strainRisk = 15;

    // --- Composite score ---
    // Con diario de la última semana, lo subjetivo pesa un 25 % y los factores de
    // carga se reescalan al 75 %; sin él, no se puntúa lo que no se sabe.
    // La lesión previa (si hay histórico) pesa un 20 %; la carga se reescala al resto.
    const priorW = prior ? 0.20 : 0;
    const diaryW = subjective ? 0.25 : 0;
    const loadShare = 1 - priorW - diaryW;
    const weights = {
      ramp: 0.30 * loadShare, volume: 0.25 * loadShare, rest: 0.20 * loadShare,
      monotony: 0.10 * loadShare, strain: 0.15 * loadShare, diary: diaryW, prior: priorW,
    };
    const pct = (w) => `${Math.round(w * 100)}%`;
    const composite = Math.round(
      rampRisk * weights.ramp +
      volumeRisk * weights.volume +
      restRisk * weights.rest +
      monotonyRisk * weights.monotony +
      strainRisk * weights.strain +
      (subjective?.score ?? 0) * weights.diary +
      (prior?.score ?? 0) * weights.prior
    );
    const finalScore = Math.min(100, Math.max(0, composite));

    const factorsList = [
      { name: t('injury.factors.ramp'), value: `${ctlRamp > 0 ? '+' : ''}${ctlRamp.toFixed(1)} CTL/sem`, risk: Math.round(rampRisk), weight: pct(weights.ramp), detail: ctlRamp > 5 ? t('fitness.ramp_labels.high') : t('fitness.ramp_labels.safe') },
      { name: t('injury.factors.volume'), value: `${weeklyChange > 0 ? '+' : ''}${Math.round(weeklyChange)}% · ${absDeltaKm > 0 ? '+' : ''}${Math.round(absDeltaKm * 10) / 10} km`, risk: Math.round(volumeRisk), weight: pct(weights.volume), detail: volumeRisk > 25 ? t('injury.factors.rule_10') + ': ' + Math.round(weeklyChange) + '%' : t('fitness.ramp_labels.safe') },
      { name: t('injury.factors.rest'), value: `${restDays7}d / 7d`, risk: Math.round(restRisk), weight: pct(weights.rest), detail: restDays7 <= 1 ? t('fitness.status.overloaded_desc') : `${restDays7} ${t('injury.factors.rest').toLowerCase()}` },
      { name: t('injury.factors.monotony'), value: monotony.toFixed(1), risk: Math.round(monotonyRisk), weight: pct(weights.monotony), detail: monotony > 1.5 ? t('fitness.status.loaded_desc') : t('fitness.status.optimal_desc') },
      { name: t('injury.factors.strain'), value: Math.round(strain), risk: Math.round(strainRisk), weight: pct(weights.strain), detail: `${t('injury.factors.strain')} = ${Math.round(strain)}` },
      ...(subjective ? [{
        name: 'Molestias y bienestar (diario)',
        value: subjective.signals[0] ? `${subjective.signals[0].label} ${subjective.signals[0].max}/10` : 'Sin dolor',
        risk: subjective.score,
        weight: pct(weights.diary),
        detail: subjective.signals[0]?.reasons.join(', ') || `${subjective.entries} días anotados esta semana`,
      }] : []),
      ...(prior ? [{
        name: 'Lesión previa (histórico)',
        value: prior.active ? 'Activa' : prior.lastEnded != null ? `hace ${prior.lastEnded} d` : '—',
        risk: prior.score,
        weight: pct(weights.prior),
        detail: prior.detail,
      }] : []),
    ];

    // Señales que se muestran pero NO puntúan (ver el comentario del ACWR arriba).
    const contextList = [
      {
        name: t('injury.factors.acwr'),
        value: latestACWR ? Math.round(latestACWR * 100) / 100 : '—',
        detail: t('injury.context.acwr_note'),
      },
    ];

    // --- Recommendations ---
    const recs = [];
    // Nada de imperativos a partir del ACWR: no es un predictor de lesión.
    if (ctlRamp > 8) recs.push(`Tu CTL sube ${ctlRamp.toFixed(1)} puntos por semana. Por encima de +8 la progresión rara vez se asimila: sostén el volumen actual una o dos semanas antes de volver a subir.`);
    else if (ctlRamp > 5) recs.push(`Rampa de carga de +${ctlRamp.toFixed(1)} CTL/semana, por encima del +5 que se considera asimilable. Vigila que no se prolongue más de 2-3 semanas seguidas.`);
    if (volumeRisk > 25) recs.push(`Has aumentado el volumen un ${Math.round(weeklyChange)}% (${absDeltaKm > 0 ? '+' : ''}${Math.round(absDeltaKm * 10) / 10} km). Intenta que el salto semanal no pase del 10% ni de unos 6 km absolutos.`);
    if (restDays7 <= 1) recs.push('Necesitas más días de descanso. Considera al menos 2 días de reposo por semana.');
    if (monotony > 1.5) recs.push('Varía más tus sesiones. Alterna días duros y suaves para reducir la monotonía.');
    recs.push(...diaryRecommendations(subjective));
    if (prior?.active) recs.push('Tienes una lesión activa: que la carga la paute el dolor (≤3/10 durante y sin empeorar a las 24 h), no el plan.');
    else if (prior?.lastEnded != null && prior.lastEnded <= 90) recs.push(`Volviste de lesión hace ${prior.lastEnded} días. Es la ventana con más recaídas: sube volumen antes que intensidad y mantén la fuerza.`);
    if (!prior) recs.push('Sin histórico de lesiones. Registra abajo las que hayas tenido: la lesión previa es el factor de riesgo con más evidencia en corredores.');
    if (!subjective) recs.push('Sin diario esta semana, el índice solo ve la carga. Anota molestias y cómo estás abajo: entra en el cálculo con un 25 %.');
    if (finalScore < 35) recs.push('Tu riesgo de lesión es bajo. Buen trabajo manteniendo el equilibrio entre carga y descanso.');

    // --- History (weekly risk scores) ---
    const history = [];
    const weeksForHistory = weekKeys.slice(-26);
    // CTL al cierre de cada semana, para la rampa semanal (misma escala que el factor actual).
    const ctlAtWeekEnd = {};
    for (const p of pmcSeries) ctlAtWeekEnd[isoWeekKey(p.date)] = p.ctl;
    weeksForHistory.forEach((weekKey, wIdx) => {
      const wKm = weeklyKm[weekKey] || 0;
      const prevKey = wIdx > 0 ? weeksForHistory[wIdx - 1] : null;
      const prevKm = prevKey ? weeklyKm[prevKey] || 0 : wKm;
      const change = prevKm > 0 ? ((wKm - prevKm) / prevKm) * 100 : 0;
      const ramp = prevKey && ctlAtWeekEnd[prevKey] != null ? (ctlAtWeekEnd[weekKey] ?? 0) - ctlAtWeekEnd[prevKey] : 0;

      // Solo lo reconstruible a posteriori (rampa y volumen), con su peso relativo.
      const rR = ramp > 10 ? 85 : ramp > 8 ? 60 : ramp > 5 ? 30 : ramp > 3 ? 10 : 0;
      const vR = weeklyVolumeRamp(wKm, prevKm).risk;
      const score = Math.round((rR * 0.30 + vR * 0.25) / 0.55);

      const parts = weekKey.split('-W');
      const injured = injuries.filter((i) => isoWeekKey(i.start_date) <= weekKey && (!i.end_date || isoWeekKey(i.end_date) >= weekKey));
      const started = injuries.filter((i) => isoWeekKey(i.start_date) === weekKey);
      history.push({
        week: `S${parts[1]}`,
        risk: score,
        km: Math.round(wKm * 10) / 10,
        change: Math.round(change),
        injured: injured.length ? 100 : null,
        injuryLabel: started.map(injuryLabel).join(', ') || null,
      });
    });

    return { riskScore: finalScore, factors: factorsList, context: contextList, historyData: history, recommendations: recs };
  }, [activities, pmcSeries, pmcCurrent, subjective, prior, injuries, t]);

  const level = getRiskLevel(riskScore, t);

  if (!activities || activities.length === 0) {
    return (
      <div className="text-center py-12 text-slate-500 dark:text-white/55">
        <p className="text-sm">No hay datos suficientes para evaluar el riesgo de lesión.</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Main risk gauge */}
      {/* Main risk gauge */}
      <div className={`bg-white dark:bg-[#0c0e12] rounded-3xl border border-slate-100 dark:border-white/10 p-8 shadow-xl relative overflow-hidden group`}>
        <div className="absolute top-0 right-0 p-8 opacity-5 transition-transform group-hover:scale-110">
           <ShieldExclamationIcon className="w-32 h-32 text-slate-900 dark:text-white" />
        </div>
        
        <div className="flex flex-col md:flex-row items-center gap-10 relative z-10">
          <div className="relative inline-flex flex-col items-center">
            <svg width="220" height="120" viewBox="0 0 220 120" className="drop-shadow-sm">
              <path d="M 20 110 A 90 90 0 0 1 200 110" fill="none" stroke={COLORS.hairlineSoft} strokeWidth="16" strokeLinecap="round" />
              <path
                d="M 20 110 A 90 90 0 0 1 200 110"
                fill="none"
                stroke={level.color}
                strokeWidth="16"
                strokeLinecap="round"
                strokeDasharray={`${(riskScore / 100) * 282} 282`}
                className="transition-all duration-1000 ease-out"
              />
            </svg>
            <div className="absolute bottom-2 text-center">
              <p className="text-6xl font-black tabular-nums tracking-tighter" style={{ color: level.color }}>{riskScore}</p>
              <p className="text-label font-bold uppercase text-slate-500 dark:text-white/55 -mt-1">Puntos Riesgo</p>
            </div>
          </div>
          
          <div className="text-center md:text-left flex-1 border-t md:border-t-0 md:border-l border-slate-100 dark:border-white/10 pt-6 md:pt-0 md:pl-10">
            <div className={`inline-flex items-center gap-2 px-4 py-1.5 rounded-2xl mb-3 ${level.bg} ${level.text} border ${level.border} shadow-sm`}>
               <div className={`w-2 h-2 rounded-full animate-pulse`} style={{ backgroundColor: level.color }} />
               <span className="text-xs font-black uppercase tracking-widest">{t('vo2.category')} {level.label}</span>
            </div>
            <h3 className="text-3xl font-black text-slate-900 dark:text-white tracking-tight mb-2">{t('injury.stability_eval')}</h3>
            <p className="text-slate-500 dark:text-white/55 font-medium leading-relaxed max-w-md">
              {t('injury.evaluation_desc')}
            </p>
          </div>
        </div>
      </div>

      {/* Traffic light bar */}
      {/* Traffic light bar */}
      <div className="bg-white dark:bg-white/[0.03] rounded-2xl p-2 border border-slate-100 dark:border-white/10 shadow-sm">
        <div className="relative h-10 rounded-xl overflow-hidden bg-slate-100/50 dark:bg-white/[0.04]">
          <div className="absolute inset-0 flex">
            <div className="flex-1 bg-emerald-400/20 border-r border-white/40" />
            <div className="flex-1 bg-amber-400/20 border-r border-white/40" />
            <div className="flex-1 bg-orange-400/20 border-r border-white/40" />
            <div className="flex-1 bg-rose-400/20" />
          </div>
          <div
            className="absolute top-0 bottom-0 w-2 bg-slate-900 rounded-full shadow-[0_0_15px_rgba(0,0,0,0.3)] border-2 border-white transition-all duration-700 delay-300"
            style={{ left: `${riskScore}%`, transform: 'translateX(-50%)' }}
          />
          <div className="absolute inset-0 flex items-center justify-between px-6 text-label font-bold uppercase text-slate-500 dark:text-white/55 pointer-events-none">
            <span>{t('injury.risk_levels.safe')}</span>
            <span>{t('injury.risk_levels.alert')}</span>
            <span>{t('injury.risk_levels.loaded')}</span>
            <span>{t('injury.risk_levels.danger')}</span>
          </div>
        </div>
      </div>

      {/* Factor breakdown */}
      {/* Factor breakdown */}
      <div className="bg-white dark:bg-white/[0.03] rounded-3xl border border-slate-100 dark:border-white/10 p-8 shadow-sm">
        <h3 className="text-slate-900 dark:text-white font-black text-sm uppercase tracking-widest mb-8 flex items-center gap-2">
           <ArrowPathIcon className="w-4 h-4 text-blue-500" />
           {t('injury.factors.title')}
        </h3>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-x-12 gap-y-6">
          {factors.map(f => {
            const fLevel = getRiskLevel(f.risk, t);
            return (
              <div key={f.name} className="group">
                <div className="flex justify-between items-end mb-2">
                  <div>
                    <p className="text-label font-bold uppercase text-slate-500 dark:text-white/55 mb-0.5">{f.name}</p>
                    <p className="text-xs font-bold text-slate-700 dark:text-white/75">{f.value}</p>
                  </div>
                  <div className="text-right">
                    <p className="text-xs font-black text-slate-500 dark:text-white/55">{t('injury.factors.impact')} {f.weight}</p>
                    <p className="text-sm font-black" style={{ color: fLevel.color }}>{t('injury.factors.score')} {f.risk}</p>
                  </div>
                </div>
                <div className="h-2 bg-slate-50 dark:bg-white/[0.04] rounded-full overflow-hidden border border-slate-100/50 dark:border-white/10">
                  <div
                    className="h-full rounded-full transition-all duration-700 group-hover:brightness-110"
                    style={{ width: `${f.risk}%`, backgroundColor: fLevel.color }}
                  />
                </div>
                <p className="mt-2 text-xs font-medium text-slate-500 dark:text-white/55 group-hover:text-slate-600 transition-colors">
                  {f.detail}
                </p>
              </div>
            );
          })}
        </div>
      </div>

      {/* Señales de contexto — se muestran, no puntúan */}
      {context.length > 0 && (
        <div className="bg-slate-50/60 dark:bg-white/[0.04] rounded-3xl border border-dashed border-slate-200 dark:border-white/10 p-6">
          <h3 className="text-slate-500 dark:text-white/55 font-bold text-label uppercase mb-4 flex items-center gap-2">
            <ExclamationTriangleIcon className="w-4 h-4 text-slate-400 dark:text-white/40" />
            {t('injury.context.title')}
          </h3>
          <p className="text-xs text-slate-500 dark:text-white/55 font-medium mb-4">{t('injury.context.desc')}</p>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-x-12 gap-y-4">
            {context.map(c => (
              <div key={c.name}>
                <div className="flex justify-between items-baseline">
                  <p className="text-label font-bold uppercase text-slate-500 dark:text-white/55">{c.name}</p>
                  <p className="text-sm font-black text-slate-500 dark:text-white/55 tabular-nums">{c.value}</p>
                </div>
                <p className="mt-1 text-xs font-medium text-slate-500 dark:text-white/55 leading-relaxed">{c.detail}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Risk history */}
      {historyData.length > 2 && (
        <Card className="shadow-lg border-slate-200 dark:border-white/10">
          <Title className="text-slate-800 dark:text-white font-bold mb-1">{t('injury.history')}</Title>
          <Text className="text-slate-500 dark:text-white/55 text-sm mb-4">Rampa de CTL y cambio de volumen por semana (lo reconstruible a posteriori). Las franjas rojas son semanas con alguna lesión del histórico.</Text>
          <div className="h-[260px] w-full">
            <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              <ComposedChart data={historyData} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={COLORS.hairline} />
                <XAxis dataKey="week" tick={AXIS_TICK} />
                <YAxis domain={[0, 100]} tick={AXIS_TICK} />
                <RechartsTooltip
                  formatter={(val, name, item) => {
                    if (name === 'injured') return [item.payload.injuryLabel ? `empieza: ${item.payload.injuryLabel}` : 'en curso', 'Lesión'];
                    if (name === 'risk') return [`${val}`, t('injury.risk_label')];
                    if (name === 'km') return [`${val} km`, t('dashboard.distance')];
                    return [val, name];
                  }}
                  contentStyle={{ fontSize: 12 }}
                />
                <ReferenceArea y1={0} y2={35} fill={COLORS.good} fillOpacity={0.06} />
                <ReferenceArea y1={35} y2={55} fill={COLORS.caution} fillOpacity={0.06} />
                <ReferenceArea y1={55} y2={75} fill={COLORS.elevated} fillOpacity={0.06} />
                <ReferenceArea y1={75} y2={100} fill={COLORS.risk} fillOpacity={0.06} />
                <Bar dataKey="injured" fill={COLORS.risk} fillOpacity={0.18} barCategoryGap={0} isAnimationActive={false} />
                <Line type="monotone" dataKey="risk" stroke={COLORS.signal} strokeWidth={2} dot={{ r: 3 }} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </Card>
      )}

      {/* Recommendations */}
      {recommendations.length > 0 && (
        <div className={`rounded-3xl border border-slate-100 dark:border-white/10 p-8 shadow-xl ${riskScore < 35 ? 'bg-white dark:bg-white/[0.03] border-l-[12px] border-l-emerald-500' : 'bg-white dark:bg-white/[0.03] border-l-[12px] border-l-amber-500'}`}>
           <div className="flex gap-6 items-start">
             <div className={`p-4 rounded-2xl shrink-0 ${riskScore < 35 ? 'bg-emerald-50 dark:bg-emerald-400/10 text-emerald-600 dark:text-emerald-300' : 'bg-amber-50 dark:bg-amber-400/10 text-amber-600 dark:text-amber-300'}`}>
                {riskScore < 35 ? <ShieldCheckIcon className="w-8 h-8" /> : <ExclamationCircleIcon className="w-8 h-8" />}
             </div>
             <div>
                <h3 className="text-slate-900 dark:text-white font-black text-xl uppercase tracking-tight mb-4">{t('injury.roadmap')}</h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {recommendations.map((rec, i) => (
                    <div key={i} className="flex items-start gap-3 bg-slate-50/50 dark:bg-white/[0.04] p-4 rounded-2xl border border-slate-100/50 dark:border-white/10">
                       <span className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-black ${riskScore < 35 ? 'bg-emerald-100 dark:bg-emerald-400/10 text-emerald-600 dark:text-emerald-300' : 'bg-amber-100 dark:bg-amber-400/10 text-amber-600 dark:text-amber-300'}`}>{i + 1}</span>
                       <p className="text-sm font-bold text-slate-600 dark:text-white/75 leading-snug">{rec}</p>
                    </div>
                  ))}
                </div>
             </div>
           </div>
        </div>
      )}

      {/* Guide */}
      <Card className="shadow-lg border-slate-200 dark:border-white/10">
        <Title className="text-slate-800 dark:text-white font-bold mb-3">{t('injury.methodology')}</Title>
        <div className="text-sm text-slate-600 dark:text-white/75 space-y-2">
          <p>{t('injury.methodology_desc')}</p>
          <ul className="list-disc list-inside space-y-1 text-xs">
            <li><span className="font-semibold">Rampa de CTL (30%)</span> — Puntos de fitness que gana el CTL por semana. Hasta +5/sem se asimila; por encima de +8, rara vez.</li>
            <li><span className="font-semibold">Volumen semanal (25%)</span> — Cambio de km respecto a la semana anterior, leído en porcentaje <em>y</em> en kilómetros absolutos.</li>
            <li><span className="font-semibold">Descanso (20%)</span> — Días sin actividad en los últimos 7 días. Mínimo 1-2 días.</li>
            <li><span className="font-semibold">Monotonía (10%)</span> — Variabilidad de la carga diaria. Más variación = menos riesgo.</li>
            <li><span className="font-semibold">Strain (15%)</span> — Carga total × monotonía. Valores altos indican sobreentrenamiento.</li>
            <li><span className="font-semibold">Lesión previa</span> — Con histórico pesa un 20 % y la carga se reescala. Es el predictor con más respaldo en corredores (van der Worp 2015, Hulme 2017): sobre todo una lesión activa, una vuelta de menos de 90 días o una zona que ya ha recaído.</li>
            <li><span className="font-semibold">Diario</span> — Con entradas esta semana, dolor y bienestar pesan un 25 %.</li>
          </ul>
          <p className="text-xs text-slate-500 dark:text-white/55 mt-3">
            El <span className="font-semibold">ACWR</span> se muestra como contexto pero <span className="font-semibold">no puntúa</span>:
            desde Impellizzeri et al. (2020) su validez como predictor de lesión está seriamente cuestionada
            (acoplamiento matemático entre carga aguda y crónica, y sensibilidad extrema a la ventana elegida).
            Ese peso lo asume la rampa de CTL, que mide la misma progresión sin dividir una media por otra que la contiene.
          </p>
          <p className="text-xs text-slate-500 dark:text-white/55 mt-2">Este modelo es orientativo y no sustituye el consejo médico profesional.</p>
        </div>
      </Card>
      <WellnessDiary activities={activities} />
      <InjuryLog />
    </div>
  );
}
