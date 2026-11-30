import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { signUp } from './utils/auth';
import { createTestApp } from './utils/create-test-app';
import { truncateAll } from './utils/database';

/**
 * API-VAL-01..09: inputs that used to crash the API with a 500.
 *
 * F-11: `null` for a field that cannot be empty slipped past @IsOptional()
 * and reached a NOT NULL column.
 * F-12: overflow, impossible dates, oversized bodies and duplicate-key races
 * surfaced as 500 instead of a 4xx the client can act on.
 * F-18: names made only of spaces were accepted.
 *
 * Every case asserts the app's error shape, not just the status.
 */
describe('Input hardening (e2e)', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let cookie: string;
  let purchaseId: string;
  let serviceId: string;

  beforeAll(async () => {
    ({ app, dataSource } = await createTestApp());
  });

  beforeEach(async () => {
    await truncateAll(dataSource);
    ({ cookie } = await signUp(app, { email: 'ada@test.dev' }));
    const purchase = await request(app.getHttpServer())
      .post('/api/v1/purchases')
      .set('Cookie', cookie)
      .send({
        productName: 'Laptop',
        category: 'ELECTRONICS',
        purchaseDate: '2026-10-01',
        price: 50000,
      })
      .expect(201);
    purchaseId = purchase.body.id;
    const service = await request(app.getHttpServer())
      .post(`/api/v1/purchases/${purchaseId}/services`)
      .set('Cookie', cookie)
      .send({ serviceDate: '2026-10-20', description: 'Fan cleaned' })
      .expect(201);
    serviceId = service.body.id;
  });

  afterAll(async () => {
    await app.close();
  });

  const http = () => request(app.getHttpServer());

  const expectFieldError = (
    body: { error: { code: string; fields?: Record<string, string> } },
    field: string,
  ) => {
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(body.error.fields?.[field]).toEqual(expect.any(String));
  };

  // ---- F-11 ---------------------------------------------------------------

  it.each(['productName', 'category', 'purchaseDate', 'price', 'currency', 'returnClosed'])(
    'API-VAL-01 PATCH /purchases/:id with %s: null is 400, not 500',
    async (field) => {
      const res = await http()
        .patch(`/api/v1/purchases/${purchaseId}`)
        .set('Cookie', cookie)
        .send({ [field]: null })
        .expect(400);
      expectFieldError(res.body, field);
    },
  );

  it('API-VAL-02 fields that may be cleared still accept null', async () => {
    const res = await http()
      .patch(`/api/v1/purchases/${purchaseId}`)
      .set('Cookie', cookie)
      .send({ seller: null, notes: null, returnDeadline: null })
      .expect(200);
    expect(res.body.seller).toBeNull();
  });

  it('API-VAL-03 PATCH /services/:id with description: null is 400', async () => {
    const res = await http()
      .patch(`/api/v1/services/${serviceId}`)
      .set('Cookie', cookie)
      .send({ description: null })
      .expect(400);
    expectFieldError(res.body, 'description');
  });

  it('API-VAL-04 PATCH /users/me with name: null is 400', async () => {
    const res = await http()
      .patch('/api/v1/users/me')
      .set('Cookie', cookie)
      .send({ name: null })
      .expect(400);
    expectFieldError(res.body, 'name');
  });

  it.each(['warrantyAlertDays', 'returnAlertDays', 'serviceAlertDays', 'emailReminders'])(
    'API-VAL-05 PATCH /users/me/settings with %s: null is 400',
    async (field) => {
      const res = await http()
        .patch('/api/v1/users/me/settings')
        .set('Cookie', cookie)
        .send({ [field]: null })
        .expect(400);
      expectFieldError(res.body, field);
    },
  );

  // ---- F-12 ---------------------------------------------------------------

  it('API-VAL-06 a price or cost too large for the column is 400', async () => {
    const tooBig = 1e12;
    const created = await http()
      .post('/api/v1/purchases')
      .set('Cookie', cookie)
      .send({ productName: 'Yacht', category: 'OTHER', purchaseDate: '2026-10-01', price: tooBig })
      .expect(400);
    expectFieldError(created.body, 'price');

    const patched = await http()
      .patch(`/api/v1/purchases/${purchaseId}`)
      .set('Cookie', cookie)
      .send({ price: tooBig })
      .expect(400);
    expectFieldError(patched.body, 'price');

    const service = await http()
      .post(`/api/v1/purchases/${purchaseId}/services`)
      .set('Cookie', cookie)
      .send({ serviceDate: '2026-10-20', description: 'Gold plating', cost: tooBig })
      .expect(400);
    expectFieldError(service.body, 'cost');

    // The largest value the column holds is still accepted.
    await http()
      .patch(`/api/v1/purchases/${purchaseId}`)
      .set('Cookie', cookie)
      .send({ price: 9_999_999_999.99 })
      .expect(200);
  });

  it('API-VAL-07 a next-service date that never happened is 400 on create and update', async () => {
    const created = await http()
      .post(`/api/v1/purchases/${purchaseId}/services`)
      .set('Cookie', cookie)
      .send({ serviceDate: '2026-10-20', description: 'Check', nextServiceDate: '2027-02-30' })
      .expect(400);
    expectFieldError(created.body, 'nextServiceDate');

    const patched = await http()
      .patch(`/api/v1/services/${serviceId}`)
      .set('Cookie', cookie)
      .send({ nextServiceDate: '2027-02-30' })
      .expect(400);
    expectFieldError(patched.body, 'nextServiceDate');
  });

  it('API-VAL-08 an oversized JSON body is 413 PAYLOAD_TOO_LARGE', async () => {
    const res = await http()
      .patch(`/api/v1/purchases/${purchaseId}`)
      .set('Cookie', cookie)
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ notes: 'x'.repeat(200_000) }))
      .expect(413);
    expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('API-VAL-09 parallel registrations of one address: one 201, the rest 409', async () => {
    const attempts = await Promise.all(
      Array.from({ length: 5 }, () =>
        http()
          .post('/api/v1/auth/register')
          .send({ name: 'Racer', email: 'race@test.dev', password: 'Passw0rd1' }),
      ),
    );
    const statuses = attempts.map((r) => r.status).sort();
    expect(statuses).toEqual([201, 409, 409, 409, 409]);
    for (const r of attempts.filter((a) => a.status === 409)) {
      expect(r.body.error.code).toBe('CONFLICT');
    }
  });

  // ---- F-18 ---------------------------------------------------------------

  it('API-VAL-10 a name made only of spaces is rejected', async () => {
    const purchase = await http()
      .post('/api/v1/purchases')
      .set('Cookie', cookie)
      .send({ productName: '   ', category: 'OTHER', purchaseDate: '2026-10-01', price: 1 })
      .expect(400);
    expectFieldError(purchase.body, 'productName');

    const profile = await http()
      .patch('/api/v1/users/me')
      .set('Cookie', cookie)
      .send({ name: '   ' })
      .expect(400);
    expectFieldError(profile.body, 'name');
  });
});
