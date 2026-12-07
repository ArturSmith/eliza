import { test, expect } from './fixtures';
test('manager-approved deliveries can be paid from checkout, recovered after a lost response, and paid during receiving', async ({
  page,
  browser,
}) => {
  test.setTimeout(90000);
  const headers = { Origin: 'http://localhost:5174', 'X-Eliza-Request': '1' };
  async function post(path: string, data: unknown) {
    const r = await page.request.post('/api' + path, { headers, data });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  }
  await post('/auth/setup', {
    storeName: 'Delivery cash shop',
    ownerName: 'Owner',
    email: 'cash-ui@test.example',
    password: 'owner-password-12345',
    currency: 'NOK',
    timezone: 'Europe/Oslo',
  });
  const supplier = await post('/suppliers', {
    requestId: crypto.randomUUID(),
    name: 'Morning bakery',
    code: 'BAKER',
  });
  const product = await post('/products', {
    name: 'Bread',
    sku: 'CASH-BREAD',
    unit: 'piece',
    category: 'Bakery',
    price: '10',
    minStock: '0',
    barcodes: [],
  });
  await post('/quick-receipts', {
    requestId: crypto.randomUUID(),
    name: 'Fresh bread',
    supplierId: supplier.id,
    productId: product.id,
  });
  await page.goto('/purchases');
  await page.getByRole('link', { name: 'Edit Fresh bread', exact: true }).click();
  await page.getByLabel('Allow cash payments from checkout', { exact: true }).check();
  await page.getByRole('button', { name: 'Save shortcut', exact: true }).click();
  await expect(page.getByText('Shortcut saved.', { exact: true })).toBeVisible();
  const shortcut = (await (await page.request.get('/api/quick-receipts')).json())[0];
  expect(shortcut.allowCashPayment).toBe(true);
  const received = await post('/quick-receipts/' + shortcut.id + '/receive', {
    requestId: crypto.randomUUID(),
    version: shortcut.version,
    quantity: '10',
    unitCost: '2',
  });
  const roles = await (await page.request.get('/api/team/roles')).json();
  await post('/team', {
    name: 'Anna',
    employeeCode: 'ANNA',
    pin: '123456',
    roleId: roles.find((r: any) => r.name === 'Cashier').id,
    roleIds: [
      roles.find((r: any) => r.name === 'Cashier').id,
      roles.find((r: any) => r.name === 'Receiving clerk').id,
    ],
  });
  const station = await browser.newContext({
    baseURL: 'http://localhost:5174',
    permissions: ['geolocation'],
    geolocation: { latitude: 59.9139, longitude: 10.7522, accuracy: 5 },
    extraHTTPHeaders: {
      'X-Eliza-Location': JSON.stringify({
        latitude: 59.9139,
        longitude: 10.7522,
        accuracy: 5,
        timestamp: Date.now(),
      }),
    },
    viewport: { width: 1280, height: 900 },
  });
  const pos = await station.newPage();
  await pos.addLocatorHandler(pos.locator('[data-onboarding-dialog][open]'), async (dialog) => {
    await dialog.locator('.page-tour-skip').click();
  });
  try {
    for (const [path, data] of [
      [
        '/auth/login',
        { email: 'cash-ui@test.example', password: 'owner-password-12345', environment: 'pos' },
      ],
      ['/pos/login', { employeeCode: 'ANNA', pin: '123456' }],
      ['/pos/shifts', { requestId: crypto.randomUUID(), openingCash: '100' }],
    ] as const) {
      const r = await station.request.post('/api' + path, { headers, data });
      expect(r.ok(), await r.text()).toBe(true);
    }
    await pos.goto('/pos');
    await pos.getByRole('button', { name: 'Pay deliveries', exact: true }).click();
    await expect(pos.getByText('Morning bakery', { exact: true })).toBeVisible();
    await pos.setViewportSize({ width: 390, height: 844 });
    expect(await pos.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await pos.getByRole('button', { name: 'Pay from register', exact: true }).click();
    await pos.screenshot({ path: '/tmp/eliza-cash-delivery-confirm-mobile.png', fullPage: true });
    let first = true;
    await pos.route('**/api/pos/purchase-payments/*', async (route) => {
      if (first) {
        first = false;
        const r = await route.fetch();
        expect(r.ok()).toBe(true);
        await route.abort('failed');
      } else await route.continue();
    });
    await pos.getByRole('button', { name: 'Confirm cash payout', exact: true }).click();
    await expect(
      pos.getByRole('button', { name: 'Retry delivery payment', exact: true }),
    ).toBeVisible();
    await pos.reload();
    await pos.getByRole('button', { name: 'Pay deliveries', exact: true }).click();
    await pos.getByRole('button', { name: 'Retry delivery payment', exact: true }).click();
    await expect(pos.getByRole('heading', { name: 'Delivery paid', exact: true })).toBeVisible();
    expect((await (await station.request.get('/api/pos/context')).json()).shift.expectedCash).toBe(
      '80.00',
    );
    await pos.getByRole('button', { name: 'Back to checkout', exact: true }).click();
    await pos.getByRole('button', { name: 'Quick receiving', exact: true }).click();
    await pos.getByRole('button', { name: 'Receive delivery', exact: true }).click();
    await pos.getByLabel('Quantity', { exact: true }).fill('5');
    await pos.getByLabel('Actual unit cost excl. tax', { exact: true }).fill('3');
    await pos.getByLabel('Pay this delivery from register cash', { exact: true }).check();
    await pos.getByRole('button', { name: 'Confirm delivery and pay', exact: true }).click();
    await expect(
      pos.getByText('Stock and batch cost recorded. Paid from this register.', { exact: true }),
    ).toBeVisible();
    expect((await (await station.request.get('/api/pos/context')).json()).shift.expectedCash).toBe(
      '65.00',
    );
    await pos.getByRole('button', { name: 'Receive another delivery', exact: true }).click();
    await expect(
      pos.getByLabel('Pay this delivery from register cash', { exact: true }),
    ).not.toBeChecked();
    await expect(pos.getByLabel('Quantity', { exact: true })).toHaveValue('');
    const detail = await (await page.request.get('/api/purchases/' + received.purchaseId)).json();
    expect(detail.payment_status).toBe('paid');
    expect(detail.cashPayment.amount).toBe('20.00');
    await page.goto('/purchases/' + received.purchaseId);
    await expect(page.getByText(/Paid from register:/)).toBeVisible();
  } finally {
    await station.close();
  }
});
