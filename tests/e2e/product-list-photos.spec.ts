import { test, expect } from './fixtures';
import sharp from 'sharp';

test('loads catalog photos apart from the list, and keeps them when a listed product is edited', async ({
  page,
}) => {
  const headers = { Origin: 'http://localhost:5174', 'X-Eliza-Request': '1' };
  async function post(path: string, data: unknown) {
    const response = await page.request.post('/api' + path, { headers, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  }
  const photo = async (background: string) =>
    'data:image/jpeg;base64,' +
    (
      await sharp({ create: { width: 480, height: 360, channels: 3, background } })
        .jpeg()
        .toBuffer()
    ).toString('base64');
  await post('/auth/setup', {
    storeName: 'Photo shop',
    ownerName: 'Owner',
    email: 'photos@example.test',
    password: 'test-password-12345',
    currency: 'NOK',
    timezone: 'Europe/Oslo',
  });
  const images = [await photo('#ac3d26'), await photo('#367b99')];
  const products = [];
  for (let index = 0; index < 40; index++)
    products.push(
      await post('/products', {
        name: 'Product ' + String(index).padStart(2, '0'),
        sku: 'P' + index,
        category: 'Dairy',
        unit: 'piece',
        price: '10',
        minStock: '0',
        barcodes: [],
        images,
      }),
    );
  const photoRequests: string[] = [];
  page.on('request', (request) => {
    if (/\/api\/products\/[^/]+\/photo\?/.test(request.url())) photoRequests.push(request.url());
  });
  const list = page.waitForResponse((response) => /\/api\/products\?/.test(response.url()));
  await page.goto('/products');
  expect(await (await list).text()).not.toContain('data:image');
  await expect(page.locator('.catalog-card')).toHaveCount(40);
  const cover = page.locator('.catalog-card-photo img').first();
  await expect(cover).toHaveJSProperty('naturalWidth', 480);
  // Photos far below the screen wait until someone scrolls to them.
  expect(photoRequests.length).toBeLessThan(40);
  await page.locator('.catalog-card').last().scrollIntoViewIfNeeded();
  await expect(page.locator('.catalog-card-photo img').last()).toBeVisible();

  const edited = products[39];
  await page.getByRole('link', { name: 'View ' + edited.name, exact: true }).click();
  await expect(page.locator('.product-photo-thumbnail')).toHaveCount(2);
  await page.getByRole('button', { name: 'Edit product', exact: true }).click();
  await page.getByLabel('Product name', { exact: true }).fill('Renamed product');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Edit product', exact: true })).toBeVisible();
  await expect(page.locator('.product-photo-thumbnail')).toHaveCount(2);
  const saved = await (await page.request.get('/api/products/' + edited.id)).json();
  expect(saved).toMatchObject({ name: 'Renamed product', images });
});
