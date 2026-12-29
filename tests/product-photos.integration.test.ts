import { beforeAll, afterAll, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { createApp } from '../apps/api/dist/app.js';
import { Database } from '../apps/api/dist/database.js';

const original = process.env.DATABASE_URL ?? 'postgresql://eliza:eliza_local@127.0.0.1:54329/eliza';
const name = `eliza_photos_test_${Date.now()}`;
const admin = new Database();
let db: Database, app: Awaited<ReturnType<typeof createApp>>, url: string;
class Client {
  cookies = new Map<string, string>();
  async request(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST') {
    const response = await fetch(url + '/api' + path, {
      method,
      headers: {
        Origin: 'http://localhost:5173',
        'X-Eliza-Request': '1',
        'Content-Type': 'application/json',
        Cookie: [...this.cookies].map(([key, value]) => key + '=' + value).join('; '),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    for (const cookie of response.headers.getSetCookie()) {
      const [key, value] = cookie.split(';')[0].split('=');
      if (value) this.cookies.set(key, value);
    }
    return { status: response.status, body: await response.json() };
  }
  file(path: string) {
    return fetch(url + '/api' + path, {
      headers: { Cookie: [...this.cookies].map(([key, value]) => key + '=' + value).join('; ') },
    });
  }
}
beforeAll(async () => {
  await admin.pool.query(`CREATE DATABASE ${name}`);
  const parsed = new URL(original);
  parsed.pathname = '/' + name;
  process.env.DATABASE_URL = parsed.toString();
  execFileSync(process.execPath, ['apps/api/dist/migrate.js'], { env: process.env });
  db = new Database();
  app = await createApp();
  await app.listen(0, '127.0.0.1');
  url = await app.getUrl();
});
afterAll(async () => {
  if (app) await app.close();
  if (db) await db.onModuleDestroy();
  process.env.DATABASE_URL = original;
  await admin.pool.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
  await admin.onModuleDestroy();
});
const front = 'data:image/jpeg;base64,/9j/AA==',
  back = 'data:image/jpeg;base64,/9j/BB==';
const owner = new Client();
const product = (sku: string, extra = {}) => ({
  name: 'Product ' + sku,
  sku,
  category: 'Dairy',
  unit: 'piece',
  price: '70',
  minStock: '2',
  barcodes: ['CODE-' + sku],
  ...extra,
});
const listed = async (id: string) =>
  (await owner.request('/products?photos=ref')).body.find((p: any) => p.id === id);
let withPhotos: any, plain: any;
beforeAll(async () => {
  expect(
    (
      await owner.request('/auth/setup', {
        storeName: 'Photo store',
        ownerName: 'Owner',
        email: 'owner@photos.test',
        password: 'owner-password-12345',
        currency: 'NOK',
        timezone: 'Europe/Oslo',
      })
    ).status,
  ).toBe(201);
  withPhotos = (await owner.request('/products', product('A', { images: [front, back] }))).body;
  plain = (await owner.request('/products', product('B'))).body;
});
it('lists products with a photo reference instead of the photo data', async () => {
  const full = (await owner.request('/products')).body;
  const light = (await owner.request('/products?photos=ref')).body;
  expect(light.map((p: any) => p.id)).toEqual(full.map((p: any) => p.id));
  // Everything except the photos is identical to the full list.
  expect(light.map(({ photo: _photo, ...rest }: any) => rest)).toEqual(
    full.map(({ image: _image, images: _images, ...rest }: any) => rest),
  );
  expect((await listed(withPhotos.id)).photo).toMatch(/^[0-9a-f]{12}$/);
  expect((await listed(plain.id)).photo).toBe('');
});
it('still sends photos to pages opened before this version', async () => {
  const row = (await owner.request('/products')).body.find((p: any) => p.id === withPhotos.id);
  expect(row).toMatchObject({ image: front, images: [front, back] });
});
it('reads one product with its whole gallery and the same figures as the list', async () => {
  const one = await owner.request('/products/' + withPhotos.id);
  expect(one.status).toBe(200);
  expect(one.body).toEqual(
    (await owner.request('/products')).body.find((p: any) => p.id === withPhotos.id),
  );
  expect((await owner.request('/products/00000000-0000-4000-8000-000000000000')).status).toBe(404);
});
it('serves the cover photo at an address that changes with the photo', async () => {
  const before = (await listed(withPhotos.id)).photo;
  const photo = await owner.file(`/products/${withPhotos.id}/photo?v=${before}`);
  expect(photo.status).toBe(200);
  expect(photo.headers.get('content-type')).toBe('image/jpeg');
  expect(photo.headers.get('cache-control')).toBe('private, max-age=31536000, immutable');
  expect(Buffer.from(await photo.arrayBuffer()).toString('base64')).toBe('/9j/AA==');

  await owner.request(
    '/products/' + withPhotos.id,
    product('A', { images: [back, front] }),
    'PATCH',
  );
  const after = (await listed(withPhotos.id)).photo;
  expect(after).not.toBe(before);
  // A stale address may answer, but must not be remembered as that version.
  const stale = await owner.file(`/products/${withPhotos.id}/photo?v=${before}`);
  expect(stale.headers.get('cache-control')).toBe('no-store');
  const missing = await owner.file(`/products/${plain.id}/photo?v=${before}`);
  expect(missing.status).toBe(404);
  expect(missing.headers.get('cache-control')).toBe('no-store');
});
it('never loses photos when a row from the light list is saved back', async () => {
  const row = await listed(withPhotos.id);
  const { cost: _cost, ...rest } = row;
  expect(
    (await owner.request('/products/' + row.id, { ...rest, name: 'Renamed' }, 'PATCH')).status,
  ).toBe(200);
  expect((await owner.request('/products/' + row.id)).body).toMatchObject({
    name: 'Renamed',
    images: [back, front],
  });
});
it('keeps products and photos inside their store and behind sign-in', async () => {
  const other = (
    await db.pool.query(
      `INSERT INTO stores(organization_id,name,currency,timezone)
       SELECT organization_id,'Other','NOK','Europe/Oslo' FROM stores LIMIT 1 RETURNING id`,
    )
  ).rows[0].id;
  const foreign = (
    await db.pool.query(
      `INSERT INTO products(store_id,name,sku,category,unit,price,min_stock,image,images)
       VALUES($1,'Foreign','F','X','piece',1,0,$2,$3::jsonb) RETURNING id`,
      [other, front, JSON.stringify([front])],
    )
  ).rows[0].id;
  expect((await owner.request('/products/' + foreign)).status).toBe(404);
  expect((await owner.file(`/products/${foreign}/photo`)).status).toBe(404);
  expect(await listed(foreign)).toBeUndefined();
  const guest = new Client();
  expect((await guest.request('/products/' + withPhotos.id)).status).toBe(401);
  expect((await guest.file(`/products/${withPhotos.id}/photo`)).status).toBe(401);
});
