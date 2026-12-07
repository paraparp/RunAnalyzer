import { useState, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import cloudStorage from '../lib/cloudStorage';
import { Card, Title, Text, Button, Select, SelectItem, Grid, NumberInput, DatePicker, ProgressBar } from "@tremor/react";
import { ClipboardDocumentListIcon, CheckIcon, ArrowPathIcon, ArrowDownTrayIcon, TableCellsIcon, CodeBracketIcon, ChevronDownIcon, AdjustmentsHorizontalIcon } from "@heroicons/react/24/outline";
import { es } from 'date-fns/locale';
import { formatPaceFromSpeed } from '../lib/timeFormat';

const ALL_FIELDS = [
    { key: 'date',           label: 'Fecha' },
    { key: 'name',           label: 'Nombre' },
    { key: 'type',           label: 'Tipo' },
    { key: 'distance_km',    label: 'Distancia (km)' },
    { key: 'time_min',       label: 'Tiempo (min)' },
    { key: 'pace',           label: 'Ritmo / Velocidad' },
    { key: 'avg_hr',         label: 'FC Media' },
    { key: 'max_hr',         label: 'FC Máx' },
    { key: 'elevation_gain', label: 'Desnivel (m)' },
    { key: 'avg_speed',      label: 'Velocidad (m/s)' },
    { key: 'kudos',          label: 'Kudos' },
    { key: 'id',             label: 'ID' },
    { key: 'laps',           label: 'Parciales' },
];

const DEFAULT_FIELDS = new Set(['date', 'name', 'type', 'distance_km', 'time_min', 'pace', 'avg_hr', 'elevation_gain', 'laps']);

// Garmin health export: solo VFC (HRV) y FC en reposo, un registro por día.
const GARMIN_FIELDS = [
    { key: 'date',      label: 'Fecha' },
    { key: 'hrv',       label: 'VFC (ms)' },
    { key: 'restingHR', label: 'FC reposo (ppm)' },
    { key: 'hrvStatus', label: 'Estado VFC' },
];

const RUNNING_TYPES = ['Run', 'TrailRun', 'VirtualRun'];

const isRunning = (a) => RUNNING_TYPES.includes(a.type) || RUNNING_TYPES.includes(a.sport_type);

const readGarmin = () => {
    try { return JSON.parse(cloudStorage.getItem('garmin_cardiac_data') || 'null') || []; }
    catch { return []; }
};

const buildGarminObj = (r) => ({
    date:      r.date,
    hrv:       r.hrv ?? null,
    restingHR: r.restingHR ?? null,
    hrvStatus: r.hrvStatus ?? null,
});

const DataExporter = ({ activities, onEnrichActivity }) => {
    const { t } = useTranslation();

    const [source, setSource]   = useState('strava'); // 'strava' | 'garmin'
    const [garminData, setGarminData] = useState(readGarmin);
    useEffect(() => {
        const onUpdate = () => setGarminData(readGarmin());
        window.addEventListener('garmin-cardiac-updated', onUpdate);
        window.addEventListener('garmin_sync_complete', onUpdate);
        window.addEventListener('storage', onUpdate);
        return () => {
            window.removeEventListener('garmin-cardiac-updated', onUpdate);
            window.removeEventListener('garmin_sync_complete', onUpdate);
            window.removeEventListener('storage', onUpdate);
        };
    }, []);

    const [dateRange, setDateRange] = useState({
        from: new Date(new Date().setMonth(new Date().getMonth() - 3)),
        to: new Date()
    });
    const [minDist, setMinDist]     = useState(0);
    const [minElev, setMinElev]     = useState(0);
    const [minHR, setMinHR]         = useState(0);
    const [maxHR, setMaxHR]         = useState(0);
    const [exportAll, setExportAll] = useState(false);
    const [lapsFilter, setLapsFilter]   = useState('all'); // 'all' | 'with' | 'without'
    const [onlyRunning, setOnlyRunning] = useState(false);
    const [showAdvanced, setShowAdvanced] = useState(false);
    const [format, setFormat]                 = useState('json');
    const [selectedFields, setSelectedFields] = useState(DEFAULT_FIELDS);
    const [previewMode, setPreviewMode]       = useState('raw'); // 'raw' | 'table'
    const [copied, setCopied]                 = useState(false);
    const [enriching, setEnriching]           = useState(false);
    const [enrichProgress, setEnrichProgress] = useState(0);
    const [enrichingId, setEnrichingId]       = useState(null);

    const filteredActivities = useMemo(() => {
        if (!activities) return [];

        if (exportAll) {
            return [...activities].sort((a, b) => new Date(b.start_date) - new Date(a.start_date));
        }

        const fromDate = dateRange?.from || new Date(0);
        const toDate   = dateRange?.to   || new Date();
        const adjustedToDate   = new Date(toDate);   adjustedToDate.setHours(23, 59, 59, 999);
        const adjustedFromDate = new Date(fromDate);  adjustedFromDate.setHours(0, 0, 0, 0);

        const minDistVal = Number(minDist) || 0;
        const minElevVal = Number(minElev) || 0;
        const minHRVal   = Number(minHR)   || 0;
        const maxHRVal   = Number(maxHR)   || 0;

        return activities
            .filter(a => {
                const d = new Date(a.start_date);
                return d >= adjustedFromDate && d <= adjustedToDate;
            })
            .filter(a => (a.distance / 1000) >= minDistVal)
            .filter(a => minElevVal === 0 || (a.total_elevation_gain || 0) >= minElevVal)
            .filter(a => minHRVal === 0 || (a.average_heartrate || 0) >= minHRVal)
            .filter(a => maxHRVal === 0 || (a.average_heartrate || 0) <= maxHRVal)
            .filter(a => {
                if (lapsFilter === 'with')    return a.laps && a.laps.length > 0;
                if (lapsFilter === 'without') return !a.laps || a.laps.length === 0;
                return true;
            })
            .filter(a => !onlyRunning || isRunning(a))
            .sort((a, b) => new Date(b.start_date) - new Date(a.start_date));
    }, [activities, dateRange, minDist, minElev, minHR, maxHR, exportAll, lapsFilter, onlyRunning]);

    const typeCounts = useMemo(() => {
        const counts = {};
        filteredActivities.forEach(a => { counts[a.type] = (counts[a.type] || 0) + 1; });
        return counts;
    }, [filteredActivities]);

    // Garmin: registros diarios (VFC + FC reposo) filtrados por el mismo rango de fechas.
    const garminFiltered = useMemo(() => {
        const rows = (garminData || []).filter(r => r.hrv != null || r.restingHR != null);
        rows.sort((a, b) => b.date.localeCompare(a.date));
        if (exportAll) return rows;
        const fromDate = dateRange?.from ? new Date(new Date(dateRange.from).setHours(0, 0, 0, 0)) : new Date(0);
        const toDate   = dateRange?.to   ? new Date(new Date(dateRange.to).setHours(23, 59, 59, 999)) : new Date();
        return rows.filter(r => { const d = new Date(r.date); return d >= fromDate && d <= toDate; });
    }, [garminData, dateRange, exportAll]);


    const buildActivityObj = useMemo(() => (a) => {
        const obj = {};
        if (selectedFields.has('id'))             obj.id             = a.id;
        if (selectedFields.has('name'))           obj.name           = a.name;
        if (selectedFields.has('date'))           obj.date           = a.start_date;
        if (selectedFields.has('type'))           obj.type           = a.type;
        if (selectedFields.has('distance_km'))    obj.distance_km    = parseFloat((a.distance / 1000).toFixed(2));
        if (selectedFields.has('time_min'))       obj.time_min       = parseFloat((a.moving_time / 60).toFixed(2));
        // pace only makes sense for running; other types get speed in km/h instead
        if (selectedFields.has('pace')) {
            if (isRunning(a)) obj.pace = formatPaceFromSpeed(a.average_speed);
            else              obj.speed_kmh = parseFloat(((a.average_speed || 0) * 3.6).toFixed(1));
        }
        if (selectedFields.has('avg_hr'))         obj.avg_hr         = a.average_heartrate;
        if (selectedFields.has('max_hr'))         obj.max_hr         = a.max_heartrate;
        if (selectedFields.has('elevation_gain')) obj.elevation_gain = a.total_elevation_gain;
        if (selectedFields.has('avg_speed'))      obj.avg_speed_ms   = a.average_speed;
        if (selectedFields.has('kudos'))          obj.kudos          = a.kudos_count;
        if (selectedFields.has('laps'))           obj.laps           = (a.laps || []).map(l => ({
            lap_index:       l.lap_index,
            distance_km:     parseFloat((l.distance / 1000).toFixed(2)),
            moving_time_min: parseFloat((l.moving_time / 60).toFixed(2)),
            pace:            isRunning(a) ? formatPaceFromSpeed(l.average_speed) : undefined,
            speed_kmh:       isRunning(a) ? undefined : parseFloat(((l.average_speed || 0) * 3.6).toFixed(1)),
            avg_hr:          l.average_heartrate,
            max_hr:          l.max_heartrate,
            cadence:         l.average_cadence,
            elevation_gain:  l.total_elevation_gain,
        }));
        return obj;
    }, [selectedFields]);

    const exportedData = useMemo(() => {
        let dataStr = '';

        if (source === 'garmin') {
            const rows = garminFiltered;
            const fields = GARMIN_FIELDS;
            if (format === 'json') {
                dataStr = JSON.stringify(rows.map(buildGarminObj), null, 2);
            } else if (format === 'csv') {
                const headers = fields.map(f => f.label);
                const body = rows.map(r => {
                    const o = buildGarminObj(r);
                    return fields.map(f => {
                        const v = o[f.key];
                        if (v === undefined || v === null) return '';
                        if (typeof v === 'string' && (v.includes(',') || v.includes('"'))) return `"${v.replace(/"/g, '""')}"`;
                        return v;
                    }).join(',');
                });
                dataStr = [headers.join(','), ...body].join('\n');
            } else if (format === 'text') {
                dataStr = rows.map(r => {
                    const o = buildGarminObj(r);
                    let line = `• ${new Date(o.date).toLocaleDateString('es-ES')}`;
                    if (o.hrv != null)       line += ` — VFC: ${o.hrv} ms`;
                    if (o.restingHR != null) line += `, FC reposo: ${o.restingHR} ppm`;
                    if (o.hrvStatus)         line += ` (${o.hrvStatus})`;
                    return line;
                }).join('\n');
            } else if (format === 'markdown') {
                const header    = `| ${fields.map(f => f.label).join(' | ')} |`;
                const separator = `| ${fields.map(() => '---').join(' | ')} |`;
                const body = rows.map(r => {
                    const o = buildGarminObj(r);
                    const vals = fields.map(f => {
                        const v = o[f.key];
                        if (v === undefined || v === null) return '';
                        if (f.key === 'date') return new Date(v).toLocaleDateString('es-ES');
                        return String(v).replace(/\|/g, '\\|');
                    });
                    return `| ${vals.join(' | ')} |`;
                });
                dataStr = `## VFC y FC reposo (Garmin) — ${rows.length} días\n\n` + [header, separator, ...body].join('\n');
            }
        } else {
        const filtered = filteredActivities;

        if (format === 'json') {
            dataStr = JSON.stringify(filtered.map(buildActivityObj), null, 2);

        } else if (format === 'csv') {
            const activeFields = ALL_FIELDS.filter(f => selectedFields.has(f.key) && f.key !== 'laps');
            const headers = activeFields.map(f => f.label);
            const rows = filtered.map(a => {
                const obj = buildActivityObj(a);
                return activeFields.map(f => {
                    const val = obj[f.key];
                    if (val === undefined || val === null) return '';
                    if (typeof val === 'string' && (val.includes(',') || val.includes('"')))
                        return `"${val.replace(/"/g, '""')}"`;
                    return val;
                });
            });
            dataStr = [headers.join(','), ...rows.map(r => r.join(','))].join('\n');

        } else if (format === 'text') {
            dataStr = filtered.map(a => {
                const obj = buildActivityObj(a);
                let line = `• ${new Date(a.start_date).toLocaleDateString('es-ES')} - ${a.name}: ${obj.distance_km ?? '?'}km en ${obj.time_min ? Math.round(obj.time_min) : '?'}min`;
                if (obj.pace)           line += `, Ritmo: ${obj.pace}/km`;
                if (obj.avg_hr)         line += `, FC: ${Math.round(obj.avg_hr)}bpm`;
                if (obj.elevation_gain) line += `, Desnivel: ${obj.elevation_gain}m`;
                if (obj.laps && obj.laps.length > 0) {
                    const laps = obj.laps.map(l => `[P${l.lap_index}: ${l.pace}]`).join(' ');
                    line += `\n    ${laps}`;
                }
                return line;
            }).join('\n');

        } else if (format === 'markdown') {
            const activeFields = ALL_FIELDS.filter(f => selectedFields.has(f.key) && f.key !== 'laps');
            const header    = `| ${activeFields.map(f => f.label).join(' | ')} |`;
            const separator = `| ${activeFields.map(() => '---').join(' | ')} |`;
            const rows = filtered.map(a => {
                const obj  = buildActivityObj(a);
                const vals = activeFields.map(f => {
                    const val = obj[f.key];
                    if (val === undefined || val === null) return '';
                    if (f.key === 'date') return new Date(val).toLocaleDateString('es-ES');
                    return String(val).replace(/\|/g, '\\|');
                });
                return `| ${vals.join(' | ')} |`;
            });
            let md = `## Actividades exportadas (${filtered.length})\n\n`;
            md += [header, separator, ...rows].join('\n');

            if (selectedFields.has('laps')) {
                const withLaps = filtered.filter(a => a.laps && a.laps.length > 0);
                if (withLaps.length > 0) {
                    md += '\n\n---\n\n### Parciales\n';
                    withLaps.forEach(a => {
                        md += `\n**${a.name}** (${new Date(a.start_date).toLocaleDateString('es-ES')})\n`;
                        md += `| Parcial | Distancia | Tiempo | Ritmo | FC Media |\n`;
                        md += `| --- | --- | --- | --- | --- |\n`;
                        a.laps.forEach(l => {
                            md += `| ${l.lap_index} | ${(l.distance / 1000).toFixed(2)}km | ${Math.round(l.moving_time / 60)}min | ${formatPaceFromSpeed(l.average_speed)}/km | ${l.average_heartrate ? Math.round(l.average_heartrate) : 'N/A'} |\n`;
                        });
                    });
                }
            }
            dataStr = md;
        }
        }

        return dataStr;
    }, [filteredActivities, format, selectedFields, source, garminFiltered, buildActivityObj]);

    const handleCopy = () => {
        navigator.clipboard.writeText(exportedData);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
    };

    const handleDownload = () => {
        const ext  = format === 'markdown' ? 'md' : format === 'text' ? 'txt' : format;
        const blob = new Blob([exportedData], { type: 'text/plain;charset=utf-8' });
        const url  = URL.createObjectURL(blob);
        const a    = document.createElement('a');
        a.href     = url;
        a.download = `actividades_${new Date().toISOString().slice(0, 10)}.${ext}`;
        a.click();
        URL.revokeObjectURL(url);
    };

    const handleEnrichAll = async () => {
        if (!onEnrichActivity) return;
        setEnriching(true);
        setEnrichProgress(0);
        const toEnrich = filteredActivities.filter(a => !a.laps);
        if (toEnrich.length === 0) { setEnriching(false); return; }
        let completed = 0;
        for (const activity of toEnrich) {
            await onEnrichActivity(activity.id);
            completed++;
            setEnrichProgress(Math.round((completed / toEnrich.length) * 100));
            await new Promise(r => setTimeout(r, 400));
        }
        setEnriching(false);
        setEnrichProgress(0);
    };

    const handleEnrichOne = async (id) => {
        if (!onEnrichActivity) return;
        setEnrichingId(id);
        await onEnrichActivity(id);
        setEnrichingId(null);
    };

    const toggleField = (key) => {
        setSelectedFields(prev => {
            const next = new Set(prev);
            if (next.has(key)) next.delete(key); else next.add(key);
            return next;
        });
    };

    const isGarmin          = source === 'garmin';
    const missingLapsCount  = filteredActivities.filter(a => !a.laps).length;
    const estimatedTokens   = Math.round(exportedData.length / 4);
    const tableFields       = ALL_FIELDS.filter(f => selectedFields.has(f.key) && f.key !== 'laps');

    return (
        <div className="space-y-4">
            {/* ── Filters card ── */}
            <Card className="p-6 ring-1 ring-slate-200 dark:ring-white/10 shadow-sm bg-white dark:bg-white/[0.03]">
                <div className="flex items-center gap-3 mb-5">
                    <div className="p-2 bg-[#f4f5f8] dark:bg-white/[0.05] rounded-md">
                        <ClipboardDocumentListIcon className="w-5 h-5 text-[#62666d] dark:text-[#8a8f98]" />
                    </div>
                    <div>
                        <Title className="text-xl font-semibold text-slate-900 dark:text-white">{t('exporter.title')}</Title>
                        <Text className="text-slate-500 dark:text-white/55 text-sm">{t('exporter.subtitle')}</Text>
                    </div>
                </div>

                {/* Source selector: Strava activities vs Garmin health */}
                <div className="flex rounded-xl border border-slate-200 dark:border-white/10 overflow-hidden mb-3 text-sm">
                    {[
                        { value: 'strava', label: 'Actividades (Strava)' },
                        { value: 'garmin', label: 'VFC y FC reposo (Garmin)' },
                    ].map(opt => (
                        <button
                            key={opt.value}
                            onClick={() => setSource(opt.value)}
                            className={`flex-1 px-4 py-2 font-semibold transition-colors ${
                                source === opt.value ? 'bg-white text-[#1b1c1f] dark:bg-[#232427] dark:text-[#f7f8f8]' : 'bg-white dark:bg-white/[0.03] text-slate-600 dark:text-white/75 hover:bg-slate-50 dark:hover:bg-white/[0.05]'
                            }`}
                        >
                            {opt.label}
                        </button>
                    ))}
                </div>

                {/* Export all toggle */}
                <div className="flex items-center gap-2 mb-3 p-3 border border-[#e6e7ea] dark:border-[#23252a] rounded-md">
                    <input
                        id="export-all-check"
                        type="checkbox"
                        checked={exportAll}
                        onChange={e => setExportAll(e.target.checked)}
                        className="w-4 h-4 accent-[rgb(var(--accent))] cursor-pointer"
                    />
                    <label htmlFor="export-all-check" className="text-sm font-medium text-[#1b1c1f] dark:text-[#f7f8f8] cursor-pointer select-none">
                        {isGarmin ? 'Exportar todos los registros (sin filtro de fecha)' : 'Exportar todas las actividades (sin ningún filtro)'}
                    </label>
                    {exportAll && (
                        <span className="ml-auto text-xs text-[#8a8f98]">
                            {isGarmin ? `${garminData?.length || 0} días` : `${activities?.length || 0} actividades`}
                        </span>
                    )}
                </div>

                {/* Main filters */}
                <div className={`space-y-3 transition-opacity ${exportAll ? 'opacity-40 pointer-events-none' : ''}`}>
                    {/* Primary: date range — two simple from/to fields */}
                    <div>
                        <Text className="mb-1.5 font-semibold text-xs text-slate-500 dark:text-white/55">{t('exporter.date_range')}</Text>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                                <label className="block mb-1 text-xs font-medium text-slate-500 dark:text-white/55">Desde</label>
                                <DatePicker
                                    className="w-full"
                                    value={dateRange?.from}
                                    onValueChange={from => setDateRange(prev => ({ ...prev, from }))}
                                    maxDate={dateRange?.to}
                                    locale={es}
                                    enableClear={false}
                                    placeholder="Desde"
                                />
                            </div>
                            <div>
                                <label className="block mb-1 text-xs font-medium text-slate-500 dark:text-white/55">Hasta</label>
                                <DatePicker
                                    className="w-full"
                                    value={dateRange?.to}
                                    onValueChange={to => setDateRange(prev => ({ ...prev, to }))}
                                    minDate={dateRange?.from}
                                    locale={es}
                                    enableClear={false}
                                    placeholder="Hasta"
                                />
                            </div>
                        </div>
                    </div>

                    {!isGarmin && <>
                    {/* Primary: running toggle + laps filter side by side */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <label htmlFor="only-running-check" className="flex items-center gap-2 p-3 bg-slate-50 dark:bg-white/[0.04] border border-slate-200 dark:border-white/10 rounded-xl cursor-pointer select-none">
                            <input
                                id="only-running-check"
                                type="checkbox"
                                checked={onlyRunning}
                                onChange={e => setOnlyRunning(e.target.checked)}
                                className="w-4 h-4 accent-blue-600 cursor-pointer"
                            />
                            <span className="text-sm font-semibold text-slate-700 dark:text-white/75">Solo running</span>
                        </label>

                        <div className="flex items-center gap-4 p-3 bg-slate-50 dark:bg-white/[0.04] border border-slate-200 dark:border-white/10 rounded-xl">
                            <span className="text-xs font-semibold text-slate-500 dark:text-white/55">Parciales</span>
                            {[
                                { value: 'all',     label: 'Indiferente' },
                                { value: 'with',    label: 'Con' },
                                { value: 'without', label: 'Sin' },
                            ].map(opt => (
                                <label key={opt.value} className="flex items-center gap-1.5 cursor-pointer select-none text-sm text-slate-700 dark:text-white/75">
                                    <input
                                        type="radio"
                                        name="laps-filter"
                                        value={opt.value}
                                        checked={lapsFilter === opt.value}
                                        onChange={() => setLapsFilter(opt.value)}
                                        className="accent-slate-600 cursor-pointer"
                                    />
                                    {opt.label}
                                </label>
                            ))}
                        </div>
                    </div>

                    {/* Advanced filters — collapsed by default */}
                    <div>
                        <button
                            onClick={() => setShowAdvanced(s => !s)}
                            className="flex items-center gap-1.5 text-xs font-semibold text-slate-500 dark:text-white/55 hover:text-slate-700 dark:hover:text-white transition-colors"
                        >
                            <AdjustmentsHorizontalIcon className="w-4 h-4" />
                            Filtros avanzados
                            {(Number(minDist) > 0 || Number(minElev) > 0 || Number(minHR) > 0 || Number(maxHR) > 0) && (
                                <span className="px-1.5 py-0.5 bg-[#f4f5f8] dark:bg-white/[0.06] text-[#62666d] dark:text-[#8a8f98] rounded-full text-xs font-semibold">activos</span>
                            )}
                            <ChevronDownIcon className={`w-4 h-4 transition-transform ${showAdvanced ? 'rotate-180' : ''}`} />
                        </button>
                        {showAdvanced && (
                            <Grid numItems={1} numItemsSm={3} className="gap-4 mt-3">
                                <div>
                                    <Text className="mb-1.5 font-semibold text-xs text-slate-500 dark:text-white/55">Dist. mínima (km)</Text>
                                    <NumberInput value={minDist} onValueChange={setMinDist} min={0} placeholder="0" />
                                </div>
                                <div>
                                    <Text className="mb-1.5 font-semibold text-xs text-slate-500 dark:text-white/55">Desnivel mínimo (m)</Text>
                                    <NumberInput value={minElev} onValueChange={setMinElev} min={0} placeholder="0" />
                                </div>
                                <div>
                                    <Text className="mb-1.5 font-semibold text-xs text-slate-500 dark:text-white/55">FC Media (mín – máx)</Text>
                                    <div className="flex gap-2">
                                        <NumberInput value={minHR} onValueChange={setMinHR} min={0} placeholder="Min" />
                                        <NumberInput value={maxHR} onValueChange={setMaxHR} min={0} placeholder="Max" />
                                    </div>
                                </div>
                            </Grid>
                        )}
                    </div>
                    </>}
                </div>

                {/* Stats summary chips */}
                <div className="flex flex-wrap gap-2 mt-4">
                    {isGarmin ? (
                        <span className="px-2.5 py-1 bg-slate-100 dark:bg-white/[0.04] text-slate-700 dark:text-white/75 text-xs rounded-lg font-semibold">
                            {garminFiltered.length} / {garminData?.length || 0} días con VFC/FC reposo
                        </span>
                    ) : (
                        <>
                        <span className="px-2.5 py-1 bg-slate-100 dark:bg-white/[0.04] text-slate-700 dark:text-white/75 text-xs rounded-lg font-semibold">
                            {filteredActivities.length} / {activities?.length || 0} actividades
                        </span>
                        {Object.entries(typeCounts).map(([type, count]) => (
                            <span key={type} className="px-2.5 py-1 bg-[#f4f5f8] dark:bg-white/[0.06] text-[#62666d] dark:text-[#8a8f98] text-xs rounded-md font-medium">
                                {type}: {count}
                            </span>
                        ))}
                        </>
                    )}
                </div>
            </Card>

            {/* ── Fields + Format card ── */}
            <Card className="p-5 ring-1 ring-slate-200 dark:ring-white/10 shadow-sm bg-white dark:bg-white/[0.03]">
                <div className="flex flex-col md:flex-row gap-6">
                    <div className="flex-1">
                        <Text className="mb-2 font-semibold text-xs text-slate-500 dark:text-white/55">Campos a exportar</Text>
                        {isGarmin ? (
                            <div className="flex flex-wrap gap-2">
                                {GARMIN_FIELDS.map(f => (
                                    <span key={f.key} className="px-3 py-1 rounded-full text-xs font-medium  border bg-[#1b1c1f] text-white border-[#1b1c1f] dark:bg-[#f7f8f8] dark:text-[#08090a] dark:border-[#f7f8f8]">
                                        {f.label}
                                    </span>
                                ))}
                            </div>
                        ) : (
                            <div className="flex flex-wrap gap-2">
                                {ALL_FIELDS.map(f => (
                                    <button
                                        key={f.key}
                                        onClick={() => toggleField(f.key)}
                                        className={`px-3 py-1 rounded-full text-xs font-medium border transition-colors ${
                                            selectedFields.has(f.key)
                                                ? 'bg-[#1b1c1f] text-white border-[#1b1c1f] dark:bg-[#f7f8f8] dark:text-[#08090a] dark:border-[#f7f8f8]'
                                                : 'bg-white dark:bg-white/[0.03] text-slate-500 dark:text-white/55 border-slate-300 dark:border-white/10 hover:border-slate-400'
                                        }`}
                                    >
                                        {f.label}
                                    </button>
                                ))}
                            </div>
                        )}
                    </div>
                    <div className="w-full md:w-44 shrink-0">
                        <Text className="mb-2 font-semibold text-xs text-slate-500 dark:text-white/55">Formato</Text>
                        <Select value={format} onValueChange={setFormat} enableClear={false}>
                            <SelectItem value="json">JSON</SelectItem>
                            <SelectItem value="csv">CSV</SelectItem>
                            <SelectItem value="text">Texto</SelectItem>
                            <SelectItem value="markdown">Markdown</SelectItem>
                        </Select>
                    </div>
                </div>
            </Card>

            {/* ── Preview card ── */}
            <Card className="p-5 ring-1 ring-slate-200 dark:ring-white/10 shadow-sm bg-white dark:bg-white/[0.03]">
                <div className="flex flex-wrap justify-between items-center gap-3 mb-3">
                    {/* View mode toggle */}
                    <div className="flex items-center gap-3">
                        <Text className="font-semibold text-slate-700 dark:text-white/75">Vista previa</Text>
                        <div className="flex rounded-lg border border-slate-200 dark:border-white/10 overflow-hidden text-xs">
                            <button
                                onClick={() => setPreviewMode('raw')}
                                className={`px-3 py-1.5 flex items-center gap-1 transition-colors ${previewMode === 'raw' ? 'bg-slate-800 text-white' : 'bg-white dark:bg-white/[0.03] text-slate-600 dark:text-white/75 hover:bg-slate-50 dark:hover:bg-white/[0.05]'}`}
                            >
                                <CodeBracketIcon className="w-3.5 h-3.5" /> Raw
                            </button>
                            <button
                                onClick={() => setPreviewMode('table')}
                                className={`px-3 py-1.5 flex items-center gap-1 transition-colors ${previewMode === 'table' ? 'bg-slate-800 text-white' : 'bg-white dark:bg-white/[0.03] text-slate-600 dark:text-white/75 hover:bg-slate-50 dark:hover:bg-white/[0.05]'}`}
                            >
                                <TableCellsIcon className="w-3.5 h-3.5" /> Tabla
                            </button>
                        </div>
                    </div>

                    {/* Actions */}
                    <div className="flex items-center gap-2 flex-wrap">
                        {!isGarmin && missingLapsCount > 0 && onEnrichActivity && (
                            <>
                                <Text className="text-xs text-slate-500 dark:text-white/55">{missingLapsCount} sin parciales</Text>
                                <Button size="xs" variant="light" color="blue" icon={ArrowPathIcon} loading={enriching} onClick={handleEnrichAll}>
                                    Enriquecer todas
                                </Button>
                            </>
                        )}
                        <Button size="xs" variant="secondary" color={copied ? 'emerald' : 'slate'} onClick={handleCopy} icon={copied ? CheckIcon : ClipboardDocumentListIcon}>
                            {copied ? 'Copiado' : 'Copiar'}
                        </Button>
                        <Button size="xs" variant="secondary" color="slate" onClick={handleDownload} icon={ArrowDownTrayIcon}>
                            Descargar
                        </Button>
                    </div>
                </div>

                {enriching && (
                    <div className="mb-3">
                        <ProgressBar value={enrichProgress} color="blue" className="mt-1" />
                        <Text className="text-xs text-center mt-1 text-slate-500 dark:text-white/55">Descargando parciales… {enrichProgress}%</Text>
                    </div>
                )}

                {previewMode === 'table' && isGarmin ? (
                    <div className="overflow-auto max-h-96 border border-slate-200 dark:border-white/10 rounded-xl">
                        <table className="w-full text-xs text-left">
                            <thead className="bg-slate-100 dark:bg-white/[0.04] sticky top-0 z-10">
                                <tr>
                                    {GARMIN_FIELDS.map(f => (
                                        <th key={f.key} className="px-3 py-2 font-semibold text-slate-600 dark:text-white/75 whitespace-nowrap">{f.label}</th>
                                    ))}
                                </tr>
                            </thead>
                            <tbody>
                                {garminFiltered.map((r, i) => {
                                    const o = buildGarminObj(r);
                                    return (
                                        <tr key={r.date} className={i % 2 === 0 ? 'bg-white dark:bg-white/[0.03]' : 'bg-slate-50 dark:bg-white/[0.04]'}>
                                            {GARMIN_FIELDS.map(f => (
                                                <td key={f.key} className="px-3 py-2 text-slate-700 dark:text-white/75 whitespace-nowrap">
                                                    {f.key === 'date'
                                                        ? new Date(o.date).toLocaleDateString('es-ES')
                                                        : (o[f.key] ?? '—')}
                                                </td>
                                            ))}
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                ) : previewMode === 'table' ? (
                    <div className="overflow-auto max-h-96 border border-slate-200 dark:border-white/10 rounded-xl">
                        <table className="w-full text-xs text-left">
                            <thead className="bg-slate-100 dark:bg-white/[0.04] sticky top-0 z-10">
                                <tr>
                                    {tableFields.map(f => (
                                        <th key={f.key} className="px-3 py-2 font-semibold text-slate-600 dark:text-white/75 whitespace-nowrap">{f.label}</th>
                                    ))}
                                    {selectedFields.has('laps') && (
                                        <th className="px-3 py-2 font-semibold text-slate-600 dark:text-white/75">Parciales</th>
                                    )}
                                    {onEnrichActivity && <th className="px-3 py-2 w-8" />}
                                </tr>
                            </thead>
                            <tbody>
                                {filteredActivities.map((a, i) => {
                                    const obj = buildActivityObj(a);
                                    return (
                                        <tr key={a.id} className={i % 2 === 0 ? 'bg-white dark:bg-white/[0.03]' : 'bg-slate-50 dark:bg-white/[0.04]'}>
                                            {tableFields.map(f => (
                                                <td key={f.key} className="px-3 py-2 text-slate-700 dark:text-white/75 whitespace-nowrap">
                                                    {f.key === 'date'
                                                        ? new Date(obj.date).toLocaleDateString('es-ES')
                                                        : (obj[f.key] ?? '—')}
                                                </td>
                                            ))}
                                            {selectedFields.has('laps') && (
                                                <td className="px-3 py-2 text-slate-500 dark:text-white/55 whitespace-nowrap">
                                                    {a.laps ? `${a.laps.length} parciales` : '—'}
                                                </td>
                                            )}
                                            {onEnrichActivity && (
                                                <td className="px-3 py-2">
                                                    {!a.laps && (
                                                        <button
                                                            onClick={() => handleEnrichOne(a.id)}
                                                            disabled={enrichingId === a.id}
                                                            title="Obtener parciales"
                                                            className="text-blue-400 hover:text-accent disabled:opacity-40"
                                                        >
                                                            <ArrowPathIcon className={`w-3.5 h-3.5 ${enrichingId === a.id ? 'animate-spin' : ''}`} />
                                                        </button>
                                                    )}
                                                </td>
                                            )}
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                ) : (
                  <>
                    {!isGarmin && onEnrichActivity && missingLapsCount > 0 && (
                        <div className="mb-3 border border-slate-200 dark:border-white/10 rounded-xl p-3 bg-slate-50 dark:bg-white/[0.04]">
                            <Text className="text-xs font-semibold text-slate-500 dark:text-white/55 mb-2">
                                Carreras sin parciales ({missingLapsCount}) — pulsa para obtenerlos
                            </Text>
                            <div className="flex flex-wrap gap-2 max-h-32 overflow-auto">
                                {filteredActivities.filter(a => !a.laps).map(a => (
                                    <button
                                        key={a.id}
                                        onClick={() => handleEnrichOne(a.id)}
                                        disabled={enrichingId === a.id}
                                        title="Obtener parciales de esta carrera"
                                        className="flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border border-slate-300 dark:border-white/10 bg-white dark:bg-white/[0.03] text-slate-600 dark:text-white/75 hover:border-slate-300 hover:text-accent disabled:opacity-40 transition-colors"
                                    >
                                        <ArrowPathIcon className={`w-3.5 h-3.5 ${enrichingId === a.id ? 'animate-spin' : ''}`} />
                                        <span className="truncate max-w-[12rem]">{a.name}</span>
                                        <span className="text-slate-500 dark:text-white/55">{new Date(a.start_date).toLocaleDateString('es-ES')}</span>
                                    </button>
                                ))}
                            </div>
                        </div>
                    )}
                    <textarea
                        className="w-full h-96 p-4 font-mono text-sm bg-slate-50 dark:bg-white/[0.04] border border-slate-200 dark:border-white/10 rounded-xl focus:ring-2 focus:ring-accent/40 focus:border-transparent outline-none resize-none"
                        value={exportedData}
                        readOnly
                    />
                  </>
                )}

                {/* Footer stats */}
                <div className="mt-3 flex justify-between items-center text-slate-500 dark:text-white/55 text-xs">
                    <div className="flex gap-3">
                        <span>
                            Caracteres: <span className="font-semibold text-slate-600 dark:text-white/75">{exportedData.length.toLocaleString()}</span>
                        </span>
                        <span>
                            Tokens aprox.:{' '}
                            <span className={`font-semibold ${estimatedTokens > 100000 ? 'text-red-500' : estimatedTokens > 50000 ? 'text-amber-500' : 'text-slate-600 dark:text-white/75'}`}>
                                {estimatedTokens.toLocaleString()}
                            </span>
                        </span>
                    </div>
                    <span className=" font-medium">{format}</span>
                </div>
            </Card>
        </div>
    );
};

export default DataExporter;
