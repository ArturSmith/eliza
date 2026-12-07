import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { Database } from '../apps/api/dist/database.js';
import { createApp } from '../apps/api/dist/app.js';
const original = { ...process.env };
const source = process.env.DATABASE_URL ?? 'postgresql://eliza:eliza_local@127.0.0.1:54329/eliza';
const name = 'eliza_deletion_' + randomUUID().replaceAll('-', '');
const admin = new Database();
let db: Database, app: Awaited<ReturnType<typeof createApp>>, url: string;
class Client {
  cookies = new Map<string, string>();
  async request(
    path: string,
    data?: unknown,
    method = data === undefined ? 'GET' : 'POST',
    origin = 'http://localhost:5173',
  ) {
    const response = await fetch(url + '/api' + path, {
      method,
      headers: {
        Origin: origin,
        'X-Eliza-Request': '1',
        'Content-Type': 'application/json',
        Cookie: [...this.cookies].map(([k, v]) => k + '=' + v).join('; '),
      },
      ...(data === undefined ? {} : { body: JSON.stringify(data) }),
    });
    for (const item of response.headers.getSetCookie()) {
      const [key, value] = item.split(';')[0].split('=');
      if (value) this.cookies.set(key, value);
      else this.cookies.delete(key);
    }
    return {
      status: response.status,
      body: await response.json(),
      cookies: response.headers.getSetCookie(),
    };
  }
}
const account = (email: string) => ({
  storeName: 'Independent store',
  ownerName: email.split('@')[0],
  email,
  password: 'test-password-12345',
  currency: 'NOK',
  timezone: 'Europe/Oslo',
});
const a = new Client(),
  b = new Client(),
  pos = new Client();
let storeA: string,
  storeB: string,
  employeeA: string,
  roleA: string,
  productA: string,
  productB: string,
  saleId: string;
const profile = {
  name: 'Same product',
  sku: 'SAME-SKU',
  category: 'Dairy',
  unit: 'piece',
  price: '100',
  taxRate: '0',
  minStock: '0',
  barcodes: ['1234567890128'],
};
beforeAll(async () => {
  await admin.pool.query(`CREATE DATABASE "${name}"`);
  const target = new URL(source);
  target.pathname = '/' + name;
  process.env.DATABASE_URL = target.toString();
  process.env.NODE_ENV = 'test';
  delete process.env.ALLOW_REGISTRATION;
  delete process.env.ELIZA_DESKTOP;
  execFileSync(process.execPath, ['apps/api/dist/migrate.js'], { env: process.env, stdio: 'pipe' });
  db = new Database();
  app = await createApp();
  await app.listen(0, '127.0.0.1');
  url = await app.getUrl();
});
afterAll(async () => {
  await app?.close();
  await db?.onModuleDestroy();
  process.env = original;
  await admin.pool.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  await admin.onModuleDestroy();
});

