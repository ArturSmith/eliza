import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { createApp } from '../apps/api/dist/app.js';
import { Database } from '../apps/api/dist/database.js';
const admin = new Database();
const original = process.env.DATABASE_URL ?? 'postgresql://eliza:eliza_local@127.0.0.1:54329/eliza';
const name = `eliza_employee_qr_${Date.now()}`;
let db: Database, app: Awaited<ReturnType<typeof createApp>>, url: string;
class Client {
  cookies = new Map<string, string>();
  async request(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST') {
    const res = await fetch(url + '/api' + path, {
      method,
      headers: {
        Origin: 'http://localhost:5173',
        'X-Eliza-Request': '1',
        'Content-Type': 'application/json',
        Cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '),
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
}
beforeAll(async () => {
  await admin.pool.query(`CREATE DATABASE ${name}`);
  const parsed = new URL(original);
  parsed.pathname = `/${name}`;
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
const manager = new Client();
const register = new Client();
let anna: string, bob: string, first: string, second: string;
const unlock = async (qrCredential: string) => {
  const { status } = await register.request('/pos/login', { qrCredential });
  if (status === 200) await register.request('/pos/lock', {});
  return status;
};
describe.sequential('lost employee QR badges', () => {
  it('starts with a working badge', async () => {
    const account = { email: 'owner@badge.test', password: 'owner-password-12345' };
    const setup = await manager.request('/auth/setup', {
      ...account,
      storeName: 'Badge shop',
      ownerName: 'Owner',
      currency: 'NOK',
      timezone: 'Europe/Oslo',
    });
    expect(setup.status).toBe(201);
    const roleId = (await manager.request('/team/roles')).body.find(
      (role: any) => role.name === 'Cashier',
    ).id;
    const add = (name: string, pin: string) =>
      manager.request('/team', { name, employeeCode: name, roleId, pin });
    const created = (await add('ANNA', '123456')).body;
    anna = created.id;
    first = created.qrCredential;
    bob = (await add('BOB', '654321')).body.id;
    expect((await register.request('/auth/login', account)).status).toBe(200);
    expect((await register.request('/pos/enroll', { name: 'Till' })).status).toBe(201);
    expect(await unlock(first)).toBe(200);
  });
  it('does not replace a badge by accident', async () => {
    expect((await manager.request(`/team/${anna}/qr`, {})).status).toBe(400);
    expect(await unlock(first)).toBe(200);
  });
  it('replaces a badge: the old one stops, an unlocked till closes, the new one works', async () => {
    expect((await register.request('/pos/login', { qrCredential: first })).status).toBe(200);
    const replaced = await manager.request(`/team/${anna}/qr`, { replace: true });
    expect(replaced.status).toBe(201);
    second = replaced.body.qrCredential;
    expect(second).toMatch(/^ELIZA-STAFF:[0-9a-f]{64}$/);
    expect((await register.request('/pos/context')).body.operator).toBeUndefined();
    expect(await unlock(first)).toBe(401);
    expect(await unlock(second)).toBe(200);
  });
  it('cancels a badge without affecting the PIN', async () => {
    expect((await manager.request(`/team/${anna}/qr`, undefined, 'DELETE')).status).toBe(200);
    expect(await unlock(second)).toBe(401);
    expect(
      (await register.request('/pos/login', { employeeCode: 'ANNA', pin: '123456' })).status,
    ).toBe(200);
    const staff = (await manager.request('/employees')).body;
    expect(staff.find((person: any) => person.id === anna).hasQr).toBe(false);
    expect(staff.find((person: any) => person.id === bob).hasQr).toBe(true);
    expect((await manager.request(`/team/${anna}/qr`, undefined, 'DELETE')).status).toBe(404);
    expect((await manager.request(`/team/${anna}/qr`, {})).status).toBe(201);
  });
  it('records both actions without the secret and never touches another store', async () => {
    const log = JSON.stringify((await manager.request('/audit')).body);
    expect(log).toContain('Employee QR replaced');
    expect(log).toContain('Employee QR cancelled');
    expect(log).not.toContain('ELIZA-STAFF:');
    process.env.ALLOW_REGISTRATION = 'true';
    const other = new Client();
    const registered = await other.request('/auth/register', {
      storeName: 'Other shop',
      ownerName: 'Other',
      email: 'other@badge.test',
      password: 'owner-password-12345',
      currency: 'NOK',
      timezone: 'Europe/Oslo',
    });
    expect(registered.status).toBe(201);
    expect((await other.request(`/team/${bob}/qr`, { replace: true })).status).toBe(404);
    expect((await other.request(`/team/${bob}/qr`, undefined, 'DELETE')).status).toBe(404);
  });
});
