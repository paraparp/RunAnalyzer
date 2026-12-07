import { useMemo, useState } from 'react';
import { Card, Title, Text, Callout } from '@tremor/react';
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip as RechartsTooltip, ResponsiveContainer, ReferenceLine, Legend } from 'recharts';
import { activityDayKey } from '../lib/trainingLoad';
import { calculateVDOT } from '../lib/vdot';
import { RACE_DISTANCES } from '../lib/raceDistances';
import { formatDuration } from '../lib/timeFormat';
import { activityWithinMonths } from '../lib/criticalSpeed';
import { scopeMonths } from '../lib/timeScope';
import useTimeScope from '../hooks/useTimeScope';
import { COLORS, AXIS_TICK } from '../lib/palette';

// ============================================================
// Daniels-Gilbert Formula (1979)
// "Oxygen Power: Performance Tables for Distance Runners"
// by Jack Daniels & Jimmy Gilbert
//
// This is the mathematical foundation of the VDOT system: oxygen cost as a
// function of velocity, and the sustainable fraction of VO2max as a function of
// race duration. Both equations live in lib/physiology, shared with the VO2max
// tracker and the vitals summary.
// ============================================================

// `calculateVDOT` y `predictRaceTime` viven en lib/vdot: son la misma pareja de
// ecuaciones que ancla la cifra de cabecera del VO2max en rendimiento, y tener
// dos copias era la razón de que VDOT y VO2max fueran dos números de lo mismo.

// Los ritmos de entrenamiento NO se derivan aquí del VDOT (Daniels): el sistema de
// prescripción de la app es LT1/LT2 (respaldo fisiológico de los dominios de
// intensidad, frente a las tablas empíricas de Daniels), y su dueño es Motor › Umbrales. Dos tablas de ritmos daban dos "fácil" distintos.

// ============================================================
// Standard race distances for detection & prediction
// ============================================================

// Ventana de detección y color por distancia; `name`/`distM` salen de la tabla
// única (lib/raceDistances), que es la que usan también predictor y planificador.
const DETECTION = {
  '5k':  { minKm: 4.9,  maxKm: 5.2,  color: COLORS.risk },
  '10k': { minKm: 9.9,  maxKm: 10.5, color: COLORS.caution },
  '21k': { minKm: 21.0, maxKm: 21.5, color: COLORS.good },
  '42k': { minKm: 42.0, maxKm: 43.0, color: COLORS.signal },
};

const DISTANCE_RANGES = RACE_DISTANCES.map(({ key, m, label }) => ({
  name: label, distM: m, ...DETECTION[key],
}));

// ============================================================
// Helpers
// ============================================================

// ============================================================
// Component
// ============================================================

// Definido fuera del componente: dentro del render sería un tipo nuevo en cada
// render y Recharts remontaría el subárbol del tooltip entero.
function CustomTooltip({ active, payload, label }) {
  if (active && payload && payload.length) {
    return (
      <div className="bg-white dark:bg-[#0f1011] p-3 border border-slate-200 dark:border-white/10 shadow-xl rounded-xl min-w-[140px]">
        <p className="text-xs text-slate-500 dark:text-white/55 mb-2 font-medium">{label}</p>
        <div className="space-y-1.5">
          {payload.map(p => (
            <div key={p.dataKey} className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <div className="w-2.5 h-2.5 rounded-full shadow-sm" style={{ backgroundColor: p.stroke }} />
                <p className="text-xs font-medium text-slate-600 dark:text-white/75">{p.name || p.dataKey}</p>
              </div>
              <p className="text-sm font-semibold tabular-nums" style={{ color: p.stroke }}>{p.value}</p>
            </div>
          ))}
        </div>
      </div>
    );
  }
  return null;
}

