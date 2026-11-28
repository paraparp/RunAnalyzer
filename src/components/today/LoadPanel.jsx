// Carga: forma y riesgo (TSB/ACWR), fitness (CTL), intensidad (zonas) y volumen.
import { acwrZone } from '../../lib/statusStats';
import { POLARIZED_TARGETS } from '../../lib/hrZones';
import { COLORS } from '../../lib/palette';
import { Scale, DetailLink, Panel, TrendChart } from '../TodayVisuals';
import { LoadTile, TileRow, TileAxis, ZoneBar, SyncNowBtn } from './TodayTiles';
import {
  ACWR_BANDS, ACWR_INFO, C_FRESH, C_GOOD, C_WARN, DASH, TSB_BANDS, VERDICT, WEEKDAYS,
  bandColor, fmtDec, fmtSigned,
} from './todayTheme';

const ACWR_NOTE = { underload: 'Carga baja', optimal: 'Zona segura', caution: 'Precaución', danger: 'Riesgo' };

function FormTile({ tsb, acwr, phase, ctlRamp, onNavigate }) {
  const formColor = bandColor(TSB_BANDS, tsb);
  const tsbSpan = tsb != null ? Math.max(30, Math.ceil(Math.abs(tsb) / 10) * 10) : 30;
  const acwrKey = acwrZone(acwr);
  const acwrMax = Math.max(2, acwr ?? 0);
  return (
    <LoadTile
      icon="balance"
      label="Forma y riesgo"
      color={acwrKey === 'caution' || acwrKey === 'danger' ? bandColor(ACWR_BANDS, acwr) : formColor}
    >
      <div className="flex flex-col justify-around gap-2 h-full divide-y divide-slate-200/70 dark:divide-white/10">
        <TileRow
          label="TSB"
          value={fmtSigned(tsb)}
          note={phase?.label ?? 'Sin datos'}
          color={formColor}
          tip={`Fitness menos fatiga. ${phase?.description ?? ''}`}
          onClick={() => onNavigate('pmc')}
        >
          <Scale value={tsb} min={-tsbSpan} max={tsbSpan} bands={TSB_BANDS} />
          <TileAxis><span>Fatiga</span><span>Fresco</span></TileAxis>
        </TileRow>
        <TileRow
          label="ACWR"
          value={fmtDec(acwr, 2)}
          note={acwrKey ? ACWR_NOTE[acwrKey] : 'Sin datos'}
          color={bandColor(ACWR_BANDS, acwr)}
          tip={acwrKey ? `${ACWR_INFO[acwrKey]} Rampa de fitness: ${fmtSigned(ctlRamp)} por semana.` : 'Sin carga suficiente para calcular el ratio.'}
          onClick={() => onNavigate('injury')}
        >
          <Scale value={acwr} min={0.4} max={acwrMax} bands={ACWR_BANDS} />
          <TileAxis><span>0,4</span><span>0,8</span><span>1,3</span><span>{acwrMax.toFixed(1).replace('.', ',')}</span></TileAxis>
        </TileRow>
      </div>
    </LoadTile>
  );
}

function FitnessTile({ stats, briefing, onNavigate }) {
  const trend = (briefing?.ctlTrend ?? []).filter(v => Number.isFinite(v));
  const min = trend.length ? Math.max(0, Math.floor(Math.min(...trend) - 4)) : 0;
  const max = Math.ceil(Math.max(stats.peakCTL ?? 0, ...trend, 1) + 2);
  const delta = stats.currentCTL - stats.ctl7ago;
  return (
    <LoadTile
      icon="monitoring"
      label="Fitness · CTL"
      value={fmtDec(stats.currentCTL)}
      note={`${fmtSigned(delta)} en 7 días`}
      color={delta >= 0 ? C_GOOD : C_WARN}
      tip={`${stats.peakCTL > 0 ? Math.round((stats.currentCTL / stats.peakCTL) * 100) : 0} % de tu pico histórico (${fmtDec(stats.peakCTL)}). Pico de este año: ${fmtDec(stats.peakCTLYear)}.`}
      onClick={() => onNavigate('pmc')}
    >
      <TrendChart className="h-12" values={briefing?.ctlTrend} min={min} max={max} color={COLORS.signal} refLine={{ value: stats.peakCTL, label: `Tu pico ${fmtDec(stats.peakCTL)}` }} />
      <TileAxis><span>6 semanas</span><span>Pico del año {fmtDec(stats.peakCTLYear)}</span></TileAxis>
    </LoadTile>
  );
}

function IntensityTile({ bounds, zones28, zonesWeek, onNavigate }) {
  return (
    <LoadTile
      icon="local_fire_department"
      label="Intensidad · 28 días"
      value={zones28.hasData ? Math.round(zones28.groups.low) : DASH}
      unit={zones28.hasData ? '% en fácil' : null}
      note={!bounds ? 'Calibra tu FC' : zones28.hasData ? VERDICT[zones28.verdictKey].label : 'Sin sesiones con FC'}
      color={!zones28.hasData ? COLORS.inkFaint : zones28.verdictKey === 'ok' ? C_GOOD : C_WARN}
      tip={!bounds ? 'Calibra tu FC máxima y de reposo para ver el reparto por zonas.' : `La marca es el objetivo del ${POLARIZED_TARGETS.low} % en fácil.`}
      onClick={() => onNavigate(bounds ? 'zones' : 'calibration')}
    >
      {bounds && (
        <div className="flex flex-col gap-2.5">
          <ZoneBar label="28 días" mix={zones28} />
          <ZoneBar label="Esta semana" mix={zonesWeek} />
        </div>
      )}
    </LoadTile>
  );
}