async function deletionBody() {
  const current = (await a.request('/store-profile')).body;
  return {
    storeId: storeA,
    name: current.name,
    version: current.version,
    password: account('').password,
  };
}
async function tenantRows(store: string) {
  const names = (
    await db.pool.query(
      "SELECT table_name FROM information_schema.columns WHERE table_schema='public' AND column_name='store_id' ORDER BY table_name",
    )
  ).rows;
  const tables: Record<string, unknown> = {};
  for (const { table_name } of names)
    tables[table_name] = (
      await db.pool.query(
        `SELECT to_jsonb(t) AS row FROM "${table_name}" t WHERE store_id=$1 ORDER BY to_jsonb(t)::text`,
        [store],
      )
    ).rows;
  return tables;
}
describe.sequential('owner-only atomic store deletion', () => {
  it('prepares two independent stores with sales, delivery, immutable count and loyalty history', async () => {
    process.env.ALLOW_REGISTRATION = 'true';
    expect((await a.request('/auth/register', account('first@example.test'))).status).toBe(201);
    expect(
      (
        await b.request('/auth/register', {
          ...account('second@example.test'),
          storeName: 'Surviving store',
        })
      ).status,
    ).toBe(201);
    const session = (await a.request('/auth/session')).body;
    storeA = session.store.id;
    expect(
      (
        await a.request('/device-locations', {
          name: 'Main store location',
          latitude: 59.9139,
          longitude: 10.7522,
          radius: 250,
        })
      ).status,
    ).toBe(201);
    employeeA = session.user.id;
    storeB = (await b.request('/auth/session')).body.store.id;
    roleA = (await a.request('/team/roles')).body.find((r: any) => r.name === 'Owner').id;
    productA = (await a.request('/products', profile)).body.id;
    productB = (await b.request('/products', profile)).body.id;
    expect(
      (
        await a.request('/inventory/adjustments', {
          requestId: randomUUID(),
          productId: productA,
          quantity: '5',
          unitCost: '60',
          reason: 'opening_balance',
        })
      ).status,
    ).toBe(201);
    await a.request(
      '/team/' + employeeA,
      { name: 'first', employeeCode: 'OWNER', roleId: roleA, active: true, pin: '123456' },
      'PATCH',
    );
    await pos.request('/auth/login', {
      email: 'first@example.test',
      password: account('').password,
    });
    await pos.request('/pos/enroll', { name: 'Checkout to remove' });
    await pos.request('/pos/login', { employeeCode: 'OWNER', pin: '123456' });
    const shift = (await pos.request('/pos/shifts', { requestId: randomUUID(), openingCash: '0' }))
      .body;
    const discounted = await a.request('/products/' + productA + '/pricing/limited', {
      requestId: randomUUID(),
      quantity: 1,
      price: '90',
      reason: 'OTHER',
    });
    expect(discounted.status).toBe(201);
    const sale = await pos.request('/pos/sales', {
      requestId: randomUUID(),
      shiftId: shift.id,
      lines: [
        {
          productId: productA,
          markdownUnitId: discounted.body.labels[0].id,
          quantity: '1',
          expectedPrice: '90',
          expectedTaxRate: '0',
        },
      ],
      discountPercent: '0',
      payment: { method: 'cash', tendered: '90' },
    });
    expect(sale.status).toBe(201);
    saleId = sale.body.id;
    expect(
      (
        await db.pool.query('SELECT status,sale_item_id FROM markdown_units WHERE store_id=$1', [
          storeA,
        ])
      ).rows[0],
    ).toMatchObject({ status: 'SOLD', sale_item_id: expect.any(String) });
    await db.pool.query("UPDATE shifts SET status='closed',closed_at=now() WHERE id=$1", [
      shift.id,
    ]);
    const supplier = await a.request('/suppliers', {
      requestId: randomUUID(),
      code: 'DELIVERY',
      name: 'Delivery supplier',
    });
    const draft = await a.request('/purchases', {
      requestId: randomUUID(),
      supplierId: supplier.body.id,
      lines: [{ productId: productA, quantity: '2', unitCost: '60', taxRate: '0' }],
    });
    const order = (
      await a.request('/purchases/' + draft.body.id + '/status', {
        requestId: randomUUID(),
        version: draft.body.version,
        status: 'ordered',
      })
    ).body;
    const received = await a.request('/purchases/' + order.id + '/receipts', {
      requestId: randomUUID(),
      version: order.version,
      lines: [{ purchaseLineId: order.lines[0].id, quantity: '2', unitCost: '60', taxRate: '0' }],
    });
    expect(received.status).toBe(201);
    let count = (
      await a.request('/stock-counts', {
        requestId: randomUUID(),
        name: 'Finalized inventory',
        productIds: [productA],
      })
    ).body;
    count = (
      await a.request('/stock-counts/' + count.id + '/action', {
        requestId: randomUUID(),
        version: count.version,
        action: 'start',
      })
    ).body;
    count = (
      await a.request('/stock-counts/' + count.id + '/quantities', {
        requestId: randomUUID(),
        version: count.version,
        lines: [{ productId: productA, quantity: '6' }],
      })
    ).body;
    count = (
      await a.request('/stock-counts/' + count.id + '/action', {
        requestId: randomUUID(),
        version: count.version,
        action: 'review',
      })
    ).body;
    expect(
      (
        await a.request('/stock-counts/' + count.id + '/finalize', {
          requestId: randomUUID(),
          version: count.version,
        })
      ).status,
    ).toBe(201);
    const member = (
      await db.pool.query(
        'INSERT INTO loyalty_memberships(store_id,customer_subject,card_token) VALUES($1,$2,$3) RETURNING id',
        [storeA, randomUUID(), 'private-card-token'],
      )
    ).rows[0];
    await db.pool.query(
      "INSERT INTO loyalty_entries(store_id,membership_id,kind,amount,sale_id) VALUES($1,$2,'earned',3,$3)",
      [storeA, member.id, saleId],
    );
  });
  it('rejects anonymous, foreign-store, wrong-name, stale and incorrect-password requests', async () => {
    const body = await deletionBody();
    expect((await new Client().request('/store-profile/delete', body)).status).toBe(401);
    expect((await a.request('/store-profile/delete', { ...body, storeId: storeB })).status).toBe(
      403,
    );
    expect(
      (await a.request('/store-profile/delete', { ...body, name: 'Wrong store' })).status,
    ).toBe(409);
    expect(
      (await a.request('/store-profile/delete', { ...body, version: body.version + 1 })).status,
    ).toBe(409);
    expect(
      (await a.request('/store-profile/delete', { ...body, password: 'wrong-password' })).status,
    ).toBe(401);
    expect(
      (await a.request('/store-profile/delete', body, 'POST', 'https://foreign.test')).status,
    ).toBe(403);
    expect((await db.pool.query('SELECT count(*)::int n FROM stores')).rows[0].n).toBe(2);
  });
  it('does not grant deletion to a manager even with settings permission', async () => {
    const role = (
      await db.pool.query("SELECT id FROM roles WHERE store_id=$1 AND name='Manager'", [storeA])
    ).rows[0];
    const saved = (await db.pool.query('SELECT permissions FROM roles WHERE id=$1', [role.id]))
      .rows[0];
    await db.pool.query(
      'UPDATE roles SET permissions=permissions || \'["settings.manage"]\'::jsonb WHERE id=$1',
      [role.id],
    );
    await db.pool.query('UPDATE employees SET role_id=$1 WHERE id=$2', [role.id, employeeA]);
    try {
      expect((await a.request('/store-profile/delete', await deletionBody())).status).toBe(403);
      expect((await a.request('/store-profile/deletion-export')).status).toBe(403);
    } finally {
      await db.pool.query('UPDATE employees SET role_id=$1 WHERE id=$2', [roleA, employeeA]);
      await db.pool.query('UPDATE roles SET permissions=$1 WHERE id=$2', [
        JSON.stringify(saved.permissions),
        role.id,
      ]);
    }
  });
  it('exports only current-store data without authentication secrets', async () => {
    const result = await a.request('/store-profile/deletion-export');
    expect(result.status).toBe(200);
    expect(result.body.store.id).toBe(storeA);
    expect(result.body.tables.products.map((p: any) => p.id)).toEqual([productA]);
    expect(result.body.tables.employees[0].password_hash).toBeUndefined();
    expect(result.body.tables.loyalty_memberships[0].card_token).toBeUndefined();
    expect(result.body.tables.goods_receipts).toHaveLength(1);
    for (const rows of Object.values(result.body.tables) as any[][])
      expect(rows.every((row) => row.store_id === storeA)).toBe(true);
  });
  it('preserves history protections outside deletion and rolls back every row on failure', async () => {
    for (const table of [
      'sales',
      'movements',
      'loyalty_entries',
      'stock_counts',
      'stock_count_lines',
      'shifts',
      'goods_receipts',
    ])
      await expect(
        db.pool.query(`DELETE FROM ${table} WHERE store_id=$1`, [storeA]),
      ).rejects.toThrow(/immutable|append-only/);
    const protectedClient = await db.pool.connect();
    try {
      await protectedClient.query('BEGIN');
      await protectedClient.query("SELECT set_config('eliza.deleting_store',$1,true)", [storeA]);
      await expect(
        protectedClient.query('DELETE FROM audits WHERE store_id=$1', [storeB]),
      ).rejects.toThrow(/append-only/);
      await protectedClient.query('ROLLBACK');
      await protectedClient.query('BEGIN');
      await protectedClient.query("SELECT set_config('eliza.deleting_store',$1,true)", [storeA]);
      await expect(
        protectedClient.query('UPDATE sales SET total=total WHERE store_id=$1', [storeA]),
      ).rejects.toThrow(/append-only/);
    } finally {
      await protectedClient.query('ROLLBACK');
      protectedClient.release();
    }
    const before = await tenantRows(storeA),
      other = await tenantRows(storeB);
    await db.pool.query(
      "CREATE FUNCTION test_block_store_delete() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'test rollback'; END $$; CREATE TRIGGER test_block_store_delete BEFORE DELETE ON stores FOR EACH ROW EXECUTE FUNCTION test_block_store_delete()",
    );
    try {
      expect((await a.request('/store-profile/delete', await deletionBody())).status).toBe(500);
    } finally {
      await db.pool.query(
        'DROP TRIGGER test_block_store_delete ON stores; DROP FUNCTION test_block_store_delete()',
      );
    }
    expect(await tenantRows(storeA)).toEqual(before);
    expect(await tenantRows(storeB)).toEqual(other);
    expect((await a.request('/auth/session')).status).toBe(200);
    await expect(db.pool.query('DELETE FROM sales WHERE store_id=$1', [storeA])).rejects.toThrow(
      /append-only/,
    );
  });
  it('deletes all scoped data, revokes sessions, retains another store in the same organization and permits registration again', async () => {
    const organization = (
      await db.pool.query('SELECT organization_id FROM stores WHERE id=$1', [storeA])
    ).rows[0].organization_id;
    const otherOrganization = (
      await db.pool.query('SELECT organization_id FROM stores WHERE id=$1', [storeB])
    ).rows[0].organization_id;
    await db.pool.query('UPDATE stores SET organization_id=$1 WHERE id=$2', [organization, storeB]);
    await db.pool.query('DELETE FROM organizations WHERE id=$1', [otherOrganization]);
    const other = await tenantRows(storeB);
    const staleCookies = new Client();
    staleCookies.cookies = new Map(a.cookies);
    const result = await a.request('/store-profile/delete', await deletionBody());
    expect(result.status).toBe(200);
    expect(result.body).toEqual({ deleted: true });
    expect(result.cookies.some((c) => c.startsWith('eliza_session=;'))).toBe(true);
    expect(
      Object.values(await tenantRows(storeA)).every((rows) => (rows as unknown[]).length === 0),
    ).toBe(true);
    expect((await db.pool.query('SELECT id FROM stores WHERE id=$1', [storeA])).rows).toHaveLength(
      0,
    );
    expect(await tenantRows(storeB)).toEqual(other);
    expect((await b.request('/auth/session')).status).toBe(200);
    expect((await staleCookies.request('/auth/session')).status).toBe(401);
    expect((await pos.request('/pos/context')).body).toEqual({ registered: false });
    expect(
      (
        await a.request('/auth/login', {
          email: 'first@example.test',
          password: account('').password,
        })
      ).status,
    ).toBe(401);
    expect(
      (await db.pool.query('SELECT id FROM organizations WHERE id=$1', [organization])).rows,
    ).toHaveLength(1);
    expect((await a.request('/auth/register', account('first@example.test'))).status).toBe(201);
  });
  it('removes an organization after its last store and keeps transaction-scoped history protection intact', async () => {
    storeA = (await a.request('/auth/session')).body.store.id;
    const organization = (
      await db.pool.query('SELECT organization_id FROM stores WHERE id=$1', [storeA])
    ).rows[0].organization_id;
    expect((await a.request('/store-profile/delete', await deletionBody())).status).toBe(200);
    expect(
      (await db.pool.query('SELECT id FROM organizations WHERE id=$1', [organization])).rows,
    ).toHaveLength(0);
    expect((await b.request('/products')).body.map((p: any) => p.id)).toEqual([productB]);
  });
});
