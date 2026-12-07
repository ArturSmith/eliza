import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { Database } from '../apps/api/dist/database.js';
import { createApp } from '../apps/api/dist/app.js';
const original = { ...process.env };
const source = process.env.DATABASE_URL ?? 'postgresql://eliza:eliza_local@127.0.0.1:54329/eliza';
const name = 'eliza_transfer_' + randomUUID().replaceAll('-', '');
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
describe.sequential('store data portability', () => {
  it('prepares two independent stores with sales, delivery, immutable count and loyalty history', async () => {
    process.env.ALLOW_REGISTRATION = 'true';
    expect((await a.request('/auth/register', account('first@example.test'))).status).toBe(201);
    expect(
      (
        await b.request('/auth/register', {
          ...account('second@example.test'),
          storeName: 'New store',
          currency: 'EUR',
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
    expect(
      (await a.request('/device-locations/policy', { required: true, version: 1 }, 'PATCH')).status,
    ).toBe(200);
    employeeA = session.user.id;
    storeB = (await b.request('/auth/session')).body.store.id;
    roleA = (await a.request('/team/roles')).body.find((r: any) => r.name === 'Owner').id;
    productA = (await a.request('/products', profile)).body.id;
    productB = ''; // The destination starts empty.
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

  it('includes document binaries, message identities and batch origins in the source snapshot', async () => {
    await db.pool.query(
      "INSERT INTO expenses(store_id,expense_date,payment_date,description,category,amount,payment_method) VALUES($1,'2030-03-31','2030-03-31','Calendar test','Rent',12.34,'bank')",
      [storeA],
    );
    const source = (await a.request('/auth/session')).body;
    const doc = (
      await db.pool.query(
        `INSERT INTO scanned_documents(store_id,created_by,device_id,filename,mime_type,original_file,extracted,edited,validation,document_type)
      VALUES($1,$2,$3,'invoice.pdf','application/pdf',$4,'{}','{}','[]','invoice') RETURNING id`,
        [storeA, employeeA, source.device.id, Buffer.from('sample invoice bytes'.repeat(8000))],
      )
    ).rows[0];
    const conversation = (
      await db.pool.query(
        "INSERT INTO ai_conversations(store_id,employee_id,title) VALUES($1,$2,'Imported chat') RETURNING id",
        [storeA, employeeA],
      )
    ).rows[0];
    const first = (
      await db.pool.query(
        "INSERT INTO ai_messages(store_id,conversation_id,role,content,document_id) VALUES($1,$2,'user','Invoice',$3) RETURNING seq",
        [storeA, conversation.id, doc.id],
      )
    ).rows[0];
    await db.pool.query('UPDATE ai_conversations SET summary_through_seq=$1 WHERE id=$2', [
      first.seq,
      conversation.id,
    ]);
    const base = (
      await db.pool.query(
        'SELECT id FROM stock_batches WHERE store_id=$1 AND receipt_line_id IS NULL',
        [storeA],
      )
    ).rows[0];
    await db.pool.query(
      'UPDATE stock_batches SET origin_batch_id=$1 WHERE store_id=$2 AND receipt_line_id IS NOT NULL',
      [base.id, storeA],
    );
  });
  let file: any;
  const snapshots = new Map<string, unknown>();
  const clone = (value: unknown) => JSON.parse(JSON.stringify(value));
  const recheck = (data: any) => {
    delete data.checksum;
    data.checksum = createHash('sha256').update(JSON.stringify(data)).digest('hex');
    return data;
  };
  async function importBody(requestId = randomUUID()) {
    return { requestId, targetStoreId: storeB, checksum: file.checksum, file };
  }
  it('exports a portable file without deleting or changing source data and previews it in an empty store', async () => {
    snapshots.set('source', await tenantRows(storeA));
    const response = await a.request('/store-transfer/export');
    expect(response.status).toBe(200);
    file = response.body;
    expect(file.format).toBe('eliza-store-transfer-v1');
    expect(file.tables.expenses[0].expense_date).toBe('2030-03-31');
    expect(file.tables.products).toHaveLength(1);
    expect(file.tables.sales).toHaveLength(1);
    expect(file.tables.employees[0].password_hash).toBeUndefined();
    expect(file.tables.devices[0].token_hash).toBeUndefined();
    expect(file.tables.loyalty_memberships[0].card_token).toBeUndefined();
    expect(file.tables.loyalty_qr_tokens).toBeUndefined();
    expect(await tenantRows(storeA)).toEqual(snapshots.get('source'));
    const preview = await b.request('/store-transfer/preview', file);
    expect(preview.status).toBe(200);
    expect(preview.body).toMatchObject({
      products: 1,
      sales: 1,
      purchases: 1,
      sourceName: 'Independent store',
      targetName: 'New store',
      currency: 'NOK',
    });
    expect((await a.request('/store-transfer/preview', file)).status).toBe(409);
  });
  it('requires owner access and rejects malformed files and foreign references before writing', async () => {
    expect((await new Client().request('/store-transfer/export')).status).toBe(401);
    expect((await new Client().request('/store-transfer/preview', file)).status).toBe(401);
    const owner = (await b.request('/auth/session')).body;
    const role = (
      await db.pool.query("SELECT id FROM roles WHERE store_id=$1 AND name='Manager'", [storeB])
    ).rows[0];
    await db.pool.query(
      'UPDATE roles SET permissions=permissions || \'["settings.manage"]\'::jsonb WHERE id=$1',
      [role.id],
    );
    const ownerRole = (
      await db.pool.query('SELECT role_id FROM employees WHERE id=$1', [owner.user.id])
    ).rows[0].role_id;
    await db.pool.query('UPDATE employees SET role_id=$1 WHERE id=$2', [role.id, owner.user.id]);
    try {
      expect((await b.request('/store-transfer/export')).status).toBe(403);
      expect((await b.request('/store-transfer/import', await importBody())).status).toBe(403);
    } finally {
      await db.pool.query('UPDATE employees SET role_id=$1 WHERE id=$2', [
        ownerRole,
        owner.user.id,
      ]);
    }
    expect(
      (
        await b.request('/auth/login', {
          email: 'second@example.test',
          password: 'x'.repeat(101 * 1024),
        })
      ).status,
    ).toBe(413);
    // A preview made in B must not import into A after another tab switches accounts.
    expect((await a.request('/store-transfer/import', await importBody())).status).toBe(403);
    const before = await tenantRows(storeB);
    const broken = clone(file);
    broken.tables.products[0].name = 'Tampered';
    expect((await b.request('/store-transfer/preview', broken)).status).toBe(400);
    const foreign = clone(file);
    foreign.tables.sale_items[0].product_id = randomUUID();
    expect((await b.request('/store-transfer/preview', recheck(foreign))).status).toBe(400);
    const foreignStore = clone(file);
    foreignStore.tables.products[0].store_id = storeB;
    expect(
      (
        await b.request('/store-transfer/import', {
          requestId: randomUUID(),
          targetStoreId: storeB,
          checksum: recheck(foreignStore).checksum,
          file: foreignStore,
        })
      ).status,
    ).toBe(400);
    const secret = clone(file);
    secret.tables.employees[0].password_hash = 'attacker';
    expect((await b.request('/store-transfer/preview', recheck(secret))).status).toBe(400);
    const global = clone(file);
    global.tables.organizations = [{ id: randomUUID(), name: 'bad' }];
    expect((await b.request('/store-transfer/preview', recheck(global))).status).toBe(400);
    expect(await tenantRows(storeB)).toEqual(before);
  });
  it('rolls back the entire import if a late write fails', async () => {
    const before = await tenantRows(storeB);
    await db.pool.query(
      "CREATE FUNCTION test_block_import() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'test import rollback'; END $$; CREATE TRIGGER test_block_import BEFORE INSERT ON store_imports FOR EACH ROW EXECUTE FUNCTION test_block_import()",
    );
    try {
      const result = await b.request('/store-transfer/import', await importBody());
      expect(result.status).toBe(500);
    } finally {
      await db.pool.query(
        'DROP TRIGGER test_block_import ON store_imports; DROP FUNCTION test_block_import()',
      );
    }
    expect(await tenantRows(storeB)).toEqual(before);
    expect(await tenantRows(storeA)).toEqual(snapshots.get('source'));
  });
  it('restores stock, historical costs, delivered purchases, completed counts and loyalty with new IDs, atomically and once', async () => {
    const ownerBefore = (await b.request('/auth/session')).body;
    const body = await importBody();
    const imported = await b.request('/store-transfer/import', body);
    expect(imported.status).toBe(200);
    expect(imported.body.imported).toBe(true);
    expect((await a.request('/device-locations/policy')).body.required).toBe(true);
    expect((await b.request('/device-locations/policy')).body.required).toBe(false);
    const after = await tenantRows(storeB);
    expect((await b.request('/store-transfer/import', body)).body).toEqual(imported.body);
    expect(await tenantRows(storeB)).toEqual(after);
    expect((await b.request('/store-transfer/import', await importBody())).status).toBe(409);
    const products = (await b.request('/products')).body;
    expect(products).toHaveLength(1);
    productB = products[0].id;
    expect(productB).not.toBe(productA);
    expect(products[0]).toMatchObject({ name: profile.name, stock: '6.000', price: '100.00' });
    const profileB = (await b.request('/store-profile')).body;
    expect(
      (
        await db.pool.query(
          'SELECT expense_date::text,payment_date::text FROM expenses WHERE store_id=$1',
          [storeB],
        )
      ).rows[0],
    ).toEqual({ expense_date: '2030-03-31', payment_date: '2030-03-31' });
    expect(
      (
        await db.pool.query('SELECT original_file FROM scanned_documents WHERE store_id=$1', [
          storeB,
        ])
      ).rows[0].original_file.toString(),
    ).toBe('sample invoice bytes'.repeat(8000));
    const chat = (
      await db.pool.query('SELECT summary_through_seq FROM ai_conversations WHERE store_id=$1', [
        storeB,
      ])
    ).rows[0];
    const message = (await db.pool.query('SELECT seq FROM ai_messages WHERE store_id=$1', [storeB]))
      .rows[0];
    expect(chat.summary_through_seq).toBe(message.seq);
    expect(profileB).toMatchObject({ name: 'New store', currency: 'NOK', timezone: 'Europe/Oslo' });
    const { storeToday } = await import('../packages/contracts/src/index');
    const day = storeToday(new Date(), 'Europe/Oslo');
    const report = '/reports/financial-summary?from=' + day + '&to=' + day;
    expect((await b.request(report)).body).toEqual((await a.request(report)).body);
    expect(
      (await db.pool.query('SELECT status FROM stock_counts WHERE store_id=$1', [storeB])).rows[0]
        .status,
    ).toBe('finalized');
    expect(
      (
        await db.pool.query(
          'SELECT quantity FROM stock_batches WHERE store_id=$1 ORDER BY quantity',
          [storeB],
        )
      ).rows,
    ).toEqual(
      (
        await db.pool.query(
          'SELECT quantity FROM stock_batches WHERE store_id=$1 ORDER BY quantity',
          [storeA],
        )
      ).rows,
    );
    expect(
      (await db.pool.query('SELECT amount FROM loyalty_entries WHERE store_id=$1', [storeB]))
        .rows[0].amount,
    ).toBe('3.00');
    expect(
      (
        await db.pool.query('SELECT customer_subject FROM loyalty_memberships WHERE store_id=$1', [
          storeB,
        ])
      ).rows,
    ).toEqual(
      (
        await db.pool.query('SELECT customer_subject FROM loyalty_memberships WHERE store_id=$1', [
          storeA,
        ])
      ).rows,
    );
    const newStaff = (
      await db.pool.query(
        'SELECT email,active,pin_hash FROM employees WHERE store_id=$1 AND id<>$2',
        [storeB, ownerBefore.user.id],
      )
    ).rows;
    expect(newStaff).toHaveLength(1);
    expect(newStaff[0]).toEqual({ email: null, active: false, pin_hash: null });
    const ownerAfter = (await b.request('/auth/session')).body;
    expect(ownerAfter.user.id).toBe(ownerBefore.user.id);
    expect(ownerAfter.user.email).toBe('second@example.test');
    await expect(db.pool.query('DELETE FROM sales WHERE store_id=$1', [storeB])).rejects.toThrow(
      /append-only/,
    );
    await expect(
      db.pool.query(
        'UPDATE stock_count_lines SET counted_quantity=counted_quantity WHERE store_id=$1',
        [storeB],
      ),
    ).rejects.toThrow(/immutable/);
    expect(await tenantRows(storeA)).toEqual(snapshots.get('source'));
  });
  it('continues normal sales and purchase numbering even when this installation sequences are behind the file', async () => {
    const owner = (await b.request('/auth/session')).body;
    const role = (await b.request('/team/roles')).body.find((r: any) => r.name === 'Owner').id;
    expect(
      (
        await b.request(
          '/team/' + owner.user.id,
          { name: 'New owner', employeeCode: 'OWNER', roleId: role, active: true, pin: '654321' },
          'PATCH',
        )
      ).status,
    ).toBe(200);
    const checkout = new Client();
    await checkout.request('/auth/login', {
      email: 'second@example.test',
      password: account('').password,
    });
    await checkout.request('/pos/enroll', { name: 'New checkout' });
    await checkout.request('/pos/login', { employeeCode: 'OWNER', pin: '654321' });
    const shift = (
      await checkout.request('/pos/shifts', { requestId: randomUUID(), openingCash: '0' })
    ).body;
    await db.pool.query(
      "SELECT setval('receipt_sequence',1,false),setval('purchase_number_sequence',1,false),setval('goods_receipt_number_sequence',1,false)",
    );
    const sale = await checkout.request('/pos/sales', {
      requestId: randomUUID(),
      shiftId: shift.id,
      lines: [{ productId: productB, quantity: '1', expectedPrice: '100', expectedTaxRate: '0' }],
      discountPercent: '0',
      payment: { method: 'cash', tendered: '100' },
    });
    expect(sale.status).toBe(201);
    expect(sale.body.receiptNumber).toBe('E-0000002');
    const supplier = (await b.request('/suppliers')).body[0];
    const draft = await b.request('/purchases', {
      requestId: randomUUID(),
      supplierId: supplier.id,
      lines: [{ productId: productB, quantity: '1', unitCost: '50', taxRate: '0' }],
    });
    expect(draft.status).toBe(201);
    expect(draft.body.number).toBe('PO-000002');
    const placed = (
      await b.request('/purchases/' + draft.body.id + '/status', {
        requestId: randomUUID(),
        version: draft.body.version,
        status: 'ordered',
      })
    ).body;
    const receipt = await b.request('/purchases/' + placed.id + '/receipts', {
      requestId: randomUUID(),
      version: placed.version,
      lines: [{ purchaseLineId: placed.lines[0].id, quantity: '1', unitCost: '50', taxRate: '0' }],
    });
    expect(receipt.status).toBe(201);
    expect(receipt.body.receipts[0].number).toBe('GR-000002');
    expect((await a.request('/products')).body[0].stock).toBe('6.000');
  });
});
