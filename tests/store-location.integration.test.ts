import { checkStoreLocation } from '../apps/api/dist/device-location.js';
import { beforeAll, beforeEach, afterAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { createApp } from '../apps/api/dist/app.js';
import { Database } from '../apps/api/dist/database.js';
import { passwordHash } from '../apps/api/dist/security.js';
import { nativeFetch } from './device-location-test-setup';
const original = process.env.DATABASE_URL ?? 'postgresql://eliza:eliza_local@127.0.0.1:54329/eliza',
  name = `eliza_store_geo_${Date.now()}`,
  admin = new Database();
let db: Database,
  app: Awaited<ReturnType<typeof createApp>>,
  url: string,
  store: string,
  place: any;
const here = () => ({ latitude: 59.9139, longitude: 10.7522, accuracy: 5, timestamp: Date.now() }),
  far = () => ({ ...here(), latitude: 60.1 });
const account = { email: 'store-geo@test.example', password: 'owner-password-12345' };
class Client {
  cookies = new Map<string, string>();
  position: (() => ReturnType<typeof here>) | null = here;
  async request(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST') {
    const r = await nativeFetch(url + '/api' + path, {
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
    for (const c of r.headers.getSetCookie()) {
      const [k, v] = c.split(';')[0].split('=');
      if (v) this.cookies.set(k, v);
      else this.cookies.delete(k);
    }
    return { status: r.status, body: await r.json() };
  }
  login(environment = 'management') {
    return this.request('/auth/login', { ...account, environment });
  }
}
const manager = new Client(),
  legacy = new Client(),
  pos = new Client();
const policy = async () => (await manager.request('/device-locations/policy')).body;
async function setPolicy(required: boolean) {
  return manager.request(
    '/device-locations/policy',
    { required, version: (await policy()).version },
    'PATCH',
  );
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
  expect(
    (
      await manager.request('/auth/setup', {
        ...account,
        storeName: 'Store geofence',
        ownerName: 'Owner',
        currency: 'NOK',
        timezone: 'Europe/Oslo',
      })
    ).status,
  ).toBe(201);
  store = (await manager.request('/auth/session')).body.store.id;
  expect((await legacy.login()).status).toBe(200);
  pos.position = far;
  expect((await pos.login('pos')).status).toBe(200);
  await db.pool.query(
    "UPDATE devices SET location_mode='none',origin_latitude=NULL,origin_longitude=NULL WHERE store_id=$1",
    [store],
  );
  await db.pool.query('UPDATE employees SET pin_hash=$1 WHERE email=$2', [
    await passwordHash('123456'),
    account.email,
  ]);
});
beforeEach(async () => {
  await db.pool.query('DELETE FROM auth_attempts');
});
afterAll(async () => {
  await app?.close();
  await db?.onModuleDestroy();
  process.env.DATABASE_URL = original;
  await admin.pool.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
  await admin.onModuleDestroy();
});
describe.sequential('store-wide geographic access', () => {
  it('keeps current access until explicitly enabled and requires an allowed place', async () => {
    expect(await policy()).toEqual({ required: false, version: 1 });
    legacy.position = far;
    expect((await legacy.request('/products')).status).toBe(200);
    expect((await setPolicy(true)).status).toBe(400);
    expect((await policy()).required).toBe(false);
    place = (
      await manager.request('/device-locations', {
        name: 'Shop',
        latitude: far().latitude,
        longitude: far().longitude,
        radius: 250,
      })
    ).body;
    expect((await setPolicy(true)).status).toBe(400);
    expect((await policy()).required).toBe(false);
    expect(
      (
        await manager.request(
          '/device-locations/' + place.id,
          {
            name: place.name,
            latitude: here().latitude,
            longitude: here().longitude,
            radius: 250,
            version: place.version,
          },
          'PATCH',
        )
      ).status,
    ).toBe(200);
  });
  it('only lets device managers enable the store rule, checks versions, and audits changes', async () => {
    const cashier = (await manager.request('/team/roles')).body.find(
      (r: any) => r.name === 'Cashier',
    );
    expect(
      (
        await manager.request('/team', {
          name: 'Staff',
          employeeCode: 'STAFF',
          pin: '123456',
          roleId: cashier.id,
          email: 'store-geo-staff@test.example',
          password: 'staff-password-12345',
        })
      ).status,
    ).toBe(201);
    const staff = new Client();
    staff.cookies = new Map(manager.cookies);
    expect(
      (
        await staff.request('/auth/login', {
          email: 'store-geo-staff@test.example',
          password: 'staff-password-12345',
        })
      ).status,
    ).toBe(200);
    expect(
      (await staff.request('/device-locations/policy', { required: true, version: 1 }, 'PATCH'))
        .status,
    ).toBe(403);
    expect(
      (await manager.request('/device-locations/policy', { required: true, version: 99 }, 'PATCH'))
        .status,
    ).toBe(409);
    expect((await setPolicy(true)).body).toEqual({ required: true, version: 2 });
    expect(
      (
        await db.pool.query(
          "SELECT id FROM audits WHERE store_id=$1 AND action='Store location policy updated'",
          [store],
        )
      ).rowCount,
    ).toBe(1);
  });
  it('blocks fresh browsers outside the shop before issuing any device or session, for every workspace', async () => {
    const before = (
      await db.pool.query('SELECT count(*)::int AS n FROM devices WHERE store_id=$1', [store])
    ).rows[0].n;
    for (const environment of ['management', 'pos', 'price_tags', 'price_check']) {
      const client = new Client();
      client.position = far;
      const r = await client.login(environment);
      expect(r.status).toBe(403);
      expect(r.body.code).toBe('DEVICE_LOCATION_OUTSIDE');
      expect(client.cookies.size).toBe(0);
    }
    expect(
      (await db.pool.query('SELECT count(*)::int AS n FROM devices WHERE store_id=$1', [store]))
        .rows[0].n,
    ).toBe(before);
  });
  it('rejects absent or inaccurate positions and permits an accurate first login inside', async () => {
    const client = new Client();
    client.position = null;
    expect((await client.login()).body.code).toBe('DEVICE_LOCATION_REQUIRED');
    client.position = () => ({ ...here(), accuracy: 150 });
    expect((await client.login()).body.code).toBe('DEVICE_LOCATION_INACCURATE');
    client.position = here;
    expect((await client.login()).status).toBe(200);
    expect((await client.request('/auth/session')).body.store.id).toBe(store);
  });
  it('applies immediately to existing unrestricted devices, session-only cookies and PIN login', async () => {
    expect((await legacy.request('/auth/device-environment')).body.locationRequired).toBe(true);
    expect((await legacy.request('/products')).body.code).toBe('DEVICE_LOCATION_OUTSIDE');
    const device = legacy.cookies.get('eliza_device')!;
    legacy.cookies.delete('eliza_device');
    expect((await legacy.request('/products')).body.code).toBe('DEVICE_LOCATION_OUTSIDE');
    legacy.cookies.set('eliza_device', device);
    expect((await legacy.login()).body.code).toBe('DEVICE_LOCATION_OUTSIDE');
    expect(
      (await pos.request('/pos/login', { employeeCode: 'OWNER', pin: '123456' })).body.code,
    ).toBe('DEVICE_LOCATION_OUTSIDE');
    pos.position = here;
    expect((await pos.request('/pos/login', { employeeCode: 'OWNER', pin: '123456' })).status).toBe(
      200,
    );
    legacy.position = here;
    expect((await legacy.request('/products')).status).toBe(200);
  });
  it('does not let individual device settings bypass the store rule or remove its final place', async () => {
    const devices = (await manager.request('/devices')).body;
    const target = devices.find((d: any) => d.type === 'pos');
    expect(
      (
        await manager.request(
          '/devices/' + target.id,
          {
            name: target.name,
            active: true,
            type: target.type,
            locationMode: 'none',
            locationVersion: target.locationVersion,
          },
          'PATCH',
        )
      ).status,
    ).toBe(200);
    pos.position = far;
    expect((await pos.request('/auth/location-check')).body.code).toBe('DEVICE_LOCATION_OUTSIDE');
    expect(
      (await manager.request('/device-locations/' + place.id, undefined, 'DELETE')).status,
    ).toBe(400);
    expect((await manager.request('/device-locations')).body).toHaveLength(1);
  });
  it('does not restrict a different shop', async () => {
    const other = new Client(),
      old = process.env.ALLOW_REGISTRATION;
    process.env.ALLOW_REGISTRATION = 'true';
    try {
      expect(
        (
          await other.request('/auth/register', {
            ...account,
            email: 'another-store-geo@test.example',
            storeName: 'Other',
            ownerName: 'Other',
            currency: 'NOK',
            timezone: 'Europe/Oslo',
          })
        ).status,
      ).toBe(201);
      const otherStore = (await other.request('/auth/session')).body.store.id;
      await db.pool.query("UPDATE devices SET location_mode='none' WHERE store_id=$1", [
        otherStore,
      ]);
      other.position = far;
      expect((await other.request('/products')).status).toBe(200);
      expect((await other.request('/device-locations/policy')).body.required).toBe(false);
      expect(
        (await other.request('/device-locations/' + place.id, undefined, 'DELETE')).status,
      ).toBe(404);
    } finally {
      if (old === undefined) delete process.env.ALLOW_REGISTRATION;
      else process.env.ALLOW_REGISTRATION = old;
    }
  });
  it('rechecks the current places after waiting for a concurrent manager edit', async () => {
    const writer = await db.pool.connect(),
      checker = await db.pool.connect();
    try {
      await writer.query('BEGIN');
      await checker.query('BEGIN');
      const pid = (await checker.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
      await writer.query('SELECT id FROM stores WHERE id=$1 FOR UPDATE', [store]);
      await writer.query('UPDATE device_locations SET latitude=$2 WHERE id=$1', [
        place.id,
        far().latitude,
      ]);
      const outcome = checkStoreLocation(
        checker,
        { headers: { 'x-eliza-location': JSON.stringify(here()) } } as any,
        store,
        true,
      ).then(
        () => ({ code: 'allowed' }),
        (error) => ({ code: error.code }),
      );
      let waiting = false;
      for (let i = 0; i < 100; i++) {
        waiting = (
          await db.pool.query('SELECT cardinality(pg_blocking_pids($1))>0 AS waiting', [pid])
        ).rows[0].waiting;
        if (waiting) break;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      expect(waiting).toBe(true);
      await writer.query('COMMIT');
      expect((await outcome).code).toBe('DEVICE_LOCATION_OUTSIDE');
    } finally {
      await writer.query('ROLLBACK');
      await checker.query('ROLLBACK');
      await db.pool.query('UPDATE device_locations SET latitude=$2 WHERE id=$1', [
        place.id,
        here().latitude,
      ]);
      writer.release();
      checker.release();
    }
  });
  it('cannot be disabled from outside, and restores device rules when a manager disables it inside', async () => {
    legacy.position = far;
    expect(
      (await legacy.request('/device-locations/policy', { required: false, version: 2 }, 'PATCH'))
        .status,
    ).toBe(403);
    expect((await policy()).required).toBe(true);
    expect((await setPolicy(false)).body).toEqual({ required: false, version: 3 });
    legacy.position = null;
    expect((await legacy.request('/products')).status).toBe(200);
  });
  it('pauses all access checks by default without changing saved rules, and can resume them', async () => {
    expect((await setPolicy(true)).status).toBe(200);
    const savedPolicy = await policy();
    const savedPlaces = (await manager.request('/device-locations')).body;
    const savedDevices = (await manager.request('/devices')).body;
    const old = process.env.DEVICE_LOCATION_ENFORCEMENT;
    delete process.env.DEVICE_LOCATION_ENFORCEMENT;
    try {
      manager.position = null;
      expect((await manager.request('/products')).status).toBe(200);
      expect((await manager.login()).status).toBe(200);
      expect((await manager.request('/auth/device-environment')).body.locationRequired).toBe(false);
      pos.position = null;
      expect(
        (await pos.request('/pos/login', { employeeCode: 'OWNER', pin: '123456' })).status,
      ).toBe(200);
      for (const environment of ['management', 'pos', 'price_tags', 'price_check']) {
        const fresh = new Client();
        fresh.position = null;
        expect((await fresh.login(environment)).status).toBe(200);
        expect((await fresh.request('/auth/device-environment')).body).toMatchObject({
          registered: true,
          type: environment,
          locationRequired: false,
        });
      }
      const enrollment = new Client();
      enrollment.position = null;
      expect((await enrollment.login()).status).toBe(200);
      expect((await enrollment.request('/pos/enroll', { name: 'No GPS checkout' })).status).toBe(
        201,
      );
      expect(await policy()).toEqual(savedPolicy);
      expect((await manager.request('/device-locations')).body).toEqual(savedPlaces);
      const devices = (await manager.request('/devices')).body;
      for (const saved of savedDevices)
        expect(devices.find((d: any) => d.id === saved.id)).toEqual(saved);
      // Password validation still applies while the geographic gate is paused.
      expect(
        (await new Client().request('/auth/login', { ...account, password: 'wrong-password' }))
          .status,
      ).toBe(401);
    } finally {
      if (old === undefined) delete process.env.DEVICE_LOCATION_ENFORCEMENT;
      else process.env.DEVICE_LOCATION_ENFORCEMENT = old;
      manager.position = here;
    }
    manager.position = null;
    expect((await manager.request('/products')).body.code).toBe('DEVICE_LOCATION_REQUIRED');
    manager.position = here;
  });
});
