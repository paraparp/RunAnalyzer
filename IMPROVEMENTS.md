# Improvements

Dependencias candidatas para mejorar RunAnalyzer, ordenadas por impacto.

## Prioridad alta (infraestructura)

### 1. Sentry — monitorización de errores
- Paquetes: `@sentry/react` (frontend) y `@sentry/node` (funciones de `api/`).
- Por qué: ahora no hay nada que capture errores en producción. Con sync de Garmin/Strava, push y llamadas a IA, los fallos de los usuarios no se ven.
- Nota: respetar el límite de 12 funciones de Vercel Hobby (no crear funciones nuevas en `api/`).

### 2. TanStack Query — cache y estado de servidor
- Paquetes: `@tanstack/react-query`, `@tanstack/query-sync-storage-persister` / `@tanstack/react-query-persist-client`.
- Por qué: cache, reintentos, refetch al volver a la app, estados de carga/error y soporte offline de forma estándar.
- Encaja con el arranque incremental con IndexedDB: `persistQueryClient` + `idb-keyval` (ya instalado) puede sustituir la lógica propia.

### 3. date-fns — manejo de fechas
- Paquete: `date-fns` (o `dayjs`).
- Por qué: hay unas 407 llamadas a `new Date(` en `src/`. Semanas ISO, zonas horarias y comparaciones tipo "hace un año" son fuente habitual de bugs.

## Prioridad media (producto)

### 4. Vercel Analytics + Speed Insights
- Paquetes: `@vercel/analytics`, `@vercel/speed-insights`.
- Por qué: saber qué pantallas se usan de verdad y medir Web Vitals reales. Coste casi nulo.

### 5. PostHog (opcional)
- Paquete: `posthog-js`.
- Por qué: feature flags, funnels (p. ej. cuántos activan los avisos push) y session replay.

## Funcionalidades de running

### `@turf/turf` — análisis geoespacial
- Detectar rutas habituales y segmentos repetidos, heatmaps por zona, distancia a puntos de interés.

### `simple-statistics` — estadística
- Regresiones, percentiles y outliers para tendencias de FC/ritmo y eficiencia aeróbica en el tiempo.

### `comlink` + Web Workers — rendimiento
- Sacar del hilo principal los cálculos pesados (GAP sobre streams, parseo de FIT con `@garmin/fitsdk`).

## Limpieza

- **`maplibre-gl` y `react-map-gl`**: sin uso en `src/` (los mapas usan Leaflet). Comprobar `api/` y `server.js` y eliminar si tampoco se usan ahí.
- **`@tremor/react`**: se usa en ~25 archivos, pero Tremor v3 está prácticamente sin mantenimiento. A medio plazo, plantear migrar esos componentes a Recharts directo (ya instalado) o a componentes propios.

## Orden sugerido

1. Sentry
2. TanStack Query
3. Limpieza de `maplibre-gl` / `react-map-gl`
4. date-fns (migración gradual)
5. Analytics
6. Resto según necesidad de producto
