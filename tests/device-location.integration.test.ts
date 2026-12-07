import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { nativeFetch } from './device-location-test-setup';
import { createApp } from '../apps/api/dist/app.js';
import { Database } from '../apps/api/dist/database.js';
import { passwordHash } from '../apps/api/dist/security.js';
const original = process.env.DATABASE_URL ?? 'postgresql://eliza:eliza_local@127.0.0.1:54329/eliza';
const admin = new Database(),
  name = `eliza_geo_${Date.now()}`;
let db: Database, app: Awaited<ReturnType<typeof createApp>>, url: string;
const here = () => ({ latitude: 59.9139, longitude: 10.7522, accuracy: 5, timestamp: Date.now() });
const far = () => ({ ...here(), latitude: 60.1 });
const credentials = { email: 'geo@example.test', password: 'owner-test-password-12345' };
class Client {
  cookies = new Map<string, string>();
  position: (() => ReturnType<typeof here>) | null = here;
  async request(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST') {
    const res = await nativeFetch(url + path, {
      method,
      headers: {
        Origin: 'http://localhost:5173',
        'X-Eliza-Request': '1',
        'Content-Type': 'application/json',
        Cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '),
        ...(this.position ? { 'X-Eliza-Location': JSON.stringify(this.position()) } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    for (const cookie of res.headers.getSetCookie()) {
      const [key, value] = cookie.split(';')[0].split('=');
      if (value) this.cookies.set(key, value);
      else this.cookies.delete(key);
    }
    return { status: res.status, body: await res.json() };
  }
  login(environment = 'management') {
    return this.request('/api/auth/login', { ...credentials, environment });
  }
}
const manager = new Client();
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
describe.sequential('workspaces and location restrictions', () => {
  it('permits locally fetched scan previews while retaining the default script policy', async () => {
    const response = await nativeFetch(url + '/api/health');
    expect(response.status).toBe(200);
    const policy = response.headers.get('Content-Security-Policy');
    expect(policy).toContain("frame-src 'self' blob:");
    expect(policy).toContain("img-src 'self' data: blob:");
    expect(policy).toContain("script-src 'self'");
  });

  it('does not create an owner when the first position is absent', async () => {
    manager.position = null;
    const body = {
      ...credentials,
      storeName: 'Geo store',
      ownerName: 'Owner',
      currency: 'NOK',
      timezone: 'Europe/Oslo',
    };
    expect((await manager.request('/api/auth/setup', body)).body.code).toBe(
      'DEVICE_LOCATION_REQUIRED',
    );
    expect((await db.pool.query('SELECT id FROM organizations')).rowCount).toBe(0);
    manager.position = here;
    expect((await manager.request('/api/auth/setup', body)).status).toBe(201);
    const devices = (await manager.request('/api/devices')).body;
    expect(devices[0]).toMatchObject({
      locationMode: 'origin',
      locationRadius: 250,
      originLatitude: here().latitude,
    });
  });
  it('requires a precise current position on protected requests, including session-only cookies and mixed-case routes', async () => {
    manager.position = far;
    for (const path of ['/api/products', '/API/products', '/api/PRODUCTS']) {
      const response = await manager.request(path);
      expect(response.status).toBe(403);
      expect(response.body.code).toBe('DEVICE_LOCATION_OUTSIDE');
    }
    const device = manager.cookies.get('eliza_device')!;
    manager.cookies.delete('eliza_device');
    expect((await manager.request('/api/products')).body.code).toBe('DEVICE_LOCATION_OUTSIDE');
    manager.cookies.set('eliza_device', device);
    manager.position = null;
    expect((await manager.request('/api/products')).body.code).toBe('DEVICE_LOCATION_REQUIRED');
    manager.position = () => ({ ...here(), accuracy: 150 });
    expect((await manager.request('/api/products')).body.code).toBe('DEVICE_LOCATION_INACCURATE');
    manager.position = here;
    expect((await manager.request('/api/products')).status).toBe(200);
  });
  it.each([
    ['management', '/'],
    ['pos', '/pos'],
    ['price_tags', '/price-tags'],
    ['price_check', '/price-check'],
  ])('remembers %s and checks its API access on later visits', async (environment, path) => {
    const client = new Client();
    expect((await client.request('/api/auth/device-environment')).body.registered).toBe(false);
    expect((await client.login(environment)).body).toMatchObject({ environment, path });
    expect((await client.request('/api/auth/device-environment')).body).toMatchObject({
      registered: true,
      type: environment,
      locationRequired: true,
    });
    if (environment !== 'management') expect(client.cookies.has('eliza_session')).toBe(false);
    client.position = far;
    expect((await client.request('/api/auth/location-check')).body.code).toBe(
      'DEVICE_LOCATION_OUTSIDE',
    );
    client.position = here;
    expect((await client.request('/api/auth/location-check')).status).toBe(200);
    if (environment !== 'management') expect((await client.login('management')).status).toBe(401);
  });
  it('connects checkout by manager password but requires a cashier PIN to operate; outside requests cannot open a shift', async () => {
    const client = new Client();
    expect((await client.login('pos')).status).toBe(200);
    expect(
      (
        await client.request('/api/pos/shifts', {
          requestId: crypto.randomUUID(),
          openingCash: '100.00',
        })
      ).status,
    ).toBe(401);
    await db.pool.query('UPDATE employees SET employee_code=$1,pin_hash=$2 WHERE email=$3', [
      'OWNER',
      await passwordHash('123456'),
      credentials.email,
    ]);
    expect(
      (await client.request('/api/pos/login', { employeeCode: 'OWNER', pin: '123456' })).status,
    ).toBe(200);
    client.position = far;
    expect(
      (
        await client.request('/api/pos/shifts', {
          requestId: crypto.randomUUID(),
          openingCash: '100.00',
        })
      ).body.code,
    ).toBe('DEVICE_LOCATION_OUTSIDE');
    expect((await db.pool.query('SELECT id FROM shifts')).rowCount).toBe(0);
    client.position = here;
    expect(
      (
        await client.request('/api/pos/shifts', {
          requestId: crypto.randomUUID(),
          openingCash: '100.00',
        })
      ).status,
    ).toBe(201);
  });
  it('restricts enrollment to managers while allowing staff on an already connected management device', async () => {
    const role = (await db.pool.query("SELECT id,store_id FROM roles WHERE name='Cashier' LIMIT 1"))
      .rows[0];
    await db.pool.query(
      'INSERT INTO employees(store_id,role_id,name,email,password_hash) VALUES($1,$2,$3,$4,$5)',
      [
        role.store_id,
        role.id,
        'Staff',
        'staff@geo.test',
        await passwordHash('staff-password-12345'),
      ],
    );
    const client = new Client(),
      staff = { email: 'staff@geo.test', password: 'staff-password-12345' };
    expect((await client.request('/api/auth/login', staff)).status).toBe(403);
    expect((await client.login()).status).toBe(200);
    expect((await client.request('/api/auth/logout', {})).status).toBe(200);
    expect((await client.request('/api/auth/login', staff)).status).toBe(200);
    expect((await client.request('/api/device-locations')).status).toBe(403);
  });
  it('keeps legacy devices unrestricted until a manager enables a rule, and enforces versioned place policies', async () => {
    const client = new Client();
    await client.login();
    const session = (await client.request('/api/auth/session')).body;
    await db.pool.query(
      "UPDATE devices SET location_mode='none',origin_latitude=NULL,origin_longitude=NULL WHERE id=$1",
      [session.device.id],
    );
    client.position = null;
    expect((await client.request('/api/products')).status).toBe(200);
    let device = (await manager.request('/api/devices')).body.find(
      (d: any) => d.id === session.device.id,
    );
    const update = (d: any, more: unknown) =>
      manager.request(
        '/api/devices/' + d.id,
        {
          name: d.name,
          active: true,
          locationMode: 'places',
          locationVersion: d.locationVersion,
          ...(more as object),
        },
        'PATCH',
      );
    expect((await update(device, {})).status).toBe(400);
    const place = (
      await manager.request('/api/device-locations', {
        name: 'Store',
        latitude: here().latitude,
        longitude: here().longitude,
        radius: 250,
      })
    ).body;
    expect((await update(device, {})).status).toBe(200);
    expect((await update(device, {})).status).toBe(409);
    client.position = far;
    expect((await client.request('/api/products')).body.code).toBe('DEVICE_LOCATION_OUTSIDE');
    client.position = here;
    expect((await client.request('/api/products')).status).toBe(200);
    expect(
      (await manager.request('/api/device-locations/' + place.id, undefined, 'DELETE')).status,
    ).toBe(400);
    expect(
      (
        await manager.request(
          '/api/device-locations/' + place.id,
          { ...place, id: undefined, version: place.version - 1 },
          'PATCH',
        )
      ).status,
    ).toBe(400);
    const moved = await manager.request(
      '/api/device-locations/' + place.id,
      {
        name: place.name,
        latitude: far().latitude,
        longitude: far().longitude,
        radius: 250,
        version: place.version,
      },
      'PATCH',
    );
    expect(moved.status).toBe(200);
    expect((await client.request('/api/products')).body.code).toBe('DEVICE_LOCATION_OUTSIDE');
    client.position = far;
    expect((await client.request('/api/products')).status).toBe(200);
  });
  it('isolates places and device rules between shops', async () => {
    const other = new Client();
    const old = process.env.ALLOW_REGISTRATION;
    process.env.ALLOW_REGISTRATION = 'true';
    try {
      expect(
        (
          await other.request('/api/auth/register', {
            storeName: 'Other',
            ownerName: 'Other',
            email: 'other@geo.test',
            password: 'other-password-12345',
            currency: 'NOK',
            timezone: 'Europe/Oslo',
          })
        ).status,
      ).toBe(201);
      expect((await other.request('/api/device-locations')).body).toEqual([]);
      const place = (await manager.request('/api/device-locations')).body[0];
      expect(
        (
          await other.request(
            '/api/device-locations/' + place.id,
            { name: 'Hijack', latitude: 0, longitude: 0, radius: 250, version: place.version },
            'PATCH',
          )
        ).status,
      ).toBe(404);
      expect(
        (await other.request('/api/device-locations/' + place.id, undefined, 'DELETE')).status,
      ).toBe(404);
      const device = (await manager.request('/api/devices')).body[0];
      expect(
        (
          await other.request(
            '/api/devices/' + device.id,
            {
              name: 'Hijack',
              active: true,
              locationMode: 'none',
              locationVersion: device.locationVersion,
            },
            'PATCH',
          )
        ).status,
      ).toBe(404);
    } finally {
      if (old === undefined) delete process.env.ALLOW_REGISTRATION;
      else process.env.ALLOW_REGISTRATION = old;
    }
  });
});
