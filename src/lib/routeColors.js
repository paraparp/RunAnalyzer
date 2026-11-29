// Ruta coloreada por una métrica (ritmo o FC) para el mapa 3D (Route3DMap).
// Rampa de color de lo bajo a lo alto (en ritmo, lo bajo es lo rápido).
/** Puntos a cada lado en la media móvil de la métrica. */
export const SMOOTH = 8;

export const RAMP = ['#38bdf8', '#4ade80', '#facc15', '#fb923c', '#f43f5e'];

/** Cuantiles p5..p95 para que un pico suelto no aplaste la escala. */
function scaleOf(values) {
  const v = values.filter((x) => x != null && Number.isFinite(x)).sort((a, b) => a - b);
  if (v.length < 2) return null;
  const q = (p) => v[Math.min(v.length - 1, Math.max(0, Math.round(p * (v.length - 1))))];
  const lo = q(0.05), hi = q(0.95);
  return hi > lo ? { lo, hi } : null;
}

const colorFor = (x, scale) => {
  if (x == null || !scale) return '#94a3b8';
  const t = Math.min(1, Math.max(0, (x - scale.lo) / (scale.hi - scale.lo)));
  return RAMP[Math.min(RAMP.length - 1, Math.floor(t * RAMP.length))];
};

/** Tramos consecutivos con el color de su métrica: una LineString por tramo. */
export function coloredSegments(points, key) {
  const raw = points.filter((p) => p.lat != null && p.lng != null);
  // Media móvil (±SMOOTH puntos): el ritmo punto a punto tiene ruido y la ruta
  // salía como un arcoíris; así se ven los tramos rápidos y lentos de verdad.
  const pts = raw.map((p, i) => {
    const win = raw.slice(Math.max(0, i - SMOOTH), i + SMOOTH + 1).map((q) => q[key]).filter((x) => x != null && Number.isFinite(x));
    return { ...p, [key]: win.length ? win.reduce((s, x) => s + x, 0) / win.length : null };
  });
  const scale = scaleOf(pts.map((p) => p[key]));
  const features = [];
  for (let k = 1; k < pts.length; k++) {
    const a = pts[k - 1], b = pts[k];
    features.push({
      type: 'Feature',
      properties: { color: colorFor(b[key], scale) },
      geometry: { type: 'LineString', coordinates: [[a.lng, a.lat], [b.lng, b.lat]] },
    });
  }
  return { scale, data: { type: 'FeatureCollection', features } };
}
