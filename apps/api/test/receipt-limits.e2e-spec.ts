import { INestApplication } from '@nestjs/common';
import { readdirSync, existsSync, rmSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { ATTACHMENT_LIMITS } from '../src/attachments/attachments.service';
import { signUp } from './utils/auth';
import { createTestApp } from './utils/create-test-app';
import { truncateAll } from './utils/database';

/**
 * API-ATT-15..17 (F-15).
 *
 * The 5-receipt cap was a count followed by an insert, so parallel uploads
 * all saw "fewer than five" and all succeeded (8 of 8 in the review). There
 * was also no limit on total storage per user.
 */
const FIXTURES = resolve(__dirname, 'fixtures');
const UPLOAD_DIR = resolve(process.env.UPLOAD_DIR ?? './var/uploads-test');
const RECEIPT = join(FIXTURES, 'receipt.png');
const RECEIPT_BYTES = statSync(RECEIPT).size;

const storedFiles = () => (existsSync(UPLOAD_DIR) ? readdirSync(UPLOAD_DIR) : []);

describe('Receipt limits (e2e)', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let cookie: string;

  // Room for exactly three receipts per user, so the quota is reachable in a test.
  const QUOTA = RECEIPT_BYTES * 3;

  beforeAll(async () => {
    ({ app, dataSource } = await createTestApp((builder) =>
      builder.overrideProvider(ATTACHMENT_LIMITS).useValue({ perPurchase: 5, userBytes: QUOTA }),
    ));
  });

  beforeEach(async () => {
    await truncateAll(dataSource);
    rmSync(UPLOAD_DIR, { recursive: true, force: true });
    ({ cookie } = await signUp(app));
  });

  afterAll(async () => {
    rmSync(UPLOAD_DIR, { recursive: true, force: true });
    await app.close();
  });

  const newPurchase = async (): Promise<string> => {
    const created = await request(app.getHttpServer())
      .post('/api/v1/purchases')
      .set('Cookie', cookie)
      .send({ productName: 'Phone', category: 'ELECTRONICS', purchaseDate: '2026-10-27', price: 1 })
      .expect(201);
    return (created.body as { id: string }).id;
  };

  const upload = (purchaseId: string) =>
    request(app.getHttpServer())
      .post(`/api/v1/purchases/${purchaseId}/attachments`)
      .set('Cookie', cookie)
      .attach('file', RECEIPT);

  it('API-ATT-15 parallel uploads cannot exceed the per-purchase cap', async () => {
    // A larger quota for this case, so only the per-purchase cap is in play.
    const limits = app.get<{ perPurchase: number; userBytes: number }>(ATTACHMENT_LIMITS);
    limits.userBytes = RECEIPT_BYTES * 100;

    const purchaseId = await newPurchase();
    const results = await Promise.all(Array.from({ length: 8 }, () => upload(purchaseId)));
    const statuses = results.map((r) => r.status).sort();

    expect(statuses).toEqual([201, 201, 201, 201, 201, 400, 400, 400]);
    const [{ count }] = await dataSource.query(
      'SELECT count(*)::int AS count FROM attachments WHERE purchase_id = $1',
      [purchaseId],
    );
    expect(count).toBe(5);
    // A refused upload leaves nothing on disk.
    expect(storedFiles()).toHaveLength(5);

    limits.userBytes = QUOTA;
  });

  it('API-ATT-16 a user cannot store more than their quota, across purchases', async () => {
    const first = await newPurchase();
    const second = await newPurchase();

    await upload(first).expect(201);
    await upload(first).expect(201);
    await upload(second).expect(201);

    const refused = await upload(second).expect(400);
    expect(refused.body.error.code).toBe('VALIDATION_ERROR');
    expect(refused.body.error.message).toMatch(/storage/i);
    expect(storedFiles()).toHaveLength(3);
  });

  it('API-ATT-17 parallel uploads cannot overshoot the quota either', async () => {
    const ids = await Promise.all(Array.from({ length: 6 }, () => newPurchase()));
    const results = await Promise.all(ids.map((id) => upload(id)));

    expect(results.filter((r) => r.status === 201)).toHaveLength(3);
    expect(storedFiles()).toHaveLength(3);
  });
});
