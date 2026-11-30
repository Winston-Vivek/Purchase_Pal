import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { createTestApp } from './utils/create-test-app';
import { truncateAll } from './utils/database';

/**
 * API-AUTH-34..37: the session hint cookie.
 *
 * The session cookie is httpOnly, so the web app cannot see whether one
 * exists and had to ask /auth/me on every page load, even for visitors who
 * have never signed in. A second, readable cookie holding no secret tells it
 * whether asking is worthwhile. The server still decides everything: the
 * hint grants nothing.
 */
describe('Session hint cookie (e2e)', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  const CREDS = { name: 'Ada', email: 'ada@test.dev', password: 'Passw0rd1' };

  beforeAll(async () => {
    ({ app, dataSource } = await createTestApp());
  });

  beforeEach(async () => {
    await truncateAll(dataSource);
  });

  afterAll(async () => {
    await app.close();
  });

  const http = () => request(app.getHttpServer());
  const cookies = (res: request.Response): string[] => {
    const raw: unknown = res.headers['set-cookie'];
    if (Array.isArray(raw)) return raw as string[];
    return typeof raw === 'string' ? [raw] : [];
  };
  const find = (res: request.Response, name: string) =>
    cookies(res).find((c) => c.startsWith(`${name}=`));
  const auth = (res: request.Response) => find(res, 'access_token') as string;

  it('API-AUTH-34 register and login set a readable hint holding no secret', async () => {
    for (const res of [
      await http().post('/api/v1/auth/register').send(CREDS).expect(201),
      await http()
        .post('/api/v1/auth/login')
        .send({ email: CREDS.email, password: CREDS.password })
        .expect(200),
    ]) {
      const hint = find(res, 'signed_in');
      expect(hint).toMatch(/^signed_in=1;/);
      // Readable by the web app, unlike the session itself.
      expect(hint).not.toMatch(/HttpOnly/i);
      expect(auth(res)).toMatch(/HttpOnly/i);
      // Lives exactly as long as the session.
      expect(hint).toMatch(/Max-Age=604800/);
    }
  });

  it('API-AUTH-35 a password change re-issues the hint with the new session', async () => {
    const reg = await http().post('/api/v1/auth/register').send(CREDS).expect(201);
    const res = await http()
      .patch('/api/v1/auth/password')
      .set('Cookie', auth(reg))
      .send({ currentPassword: CREDS.password, newPassword: 'N3wPassw0rd' })
      .expect(200);
    expect(find(res, 'signed_in')).toMatch(/^signed_in=1;/);
  });

  it('API-AUTH-36 logout clears the hint', async () => {
    const reg = await http().post('/api/v1/auth/register').send(CREDS).expect(201);
    const res = await http().post('/api/v1/auth/logout').set('Cookie', auth(reg)).expect(204);
    expect(find(res, 'signed_in')).toMatch(/^signed_in=;|Expires=Thu, 01 Jan 1970/);
  });

  it('API-AUTH-37 a dead session clears a stale hint along with the 401', async () => {
    const res = await http()
      .get('/api/v1/auth/me')
      .set('Cookie', 'access_token=not-a-real-token; signed_in=1')
      .expect(401);
    expect(find(res, 'signed_in')).toMatch(/^signed_in=;|Expires=Thu, 01 Jan 1970/);
  });

  it('API-AUTH-37 a visitor with no session gets no cookie noise on a 401', async () => {
    const res = await http().get('/api/v1/auth/me').expect(401);
    expect(find(res, 'signed_in')).toBeUndefined();
  });
});
