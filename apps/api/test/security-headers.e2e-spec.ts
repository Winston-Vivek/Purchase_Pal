import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createTestApp } from './utils/create-test-app';

/**
 * API-SEC-01..03 (F-06, F-16).
 *
 * The API is reachable directly at *.onrender.com as well as through
 * Vercel's rewrite, so it cannot rely on Vercel for its headers. It sent no
 * security headers, advertised `X-Powered-By: Express`, and its private JSON
 * left caching to whoever was in between (Vercel marked it `public`).
 */
describe('Security headers (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    ({ app } = await createTestApp());
  });

  afterAll(async () => {
    await app.close();
  });

  it('API-SEC-01 API responses carry the browser-safety headers', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/health').expect(200);

    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(res.headers['strict-transport-security']).toMatch(/max-age=\d+/);
    expect(res.headers['content-security-policy']).toMatch(/default-src 'none'/);
  });

  it('API-SEC-02 the server does not advertise its framework', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/health');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('API-SEC-03 API responses, errors included, are never cached', async () => {
    const ok = await request(app.getHttpServer()).get('/api/v1/health');
    const denied = await request(app.getHttpServer()).get('/api/v1/auth/me').expect(401);

    expect(ok.headers['cache-control']).toBe('no-store');
    expect(denied.headers['cache-control']).toBe('no-store');
  });
});
