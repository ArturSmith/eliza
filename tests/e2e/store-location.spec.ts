import { test, expect } from './fixtures';
const here = { latitude: 59.9139, longitude: 10.7522, accuracy: 5 },
  far = { ...here, latitude: 60.1 };
test('a shop rule blocks first login outside, applies to existing devices and can be managed in Russian on mobile', async ({
  page,
  browser,
}) => {
  await page.context().setExtraHTTPHeaders({});
  await page.goto('/');
  await page.getByLabel('Store name', { exact: true }).fill('Geographic shop');
  await page.getByLabel('Your name').fill('Owner');
  await page.getByLabel('Email address').fill('shop-geo-ui@test.example');
  await page.getByLabel('Password', { exact: true }).fill('owner-password-12345');
  await page.getByRole('button', { name: 'Create my store' }).click();
  await page.getByRole('link', { name: 'Devices', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Restrict all shop access', exact: true }),
  ).toBeDisabled();
  await page.getByRole('button', { name: 'Add location', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Location name').fill('Main shop');
  await dialog.getByRole('button', { name: 'Use current location' }).click();
  await expect(dialog.getByLabel('Latitude')).toHaveValue(String(here.latitude));
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('button', { name: 'Restrict all shop access', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Disable shop restriction', exact: true }),
  ).toBeVisible();
  await page
    .locator('.device-allowed-places')
    .screenshot({ path: '/tmp/eliza-store-location-desktop.png' });
  await page.getByRole('button', { name: 'Manage device', exact: true }).click();
  await expect(
    dialog.getByText(
      'This device follows the shop’s allowed locations. Individual device rules are not used while the shop-wide restriction is enabled.',
    ),
  ).toBeVisible();
  await expect(dialog.getByLabel('Allowed area')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Close dialog' }).click();

  const outside = await browser.newContext({
    baseURL: 'http://localhost:5174',
    permissions: ['geolocation'],
    geolocation: far,
  });
  const fresh = await outside.newPage();
  await fresh.goto('/');
  await fresh.getByRole('button', { name: /Management Products/ }).click();
  await fresh.getByLabel('Email address').fill('shop-geo-ui@test.example');
  await fresh.getByLabel('Password', { exact: true }).fill('owner-password-12345');
  await fresh.getByRole('button', { name: 'Connect device', exact: true }).click();
  await expect(fresh.getByRole('alert')).toContainText(
    'Sign-in and work in this shop are only allowed at its approved locations.',
  );
  expect(
    (await outside.cookies()).some((c) => c.name === 'eliza_device' || c.name === 'eliza_session'),
  ).toBe(false);

  const inside = await browser.newContext({
    baseURL: 'http://localhost:5174',
    permissions: ['geolocation'],
    geolocation: here,
  });
  const checkout = await inside.newPage();
  await checkout.goto('/');
  await checkout.getByRole('button', { name: /Checkout Sales/ }).click();
  await checkout.getByLabel('Email address').fill('shop-geo-ui@test.example');
  await checkout.getByLabel('Password', { exact: true }).fill('owner-password-12345');
  await checkout.getByRole('button', { name: 'Connect device', exact: true }).click();
  await expect(checkout.getByRole('heading', { name: 'Ready for your shift?' })).toBeVisible();

  await page.context().setGeolocation(far);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Device location check' })).toBeVisible();
  await expect(page.getByRole('alert')).toContainText(
    'Sign-in and work in this shop are only allowed at its approved locations.',
  );
  await page.context().setGeolocation(here);
  await page.getByRole('button', { name: 'Check location again' }).click();
  await expect(page.getByRole('heading', { name: 'Devices', exact: true })).toBeVisible();
  await page.evaluate(() => localStorage.setItem('eliza.language', 'ru'));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await expect(
    page.getByRole('heading', { name: 'Ограничение входа для всего магазина', exact: true }),
  ).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page
    .locator('.device-allowed-places')
    .screenshot({ path: '/tmp/eliza-store-location-mobile-ru.png' });
  await page.getByRole('button', { name: 'Отключить общее ограничение', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Ограничить все входы в магазин', exact: true }),
  ).toBeVisible();
  await fresh.getByRole('button', { name: 'Connect device', exact: true }).click();
  await expect(fresh.getByRole('heading', { name: 'Store overview', exact: true })).toBeVisible();
  await inside.close();
  await outside.close();
});
