import { describe, it, expect, vi } from 'vitest';

// Solo se carga el idioma activo; al cambiar, se baja el otro y se usa.
vi.stubGlobal('localStorage', { getItem: () => 'es', setItem: () => {} });
const { default: i18n, i18nReady } = await import('./i18n');

describe('i18n bajo demanda', () => {
  it('arranca con el idioma guardado y cambia cargando el otro', async () => {
    await i18nReady;
    expect(i18n.language).toBe('es');
    expect(i18n.hasResourceBundle('en', 'translation')).toBe(false);
    await i18n.changeLanguage('en');
    expect(i18n.hasResourceBundle('en', 'translation')).toBe(true);
    expect(i18n.t('palette.action_language')).not.toBe('palette.action_language');
  });
});