export default function VDOTEstimator({ activities }) {
  // Período compartido (lib/timeScope): el control vive en la barra superior.
  const [scope] = useTimeScope();
  const [hiddenSeries, setHiddenSeries] = useState({});

  const handleLegendClick = (e) => {
    if (!e || !e.dataKey) return;
    setHiddenSeries(prev => ({
      ...prev,
      [e.dataKey]: !prev[e.dataKey]
    }));
  };

  // Find best efforts at standard distances and estimate VDOT
  const vdotEstimates = useMemo(() => {
    if (!activities || activities.length === 0) return [];

    // Misma frontera de calendario (día local) que el resto de vistas.
    const filtered = activities.filter(activityWithinMonths(scopeMonths(scope)));

    const estimates = [];

    DISTANCE_RANGES.forEach(range => {
      const matching = filtered
        .filter(a => {
          const km = a.distance / 1000;
          return km >= range.minKm && km <= range.maxKm;
        })
        .sort((a, b) => {
          const paceA = a.moving_time / (a.distance / 1000);
          const paceB = b.moving_time / (b.distance / 1000);
          return paceA - paceB;
        });

      if (matching.length > 0) {
        const best = matching[0];
        // Normalize time to exact standard distance
        const actualKm = best.distance / 1000;
        const pacePerKm = best.moving_time / actualKm;
        const normalizedTime = pacePerKm * (range.distM / 1000);
        const vdot = calculateVDOT(range.distM, normalizedTime);

        if (vdot && vdot >= 10 && vdot <= 95) {
          estimates.push({
            distance: range.name,
            distM: range.distM,
            time: best.moving_time,
            normalizedTime,
            date: best.start_date,
            name: best.name,
            id: best.id,
            vdot: Number(vdot.toFixed(1)),
          });
        }
      }
    });

    return estimates;
  }, [activities, scope]);

  // Best VDOT estimate
  const bestVDOT = useMemo(() => {
    if (vdotEstimates.length === 0) return null;
    return vdotEstimates.reduce((best, curr) => curr.vdot > best.vdot ? curr : best);
  }, [vdotEstimates]);

  // VDOT evolution over time
  const vdotTimeline = useMemo(() => {
    if (!activities || activities.length === 0) return [];

    const dateMap = new Map();

    activities.forEach(a => {
      const km = a.distance / 1000;
      const matchedRange = DISTANCE_RANGES.find(r => km >= r.minKm && km <= r.maxKm);
      if (!matchedRange) return;

      const pacePerKm = a.moving_time / km;
      const normalizedTime = pacePerKm * (matchedRange.distM / 1000);
      const vdot = calculateVDOT(matchedRange.distM, normalizedTime);

      if (vdot && vdot >= 10 && vdot <= 95) {
        // Día local: una salida de las 00:30 se fechaba el día anterior.
        const dateStr = activityDayKey(a);
        
        if (!dateMap.has(dateStr)) {
          dateMap.set(dateStr, {
            date: dateStr,
            sortDate: new Date(a.start_date).getTime(),
          });
        }
        
        const entry = dateMap.get(dateStr);
        const roundedVDOT = Number(vdot.toFixed(1));
        
        // Mantener la mejor estimación de VDOT para esa distancia en ese día
        if (!entry[matchedRange.name] || roundedVDOT > entry[matchedRange.name]) {
          entry[matchedRange.name] = roundedVDOT;
          entry[`id_${matchedRange.name}`] = a.id;
        }
      }
    });

    return Array.from(dateMap.values()).sort((a, b) => a.sortDate - b.sortDate);
  }, [activities]);

  if (!activities || activities.length === 0) {
    return (
      <Card className="shadow-lg border-slate-200 dark:border-white/10">
        <Title className="text-slate-800 dark:text-white font-semibold">Estimador VDOT</Title>
        <Text className="text-slate-500 dark:text-white/55 mt-2">No hay actividades disponibles para analizar.</Text>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <Card className="shadow-lg border-slate-200 dark:border-white/10">
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 mb-6">
          <div>
            <Title className="text-slate-800 dark:text-white font-semibold mb-1">Estimador VDOT (Daniels)</Title>
            <Text className="text-slate-500 dark:text-white/55 text-sm">
              Tu índice de forma aeróbica estimado a partir de tus carreras en 5K, 10K, Media y Maratón.
              Un VDOT más alto = mejor forma. Los ritmos de entrenamiento están en la pestaña Umbrales (LT1/LT2); las predicciones, en Competición.
            </Text>
          </div>
        </div>

        {bestVDOT ? (
          <div className="flex flex-col sm:flex-row items-center gap-6">
            {/* Big VDOT number */}
            <div className="bg-slate-950 text-white dark:bg-white/[0.06] dark:ring-1 dark:ring-white/10 rounded-2xl p-8 text-center min-w-[160px] shadow-lg flex flex-col justify-center">
              <p className="text-white/60 text-xs font-medium mb-1">Tu VDOT</p>
              <p className="text-5xl font-semibold text-white tabular-nums">{bestVDOT.vdot}</p>
              <div className="mt-3 space-y-1.5 flex flex-col items-center">
                <p className="text-white/70 text-xs leading-tight">Basado en {bestVDOT.distance}</p>
                <div className="bg-white/10 px-2 py-1 rounded w-fit border border-white/10 mt-1">
                  <p className="text-xs text-white/80 leading-tight">
                    <span className="opacity-80">Rendimiento (VO₂): </span>
                    <span className="font-semibold">{bestVDOT.vdot} ml/kg/min</span>
                  </p>
                </div>
              </div>
            </div>

            {/* VDOT estimates from each distance */}
            <div className="flex-1 grid grid-cols-2 sm:grid-cols-4 gap-3 w-full">
              {DISTANCE_RANGES.map(range => {
                const est = vdotEstimates.find(e => e.distance === range.name);
                return (
                  <div key={range.name} className={`rounded-xl border p-3 ${est ? 'bg-white dark:bg-white/[0.03] border-slate-200 dark:border-white/10' : 'bg-slate-50 dark:bg-white/[0.04] border-slate-100 dark:border-white/10'}`}>
                    <p className="text-label font-semibold text-slate-500 dark:text-white/55 ">{range.name}</p>
                    {est ? (
                      <>
                        <p className="text-lg font-semibold text-slate-900 dark:text-white tabular-nums mt-1">{est.vdot}</p>
                        <p className="text-xs text-slate-500 dark:text-white/55 mt-0.5">{formatDuration(est.normalizedTime)}</p>
                        <p className="text-xs text-slate-500 dark:text-white/55">{new Date(est.date).toLocaleDateString('es-ES', { day: '2-digit', month: 'short', year: '2-digit' })}</p>
                      </>
                    ) : (
                      <p className="text-xs text-slate-500 dark:text-white/55 mt-1">Sin datos</p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <Callout title="Sin datos suficientes" color="amber">
            No se encontraron carreras en distancias estándar (5K, 10K, Media Maratón, Maratón) para calcular tu VDOT.
          </Callout>
        )}
      </Card>

      {/* VDOT Evolution Timeline */}
      {vdotTimeline.length > 1 && (
        <Card className="shadow-lg border-slate-200 dark:border-white/10">
          <Title className="text-slate-800 dark:text-white font-semibold mb-1">Evolución del VDOT</Title>
          <Text className="text-slate-500 dark:text-white/55 text-sm mb-4">
            Tu progresión de VDOT a lo largo del tiempo. 
            <span className="font-semibold text-blue-500 ml-1">Haz clic en la leyenda</span> para filtrar distancias o <span className="font-semibold text-blue-500">clic en un punto</span> para ir a la actividad en Strava.
          </Text>
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={vdotTimeline} margin={{ top: 10, right: 20, bottom: 10, left: 10 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={COLORS.hairline} />
                <XAxis
                  dataKey="date"
                  tick={AXIS_TICK}
                  tickFormatter={v => {
                    const d = new Date(v);
                    return `${d.getDate()}/${d.getMonth() + 1}/${String(d.getFullYear()).slice(2)}`;
                  }}
                />
                <YAxis
                  domain={['dataMin - 2', 'dataMax + 2']}
                  tick={AXIS_TICK}
                  label={{ value: 'VDOT', angle: -90, position: 'insideLeft', fill: COLORS.inkMuted, fontSize: 11 }}
                />
                {bestVDOT && (
                  <ReferenceLine
                    y={bestVDOT.vdot}
                    stroke={COLORS.inkFaint}
                    strokeDasharray="5 5"
                    strokeWidth={1.5}
                    label={{ value: `Mejor VDOT: ${bestVDOT.vdot}`, position: 'insideTopLeft', fill: COLORS.inkMuted, fontSize: 11 }}
                  />
                )}
                <RechartsTooltip content={<CustomTooltip />} />
                <Legend 
                  wrapperStyle={{ fontSize: '11px', paddingTop: '10px', cursor: 'pointer', userSelect: 'none' }} 
                  onClick={handleLegendClick}
                  formatter={(value) => {
                    const isHidden = hiddenSeries[value];
                    return (
                      <span style={{ 
                        color: isHidden ? COLORS.hairlineStrong : COLORS.inkSecondary, 
                        textDecoration: isHidden ? 'line-through' : 'none', 
                        transition: 'all 0.2s',
                        marginLeft: '4px'
                      }}>
                        {value}
                      </span>
                    );
                  }}
                />
                {DISTANCE_RANGES.map(range => (
                  <Line
                    key={range.name}
                    type="monotone"
                    name={range.name}
                    dataKey={range.name}
                    stroke={range.color}
                    strokeWidth={hiddenSeries[range.name] ? 0 : 2}
                    dot={hiddenSeries[range.name] ? false : { fill: range.color, r: 4, cursor: 'pointer' }}
                    activeDot={hiddenSeries[range.name] ? false : { 
                      r: 6, 
                      fill: range.color,
                      cursor: 'pointer',
                      onClick: (e, payload) => {
                        if (payload && payload.payload) {
                          const actId = payload.payload[`id_${range.name}`];
                          if (actId) window.open(`https://www.strava.com/activities/${actId}`, '_blank', 'noopener,noreferrer');
                        }
                      }
                    }}
                    connectNulls={true}
                    hide={hiddenSeries[range.name]}
                  />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </div>
        </Card>
      )}

      {/* Ni ritmos ni predicciones viven aquí: los ritmos son de Umbrales (LT1/LT2)
          y las predicciones de Competición › Predicciones (`predictRaces`). */}
      {bestVDOT && (
        <Card className="shadow-lg border-slate-200 dark:border-white/10">
          <Text className="text-slate-600 dark:text-white/75 text-sm">
            ¿Buscas tus ritmos de entrenamiento? Están en la pestaña <span className="font-semibold">Umbrales</span>:
            se prescriben desde tus umbrales LT1/LT2 y tu velocidad crítica, que es el modelo con más respaldo actual.
          </Text>
        </Card>
      )}

      {/* Formula info */}
      <Card className="shadow-lg border-slate-200 dark:border-white/10">
        <div className="space-y-2">
          <Text className="text-slate-500 dark:text-white/55 text-xs font-semibold">¿Qué muestra esta página?</Text>
          <Text className="text-slate-500 dark:text-white/55 text-xs leading-relaxed">
            <span className="font-medium text-slate-500 dark:text-white/55">① VDOT actual</span> — Tu índice de forma aeróbica (tu <span className="font-semibold text-slate-500 dark:text-white/55">VO₂max funcional</span> en ml/kg/min).
            Se calcula desde tu mejor marca en cada distancia estándar. Cuanto más alto, mejor forma.
          </Text>
          <Text className="text-slate-500 dark:text-white/55 text-xs leading-relaxed">
            <span className="font-medium text-slate-500 dark:text-white/55">② Evolución</span> — Cómo ha cambiado tu VDOT a lo largo del tiempo, útil para ver si estás progresando.
          </Text>
          <Text className="text-slate-500 dark:text-white/55 text-xs leading-relaxed">
            <span className="font-medium text-slate-500 dark:text-white/55">③ Ritmos de entrenamiento</span> — Los ritmos por km recomendados para cada tipo de sesión (fácil, maratón, umbral, intervalos, series) según tu nivel actual.
          </Text>
          <Text className="text-slate-500 dark:text-white/55 text-xs leading-relaxed">
            <span className="font-medium text-slate-500 dark:text-white/55">④ Predicciones</span> — Los tiempos que deberías poder hacer en cada distancia con tu forma actual, según el modelo.
          </Text>
          <Text className="text-slate-500 dark:text-white/55 text-xs leading-relaxed mt-2 border-t border-slate-100 dark:border-white/10 pt-2">
            <span className="font-semibold text-slate-500 dark:text-white/55">Metodología:</span> Fórmula Daniels-Gilbert (1979) · <span className="italic">Daniels' Running Formula</span>.
            Válido para esfuerzos de carrera entre ~3.5 y ~230 minutos.
          </Text>
        </div>
      </Card>
    </div>
  );
}
