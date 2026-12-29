import { beforeAll, afterAll, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { createApp } from '../apps/api/dist/app.js';
import { Database } from '../apps/api/dist/database.js';
const admin = new Database();
const original = process.env.DATABASE_URL ?? 'postgresql://eliza:eliza_local@127.0.0.1:54329/eliza';
const name = `eliza_login_limit_${Date.now()}`;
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
const email = 'owner@login-limit.test';
const password = 'owner-password-12345';
const owner = new Client();
const login = (secret: string) =>
  owner.request('/auth/login', { email, password: secret }).then((r) => r.status);
it('does not count correct logins towards the shared address limit', async () => {
  expect(
    (
      await owner.request('/auth/setup', {
        storeName: 'Busy shop',
        ownerName: 'Owner',
        email,
        password,
        currency: 'NOK',
        timezone: 'Europe/Oslo',
      })
    ).status,
  ).toBe(201);
  const statuses = [];
  for (let i = 0; i < 25; i++) statuses.push(await login(password));
  expect(statuses).toEqual(Array(25).fill(200));
});
it('still blocks an address after 20 wrong passwords, even when correct logins are mixed in', async () => {
  await db.pool.query('DELETE FROM auth_attempts');
  for (let i = 0; i < 20; i++) {
    expect(await login('wrong-password-12345')).toBe(401);
    if (i % 5 === 0) expect(await login(password)).toBe(200);
  }
  expect(await login('wrong-password-12345')).toBe(429);
  expect(await login(password)).toBe(429);
});
it('blocks a burst of simultaneous wrong passwords at the same limit', async () => {
  await db.pool.query('DELETE FROM auth_attempts');
  const statuses = await Promise.all(
    Array.from({ length: 30 }, () => login('wrong-password-12345')),
  );
  expect(statuses.filter((status) => status === 401)).toHaveLength(20);
  expect(statuses.filter((status) => status === 429)).toHaveLength(10);
});
