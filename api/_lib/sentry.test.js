import { describe, it, expect } from 'vitest';
import { scrubEvent } from './sentry.js';

describe('scrubEvent', () => {
  it('quita cuerpo, cookies, cabeceras de auth y secretos de la URL', () => {
    const e = scrubEvent({
      request: {
        url: 'https://x.app/api/strava/token?code=abc123&state=ok',
        data: { username: 'yo@x.com', password: 'secreta' },
        cookies: { sb: 'tok' },
        headers: { Authorization: 'Bearer jwt', Cookie: 'a=b', 'User-Agent': 'UA' },
        query_string: 'code=abc123&state=ok',
      },
      user: { id: 'u1', email: 'yo@x.com', ip_address: '1.2.3.4' },
    });
    expect(e.request.data).toBeUndefined();
    expect(e.request.cookies).toBeUndefined();
    expect(e.request.headers).toEqual({ 'User-Agent': 'UA' });
    expect(e.request.url).toBe('https://x.app/api/strava/token?code=[filtrado]&state=ok');
    expect(e.request.query_string).toBe('code=[filtrado]&state=ok');
    expect(e.user).toEqual({ id: 'u1' });
  });
  it('deja pasar eventos sin request', () => {
    expect(scrubEvent({ message: 'x' })).toEqual({ message: 'x' });
  });
  it('filtra la clave de Gemini en migas y spans de llamadas salientes', () => {
    const e = scrubEvent({
      breadcrumbs: [{ category: 'http', data: { url: 'https://generativelanguage.googleapis.com/v1/models/x:generate?key=AIzaSECRETO' } }],
      spans: [{ description: 'POST https://api.x/y?key=AIzaSECRETO', data: { 'url.full': 'https://api.x/y?key=AIzaSECRETO', 'http.query': '?key=AIzaSECRETO' } }],
    });
    const json = JSON.stringify(e);
    expect(json).not.toContain('AIzaSECRETO');
    expect(e.breadcrumbs[0].data.url).toContain('key=[filtrado]');
  });
  it('filtra consultas sin "?" (url.query), fragmentos y cualquier atributo', () => {
    const e = scrubEvent({
      spans: [{ data: { 'url.query': 'key=AIzaSECRETO&alt=sse', 'url.fragment': 'access_token=TOK', otro: 'x?api_key=K1' } }],
      contexts: { trace: { data: { 'url.full': 'https://a.b/c?key=AIzaSECRETO' } } },
      request: { headers: { 'x-goog-api-key': 'AIzaSECRETO' } },
    });
    const json = JSON.stringify(e);
    expect(json).not.toMatch(/AIzaSECRETO|TOK|K1/);
    expect(e.spans[0].data['url.query']).toBe('key=[filtrado]&alt=sse');
  });
});
