import { describe, it, expect } from 'vitest';
import { isValidSubscription } from './push.js';

const keys = { p256dh: 'x', auth: 'y' };

describe('isValidSubscription', () => {
  it('acepta los servicios de push de los navegadores', () => {
    expect(isValidSubscription({ endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys })).toBe(true);
    expect(isValidSubscription({ endpoint: 'https://updates.push.services.mozilla.com/wpush/v2/abc', keys })).toBe(true);
    expect(isValidSubscription({ endpoint: 'https://web.push.apple.com/abc', keys })).toBe(true);
  });
  it('rechaza otros hosts, http, puertos y suscripciones sin claves (SSRF)', () => {
    expect(isValidSubscription({ endpoint: 'https://169.254.169.254/latest', keys })).toBe(false);
    expect(isValidSubscription({ endpoint: 'http://fcm.googleapis.com/x', keys })).toBe(false);
    expect(isValidSubscription({ endpoint: 'https://fcm.googleapis.com:8443/x', keys })).toBe(false);
    expect(isValidSubscription({ endpoint: 'https://evilfcm.googleapis.com.attacker.io/x', keys })).toBe(false);
    expect(isValidSubscription({ endpoint: 'https://fcm.googleapis.com/x', keys: {} })).toBe(false);
    expect(isValidSubscription(null)).toBe(false);
  });
});
