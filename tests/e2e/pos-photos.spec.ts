import { test, expect } from './fixtures';
import sharp from 'sharp';

test('checkout loads each product photo once while its catalog keeps refreshing', async ({
  page,
}) => {
  test.setTimeout(60000);
  const headers = { Origin: 'http://localhost:5174', 'X-Eliza-Request': '1' };
  async function post(path: string, data: unknown, method = 'POST') {
    const response = await page.request.fetch('/api' + path, { method, headers, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  }
  await post('/auth/setup', {
    storeName: 'Photo checkout',
    ownerName: 'Anna',
    email: 'pos-photos@example.test',
    password: 'test-password-12345',
    currency: 'NOK',
    timezone: 'Europe/Oslo',
  });
  const session = await (await page.request.get('/api/auth/session')).json();
  const roles = await (await page.request.get('/api/team/roles')).json();
  await post(
    '/team/' + session.user.id,
    {
      name: 'Anna',
      employeeCode: 'ANNA',
      roleId: roles.find((role: any) => role.name === 'Owner').id,
      active: true,
      pin: '123456',
    },
    'PATCH',
  );
  const file = await sharp({
    create: { width: 480, height: 360, channels: 3, background: '#ac3d26' },
  })
    .jpeg()
    .toBuffer();
  for (const [name, image] of [
    ['Yogurt', 'data:image/jpeg;base64,' + file.toString('base64')],
    ['Bread', ''],
  ]) {
    const product = await post('/products', {
      name,
      sku: name,
      category: 'Food',
      unit: 'piece',
      price: '10',
      minStock: '0',
      barcodes: [],
      image,
    });
    await post('/inventory/adjustments', {
      requestId: crypto.randomUUID(),
      productId: product.id,
      quantity: '5',
      reason: 'opening_balance',
    });
  }
  await post('/pos/enroll', { name: 'Checkout 01' });
  await post('/pos/login', { employeeCode: 'ANNA', pin: '123456' });
  await post('/pos/shifts', { requestId: crypto.randomUUID(), openingCash: '0' });

  const catalogs: Promise<string>[] = [];
  const photos: string[] = [];
  page.on('response', (response) => {
    if (response.url().includes('/api/pos/catalog')) catalogs.push(response.text());
    if (response.url().includes('/photo?')) photos.push(response.url());
  });
  await page.goto('/pos');
  const yogurt = page.locator('.pos-product', { hasText: 'Yogurt' });
  await expect(yogurt.locator('img')).toHaveJSProperty('naturalWidth', 480);
  await expect(page.locator('.pos-product', { hasText: 'Bread' }).locator('img')).toHaveCount(0);
  await expect(yogurt.locator('img')).toHaveCSS('height', '44px');
  const started = catalogs.length;
  await expect.poll(() => catalogs.length, { timeout: 20000 }).toBeGreaterThanOrEqual(started + 2);
  for (const body of await Promise.all(catalogs)) expect(body).not.toContain('data:image');
  expect(photos).toHaveLength(1);
  await yogurt.click();
  await expect(page.locator('.pos-cart')).toContainText('Yogurt');
});
