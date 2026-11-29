// Mapa 3D de la sesión con MapLibre: relieve real (teselas de elevación públicas
// de AWS, formato terrarium) y la ruta coloreada por ritmo o por FC. Se carga
// bajo demanda (lazy) desde SessionStreams: MapLibre pesa y solo hace falta al
// pulsar "3D". El mapa base es el mismo proveedor de teselas que el resto de la
// app (lib/mapTiles), como capa raster.
import { useMemo, useState } from 'react';
import Map, { Source, Layer, NavigationControl } from 'react-map-gl/maplibre';
import { setWorkerUrl } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
// MapLibre procesa la ruta y el relieve en un worker que busca junto a su propio
// archivo; con el empaquetado de Vite no lo encuentra. Se le da la URL explícita.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { getDarkMapTileUrl, getLightMapTileUrl, getMapAttribution } from '../lib/mapTiles';
import { formatPaceFromSecPerKm } from '../lib/timeFormat';
import useTheme from '../hooks/useTheme';
import { RAMP, coloredSegments } from '../lib/routeColors';

setWorkerUrl(workerUrl);

const TERRAIN_TILES = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';

/** URL de teselas estilo Leaflet ({s}, {r}) → lista que entiende MapLibre. */
const rasterTiles = (url) => ['a', 'b', 'c'].map((s) => url.replace('{s}', s).replace('{r}', ''));

export default function Route3DMap({ series, className = '' }) {
  const { isDark } = useTheme();
  const hasHr = series.some((p) => p.hr != null);
  const [mode, setMode] = useState('pace');
  const key = mode === 'hr' && hasHr ? 'hr' : 'pace';
  const { scale, data } = useMemo(() => coloredSegments(series, key), [series, key]);

  const bounds = useMemo(() => {
    const pts = series.filter((p) => p.lat != null);
    if (pts.length < 2) return null;
    const lats = pts.map((p) => p.lat), lngs = pts.map((p) => p.lng);
    return [[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]];
  }, [series]);

  const mapStyle = useMemo(() => ({
    version: 8,
    sources: {
      base: { type: 'raster', tiles: rasterTiles(isDark ? getDarkMapTileUrl() : getLightMapTileUrl()), tileSize: 256, attribution: getMapAttribution(isDark ? 'dark' : 'light') },
      dem: { type: 'raster-dem', tiles: [TERRAIN_TILES], encoding: 'terrarium', tileSize: 256, maxzoom: 14 },
    },
    layers: [{ id: 'base', type: 'raster', source: 'base' }],
    terrain: { source: 'dem', exaggeration: 1.6 },
  }), [isDark]);

  if (!bounds) return null;
  const fmt = (x) => (key === 'hr' ? `${Math.round(x)} ppm` : `${formatPaceFromSecPerKm(x, '—')}/km`);

  return (
    <div className={`relative ${className}`}>
      <Map
        initialViewState={{ bounds, fitBoundsOptions: { padding: 40 }, pitch: 60, bearing: -20 }}
        mapStyle={mapStyle}
        style={{ width: '100%', height: '100%' }}
        maxPitch={80}
        attributionControl={{ compact: true }}
      >
        <NavigationControl position="bottom-right" visualizePitch />
        <Source id="route" type="geojson" data={data}>
          <Layer id="route-casing" type="line" paint={{ 'line-color': '#ffffff', 'line-width': 7, 'line-opacity': 0.85 }} layout={{ 'line-cap': 'round', 'line-join': 'round' }} />
          <Layer id="route-line" type="line" paint={{ 'line-color': ['get', 'color'], 'line-width': 4 }} layout={{ 'line-cap': 'round', 'line-join': 'round' }} />
        </Source>
      </Map>

      <div className="absolute left-2 top-2 flex flex-col gap-1.5">
        <div className="flex rounded bg-white/90 dark:bg-slate-900/90 shadow text-xs font-semibold overflow-hidden">
          {[['pace', 'Ritmo'], ...(hasHr ? [['hr', 'FC']] : [])].map(([id, label]) => (
            <button key={id} type="button" onClick={() => setMode(id)}
              className={`px-2.5 py-1 cursor-pointer ${key === id ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900' : 'text-slate-600 dark:text-white/75'}`}>
              {label}
            </button>
          ))}
        </div>
        {scale && (
          <div className="rounded bg-white/90 dark:bg-slate-900/90 shadow px-2 py-1 text-[10px] text-slate-600 dark:text-white/75">
            <div className="flex h-1.5 w-28 rounded overflow-hidden">{RAMP.map((c) => <span key={c} className="flex-1" style={{ background: c }} />)}</div>
            <div className="flex justify-between tabular-nums mt-0.5"><span>{fmt(scale.lo)}</span><span>{fmt(scale.hi)}</span></div>
          </div>
        )}
      </div>
    </div>
  );
}
