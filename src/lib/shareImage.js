// Convierte un nodo del DOM en PNG y lo comparte: menú nativo en el móvil,
// descarga en escritorio. Lo usan la tarjeta de sesión y la de "Tu año".

/** Nombre de archivo seguro a partir de un título. */
export const safeFileName = (title, fallback = 'imagen') =>
  `${String(title || '').replace(/[^\w\d-]+/g, '_').slice(0, 40) || fallback}.png`;

/**
 * @returns {Promise<'shared'|'downloaded'|'cancelled'>}
 * Lanza un Error con mensaje legible si no se pudo generar la imagen.
 */
export async function shareNodeAsImage(node, { title, fileName }) {
  // html-to-image solo hace falta al compartir: fuera del bundle principal.
  const { toBlob } = await import('html-to-image');
  // Las fuentes de Google no se pueden incrustar (CORS): se usa la del sistema.
  const blob = await toBlob(node, { pixelRatio: 2, skipFonts: true, cacheBust: true });
  if (!blob) throw new Error('No se pudo generar la imagen.');
  const file = new File([blob], fileName, { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title });
      return 'shared';
    } catch (e) {
      if (e?.name === 'AbortError') return 'cancelled';
      throw e;
    }
  }
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: file.name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return 'downloaded';
}
