import { test, expect } from './fixtures';

test('download without deletion and import immediately after new-store registration', async ({
  page,
  browser,
}) => {
  test.setTimeout(60000);
  await page.goto('/');
  await page.getByLabel('Store name', { exact: true }).fill('Original store');
  await page.getByLabel('Your name', { exact: true }).fill('Owner');
  await page.getByLabel('Email address', { exact: true }).fill('source@example.test');
  await page.getByLabel('Password', { exact: true }).fill('local-test-password-123');
  await page.getByRole('button', { name: 'Create my store', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Store overview', exact: true })).toBeVisible();
  const headers = { Origin: 'http://localhost:5174', 'X-Eliza-Request': '1' };
  const productResponse = await page.request.post('/api/products', {
    headers,
    data: {
      name: 'Transfer milk',
      sku: 'MILK',
      category: 'Dairy',
      unit: 'piece',
      price: '10',
      taxRate: '0',
      minStock: '0',
      barcodes: ['7090123456789'],
    },
  });
  expect(productResponse.ok()).toBe(true);
  const product = await productResponse.json();
  const stock = await page.request.post('/api/inventory/adjustments', {
    headers,
    data: {
      requestId: crypto.randomUUID(),
      productId: product.id,
      quantity: '2',
      unitCost: '4',
      reason: 'opening_balance',
    },
  });
  expect(stock.ok()).toBe(true);
  await page.goto('/settings#store-data');
  const sourceCard = page.locator('#store-data');
  await expect(
    sourceCard.getByRole('button', { name: 'Download file', exact: true }),
  ).toBeInViewport();
  const downloading = page.waitForEvent('download');
  await sourceCard.getByRole('button', { name: 'Download file', exact: true }).click();
  const download = await downloading;
  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream!) chunks.push(Buffer.from(chunk));
  const buffer = Buffer.concat(chunks),
    file = JSON.parse(buffer.toString());
  expect(file.format).toBe('eliza-store-transfer-v1');
  expect((await page.request.get('/api/products')).ok()).toBe(true);
  const context = await browser.newContext();
  try {
    const target = await context.newPage();
    await target.addLocatorHandler(
      target.locator('[data-onboarding-dialog][open]'),
      async (dialog) => {
        await dialog.locator('.page-tour-skip').click();
      },
    );
    await target.goto('/register');
    await target.getByLabel('Store name', { exact: true }).fill('Imported store');
    await target.getByLabel('Your name', { exact: true }).fill('New owner');
    await target.getByLabel('Email address', { exact: true }).fill('target@example.test');
    await target.getByLabel('Password', { exact: true }).fill('local-test-password-456');
    await target.getByLabel('Import data from another Eliza store after creation').check();
    await target.getByRole('button', { name: 'Create my store', exact: true }).click();
    await expect(target).toHaveURL(/settings\?import=1#store-data/);
    const card = target.locator('#store-data');
    await expect(card.getByRole('button', { name: 'Choose file', exact: true })).toBeInViewport();
    await target.getByLabel('Language', { exact: true }).selectOption('ru');
    await target.setViewportSize({ width: 390, height: 844 });
    await card
      .getByLabel('Файл магазина Eliza')
      .setInputFiles({ name: 'shop.json', mimeType: 'application/json', buffer });
    await expect(
      card.getByRole('heading', { name: 'Всё готово к переносу', exact: true }),
    ).toBeVisible();
    await expect(card).toContainText('Из «Original store» в «Imported store»');
    expect(
      await target.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    await card.screenshot({ path: '/private/tmp/eliza-store-transfer-mobile.png' });
    await card.getByRole('button', { name: 'Перенести данные', exact: true }).click();
    await expect(
      card.getByRole('heading', { name: 'Данные магазина перенесены', exact: true }),
    ).toBeVisible();
    await expect(card.getByRole('button', { name: 'Скачать файл', exact: true })).toBeVisible();
    const imported = await (await target.request.get('/api/products')).json();
    expect(imported).toHaveLength(1);
    expect(imported[0].id).not.toBe(product.id);
    expect(imported[0]).toMatchObject({ stock: '2.000', name: 'Transfer milk', price: '10.00' });
    expect((await (await page.request.get('/api/products')).json())[0]).toMatchObject({
      id: product.id,
      stock: '2.000',
    });
    await card
      .getByLabel('Файл магазина Eliza')
      .setInputFiles({ name: 'shop.json', mimeType: 'application/json', buffer });
    await expect(card.getByRole('alert')).toContainText('только в новый пустой магазин');
  } finally {
    await context.close();
  }
});
