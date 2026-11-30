import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { RecordingMailer } from '../src/common/mail/recording.mailer';
import { signUp } from './utils/auth';
import { createTestApp } from './utils/create-test-app';
import { truncateAll } from './utils/database';

/**
 * API-AUTH-30..32, API-USR-09.
 *
 * F-14: logout only cleared the browser cookie. A copy of the cookie (shared
 * computer, proxy log, malware) kept working for its full 7 days.
 * F-08: an email change left every existing session signed in, including on
 * devices the owner no longer controls.
 */
describe('Session revocation (e2e)', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let mailer: RecordingMailer;

  const PASSWORD = 'Passw0rd1';

  beforeAll(async () => {
    ({ app, dataSource, mailer } = await createTestApp());
  });

  beforeEach(async () => {
    await truncateAll(dataSource);
    mailer.clear();
  });

  afterAll(async () => {
    await app.close();
  });

  const http = () => request(app.getHttpServer());
  const me = (cookie: string) => http().get('/api/v1/auth/me').set('Cookie', cookie);

  const login = async (email: string): Promise<string> => {
    const res = await http()
      .post('/api/v1/auth/login')
      .send({ email, password: PASSWORD })
      .expect(200);
    const raw = res.headers['set-cookie'] as unknown as string[];
    const cookie = raw.find((c) => c.startsWith('access_token='));
    if (!cookie) throw new Error('no cookie');
    return cookie;
  };

  it('API-AUTH-30 a cookie copied before logout stops working after it', async () => {
    const { cookie } = await signUp(app, { email: 'ada@test.dev', password: PASSWORD });

    await http().post('/api/v1/auth/logout').set('Cookie', cookie).expect(204);

    // The browser dropped its copy; this is someone else's copy of the same token.
    await me(cookie).expect(401);
  });

  it('API-AUTH-31 logging out on one device leaves the other signed in', async () => {
    await signUp(app, { email: 'ada@test.dev', password: PASSWORD });
    const laptop = await login('ada@test.dev');
    const phone = await login('ada@test.dev');

    await http().post('/api/v1/auth/logout').set('Cookie', laptop).expect(204);

    await me(laptop).expect(401);
    await me(phone).expect(200);
  });

  it('API-AUTH-32 logout without a session, or with a bad one, is still 204', async () => {
    await http().post('/api/v1/auth/logout').expect(204);
    await http().post('/api/v1/auth/logout').set('Cookie', 'access_token=garbage').expect(204);
  });

  it('API-USR-09 confirming a new email ends existing sessions', async () => {
    const { cookie } = await signUp(app, { email: 'old@test.dev', password: PASSWORD });
    const otherDevice = await login('old@test.dev');
    mailer.clear();

    await http()
      .post('/api/v1/users/me/email')
      .set('Cookie', cookie)
      .send({ email: 'new@test.dev', currentPassword: PASSWORD })
      .expect(202);
    const link = /confirm-email\?token=([A-Za-z0-9_-]+)/.exec(
      mailer.to('new@test.dev')[0]?.text ?? '',
    );
    await http().post('/api/v1/users/me/email/confirm').send({ token: link?.[1] }).expect(200);

    await me(cookie).expect(401);
    await me(otherDevice).expect(401);

    // Signing in again with the new address works.
    await me(await login('new@test.dev')).expect(200);
  });
});
