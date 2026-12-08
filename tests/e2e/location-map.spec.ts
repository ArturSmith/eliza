import { test, expect } from './fixtures';
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a7WQAAAAASUVORK5CYII=',
  'base64',
);
test('selects and drags an allowed point on a map, saves coordinates and radius, and falls back offline', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  let tileReferer = '',
    failTiles = false;
  await page.route('https://tile.openstreetmap.org/**', async (route) => {
    tileReferer = route.request().headers().referer ?? '';
    if (failTiles) return route.abort();
    return route.fulfill({ body: png, contentType: 'image/png' });
  });
  // Per-tile referrerPolicy must work with the API's stricter document default.
  await page.route('http://localhost:5174/', async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      headers: { ...response.headers(), 'Referrer-Policy': 'no-referrer' },
    });
  });
  await page.goto('/');
  await page.getByLabel('Store name', { exact: true }).fill('Map shop');
  await page.getByLabel('Your name').fill('Owner');
  await page.getByLabel('Email address').fill('map-owner@test.example');
  await page.getByLabel('Password', { exact: true }).fill('owner-password-12345');
  await page.getByRole('button', { name: 'Create my store' }).click();
  await page.getByRole('link', { name: 'Devices', exact: true }).click();
  await page.getByRole('button', { name: 'Add location', exact: true }).click();
  const dialog = page.getByRole('dialog'),
    map = dialog.getByRole('region', { name: 'Choose location on map' });
  await dialog.getByLabel('Location name').fill('Main shop');
  await expect(dialog.getByRole('button', { name: 'Use map centre', exact: true })).toBeEnabled();
  await expect(map.locator('.leaflet-tile-loaded').first()).toBeVisible();
  expect(tileReferer).toBe('http://localhost:5174/');
  await dialog.getByRole('button', { name: 'Use map centre', exact: true }).click();
  expect(Number(await dialog.getByLabel('Latitude').inputValue())).toBeCloseTo(59.9139, 4);
  await expect(map.locator('.location-map-radius')).toBeVisible();
  const latitude = dialog.getByLabel('Latitude'),
    longitude = dialog.getByLabel('Longitude');
  const initialLongitude = await longitude.inputValue();
  await map.click({ position: { x: 350, y: 120 } });
  await expect(longitude).not.toHaveValue(initialLongitude);
  const marker = map.locator('.location-map-marker'),
    before = await longitude.inputValue(),
    box = (await marker.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 35, box.y + box.height / 2 + 15, { steps: 8 });
  await page.mouse.up();
  await expect(longitude).not.toHaveValue(before);
  await dialog.getByLabel('Radius, metres').fill('500');
  const chosen = {
    latitude: Number(await latitude.inputValue()),
    longitude: Number(await longitude.inputValue()),
  };
  await dialog.screenshot({ path: '/tmp/eliza-location-map-desktop.png' });
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  let places = await (await page.request.get('/api/device-locations')).json();
  expect(places[0]).toMatchObject({ ...chosen, radius: 500, name: 'Main shop' });
  // Opening the picker and cancelling does not alter saved access rules.
  await page.getByRole('button', { name: 'Edit Main shop', exact: true }).click();
  await expect(latitude).toHaveValue(String(chosen.latitude));
  await expect(dialog.getByLabel('Radius, metres')).toHaveValue('500');
  await map.click({ position: { x: 300, y: 140 } });
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  places = await (await page.request.get('/api/device-locations')).json();
  expect(places[0]).toMatchObject(chosen);
  // Offline map tiles do not prevent using the original coordinate fields.
  failTiles = true;
  await page.evaluate(() => localStorage.setItem('eliza.language', 'ru'));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await page.getByRole('button', { name: 'Добавить место', exact: true }).click();
  await expect(dialog.getByRole('status')).toContainText('Не удалось загрузить карту');
  await dialog.getByLabel('Название места').fill('Offline point');
  await dialog.getByLabel('Широта').fill('59.914');
  await dialog.getByLabel('Долгота').fill('10.753');
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await dialog.screenshot({ path: '/tmp/eliza-location-map-mobile-ru.png' });
  await dialog.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  places = await (await page.request.get('/api/device-locations')).json();
  expect(places.find((p: any) => p.name === 'Offline point')).toMatchObject({
    latitude: 59.914,
    longitude: 10.753,
  });
  expect(errors).toEqual([]);
});