function VolumeTile({ stats, briefing, weekStrip, onNavigate }) {
  const avg = stats?.avgWeekKmYear ?? 0;
  const max = briefing ? Math.max(...briefing.volWeeks.map(w => w.v), avg, 1) : 1;
  const pct = avg > 0 ? weekStrip.totalKm / avg : 0;
  return (
    <LoadTile
      className="sm:col-span-2"
      icon="route"
      label="Volumen · esta semana"
      value={fmtDec(weekStrip.totalKm)}
      unit="km"
      note={`en ${weekStrip.activeDays} ${weekStrip.activeDays === 1 ? 'día' : 'días'}${avg > 0 ? `, el ${Math.round(pct * 100)} % de tu semana media` : ''}`}
      color={avg <= 0 ? COLORS.inkFaint : pct > 1.3 ? C_WARN : pct < 0.7 ? C_FRESH : C_GOOD}
      tip="Semanas naturales, de lunes a domingo."
      onClick={() => onNavigate('weekly')}
    >
      <div className="grid grid-cols-2 gap-5">
        {/* Semana en curso, día a día */}
        <div className="flex flex-col gap-1">
          <div className="flex items-end gap-1.5 h-16">
            {weekStrip.days.map(d => (
              <div key={d.key} className="flex-1 flex flex-col items-center justify-end gap-1 h-full" title={d.km > 0 ? `${d.km.toFixed(1)} km` : 'Sin carrera'}>
                {d.km > 0 && <span className="text-[11px] font-bold text-slate-600 dark:text-white/75 tabular-nums leading-none">{d.km.toFixed(0)}</span>}
                <div
                  className={`w-full max-w-[14px] rounded-t-[3px] rounded-b-[1px] ${d.km > 0 ? (d.isToday ? 'bg-slate-900 dark:bg-white' : 'bg-blue-500') : d.future ? 'border border-dashed border-slate-300 dark:border-white/20' : 'bg-slate-200 dark:bg-white/10'}`}
                  style={{ height: d.km > 0 ? `${Math.max(10, (d.km / weekStrip.maxKm) * 75)}%` : d.future ? '12%' : '3px' }}
                />
              </div>
            ))}
          </div>
          <TileAxis>
            {WEEKDAYS.map((w, i) => (
              <span key={w} className={`flex-1 text-center ${weekStrip.days[i].isToday ? 'font-bold text-slate-900 dark:text-white' : ''}`}>{w}</span>
            ))}
          </TileAxis>
        </div>
        {/* 8 semanas naturales (la última es esta), con la media del año */}
        {briefing && (
          <div className="flex flex-col gap-1">
            <div className="relative flex items-end gap-1.5 h-16">
              {avg > 0 && (
                <div className="absolute inset-x-0 border-t border-dashed border-slate-300 dark:border-white/20 pointer-events-none" style={{ bottom: `${(avg / max) * 75}%` }} />
              )}
              {briefing.volWeeks.map(w => (
                <div key={w.key} className="flex-1 h-full flex flex-col items-center justify-end gap-1" title={`Semana del ${w.key.slice(8, 10)}/${w.key.slice(5, 7)}: ${w.v} km`}>
                  <span className={`text-[11px] tabular-nums leading-none ${w.current ? 'font-bold text-slate-900 dark:text-white' : 'text-slate-500'}`}>{w.v}</span>
                  <div
                    className={`w-full max-w-[14px] rounded-t-[3px] rounded-b-[1px] ${w.current ? 'bg-slate-900 dark:bg-white' : 'bg-slate-300 dark:bg-white/20'}`}
                    style={{ height: `${Math.max(3, (w.v / max) * 75)}%` }}
                  />
                </div>
              ))}
            </div>
            <TileAxis><span>8 últimas semanas</span><span>media {avg.toFixed(0)} km</span></TileAxis>
          </div>
        )}
      </div>
    </LoadTile>
  );
}

export default function LoadPanel({ stats, load, briefing, weekStrip, bounds, zones28, zonesWeek, busy, onSync, onNavigate }) {
  return (
    <Panel
      title="Carga"
      sub="Modelo de Banister con TRIMP por reserva de FC"
      link={<DetailLink onClick={() => onNavigate('pmc')}>Ver PMC</DetailLink>}
    >
      {stats ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-5 gap-3">
          <FormTile tsb={stats.currentTSB ?? load.tsb} acwr={load.acwr} phase={load.phase} ctlRamp={load.ramp} onNavigate={onNavigate} />
          <FitnessTile stats={stats} briefing={briefing} onNavigate={onNavigate} />
          <IntensityTile bounds={bounds} zones28={zones28} zonesWeek={zonesWeek} onNavigate={onNavigate} />
          <VolumeTile stats={stats} briefing={briefing} weekStrip={weekStrip} onNavigate={onNavigate} />
        </div>
      ) : (
        <div className="py-6 flex flex-col items-start gap-2 max-w-prose">
          <p className="text-sm font-semibold text-slate-900 dark:text-white">Aún no hay historial suficiente para el modelo de carga.</p>
          <p className="text-xs text-slate-500 leading-relaxed">Forma, riesgo y fitness salen de tus últimas semanas de entrenamiento. Sincroniza Strava y Garmin para verlos aquí.</p>
          <SyncNowBtn onClick={onSync} busy={busy} />
        </div>
      )}
    </Panel>
  );
}
