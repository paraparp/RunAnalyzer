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
});
