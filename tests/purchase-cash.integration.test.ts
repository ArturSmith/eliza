import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { createApp } from '../apps/api/dist/app.js';
import { Database } from '../apps/api/dist/database.js';
import { passwordHash } from '../apps/api/dist/security.js';
import { storeToday } from '../packages/contracts/src/index';
const admin = new Database(),
  original = process.env.DATABASE_URL ?? 'postgresql://eliza:eliza_local@127.0.0.1:54329/eliza',
  name = `eliza_cash_purchase_${Date.now()}`;
let db: Database, app: Awaited<ReturnType<typeof createApp>>, url: string;
class Client {
  cookies = new Map<string, string>();
  async request(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST') {
    const r = await fetch(url + '/api' + path, {
      method,
      headers: {
        Origin: 'http://localhost:5173',
        'X-Eliza-Request': '1',
        'Content-Type': 'application/json',
        Cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '),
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
}
const owner = new Client(),
  register = new Client(),
  second = new Client();
const uid = () => crypto.randomUUID(),
  account = {
    storeName: 'Cash deliveries',
    ownerName: 'Owner',
    email: 'cash-delivery@test.example',
    password: 'owner-password-12345',
    currency: 'NOK',
    timezone: 'Europe/Oslo',
  };
let product: string,
  milk: string,
  supplier: string,
  otherSupplier: string,
  shortcut: any,
  shift: string,
  shift2: string;
async function approve(allowed: boolean) {
  const r = await owner.request('/quick-receipts', {
    requestId: uid(),
    id: shortcut.id,
    version: shortcut.version,
    name: shortcut.name,
    supplierId: supplier,
    productId: product,
    taxRate: '15',
    allowCashPayment: allowed,
    active: true,
  });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  shortcut = (await owner.request('/quick-receipts')).body.find((q: any) => q.id === shortcut.id);
}
async function receive(quantity = '10', unitCost = '2.50', overrides: object = {}) {
  return owner.request('/quick-receipts/' + shortcut.id + '/receive', {
    requestId: uid(),
    version: shortcut.version,
    quantity,
    unitCost,
    ...overrides,
  });
}
async function pay(id: string, client = register, requestId = uid(), shiftId = shift) {
  const order = (await owner.request('/purchases/' + id)).body;
  return client.request('/pos/purchase-payments/' + id, {
    requestId,
    version: order.version,
    shiftId,
  });
}
async function order(
  items: { productId: string; quantity: string; unitCost: string; taxRate: string }[],
  supp = supplier,
  actualCost?: string,
) {
  const draft = await owner.request('/purchases', {
    requestId: uid(),
    supplierId: supp,
    lines: items,
  });
  expect(draft.status, JSON.stringify(draft.body)).toBe(201);
  let p = draft.body;
  const placed = await owner.request('/purchases/' + p.id + '/status', {
    requestId: uid(),
    version: p.version,
    status: 'ordered',
  });
  expect(placed.status, JSON.stringify(placed.body)).toBe(201);
  p = placed.body;
  const received = await owner.request('/purchases/' + p.id + '/receipts', {
    requestId: uid(),
    version: p.version,
    deliveryReference: '',
    notes: '',
    lines: p.lines.map((l: any) => ({
      purchaseLineId: l.id,
      quantity: l.ordered_quantity,
      ...(actualCost ? { unitCost: actualCost } : {}),
    })),
  });
  expect(received.status, JSON.stringify(received.body)).toBe(201);
  return p.id;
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
  expect((await owner.request('/auth/setup', account)).status).toBe(201);
  supplier = (
    await owner.request('/suppliers', { requestId: uid(), name: 'Bakery', code: 'BAKER' })
  ).body.id;
  otherSupplier = (
    await owner.request('/suppliers', { requestId: uid(), name: 'Other bakery', code: 'OTHER' })
  ).body.id;
  for (const [sku, assign] of [
    ['BREAD', (id: string) => (product = id)],
    ['MILK', (id: string) => (milk = id)],
  ] as const) {
    const r = await owner.request('/products', {
      name: sku,
      sku,
      unit: 'piece',
      category: 'Food',
      price: '10',
      minStock: '0',
      barcodes: [],
    });
    expect(r.status).toBe(201);
    assign(r.body.id);
  }
  expect(
    (
      await owner.request('/quick-receipts', {
        requestId: uid(),
        name: 'Fresh bread',
        supplierId: supplier,
        productId: product,
        taxRate: '15',
      })
    ).status,
  ).toBe(201);
  shortcut = (await owner.request('/quick-receipts')).body[0];
  const roles = (await owner.request('/team/roles')).body;
  for (const code of ['CASH1', 'CASH2'])
    expect(
      (
        await owner.request('/team', {
          name: code,
          employeeCode: code,
          pin: '123456',
          roleId: roles.find((r: any) => r.name === 'Cashier').id,
          roleIds: [
            roles.find((r: any) => r.name === 'Cashier').id,
            roles.find((r: any) => r.name === 'Receiving clerk').id,
          ],
        })
      ).status,
    ).toBe(201);
  for (const [client, code] of [
    [register, 'CASH1'],
    [second, 'CASH2'],
  ] as const) {
    expect(
      (
        await client.request('/auth/login', {
          email: account.email,
          password: account.password,
          environment: 'pos',
        })
      ).status,
    ).toBe(200);
    expect((await client.request('/pos/login', { employeeCode: code, pin: '123456' })).status).toBe(
      200,
    );
    const r = await client.request('/pos/shifts', { requestId: uid(), openingCash: '1000' });
    expect(r.status).toBe(201);
    if (client === register) shift = r.body.id;
    else shift2 = r.body.id;
  }
});
afterAll(async () => {
  await app?.close();
  await db?.onModuleDestroy();
  process.env.DATABASE_URL = original;
  await admin.pool.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
  await admin.onModuleDestroy();
});
describe.sequential('approved delivery payments from register', () => {
  it('defaults to disabled and requires cash-management permission to authorize products', async () => {
    expect(shortcut.allowCashPayment).toBe(false);
    const r = await receive();
    expect(r.status).toBe(201);
    expect((await pay(r.body.purchaseId)).status).toBe(400);
    expect((await register.request('/pos/purchase-payments')).body.purchases).toEqual([]);
    const session = (await owner.request('/auth/session')).body;
    // A procurement editor on an already connected browser cannot grant cash access.
    const actualRole = (
      await db.pool.query(
        "INSERT INTO roles(store_id,name,permissions) VALUES($1,'Procurement editor',$2) RETURNING id",
        [session.store.id, JSON.stringify(['purchases.write', 'purchases.cost'])],
      )
    ).rows[0];
    const employee = await owner.request('/team', {
      name: 'Buyer',
      employeeCode: 'BUYER',
      roleId: actualRole.id,
      email: 'buyer@cash.test',
      password: 'buyer-password-12345',
      pin: '123456',
    });
    expect(employee.status).toBe(201);
    const buyer = new Client();
    buyer.cookies = new Map(owner.cookies);
    expect(
      (
        await buyer.request('/auth/login', {
          email: 'buyer@cash.test',
          password: 'buyer-password-12345',
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await buyer.request('/quick-receipts', {
          requestId: uid(),
          name: 'Unauthorized',
          supplierId: supplier,
          productId: product,
          allowCashPayment: true,
        })
      ).status,
    ).toBe(403);
    await approve(true);
  });
  it('rejects a delivery with any unapproved item and a supplier without approval', async () => {
    const mixed = await order([
      { productId: product, quantity: '1', unitCost: '1', taxRate: '0' },
      { productId: milk, quantity: '1', unitCost: '1', taxRate: '0' },
    ]);
    expect((await pay(mixed)).status).toBe(400);
    const foreignSupplier = await order(
      [{ productId: product, quantity: '1', unitCost: '1', taxRate: '0' }],
      otherSupplier,
    );
    expect((await pay(foreignSupplier)).status).toBe(400);
    const listed = (await register.request('/pos/purchase-payments')).body.purchases;
    expect(listed.some((p: any) => [mixed, foreignSupplier].includes(p.id))).toBe(false);
  });
  it('allows a cashier to pay only approved deliveries without general cash-management or receiving rights', async () => {
    await db.pool.query(
      `DELETE FROM employee_roles er USING roles r,employees e WHERE er.role_id=r.id AND er.employee_id=e.id AND e.employee_code='CASH2' AND r.name='Receiving clerk'`,
    );
    const context = (await second.request('/pos/context')).body;
    expect(context.operator.permissions).not.toContain('cash.manage');
    expect(context.operator.permissions).not.toContain('purchases.quick_receive');
    expect((await second.request('/pos/purchase-payments')).status).toBe(200);
  });
  it('pays actual delivered costs including tax, rather than the planned order price', async () => {
    const id = await order(
      [{ productId: product, quantity: '10', unitCost: '1', taxRate: '15' }],
      supplier,
      '2.50',
    );
    const before = (await register.request('/pos/context')).body.shift.expectedCash;
    expect((await register.request('/pos/context')).body.operator.permissions).not.toContain(
      'cash.manage',
    );
    const list = (await register.request('/pos/purchase-payments')).body;
    expect(list.purchases.find((p: any) => p.id === id).total).toBe('28.75');
    const response = await pay(id);
    expect(response.status, JSON.stringify(response.body)).toBe(201);
    expect(response.body.amount).toBe('28.75');
    const context = (await register.request('/pos/context')).body;
    expect(Number(context.shift.expectedCash)).toBe(Number(before) - 28.75);
    const detail = (await owner.request('/purchases/' + id)).body;
    expect(detail.payment_status).toBe('paid');
    expect(detail.cashPayment).toMatchObject({
      amount: '28.75',
      shiftId: shift,
      employeeName: 'CASH1',
    });
    expect(
      (
        await owner.request('/purchases/' + id + '/payment', {
          requestId: uid(),
          version: detail.version,
          status: 'unpaid',
          dueDate: '',
        })
      ).status,
    ).toBe(409);
    await expect(
      db.pool.query('UPDATE cash_movements SET amount=0 WHERE purchase_id=$1', [id]),
    ).rejects.toThrow('append-only');
  });
  it('retries safely after a lost response, and prevents a second payment with a new request', async () => {
    const r = await receive(),
      id = r.body.purchaseId,
      p = (await owner.request('/purchases/' + id)).body,
      b = { requestId: uid(), shiftId: shift, version: p.version };
    const responses = await Promise.all([
      register.request('/pos/purchase-payments/' + id, b),
      register.request('/pos/purchase-payments/' + id, b),
    ]);
    expect(responses.map((r) => r.status)).toEqual([201, 201]);
    expect(responses[0].body).toEqual(responses[1].body);
    expect((await pay(id)).status).toBe(409);
    expect(
      (
        await db.pool.query('SELECT count(*)::int AS n FROM cash_movements WHERE purchase_id=$1', [
          id,
        ])
      ).rows[0].n,
    ).toBe(1);
  });
  it('serializes two registers paying the same purchase', async () => {
    const r = await receive(),
      id = r.body.purchaseId,
      p = (await owner.request('/purchases/' + id)).body;
    const responses = await Promise.all([
      register.request('/pos/purchase-payments/' + id, {
        requestId: uid(),
        shiftId: shift,
        version: p.version,
      }),
      second.request('/pos/purchase-payments/' + id, {
        requestId: uid(),
        shiftId: shift2,
        version: p.version,
      }),
    ]);
    expect(responses.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(
      (
        await db.pool.query('SELECT count(*)::int AS n FROM cash_movements WHERE purchase_id=$1', [
          id,
        ])
      ).rows[0].n,
    ).toBe(1);
  });
  it('does not overdraw the register when different deliveries are paid concurrently', async () => {
    const ids = [
      (await receive('1', '500')).body.purchaseId,
      (await receive('1', '500')).body.purchaseId,
    ];
    const results = await Promise.all(ids.map(async (id) => pay(id, second, uid(), shift2)));
    expect(results.map((r) => r.status).sort()).toEqual([201, 400]);
    const cash = (await second.request('/pos/context')).body.shift.expectedCash;
    expect(Number(cash)).toBeGreaterThanOrEqual(0);
  });
  it('receives and pays atomically, returning the same result without duplicating stock or cash', async () => {
    const b = {
      requestId: uid(),
      version: shortcut.version,
      quantity: '4',
      unitCost: '3',
      cashShiftId: shift,
    };
    const old = (await db.pool.query('SELECT stock FROM products WHERE id=$1', [product])).rows[0]
      .stock;
    const a = await register.request('/pos/quick-receipts/' + shortcut.id + '/receive', b),
      retry = await register.request('/pos/quick-receipts/' + shortcut.id + '/receive', b);
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    expect(a.body.paymentStatus).toBe('paid');
    expect(retry.body).toEqual(a.body);
    expect(
      Number(
        (await db.pool.query('SELECT stock FROM products WHERE id=$1', [product])).rows[0].stock,
      ),
    ).toBe(Number(old) + 4);
    expect(
      (
        await db.pool.query('SELECT count(*)::int AS n FROM cash_movements WHERE purchase_id=$1', [
          a.body.purchaseId,
        ])
      ).rows[0].n,
    ).toBe(1);
  });
  it('rolls back receiving, batches and payment when the drawer cannot cover the total', async () => {
    const before = (await db.pool.query('SELECT stock FROM products WHERE id=$1', [product]))
        .rows[0].stock,
      count = (await db.pool.query('SELECT count(*)::int AS n FROM purchases')).rows[0].n;
    const r = await register.request('/pos/quick-receipts/' + shortcut.id + '/receive', {
      requestId: uid(),
      version: shortcut.version,
      quantity: '1000',
      unitCost: '100',
      cashShiftId: shift,
    });
    expect(r.status).toBe(400);
    expect(r.body.message).toContain('Not enough cash');
    expect(
      (await db.pool.query('SELECT stock FROM products WHERE id=$1', [product])).rows[0].stock,
    ).toBe(before);
    expect((await db.pool.query('SELECT count(*)::int AS n FROM purchases')).rows[0].n).toBe(count);
  });
  it('rechecks manager approval and rejects arbitrary shifts or management-only sessions', async () => {
    const id = (await receive()).body.purchaseId;
    await approve(false);
    expect((await pay(id)).status).toBe(400);
    expect(
      (
        await register.request('/pos/quick-receipts/' + shortcut.id + '/receive', {
          requestId: uid(),
          version: shortcut.version,
          quantity: '1',
          unitCost: '1',
          cashShiftId: shift,
        })
      ).status,
    ).toBe(403);
    await approve(true);
    expect((await pay(id, register, uid(), shift2)).status).toBe(409);
    expect((await pay(id, owner)).status).toBe(403);
  });
  it('does not charge procurement cash twice in the profit calculation', async () => {
    const id = (await receive()).body.purchaseId;
    const sale = await register.request('/pos/sales', {
      requestId: uid(),
      shiftId: shift,
      lines: [
        { productId: product, quantity: '2', expectedPrice: '10.00', expectedTaxRate: '0.00' },
      ],
      discountPercent: '0',
      payment: { method: 'cash', tendered: '20' },
    });
    expect(sale.status, JSON.stringify(sale.body)).toBe(201);
    const day = storeToday(new Date(), 'Europe/Oslo'),
      path = '/reports/financial-summary?from=' + day + '&to=' + day;
    const before = (await owner.request(path)).body,
      stock = (await db.pool.query('SELECT stock FROM products WHERE id=$1', [product])).rows[0]
        .stock;
    expect((await pay(id)).status).toBe(201);
    const after = (await owner.request(path)).body;
    for (const key of [
      'revenue',
      'cogs',
      'grossProfit',
      'storeOperatingProfit',
      'operatingExpenses',
    ])
      expect(after[key]).toEqual(before[key]);
    expect(before.revenue).toBe('20.00');
    expect(before.cogs).toBe('5.00');
    expect(before.grossProfit).toBe('15.00');
    expect(after.storeOperatingProfit).toBe('15.00');
    expect((await db.pool.query('SELECT count(*)::int AS n FROM expenses')).rows[0].n).toBe(0);
    expect(
      (await db.pool.query('SELECT stock FROM products WHERE id=$1', [product])).rows[0].stock,
    ).toBe(stock);
  });
  it('isolates shops and rejects payments after the shift is closed', async () => {
    const id = (await receive()).body.purchaseId;
    const old = process.env.ALLOW_REGISTRATION;
    process.env.ALLOW_REGISTRATION = 'true';
    const other = new Client();
    try {
      expect(
        (
          await other.request('/auth/register', {
            ...account,
            email: 'other-cash@test.example',
            storeName: 'Other',
          })
        ).status,
      ).toBe(201);
      expect((await other.request('/pos/purchase-payments')).status).toBe(403);
      await db.pool.query('UPDATE employees SET pin_hash=$1 WHERE email=$2', [
        await passwordHash('123456'),
        'other-cash@test.example',
      ]);
      const foreign = new Client();
      expect(
        (
          await foreign.request('/auth/login', {
            email: 'other-cash@test.example',
            password: account.password,
            environment: 'pos',
          })
        ).status,
      ).toBe(200);
      expect(
        (await foreign.request('/pos/login', { employeeCode: 'OWNER', pin: '123456' })).status,
      ).toBe(200);
      const foreignShift = (
        await foreign.request('/pos/shifts', { requestId: uid(), openingCash: '100' })
      ).body;
      expect((await foreign.request('/pos/purchase-payments')).body.purchases).toEqual([]);
      const purchase = (await owner.request('/purchases/' + id)).body;
      expect(
        (
          await foreign.request('/pos/purchase-payments/' + id, {
            requestId: uid(),
            version: purchase.version,
            shiftId: foreignShift.id,
          })
        ).status,
      ).toBe(404);
      expect((await foreign.request('/pos/context')).body.shift.expectedCash).toBe('100.00');
    } finally {
      if (old === undefined) delete process.env.ALLOW_REGISTRATION;
      else process.env.ALLOW_REGISTRATION = old;
    }
    const closing = (await register.request('/pos/context')).body.shift;
    // Use the authorized management close flow with the actual drawer balance.
    const closed = await owner.request('/reports/shifts/' + shift + '/close', {
      requestId: uid(),
      countedCash: closing.expectedCash,
      notes: 'End of shift',
    });
    expect(closed.status, JSON.stringify(closed.body)).toBe(201);
    expect((await pay(id)).status).toBe(409);
    expect((await register.request('/pos/purchase-payments')).status).toBe(409);
  });
  it('preserves linked cash payouts through store export/import and deletes only the imported shop data', async () => {
    const closing = (await second.request('/pos/context')).body.shift;
    expect(
      (
        await owner.request('/reports/shifts/' + shift2 + '/close', {
          requestId: uid(),
          countedCash: closing.expectedCash,
          notes: 'Export',
        })
      ).status,
    ).toBe(201);
    const sourceStore = (await owner.request('/auth/session')).body.store.id;
    const before = (
      await db.pool.query(
        'SELECT count(*)::int AS n FROM cash_movements WHERE store_id=$1 AND purchase_id IS NOT NULL',
        [sourceStore],
      )
    ).rows[0].n;
    const file = (await owner.request('/store-transfer/export')).body;
    expect(file.tables.cash_movements.filter((m: any) => m.purchase_id).length).toBe(before);
    const old = process.env.ALLOW_REGISTRATION;
    process.env.ALLOW_REGISTRATION = 'true';
    const target = new Client();
    try {
      expect(
        (
          await target.request('/auth/register', {
            ...account,
            email: 'import-cash@test.example',
            storeName: 'Imported cash',
          })
        ).status,
      ).toBe(201);
      const targetStore = (await target.request('/auth/session')).body.store.id;
      expect((await target.request('/store-transfer/preview', file)).status).toBe(200);
      const imported = await target.request('/store-transfer/import', {
        requestId: uid(),
        targetStoreId: targetStore,
        checksum: file.checksum,
        file,
      });
      expect(imported.status, JSON.stringify(imported.body)).toBe(200);
      const payouts = (
        await db.pool.query(
          'SELECT m.purchase_id,m.amount,p.payment_status FROM cash_movements m JOIN purchases p ON p.id=m.purchase_id AND p.store_id=m.store_id WHERE m.store_id=$1',
          [targetStore],
        )
      ).rows;
      expect(payouts.length).toBe(before);
      expect(payouts.every((p) => p.payment_status === 'paid' && Number(p.amount) < 0)).toBe(true);
      const profile = (await target.request('/store-profile')).body;
      expect(
        (
          await target.request('/store-profile/delete', {
            storeId: targetStore,
            name: profile.name,
            version: profile.version,
            password: account.password,
          })
        ).status,
      ).toBe(200);
      expect(
        (
          await db.pool.query('SELECT count(*)::int AS n FROM cash_movements WHERE store_id=$1', [
            targetStore,
          ])
        ).rows[0].n,
      ).toBe(0);
      expect(
        (
          await db.pool.query(
            'SELECT count(*)::int AS n FROM cash_movements WHERE store_id=$1 AND purchase_id IS NOT NULL',
            [sourceStore],
          )
        ).rows[0].n,
      ).toBe(before);
    } finally {
      if (old === undefined) delete process.env.ALLOW_REGISTRATION;
      else process.env.ALLOW_REGISTRATION = old;
    }
  });
});
